"""OAFA-lite 特征级融合推理适配层（仅当 FUSION_ENGINE=feature 时懒加载）。"""

from __future__ import annotations

from pathlib import Path

from app.core.config import settings
from app.services.detector import Box

_feature_detector = None


class FeatureFusionDetector:
    """把 ml.oafa_lite 的检测结果转成后端统一 Box（带 source_modality 等字段）。"""

    name = "oafa_lite"

    def __init__(self, det) -> None:
        self._det = det
        self.epoch = getattr(det, "epoch", None)

    def detect(self, rgb_bgr, ir_bgr, conf: float = 0.01, iou: float = 0.45) -> list[Box]:
        raw = self._det.detect(rgb_bgr, ir_bgr, conf=conf, iou=iou)
        return [
            Box(
                x1=b.x1, y1=b.y1, x2=b.x2, y2=b.y2,
                score=b.score, class_name=b.class_name,
                source_modality="fusion",
            )
            for b in raw
        ]


def feature_weights_status() -> dict:
    ckpt = Path(settings.feature_ckpt)
    rgb = Path(settings.feature_rgb_weights)
    ir = Path(settings.feature_ir_weights)
    return {
        "ckpt": str(ckpt), "ckpt_present": ckpt.is_file(),
        "rgb": str(rgb), "rgb_present": rgb.is_file(),
        "ir": str(ir), "ir_present": ir.is_file(),
        "available": ckpt.is_file() and rgb.is_file() and ir.is_file(),
    }


def get_feature_detector():
    global _feature_detector
    if _feature_detector is None:
        status = feature_weights_status()
        if not status["available"]:
            missing = [k for k in ("ckpt", "rgb", "ir") if not status[f"{k}_present"]]
            raise RuntimeError(f"OAFA-lite 权重未就绪: {', '.join(missing)}")
        from ml.oafa_lite import OAFALiteDetector

        _feature_detector = FeatureFusionDetector(OAFALiteDetector(
            rgb_weights=settings.feature_rgb_weights,
            ir_weights=settings.feature_ir_weights,
            ckpt_path=settings.feature_ckpt,
            imgsz=settings.feature_imgsz,
            device=settings.detect_device or "0",
            half=bool(settings.detect_half),
        ))
    return _feature_detector


def reset_feature_detector() -> None:
    global _feature_detector
    _feature_detector = None
