"""连续验证视频上的 tracker 选项 3 / 选项 4 稳定性审计（无逐帧 GT）。

视频：AVID 域连续视频（本地可用的验证视频片段）。
输出：raw 有框帧、confirmed 覆盖帧、static 帧、轨迹数、最长轨迹、ghost 去重数。
注意：没有视频 GT 标签，这里只看“目标是否被确认/覆盖、轨迹是否碎片化”，
不能计算 mAP/recall；FPR 需要带 bird/背景的负样本，本地没有。

运行：
    docker compose exec -T api python -m app.scripts.tracker_video_audit \
      --video media129=/data/uploads/media/69bb0f202182478dbfab41fa3eb18623.mp4 \
      --video clip_rgb=/data/uploads/bench/clip_rgb.mp4 \
      --out /data/uploads/bench/exp_tracker_video_audit_2026-12-27.json
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import cv2

PROJECT_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(PROJECT_ROOT))
sys.path.insert(0, str(PROJECT_ROOT / "backend"))

from app.services.detector import Box as AppBox  # noqa: E402
from app.services.tracker import SimpleTracker, collapse_ghost_boxes  # noqa: E402
from ml.infer import UAVDetector  # noqa: E402

TRACK_BASE = dict(
    confirm_hits=3, max_misses=3, gate_min=0.02, min_motion=0.08,
    high_score_confirm=0.65, tentative_score_scale=0.5,
    static_score_scale=0.3, max_history=30,
)
VARIANTS = [
    {"name": "baseline(net,0.08)", "motion_mode": "net", "min_motion": 0.08, "dedup": False},
    {"name": "3-path(0.08)", "motion_mode": "path", "min_motion": 0.08, "dedup": False},
    {"name": "3-recent5(0.08)", "motion_mode": "recent", "recent_k": 5, "min_motion": 0.08, "dedup": False},
    {"name": "3-max(0.08)", "motion_mode": "max", "recent_k": 5, "min_motion": 0.08, "dedup": False},
    {"name": "4-dedup(net,0.08)", "motion_mode": "net", "min_motion": 0.08, "dedup": True},
    {"name": "3-path+4-dedup(0.08)", "motion_mode": "path", "min_motion": 0.08, "dedup": True},
    {"name": "3-recent5+4-dedup(0.08)", "motion_mode": "recent", "recent_k": 5, "min_motion": 0.08, "dedup": True},
    {"name": "3-max+4-dedup(0.08)", "motion_mode": "max", "recent_k": 5, "min_motion": 0.08, "dedup": True},
    {"name": "3-max(0.06)", "motion_mode": "max", "recent_k": 5, "min_motion": 0.06, "dedup": False},
    {"name": "3-max+4-dedup(0.06)", "motion_mode": "max", "recent_k": 5, "min_motion": 0.06, "dedup": True},
    {"name": "3-max+4-dedup(0.07)", "motion_mode": "max", "recent_k": 5, "min_motion": 0.07, "dedup": True},
    {"name": "3-path(0.05)", "motion_mode": "path", "min_motion": 0.05, "dedup": False},
    {"name": "3-recent5(0.05)", "motion_mode": "recent", "recent_k": 5, "min_motion": 0.05, "dedup": False},
    {"name": "3-path+4-dedup(0.05)", "motion_mode": "path", "min_motion": 0.05, "dedup": True},
    {"name": "3-recent5+4-dedup(0.05)", "motion_mode": "recent", "recent_k": 5, "min_motion": 0.05, "dedup": True},
]


def _audit(raw_frames: list[dict], variant: dict) -> dict:
    kw = dict(TRACK_BASE)
    kw["motion_mode"] = variant["motion_mode"]
    kw["recent_k"] = int(variant.get("recent_k", 5))
    kw["min_motion"] = float(variant["min_motion"])
    tr = SimpleTracker(**kw)
    raw_boxes = raw_frames_present = confirmed_frames = static_frames = ghost_removed = 0
    track_len = {}
    for row in raw_frames:
        boxes = [
            AppBox(x1=b["x1"], y1=b["y1"], x2=b["x2"], y2=b["y2"],
                   score=b["score"], class_name=b.get("class_name", "drone"),
                   source_modality="rgb")
            for b in row["boxes"]
        ]
        before = len(boxes)
        if variant.get("dedup"):
            boxes = collapse_ghost_boxes(boxes)
        ghost_removed += before - len(boxes)
        out = tr.update(boxes, int(row["ts_ms"]), int(row["frame_id"]))
        raw_boxes += len(boxes)
        raw_frames_present += int(bool(boxes))
        confirmed_frames += int(any(b.alert_allowed for b in out))
        static_frames += int(any(b.track_state == "static" for b in out))
        for b in out:
            track_len[b.track_id] = track_len.get(b.track_id, 0) + 1
    lengths = list(track_len.values())
    n = len(raw_frames)
    return {
        "frames": n,
        "raw_boxes": raw_boxes,
        "raw_frames": raw_frames_present,
        "confirmed_frames": confirmed_frames,
        "confirmed_coverage_of_raw_frames": round(confirmed_frames / raw_frames_present, 4) if raw_frames_present else None,
        "static_frames": static_frames,
        "tracks_created": tr._next_id - 1,
        "tracks_output_with_>=3_frames": sum(1 for x in lengths if x >= 3),
        "longest_track_output_frames": max(lengths) if lengths else 0,
        "mean_track_output_frames": round(sum(lengths) / len(lengths), 2) if lengths else 0,
        "ghost_removed": ghost_removed,
        "active_tracks_end": len(tr.tracks),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--video", action="append", default=[], help="label=/path/to/video.mp4")
    ap.add_argument("--weights", default="/app/ml/weights/rgb_yolo11s_960.pt")
    ap.add_argument("--imgsz", type=int, default=960)
    ap.add_argument("--conf", type=float, default=0.25)
    ap.add_argument("--device", default="0")
    ap.add_argument("--no-half", action="store_true")
    ap.add_argument("--out", default="/data/uploads/bench/exp_tracker_video_audit_2026-12-27.json")
    args = ap.parse_args()
    if not args.video:
        ap.error("--video label=path required")

    det = UAVDetector(args.weights, imgsz=args.imgsz, conf=args.conf, iou=0.45,
                      device=args.device, half=not args.no_half, warmup=True)
    result = {"experiment": "tracker motion / dedup audit on continuous videos",
              "date": "2026-12-27", "weights": args.weights, "imgsz": args.imgsz,
              "conf": args.conf, "videos": {}}
    for spec in args.video:
        label, path = spec.split("=", 1)
        t0 = time.perf_counter()
        cap = cv2.VideoCapture(path)
        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        rows = []
        idx = 0
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            raw = det.detect(frame)
            rows.append({
                "frame_id": idx,
                "ts_ms": round(idx / fps * 1000),
                "boxes": [
                    {"x1": round(b.x1, 6), "y1": round(b.y1, 6), "x2": round(b.x2, 6),
                     "y2": round(b.y2, 6), "score": round(b.score, 5), "class_name": b.class_name}
                    for b in raw
                ],
            })
            idx += 1
            if idx % 50 == 0:
                print(f"[detect] {label} {idx} frames elapsed={time.perf_counter()-t0:.1f}s", flush=True)
        cap.release()
        print(f"[detect] {label} total={idx} frames, {time.perf_counter()-t0:.1f}s", flush=True)
        variants = []
        for v in VARIANTS:
            m = _audit(rows, v)
            variants.append({"name": v["name"], **m})
            print(f"[audit] {label} {v['name']}: conf_cov={m['confirmed_coverage_of_raw_frames']} static_frames={m['static_frames']} tracks={m['tracks_created']} longest={m['longest_track_output_frames']} ghosts={m['ghost_removed']}", flush=True)
        result["videos"][label] = {"path": path, "fps": fps, "frames": len(rows), "variants": variants}
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[out] {out}", flush=True)


if __name__ == "__main__":
    main()
