"""Train OAFA-lite (offset-guided RGB-IR feature fusion) on UAV-CB.

Adapted from the server's AVID OAFA-lite prototype (`oafa_exp/oafa_lite_train.py`).
- Dataset: UAV-CB paired visible/thermal frames, source split `uavcb_exp_split`.
- Input: 960x544 (prepared by oafa_uavcb_prepare.py).
- Init: UAV-CB domain YOLO11s RGB (960) + IR (640) weights.
- Frozen backbones; train fusion module + RGB detection head.
- Writes only into --out (own experiment directory).
"""
from __future__ import annotations

import argparse
import json
import random
import time
from pathlib import Path

import cv2
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import DataLoader, Dataset
from ultralytics import YOLO
from ultralytics.utils.loss import v8DetectionLoss

FEATURE_LAYERS = (16, 19, 22)


class UAVCBPairs(Dataset):
    def __init__(self, root: Path, split: str, flip: bool = True):
        self.root = Path(root)
        self.flip = flip
        rgb_dir = self.root / split / "rgb"
        ir_dir = self.root / split / "ir"
        lab_dir = self.root / split / "labels"
        self.items = []
        for f in sorted(rgb_dir.glob("*.jpg")):
            ir = ir_dir / f.name.replace("visible_", "thermal_")
            lab = lab_dir / f"{f.stem}.txt"
            if ir.is_file() and lab.is_file():
                self.items.append((f, ir, lab))

    def __len__(self):
        return len(self.items)

    def __getitem__(self, idx):
        rp, ip, lp = self.items[idx]
        rgb = cv2.imread(str(rp), cv2.IMREAD_COLOR)[:, :, ::-1].copy()
        ir = cv2.imread(str(ip), cv2.IMREAD_COLOR)[:, :, ::-1].copy()
        labels = []
        for line in lp.read_text().splitlines():
            q = line.split()
            if len(q) >= 5:
                labels.append([float(q[1]), float(q[2]), float(q[3]), float(q[4])])
        boxes = np.array(labels, np.float32).reshape(-1, 4)
        if self.flip and random.random() < 0.5:
            rgb = rgb[:, ::-1].copy()
            ir = ir[:, ::-1].copy()
            boxes[:, 0] = 1.0 - boxes[:, 0]
        x = torch.from_numpy(rgb.transpose(2, 0, 1).copy()).float() / 255.0
        y = torch.from_numpy(ir.transpose(2, 0, 1).copy()).float() / 255.0
        return x, y, torch.from_numpy(boxes)


def collate(batch):
    x = torch.stack([b[0] for b in batch])
    y = torch.stack([b[1] for b in batch])
    cls, boxes, bidx = [], [], []
    for i, (_, _, b) in enumerate(batch):
        if len(b):
            cls.append(torch.zeros((len(b),), dtype=torch.float32))
            boxes.append(b)
            bidx.append(torch.full((len(b),), i, dtype=torch.float32))
    return {
        "img_rgb": x,
        "img_ir": y,
        "cls": torch.cat(cls) if cls else torch.zeros((0,)),
        "bboxes": torch.cat(boxes) if boxes else torch.zeros((0, 4)),
        "batch_idx": torch.cat(bidx) if bidx else torch.zeros((0,)),
    }


def features(model: nn.Module, x: torch.Tensor) -> list[torch.Tensor]:
    y = []
    out = []
    for layer in model.model[:23]:
        if layer.f != -1:
            if isinstance(layer.f, int):
                x = y[layer.f]
            else:
                x = [x if j == -1 else y[j] for j in layer.f]
        x = layer(x)
        y.append(x if layer.i in model.save else None)
        if layer.i in FEATURE_LAYERS:
            out.append(x)
    return out


