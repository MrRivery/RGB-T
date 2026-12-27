"""Prepare UAV-CB RGB/IR pairs for OAFA-lite training/eval on the server.

Reads raw /mnt/sda/wcwz/UAV-CB with the existing uavcb_exp_split lists;
writes resized 960x544 JPEG pairs + YOLO labels into our own experiment dir.
Does not modify the source dataset or split files.
"""
from __future__ import annotations

import json
import shutil
import time
from pathlib import Path

import cv2

ROOT = Path("/mnt/sda/wcwz/UAV-CB")
SPLIT = Path("/home/wcwz/uav-train/uavcb_exp_split")
OUT = Path("/home/wcwz/uav-train/oafa_uavcb_exp_20261227/dataset_960x544")
W, H = 960, 544


def find_raw(split: str, visible_name: str):
    matches = list(ROOT.glob(f"*/visible/{visible_name}"))
    if not matches:
        raise FileNotFoundError(visible_name)
    rgb = matches[0]
    thermal_name = visible_name.replace("visible_", "thermal_")
    ir = rgb.parent.parent / "thermal" / thermal_name
    if not ir.is_file():
        raise FileNotFoundError(str(ir))
    return rgb, ir


def label_from_json(json_path: Path) -> list[str]:
    data = json.loads(json_path.read_text(encoding="utf-8"))
    w = float(data.get("imageWidth") or 1920)
    h = float(data.get("imageHeight") or 1080)
    rows = []
    for sh in data.get("shapes", []) or []:
        pts = sh.get("points") or []
        if len(pts) < 2:
            continue
        xs = [float(p[0]) / w for p in pts]
        ys = [float(p[1]) / h for p in pts]
        x1, x2 = min(xs), max(xs)
        y1, y2 = min(ys), max(ys)
        cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
        bw, bh = x2 - x1, y2 - y1
        if bw > 0 and bh > 0:
            rows.append(f"0 {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}")
    return rows


def main() -> None:
    cv2.setNumThreads(2)
    t0 = time.time()
    total = 0
    for split in ("train", "val", "test"):
        names = [x.strip() for x in (SPLIT / f"{split}.txt").read_text().splitlines() if x.strip()]
        for sub in ("rgb", "ir", "labels"):
            (OUT / split / sub).mkdir(parents=True, exist_ok=True)
        for i, name in enumerate(names):
            rgb, ir = find_raw(split, name)
            thermal_name = name.replace("visible_", "thermal_")
            out_rgb = OUT / split / "rgb" / name
            out_ir = OUT / split / "ir" / thermal_name
            if not out_rgb.is_file() or not out_ir.is_file():
                a = cv2.imread(str(rgb), cv2.IMREAD_COLOR)
                b = cv2.imread(str(ir), cv2.IMREAD_COLOR)
                if a is None or b is None:
                    raise RuntimeError(f"read failed: {rgb} / {ir}")
                cv2.imwrite(str(out_rgb), cv2.resize(a, (W, H), interpolation=cv2.INTER_LINEAR), [cv2.IMWRITE_JPEG_QUALITY, 95])
                cv2.imwrite(str(out_ir), cv2.resize(b, (W, H), interpolation=cv2.INTER_LINEAR), [cv2.IMWRITE_JPEG_QUALITY, 95])
            rows = label_from_json(rgb.with_suffix(".json"))
            (OUT / split / "labels" / f"{rgb.stem}.txt").write_text("\n".join(rows) + ("\n" if rows else ""), encoding="utf-8")
            total += 1
            if (i + 1) % 200 == 0:
                print(f"[{split}] {i+1}/{len(names)} total={total} elapsed={time.time()-t0:.1f}s", flush=True)
        print(f"[{split}] done {len(names)}", flush=True)
    # keep a copy of the exact split lists used
    for f in SPLIT.glob("*.txt"):
        shutil.copy2(f, OUT.parent / f.name)
    (OUT.parent / "prepare_summary.json").write_text(
        json.dumps({"source": str(ROOT), "split": str(SPLIT), "out": str(OUT), "size": [W, H], "pairs": total,
                    "elapsed_s": round(time.time() - t0, 1)}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"done total={total} elapsed={time.time()-t0:.1f}s -> {OUT}", flush=True)


if __name__ == "__main__":
    main()
