"""高级设置注册表 / 校验 / 持久化单测（不碰 DB/HTTP）。"""

import tempfile
import unittest
from pathlib import Path

from app.core.config import settings
from app.core.errors import ApiError
from app.services import advanced_settings as adv


class AdvancedSettingsTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self._old_file = adv.SETTINGS_FILE
        adv.SETTINGS_FILE = Path(self._tmp.name) / "settings" / "advanced.json"
        self._saved = {k: getattr(settings, k) for k in adv.DEFAULTS}

    def tearDown(self):
        for k, v in self._saved.items():
            setattr(settings, k, v)
        adv.SETTINGS_FILE = self._old_file
        self._tmp.cleanup()

    def test_payload_exposes_result_engine_and_feature_availability(self):
        p = adv.get_advanced_payload(running_tasks=2)
        self.assertEqual(p["engine"]["current"], "result")
        self.assertEqual(p["engine"]["default"], "result")
        result = next(o for o in p["engine"]["options"] if o["id"] == "result")
        feature = next(o for o in p["engine"]["options"] if o["id"] == "feature")
        self.assertTrue(result["available"])
        info = p["engine"]["feature_level"]
        self.assertEqual(feature["available"], info["available"])
        if info["available"]:
            self.assertEqual(info["status"], "available")
            self.assertIn("OAFA-lite", info["reason"])
        else:
            self.assertEqual(info["status"], "not_integrated")
        self.assertEqual(p["meta"]["running_tasks"], 2)
        self.assertEqual([g["id"] for g in p["groups"]], ["fusion", "selector", "tracker", "alerts", "detection"])
        self.assertEqual(sum(len(g["fields"]) for g in p["groups"]), 36)
        self.assertTrue(all("default" in f and "value" in f for g in p["groups"] for f in g["fields"]))
        self.assertIn("OAFA-lite" if info["available"] else "未接入", p["meta"]["readonly"][-1]["value"])

    def test_can_select_feature_engine_when_available(self):
        if not adv._feature_level_info()["available"]:
            self.skipTest("OAFA-lite weights not present")
        adv.update_advanced_settings({"fusion_engine": "feature"}, updated_by="admin")
        self.assertEqual(settings.fusion_engine, "feature")
        p = adv.get_advanced_payload()
        self.assertEqual(p["engine"]["current"], "feature")
        current = [o["id"] for o in p["engine"]["options"] if o["badge"] == "当前启用"]
        self.assertEqual(current, ["feature"])
        # 之后可以切回结果级，两个引擎位都保留。
        adv.update_advanced_settings({"fusion_engine": "result"}, updated_by="admin")
        self.assertEqual(settings.fusion_engine, "result")

    def test_update_persists_and_load_restores(self):
        adv.update_advanced_settings(
            {"track_min_motion": 0.07, "track_motion_mode": "path", "alert_merge_window_s": 4.0, "track_dedup_ghosts": False},
            updated_by="admin",
        )
        self.assertEqual(settings.track_min_motion, 0.07)
        self.assertEqual(settings.track_motion_mode, "path")
        self.assertEqual(settings.alert_merge_window_s, 4.0)
        self.assertFalse(settings.track_dedup_ghosts)
        self.assertTrue(adv.SETTINGS_FILE.is_file())

        # 模拟进程重启：先恢复旧值，再从文件加载。
        for k, v in self._saved.items():
            setattr(settings, k, v)
        n = adv.load_saved_settings()
        self.assertEqual(n, len(adv.DEFAULTS))
        self.assertEqual(settings.track_min_motion, 0.07)
        self.assertEqual(settings.track_motion_mode, "path")
        self.assertEqual(settings.alert_merge_window_s, 4.0)
        self.assertFalse(settings.track_dedup_ghosts)

        p = adv.get_advanced_payload()
        self.assertIsNotNone(p["meta"]["updated_at"])
        tracker = next(g for g in p["groups"] if g["id"] == "tracker")
        field = next(f for f in tracker["fields"] if f["key"] == "track_min_motion")
        self.assertEqual(field["value"], 0.07)

    def test_validation_rejects_bad_values_without_side_effects(self):
        cases = [
            {"track_min_motion": 2.0},
            {"track_confirm_hits": 2.5},
            {"track_motion_mode": "nope"},
            {"no_such_field": 1},
            {"selector_conf_threshold": 0.8, "selector_conf_high": 0.6},
            {"fusion_candidate_confidence": 0.3, "default_confidence": 0.25},
            {"tracking_enabled": "yes"},
        ]
        for values in cases:
            with self.subTest(values=values):
                with self.assertRaises(ApiError) as ctx:
                    adv.update_advanced_settings(values)
                self.assertEqual(ctx.exception.code, "INVALID_SETTINGS")
                self.assertEqual(ctx.exception.status_code, 422)
                self.assertFalse(adv.SETTINGS_FILE.exists())
        self.assertEqual(settings.track_min_motion, self._saved["track_min_motion"])

    def test_load_missing_file_is_noop(self):
        self.assertEqual(adv.load_saved_settings(), 0)
        self.assertEqual(settings.track_min_motion, self._saved["track_min_motion"])


if __name__ == "__main__":
    unittest.main()
