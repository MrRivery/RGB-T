"""OAFA-lite：双流 YOLO11s + 偏移引导特征对齐/残差融合（推理适配器）。

模型定义来自服务器 `uav-train/oafa_exp/oafa_lite_train.py`（2026-12-24 的
OAFA-lite 原型，非官方 OAFA）。本文件只保留推理所需部分，供后端
`app.services.feature_detector` 调用。

输入：同一时刻的 BGR 可见光 + 热红外帧（内部 resize 到 320×256 并 RGB/255）。
输出：归一化 [0,1] 检测框，类别为 drone。
权重：
  - 特征级融合 checkpoint：ml/weights/oafa_lite_ep1.pt（服务器 holdout ep1）
  - 两路预训练 backbone/检测头初始权重：AVID RGB/IR YOLO11s 320
"""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from ultralytics import YOLO
from ultralytics.utils.nms import non_max_suppression

from ml.infer import Box

FEATURE_LAYERS = (16, 19, 22)


class OAFALiteFusion(nn.Module):
    """Per-scale offset-guided warping + residual fusion."""

    def __init__(self, channels=(128, 256, 512), max_shift=0.35):
        super().__init__()
        self.max_shift = max_shift
        self.offsets = nn.ModuleList()
        self.projs = nn.ModuleList()
        for c in channels:
            self.offsets.append(
                nn.Sequential(
                    nn.Conv2d(2 * c, max(16, c // 4), 3, padding=1),
                    nn.SiLU(inplace=True),
                    nn.Conv2d(max(16, c // 4), 2, 3, padding=1),
                )
            )
            self.projs.append(
                nn.Sequential(
                    nn.Conv2d(2 * c, c, 1),
                    nn.SiLU(inplace=True),
                    nn.Conv2d(c, c, 3, padding=1),
                )
            )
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
            aligned = F.grid_sample(
                ir, grid.permute(0, 2, 3, 1),
                mode="bilinear", padding_mode="border", align_corners=False,
            )
            delta = proj(torch.cat((rgb, aligned), 1))
            outs.append(rgb + delta)
        return outs


def features(model: nn.Module, x: torch.Tensor) -> list[torch.Tensor]:
    """Run YOLO11s layers 0..22 and return P3/P4/P5 maps."""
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
        fs_rgb = features(self.rgb, rgb)
        fs_ir = features(self.ir, ir)
        fused = self.fusion(fs_rgb, fs_ir)
        return self.head(fused)


def _torch_device(device: str | None) -> torch.device:
    s = str(device or "0").strip().lower()
    if s == "cpu":
        return torch.device("cpu")
    if s.startswith("cuda"):
        return torch.device(s)
    if s.isdigit():
        return torch.device(f"cuda:{s}")
    return torch.device(s)


class OAFALiteDetector:
    """OAFA-lite 双流特征级检测器（后端专用）。"""

    def __init__(
        self,
        rgb_weights: str,
        ir_weights: str,
        ckpt_path: str,
        imgsz: int = 320,
        device: str = "0",
        half: bool = True,
    ) -> None:
        self.imgsz = int(imgsz)
        self.width = self.imgsz
        self.height = int(round(self.imgsz * 0.8))  # AVID 320×256
        self.device = _torch_device(device)
        self.half = bool(half and self.device.type == "cuda")
        if not Path(ckpt_path).is_file():
            raise FileNotFoundError(f"OAFA-lite checkpoint 不存在: {ckpt_path}")
        ckpt = torch.load(ckpt_path, map_location="cpu", weights_only=False)
        state = ckpt["state_dict"] if isinstance(ckpt, dict) and "state_dict" in ckpt else ckpt
        channels = tuple(ckpt.get("channels", (128, 256, 512))) if isinstance(ckpt, dict) else (128, 256, 512)

        rgb_model = YOLO(str(rgb_weights)).model
        ir_model = YOLO(str(ir_weights)).model
        wrapper = OAFAWrapper(rgb_model, ir_model, OAFALiteFusion(channels))
        wrapper.load_state_dict(state)
        wrapper = wrapper.to(self.device).eval()
        self.wrapper = wrapper
        self.rgb_weights = str(rgb_weights)
        self.ir_weights = str(ir_weights)
        self.ckpt_path = str(ckpt_path)
        self.epoch = ckpt.get("epoch") if isinstance(ckpt, dict) else None

    def _prep(self, image_bgr: np.ndarray) -> torch.Tensor:
        if image_bgr is None:
            raise ValueError("OAFA-lite 需要 RGB + IR 两路图像，当前缺失一路")
        img = image_bgr
        if img.ndim == 2:
            img = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
        resized = cv2.resize(img, (self.width, self.height), interpolation=cv2.INTER_LINEAR)
        rgb = resized[:, :, ::-1].astype(np.float32) / 255.0
        tensor = torch.from_numpy(rgb.transpose(2, 0, 1).copy())
        return tensor.unsqueeze(0).to(self.device)

    def detect(
        self,
        rgb_bgr: np.ndarray,
        ir_bgr: np.ndarray,
        conf: float = 0.01,
        iou: float = 0.45,
        max_det: int = 100,
    ) -> list[Box]:
        x = self._prep(rgb_bgr)
        y = self._prep(ir_bgr)
        with torch.inference_mode():
            if self.half:
                with torch.amp.autocast("cuda", dtype=torch.float16):
                    y_pred, _ = self.wrapper.head(self.wrapper.fusion(
                        features(self.wrapper.rgb, x), features(self.wrapper.ir, y)
                    ))
            else:
                y_pred, _ = self.wrapper.head(self.wrapper.fusion(
                    features(self.wrapper.rgb, x), features(self.wrapper.ir, y)
                ))
            y_pred = y_pred.float()
            outs = non_max_suppression(y_pred, float(conf), float(iou), max_det=max_det)
        boxes: list[Box] = []
        for out in outs:
            if out is None or len(out) == 0:
                continue
            for row in out.detach().cpu().numpy():
                x1, y1, x2, y2, score = (float(v) for v in row[:5])
                boxes.append(Box(
                    x1=max(0.0, min(1.0, x1 / self.width)),
                    y1=max(0.0, min(1.0, y1 / self.height)),
                    x2=max(0.0, min(1.0, x2 / self.width)),
                    y2=max(0.0, min(1.0, y2 / self.height)),
                    score=score,
                    class_name="drone",
                ))
        return boxes
