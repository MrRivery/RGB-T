"""Evaluate OAFA-lite / RGB-only / IR-only on UAV-CB val/test.

Uses the same fusion_eval metric as the earlier OAFA-lite AVID reports:
mAP50 / mAP50-95 (all-point AP, IoU .5-.95), recall@.25 (IoU .5),
bird FPR not applicable for UAV-CB (all frames have drone GT).
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import cv2
import numpy as np
import torch
from torch.utils.data import DataLoader, Dataset
from ultralytics import YOLO
from ultralytics.utils.nms import non_max_suppression

sys.path.insert(0, "/home/wcwz/uav-train/fusion_exp")
import fusion_eval as fe  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
from oafa_uavcb_train import OAFAWrapper, OAFALiteFusion, features  # noqa: E402


class EvalPairs(Dataset):
    def __init__(self, root: Path, split: str, size: tuple[int, int] = (960, 544)):
        self.root = root
        self.split = split
        self.size = size
        rgb_dir = root / split / "rgb"
        ir_dir = root / split / "ir"
        self.items = []
        for f in sorted(rgb_dir.glob("*.jpg")):
            ir = ir_dir / f.name.replace("visible_", "thermal_")
            if ir.is_file():
                self.items.append((f, ir))

    def __len__(self):
        return len(self.items)

    def __getitem__(self, idx):
        rp, ip = self.items[idx]
        rgb = cv2.imread(str(rp), cv2.IMREAD_COLOR)[:, :, ::-1].copy()
        ir = cv2.imread(str(ip), cv2.IMREAD_COLOR)[:, :, ::-1].copy()
        if (rgb.shape[1], rgb.shape[0]) != self.size:
            rgb = cv2.resize(rgb, self.size, interpolation=cv2.INTER_LINEAR)
            ir = cv2.resize(ir, self.size, interpolation=cv2.INTER_LINEAR)
        x = torch.from_numpy(rgb.transpose(2, 0, 1).copy()).float() / 255.0
        y = torch.from_numpy(ir.transpose(2, 0, 1).copy()).float() / 255.0
        return rp.stem, x, y


def collate(batch):
    stems = [b[0] for b in batch]
    return stems, torch.stack([b[1] for b in batch]), torch.stack([b[2] for b in batch])


def load_gt(root: Path, split: str, stems):
    gts = {}
    for stem in stems:
        rows = []
        p = root / split / "labels" / f"{stem}.txt"
        for line in p.read_text().splitlines():
            q = line.split()
            if len(q) >= 5:
                cx, cy, w, h = map(float, q[1:5])
                rows.append([cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2])
        gts[stem] = np.array(rows, np.float32) if rows else np.zeros((0, 4), np.float32)
    return gts


def group_by_sequence(preds, gts):
    groups = sorted({k.rsplit("_", 1)[0] for k in gts})
    fe.VIDEOS = groups
    pd = {g: {} for g in groups}
    gd = {g: {} for g in groups}
    for k in gts:
        g = k.rsplit("_", 1)[0]
        pd[g][k] = preds.get(k, [])
        gd[g][k] = gts[k]
    return pd, gd


def summarize(res, preds, stems):
    per = res["per_video"]
    gt = sum(x["gt"] for x in per)
    tp = sum(x["tp@.25"] for x in per)
    return {
        "mAP50": res["mAP50"],
        "mAP95": res["mAP95"],
        "recall25": round(tp / max(1, gt), 4),
        "gt": gt,
        "tp@.25": tp,
        "boxes25": sum(x["pred_boxes@.25"] for x in per),
        "pred_boxes": sum(x["pred_boxes"] for x in per),
        "per_video": per,
    }


def eval_oafa(ckpt_path, loader, device, conf=0.001, iou=0.45):
    ck = torch.load(ckpt_path, map_location="cpu", weights_only=False)
    rgb_model = YOLO("/home/wcwz/uav-train/uav-alert-system/ml/weights/rgb_yolo11s_960.pt").model.to(device)
    ir_model = YOLO("/home/wcwz/uav-train/uav-alert-system/ml/weights/ir_yolo11s_640.pt").model.to(device)
    wrapper = OAFAWrapper(rgb_model, ir_model, OAFALiteFusion(tuple(ck["channels"]))).to(device)
    wrapper.load_state_dict(ck["state_dict"])
    wrapper.eval()
    preds = {}
    t0 = time.time()
    with torch.inference_mode():
        for bi, (stems, x, y) in enumerate(loader):
            x = x.to(device, non_blocking=True)
            y = y.to(device, non_blocking=True)
            with torch.amp.autocast("cuda", dtype=torch.float16):
                yp, _ = wrapper.head(wrapper.fusion(features(wrapper.rgb, x), features(wrapper.ir, y)))
                yp = yp.float()
            outs = non_max_suppression(yp, conf, iou, max_det=100)
            for stem, out in zip(stems, outs):
                rows = []
                if out is not None and len(out):
                    for row in out.detach().cpu().numpy():
                        x1, y1, x2, y2, sc = (float(v) for v in row[:5])
                        rows.append([x1 / 960.0, y1 / 544.0, x2 / 960.0, y2 / 544.0, sc])
                preds[stem] = rows
            if bi % 10 == 0:
                print(f"[oafa] batch {bi}/{len(loader)} elapsed={time.time()-t0:.1f}s", flush=True)
    return preds


def eval_single(weights, loader, device, conf=0.001, iou=0.45, size=(960, 544)):
    model = YOLO(weights).model.to(device).eval()
    preds = {}
    t0 = time.time()
    with torch.inference_mode():
        for bi, (stems, x, y) in enumerate(loader):
            x = x.to(device, non_blocking=True)
            with torch.amp.autocast("cuda", dtype=torch.float16):
                yp = model(x)
                if isinstance(yp, (tuple, list)):
                    yp = yp[0]
                yp = yp.float()
            outs = non_max_suppression(yp, conf, iou, max_det=100)
            for stem, out in zip(stems, outs):
                rows = []
                if out is not None and len(out):
                    for row in out.detach().cpu().numpy():
                        x1, y1, x2, y2, sc = (float(v) for v in row[:5])
                        rows.append([x1 / size[0], y1 / size[1], x2 / size[0], y2 / size[1], sc])
                preds[stem] = rows
            if bi % 10 == 0:
                print(f"[single] batch {bi}/{len(loader)} elapsed={time.time()-t0:.1f}s", flush=True)
    return preds


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="/home/wcwz/uav-train/oafa_uavcb_exp_20261227/dataset_960x544")
    ap.add_argument("--split", choices=["val", "test"], default="test")
    ap.add_argument("--ckpt", required=True)
    ap.add_argument("--rgb-weights", default="")
    ap.add_argument("--ir-weights", default="")
    ap.add_argument("--out", default="/home/wcwz/uav-train/oafa_uavcb_exp_20261227/eval.json")
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--device", default="cuda:0")
    args = ap.parse_args()

    root = Path(args.data)
    ds = EvalPairs(root, args.split)
    loader = DataLoader(ds, batch_size=args.batch, shuffle=False, num_workers=args.workers, collate_fn=collate, pin_memory=True)
    stems = [p.stem for p, _ in ds.items]
    gts = load_gt(root, args.split, stems)
    print("eval", args.split, len(stems), "images; groups", len({s.rsplit('_', 1)[0] for s in stems}), flush=True)

    out = {"split": args.split, "frames": len(stems), "conf": 0.001, "iou": 0.45, "methods": {}}
    preds = eval_oafa(args.ckpt, loader, args.device)
    pd, gd = group_by_sequence(preds, gts)
    out["methods"]["oaflite"] = summarize(fe.eval_predictions(pd, gd), preds, stems)
    if args.rgb_weights:
        preds = eval_single(args.rgb_weights, loader, args.device)
        pd, gd = group_by_sequence(preds, gts)
        out["methods"]["rgb"] = summarize(fe.eval_predictions(pd, gd), preds, stems)
    if args.ir_weights:
        # IR 权重按训练口径 640×384 评估（不强行拉到 960×544）。
        ds_ir = EvalPairs(root, args.split, size=(640, 384))
        loader_ir = DataLoader(ds_ir, batch_size=args.batch, shuffle=False, num_workers=args.workers, collate_fn=collate, pin_memory=True)
        preds = eval_single(args.ir_weights, loader_ir, args.device, size=(640, 384))
        pd, gd = group_by_sequence(preds, gts)
        out["methods"]["ir"] = summarize(fe.eval_predictions(pd, gd), preds, stems)
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    for k, v in out["methods"].items():
        print(k, {kk: v[kk] for kk in ("mAP50", "mAP95", "recall25", "boxes25", "pred_boxes")}, flush=True)
    print("saved", args.out, flush=True)


if __name__ == "__main__":
    main()
