"""traker 状态机的纯单元测试（不碰 DB/模型）。

运行：
    docker compose exec -T api python -m unittest discover -s tests -p "test_tracker.py" -v
"""

import unittest

from app.services.detector import Box
from app.services.tracker import SimpleTracker, collapse_ghost_boxes


def box(cx, cy, w=0.03, h=0.03, score=0.6, source="ir"):
    return Box(
        x1=cx - w / 2,
        y1=cy - h / 2,
        x2=cx + w / 2,
        y2=cy + h / 2,
        score=score,
        class_name="drone",
        source_modality=source,
    )


class TrackerTest(unittest.TestCase):
    def make(self, **kwargs):
        defaults = dict(
            confirm_hits=2,
            max_misses=3,
            gate_min=0.02,
            min_motion=0.003,
            high_score_confirm=0.65,
            tentative_score_scale=0.5,
            static_score_scale=0.3,
        )
        defaults.update(kwargs)
        return SimpleTracker(**defaults)

    def test_single_frame_hotspot_is_tentative_and_not_alertable(self):
        t = self.make()
        out = t.update([box(0.283, 0.608, score=0.389)], 0, 0)
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0].track_state, "tentative")
        self.assertFalse(out[0].alert_allowed)
        self.assertEqual(out[0].track_id, 1)
        self.assertAlmostEqual(out[0].track_score, 0.1945)

    def test_static_hotspot_never_becomes_alertable(self):
        t = self.make()
        outs = []
        for ts in (0, 200, 400, 600):
            outs = t.update([box(0.283, 0.608, score=0.389)], ts, ts // 200)
        self.assertEqual(len(outs), 1)
        self.assertEqual(outs[0].track_state, "static")
        self.assertFalse(outs[0].alert_allowed)

    def test_moving_drone_becomes_confirmed(self):
        t = self.make()
        outs = []
        for i, ts in enumerate((0, 200, 400)):
            outs = t.update([box(0.20 + 0.04 * i, 0.40, score=0.55)], ts, i)
        self.assertEqual(len(outs), 1)
        self.assertEqual(outs[0].track_state, "confirmed")
        self.assertTrue(outs[0].alert_allowed)
        self.assertEqual(outs[0].track_id, 1)

    def test_high_score_single_frame_still_tentative(self):
        t = self.make()
        out = t.update([box(0.5, 0.5, score=0.95)], 0, 0)
        self.assertEqual(out[0].track_state, "tentative")
        self.assertFalse(out[0].alert_allowed)

    def test_far_box_does_not_match_old_track(self):
        t = self.make()
        t.update([box(0.20, 0.20, score=0.5)], 0, 0)
        out = t.update([box(0.80, 0.80, score=0.5)], 200, 1)
        # 旧轨迹没有匹配上，只保留在内部作为 coast，不输出；
        # 新检测创建新轨迹，因此本帧只输出一个 tentative。
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0].track_id, 2)
        self.assertEqual(out[0].track_state, "tentative")

    def test_track_is_removed_after_misses(self):
        t = self.make(max_misses=2)
        t.update([box(0.20, 0.20)], 0, 0)
        for i in range(1, 4):
            out = t.update([], i * 200, i)
        self.assertEqual(out, [])
        self.assertEqual(t.tracks, [])

    def test_source_modality_survives_export(self):
        t = self.make()
        out = t.update([box(0.3, 0.3, source="ir")], 0, 0)
        self.assertEqual(out[0].source_modality, "ir")

    def test_path_motion_detects_turning_target(self):
        # 来回摆动：首尾净位移=0，但路径速度不为 0。
        boxes = [box(0.20, 0.40, w=0.05, h=0.05), box(0.23, 0.40, w=0.05, h=0.05), box(0.20, 0.40, w=0.05, h=0.05)]
        net = self.make(min_motion=0.08, high_score_confirm=0.99, motion_mode="net")
        for i, b in enumerate(boxes):
            out = net.update([b], i * 200, i)
        self.assertEqual(out[0].track_state, "static")

        path = self.make(min_motion=0.08, high_score_confirm=0.99, motion_mode="path")
        for i, b in enumerate(boxes):
            out = path.update([b], i * 200, i)
        self.assertEqual(out[0].track_state, "confirmed")

    def test_recent_motion_detects_late_movement(self):
        # 长时间停在原地，最近才移动：30 帧净位移仍低，但最近的 speed 足够。
        static_pts = [box(0.20, 0.40, score=0.5) for _ in range(10)]
        moving_pts = [box(0.22, 0.40, score=0.5), box(0.24, 0.40, score=0.5)]
        frames = static_pts + moving_pts
        recent = self.make(min_motion=0.08, high_score_confirm=0.99, motion_mode="recent", recent_k=3)
        for i, b in enumerate(frames):
            out = recent.update([b], i * 200, i)
        self.assertEqual(out[0].track_state, "confirmed")

    def test_ghost_box_dedup_keeps_highest_score(self):
        boxes = [
            box(0.50, 0.50, score=0.56, source="rgb"),
            box(0.501, 0.501, score=0.42, source="ir"),
            box(0.80, 0.20, score=0.45, source="rgb"),
        ]
        kept = collapse_ghost_boxes(boxes)
        self.assertEqual(len(kept), 2)
        self.assertEqual(kept[0].score, 0.56)
        self.assertEqual(kept[1].score, 0.45)

    def test_ghost_box_dedup_keeps_different_size(self):
        big = box(0.50, 0.50, w=0.10, h=0.10, score=0.60)
        tiny = box(0.50, 0.50, w=0.02, h=0.02, score=0.50)
        self.assertEqual(len(collapse_ghost_boxes([big, tiny])), 2)


if __name__ == "__main__":
    unittest.main()
