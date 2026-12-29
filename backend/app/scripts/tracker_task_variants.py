"""任务 205 连续视频上的 tracker 选项 3 / 选项 4 回放。

读取任务已有 detections（不重新跑模型），用同一个 region 判定侵入帧，
比较 baseline / 运动算法 / ghost 去重 / 阈值组合。

运行（容器内，API 需在 8000 端口）：
    docker compose exec -T api python -m app.scripts.tracker_task_variants \
      --task-id 205 --api-base http://127.0.0.1:8000 \
      --out /data/uploads/bench/exp_tracker_task_variants_2026-12-27.json
"""

from __future__ import annotations

import argparse
import json
import urllib.request
from collections import defaultdict
from pathlib import Path
import sys

PROJECT_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(PROJECT_ROOT))
sys.path.insert(0, str(PROJECT_ROOT / "backend"))

from app.services.detector import Box as AppBox  # noqa: E402
from app.services.intrusion import region_contains  # noqa: E402
from app.services.tracker import SimpleTracker, collapse_ghost_boxes  # noqa: E402

TRACK_BASE = dict(
    confirm_hits=3, max_misses=3, gate_min=0.02, min_motion=0.08,
    high_score_confirm=0.65, tentative_score_scale=0.5,
    static_score_scale=0.3, max_history=30,
)

VARIANTS = [
    {"name": "baseline(net,0.08)", "motion_mode": "net", "min_motion": 0.08, "dedup": False},
    {"name": "3-path(0.08)", "motion_mode": "path", "min_motion": 0.08, "dedup": False},
    {"name": "3-recent5(0.08)", "motion_mode": "recent", "recent_k": 5, "min_motion": 0.08, "dedup": False},
    {"name": "3-recent3(0.08)", "motion_mode": "recent", "recent_k": 3, "min_motion": 0.08, "dedup": False},
    {"name": "3-max(0.08)", "motion_mode": "max", "recent_k": 5, "min_motion": 0.08, "dedup": False},
    {"name": "4-dedup(net,0.08)", "motion_mode": "net", "min_motion": 0.08, "dedup": True},
    {"name": "3-path+4-dedup(0.08)", "motion_mode": "path", "min_motion": 0.08, "dedup": True},
    {"name": "3-max+4-dedup(0.08)", "motion_mode": "max", "recent_k": 5, "min_motion": 0.08, "dedup": True},
    {"name": "3-path(0.05)", "motion_mode": "path", "min_motion": 0.05, "dedup": False},
    {"name": "3-recent5(0.05)", "motion_mode": "recent", "recent_k": 5, "min_motion": 0.05, "dedup": False},
    {"name": "3-path+4-dedup(0.05)", "motion_mode": "path", "min_motion": 0.05, "dedup": True},
    {"name": "3-recent5+4-dedup(0.05)", "motion_mode": "recent", "recent_k": 5, "min_motion": 0.05, "dedup": True},
    {"name": "3-max(0.06)", "motion_mode": "max", "recent_k": 5, "min_motion": 0.06, "dedup": False},
    {"name": "3-max+4-dedup(0.06)", "motion_mode": "max", "recent_k": 5, "min_motion": 0.06, "dedup": True},
    {"name": "3-max+4-dedup(0.07)", "motion_mode": "max", "recent_k": 5, "min_motion": 0.07, "dedup": True},
]


def _api(base: str, path: str, token: str | None = None, data: dict | None = None):
    req = urllib.request.Request(
        base.rstrip("/") + path,
        data=json.dumps(data).encode() if data is not None else None,
        headers={"Content-Type": "application/json", **({"Authorization": "Bearer " + token} if token else {})},
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode())


def evaluate(api_base: str, task_id: int) -> dict:
    login = _api(api_base, "/api/auth/login", data={"username": "admin", "password": "Admin@12345"})
    tok = login["access_token"]
    task = _api(api_base, f"/api/detect-tasks/{task_id}", tok)
    dets = _api(api_base, f"/api/detect-tasks/{task_id}/detections", tok)
    regions = _api(api_base, f"/api/regions?media_id={task['media_id']}", tok)
    by_frame = defaultdict(list)
    for d in dets:
        by_frame[int(d["frame_index"])].append(d)
    results = []
    for v in VARIANTS:
        kw = dict(TRACK_BASE)
        kw["motion_mode"] = v.get("motion_mode", "net")
        kw["recent_k"] = int(v.get("recent_k", 5))
        kw["min_motion"] = float(v.get("min_motion", 0.08))
        tr = SimpleTracker(**kw)
        alert_frames = []
        state_at = {}
        ghost_removed = 0
        confirmed_total = 0
        for fid in sorted(by_frame):
            rows = by_frame[fid]
            boxes = [AppBox(x1=d["x1"], y1=d["y1"], x2=d["x2"], y2=d["y2"],
                            score=d["score"], class_name=d.get("class_name", "drone"),
                            source_modality=d.get("ref_modality", "rgb"))
                     for d in rows]
            before = len(boxes)
            if v.get("dedup"):
                boxes = collapse_ghost_boxes(boxes)
            ghost_removed += before - len(boxes)
            out = tr.update(boxes, int(rows[0].get("frame_ts_ms") or 0), fid)
            confirmed = [b for b in out if b.alert_allowed]
            confirmed_total += len(confirmed)
            hit = False
            for b in confirmed:
                cx, cy = b.center
                if any(region_contains(r.get("points") or [], cx, cy) for r in regions):
                    hit = True
                    break
            if hit:
                alert_frames.append(fid)
            if fid in (56, 57, 58, 59, 60):
                state_at[str(fid)] = [
                    {"track_id": b.track_id, "state": b.track_state,
                     "score": round(b.score, 4), "alert_allowed": bool(b.alert_allowed)}
                    for b in out
                ]
        results.append({
            "variant": v["name"],
            "alert_frame_count": len(alert_frames),
            "alert_frames": alert_frames,
            "confirmed_total": confirmed_total,
            "tracks_created": tr._next_id - 1,
            "ghost_removed": ghost_removed,
            "state_at_56_60": state_at,
        })
    return {"task_id": task_id, "media_id": task["media_id"], "frames": len(by_frame), "variants": results}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--task-id", type=int, default=205)
    ap.add_argument("--api-base", default="http://127.0.0.1:8000")
    ap.add_argument("--out", default="/data/uploads/bench/exp_tracker_task_variants_2026-12-27.json")
    args = ap.parse_args()
    result = {"experiment": "tracker motion (option 3) + ghost dedup (option 4), task replay",
              "date": "2026-12-27", "task": evaluate(args.api_base, args.task_id)}
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    for v in result["task"]["variants"]:
        fs = v["alert_frames"]
        print(f"{v['variant']}: alerts={v['alert_frame_count']} 56/58/59={[x in fs for x in (56,58,59)]} tracks={v['tracks_created']} ghosts={v['ghost_removed']}", flush=True)
    print(f"[out] {out}", flush=True)


if __name__ == "__main__":
    main()