class OAFALiteFusion(nn.Module):
    """Per-scale offset-guided warping + residual fusion."""

    def __init__(self, channels=(128, 256, 512), max_shift=0.35):
        super().__init__()
        self.max_shift = max_shift
        self.offsets = nn.ModuleList()
        self.projs = nn.ModuleList()
        for c in channels:
            self.offsets.append(nn.Sequential(
                nn.Conv2d(2 * c, max(16, c // 4), 3, padding=1),
                nn.SiLU(inplace=True),
                nn.Conv2d(max(16, c // 4), 2, 3, padding=1),
            ))
            self.projs.append(nn.Sequential(
                nn.Conv2d(2 * c, c, 1),
                nn.SiLU(inplace=True),
                nn.Conv2d(c, c, 3, padding=1),
            ))
        for proj in self.projs:
            nn.init.zeros_(proj[-1].weight)
            nn.init.zeros_(proj[-1].bias)
        for off in self.offsets:
            nn.init.zeros_(off[-1].weight)
            nn.init.zeros_(off[-1].bias)

    @staticmethod
    def _base_grid(b, h, w, device, dtype):
        ys = torch.linspace(-1, 1, h, device=device, dtype=dtype)
        xs = torch.linspace(-1, 1, w, device=device, dtype=dtype)
        gy, gx = torch.meshgrid(ys, xs, indexing="ij")
        grid = torch.stack((gx, gy), dim=0).unsqueeze(0)
        return grid.expand(b, -1, -1, -1)

    def forward(self, fs_rgb, fs_ir):
        outs = []
        for rgb, ir, off_net, proj in zip(fs_rgb, fs_ir, self.offsets, self.projs):
            b, _, h, w = rgb.shape
            flow = torch.tanh(off_net(torch.cat((rgb, ir), 1))) * self.max_shift
            grid = self._base_grid(b, h, w, rgb.device, rgb.dtype) + flow
            aligned = F.grid_sample(ir, grid.permute(0, 2, 3, 1), mode="bilinear", padding_mode="border", align_corners=False)
            delta = proj(torch.cat((rgb, aligned), 1))
            outs.append(rgb + delta)
        return outs


class OAFAWrapper(nn.Module):
    def __init__(self, rgb_model, ir_model, fusion):
        super().__init__()
        self.rgb = rgb_model
        self.ir = ir_model
        self.fusion = fusion

    @property
    def head(self):
        return self.rgb.model[-1]

    def forward(self, rgb, ir):
        return self.head(self.fusion(features(self.rgb, rgb), features(self.ir, ir)))


def freeze_backbones(wrapper, freeze=True):
    for m in (wrapper.rgb, wrapper.ir):
        for p in m.model[:-1].parameters():
            p.requires_grad = not freeze
    for p in wrapper.head.parameters():
        p.requires_grad = True
    for p in wrapper.fusion.parameters():
        p.requires_grad = True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="/home/wcwz/uav-train/oafa_uavcb_exp_20261227/dataset_960x544")
    ap.add_argument("--out", default="/home/wcwz/uav-train/oafa_uavcb_exp_20261227/runs/oafa_uavcb_e15")
    ap.add_argument("--rgb-weights", default="/home/wcwz/uav-train/uav-alert-system/ml/weights/rgb_yolo11s_960.pt")
    ap.add_argument("--ir-weights", default="/home/wcwz/uav-train/uav-alert-system/ml/weights/ir_yolo11s_640.pt")
    ap.add_argument("--epochs", type=int, default=15)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--device", default="cuda:0")
    ap.add_argument("--max-batches", type=int, default=0)
    ap.add_argument("--save-every", type=int, default=1)
    ap.add_argument("--freeze-head", action="store_true", help="只训练 fusion，保留 UAV-CB RGB 检测头")
    args = ap.parse_args()

    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    torch.cuda.manual_seed_all(args.seed)
    cv2.setNumThreads(2)

    data = Path(args.data)
    outdir = Path(args.out)
    outdir.mkdir(parents=True, exist_ok=True)
    (outdir / "train_args.json").write_text(json.dumps(vars(args), indent=2), encoding="utf-8")

    rgb_model = YOLO(args.rgb_weights).model.to(args.device)
    ir_model = YOLO(args.ir_weights).model.to(args.device)
    rgb_model.args = type("A", (), {"box": 7.5, "cls": 0.5, "dfl": 1.5})()
    channels = tuple(rgb_model.model[-1].cv2[i][0].conv.in_channels for i in range(rgb_model.model[-1].nl))
    print("channels", channels, flush=True)
    wrapper = OAFAWrapper(rgb_model, ir_model, OAFALiteFusion(channels)).to(args.device)
    freeze_backbones(wrapper, freeze=True)
    if args.freeze_head:
        for p in wrapper.head.parameters():
            p.requires_grad = False
    criterion = v8DetectionLoss(rgb_model)
    head = wrapper.head

    train_ds = UAVCBPairs(data, "train", flip=True)
    loader = DataLoader(train_ds, batch_size=args.batch, shuffle=True, num_workers=args.workers,
                        collate_fn=collate, pin_memory=True, drop_last=True)
    print("train", len(train_ds), "batches", len(loader), "img_size", (960, 544), flush=True)
    params = [p for p in list(wrapper.fusion.parameters()) + list(head.parameters()) if p.requires_grad]
    print("trainable params", sum(p.numel() for p in params), flush=True)
    opt = torch.optim.AdamW(params, lr=args.lr, weight_decay=1e-4)
    scaler = torch.amp.GradScaler("cuda")
    t0 = time.time()
    for ep in range(1, args.epochs + 1):
        wrapper.fusion.train()
        if args.freeze_head:
            head.eval()
        else:
            head.train()
        wrapper.rgb.model[:-1].eval()
        wrapper.ir.model[:-1].eval()
        ep_t = time.time()
        losses = []
        for bi, batch in enumerate(loader):
            rgb = batch["img_rgb"].to(args.device, non_blocking=True)
            ir = batch["img_ir"].to(args.device, non_blocking=True)
            target = {k: batch[k].to(args.device, non_blocking=True) for k in ("cls", "bboxes", "batch_idx")}
            opt.zero_grad(set_to_none=True)
            with torch.amp.autocast("cuda", dtype=torch.float16):
                preds = wrapper.forward(rgb, ir)
                loss, _ = criterion(preds, target)
                loss = loss.sum()
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            torch.nn.utils.clip_grad_norm_(params, 1.0)
            scaler.step(opt)
            scaler.update()
            losses.append(float(loss.detach()))
            if bi % 20 == 0:
                print(f"ep{ep} {bi}/{len(loader)} loss={np.mean(losses[-20:]):.3f} {(time.time()-ep_t)/max(1,bi+1):.2f}s/it", flush=True)
            if args.max_batches and bi + 1 >= args.max_batches:
                break
        print(f"EPOCH {ep} done loss={np.mean(losses):.4f} time={(time.time()-ep_t)/60:.1f}min total={(time.time()-t0)/60:.1f}min", flush=True)
        if ep % args.save_every == 0 or ep == args.epochs:
            ckpt = {"state_dict": wrapper.state_dict(), "epoch": ep, "args": vars(args), "channels": channels,
                    "img_size": [960, 544], "init_rgb": args.rgb_weights, "init_ir": args.ir_weights}
            torch.save(ckpt, outdir / "last.pt")
            torch.save(ckpt, outdir / f"ep{ep}.pt")
            print("saved", outdir / f"ep{ep}.pt", flush=True)
    print("DONE", time.time() - t0, flush=True)


if __name__ == "__main__":
    main()
