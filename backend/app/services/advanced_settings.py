"""高级设置：运行时参数注册表、校验、持久化与加载。

设计边界：
- 只开放**结果级融合 + 模态选择 + tracker + 告警归并 + 检测基础**这些已接入参数；
- 特征级 OAFA-lite 目前没有权重/推理适配器，因此只在页面展示为“未接入”，
  不提供可编辑的假开关，也不会把结果级参数误用到特征级；
- 保存后立即更新运行中进程的 settings 对象，但 API 层要求没有 pending/running
  任务时才允许保存；已完成任务不重算，新任务/重跑任务使用新值；
- 持久化在 upload_dir/settings/advanced.json，API 重启后自动恢复。
"""

from __future__ import annotations

import json
import math
import os
from datetime import datetime
from pathlib import Path
from typing import Any

from app.core.config import settings
from app.core.errors import ApiError

SETTINGS_FILE = Path(settings.upload_dir) / "settings" / "advanced.json"

def _field(
    key: str,
    label: str,
    type_: str,
    help_: str,
    *,
    unit: str = "",
    min_: float | int | None = None,
    max_: float | int | None = None,
    step: float | None = None,
    options: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    return {
        "key": key,
        "label": label,
        "type": type_,
        "help": help_,
        "unit": unit,
        "min": min_,
        "max": max_,
        "step": step,
        "options": options or [],
    }


def _opt(*values: tuple[str, str]) -> list[dict[str, str]]:
    return [{"value": v, "label": label} for v, label in values]


GROUPS: list[dict[str, Any]] = [
    {
        "id": "fusion",
        "title": "结果级融合",
        "description": "RGB / IR 各出一组检测框后再融合；当前系统唯一已接入的融合引擎。",
        "fields": [
            _field("fusion_candidate_confidence", "候选框置信度阈值", "float",
                   "检测器先按该低阈值出候选框，融合后再按输出置信度过滤。", min_=0.001, max_=0.5, step=0.001),
            _field("fusion_min_iou", "最小 IoU", "float",
                   "两路框的 IoU 至少达到该值才可匹配；AVID 弱对齐场景不宜过高。", min_=0.0, max_=1.0, step=0.01),
            _field("fusion_max_dist", "最大中心距", "float",
                   "中心距 / 最大框对角线；越大越能容忍弱对齐，也越容易误配。", min_=0.0, max_=3.0, step=0.01),
            _field("fusion_max_size_ratio", "最大尺寸比", "float",
                   "两路框尺寸比的上限；超过则不做配对。", min_=1.0, max_=10.0, step=0.1),
            _field("fusion_dist_weight", "距离权重", "float",
                   "匹配代价中中心距所占权重；IoU 占其余权重。", min_=0.0, max_=1.0, step=0.05),
            _field("fusion_score_mode", "融合分数模式", "select",
                   "or＝任一路证据即可；max / avg / boost 为其它证据聚合方式。",
                   options=_opt(("or", "or · 任一路证据"), ("max", "max · 取较高分"),
                                ("avg", "avg · 取平均分"), ("boost", "boost · 额外加分"))),
            _field("fusion_geometry", "融合框几何", "select",
                   "弱对齐下 rgb 通常更稳；wbf 按两路几何加权融合。",
                   options=_opt(("rgb", "rgb · 采用可见光框"), ("wbf", "wbf · 加权框融合"))),
            _field("fusion_post_nms", "融合后 NMS 阈值", "float",
                   "融合输出框再做一次 NMS 的 IoU 阈值。", min_=0.0, max_=1.0, step=0.01),
            _field("fusion_boost", "boost 加分", "float",
                   "仅在 fusion_score_mode=boost 时使用的额外置信度加分。", min_=0.0, max_=1.0, step=0.01),
        ],
    },
    {
        "id": "selector",
        "title": "自适应模态选择",
        "description": "auto 模式根据亮度 / 对比度 / 清晰度中位数决定 rgb、ir 或 fusion。",
        "fields": [
            _field("selector_sample_frames", "采样帧数", "int",
                   "auto 模式取前 N 帧统计的中位数；图片恒为 1。", unit="帧", min_=1, max_=30, step=1),
            _field("selector_dark_threshold", "低照度阈值", "float",
                   "亮度中位数低于此值判为低照度，倾向热红外。", min_=0.0, max_=255.0, step=1),
            _field("selector_contrast_threshold", "低对比度阈值", "float",
                   "灰度标准差低于此值判为低质量。", min_=0.0, max_=255.0, step=1),
            _field("selector_sharpness_threshold", "低清晰度阈值", "float",
                   "拉普拉斯方差低于此值判为模糊。", min_=0.0, max_=10000.0, step=1),
            _field("selector_ir_min_contrast", "IR 可用最小对比度", "float",
                   "低照度切 IR 前，额外确认热红外自身对比度。", min_=0.0, max_=255.0, step=1),
            _field("selector_ir_min_sharpness", "IR 可用最小清晰度", "float",
                   "低照度切 IR 前，额外确认热红外自身清晰度。", min_=0.0, max_=10000.0, step=1),
            _field("selector_segment_frames", "决策段长度", "int",
                   "每多少帧构成一个模态决策段。", unit="帧", min_=1, max_=2000, step=1),
            _field("selector_min_dwell_frames", "最短保持帧数", "int",
                   "切换后至少保持多少帧，避免来回抖动。", unit="帧", min_=0, max_=10000, step=1),
            _field("selector_conf_threshold", "低置信升级阈值", "float",
                   "段内平均置信度低于该值，允许从 RGB 升级为 fusion。", min_=0.0, max_=1.0, step=0.01),
            _field("selector_conf_high", "高置信降级阈值", "float",
                   "段内平均置信度高于该值，才允许从 fusion 降级回 RGB。", min_=0.0, max_=1.0, step=0.01),
            _field("selector_conf_patience", "连续确认段数", "int",
                   "连续多少个段满足候选条件才允许切换。", unit="段", min_=1, max_=20, step=1),
        ],
    },
    {
        "id": "tracker",
        "title": "轨迹与运动门控",
        "description": "决定哪些检测框进入 confirmed 并允许告警；tentative/static 不产生侵入。",
        "fields": [
            _field("tracking_enabled", "启用轨迹门控", "bool",
                   "关闭后所有检测框恢复为普通置信度判定，不再做 motion/tentative 门控。"),
            _field("track_confirm_hits", "确认所需命中帧数", "int",
                   "新轨迹至少连续命中多少帧才允许进入 confirmed。", unit="帧", min_=2, max_=20, step=1),
            _field("track_max_misses", "最大丢失帧数", "int",
                   "连续丢失超过该帧数后删除轨迹。", unit="帧", min_=1, max_=20, step=1),
            _field("track_gate_min", "关联门限", "float",
                   "中心距关联的最小门限；太小学生小目标容易丢配。", min_=0.0, max_=1.0, step=0.005),
            _field("track_min_motion", "最小运动分数", "float",
                   "低于该运动分数且分数不高的轨迹判为 static（不告警）。", unit="/秒", min_=0.0, max_=1.0, step=0.005),
            _field("track_high_score_confirm", "高置信直接确认阈值", "float",
                   "检测分数 ≥ 该值时，低运动轨迹也允许 confirmed。", min_=0.0, max_=1.0, step=0.01),
            _field("track_motion_mode", "运动分数算法", "select",
                   "net＝30 帧首尾净位移；path＝路径速度；recent＝最近 K 点；max＝net 与 recent 取大。",
                   options=_opt(("net", "net · 30 帧首尾净位移"), ("path", "path · 路径速度"),
                                ("recent", "recent · 最近 K 点净速度"), ("max", "max · net 与 recent 取大"))),
            _field("track_motion_recent_k", "recent 窗口点数", "int",
                   "仅 motion_mode=recent/max 时参与计算。", unit="点", min_=2, max_=30, step=1),
            _field("track_dedup_ghosts", "tracker 前合并重影框", "bool",
                   "同一目标的近邻重复检测只保留高分框，避免旧轨迹 static、新轨迹另起 tentative。"),
            _field("track_tentative_score_scale", "tentative 分数缩放", "float",
                   "tentative 轨迹导出到前端/告警分数时的缩放系数。", min_=0.0, max_=1.0, step=0.05),
            _field("track_static_score_scale", "static 分数缩放", "float",
                   "static 轨迹导出到前端/告警分数时的缩放系数。", min_=0.0, max_=1.0, step=0.05),
        ],
    },
    {
        "id": "alerts",
        "title": "告警与区域",
        "description": "控制同一媒体、同一区域的连续侵入如何归并成报警卡。",
        "fields": [
            _field("alert_merge_window_s", "告警归并时间窗", "float",
                   "同一区域相邻侵入间隔 ≤ 该秒数时并入原告警，只累加 occurrence_count。", unit="秒", min_=0.0, max_=60.0, step=0.5),
            _field("alert_merge_distance", "告警归并距离", "float",
                   "两次侵入中心点的归一化距离阈值。", min_=0.0, max_=1.0, step=0.01),
            _field("region_boundary_inclusive", "区域边界算作命中", "bool",
                   "True 时落在区域边界上的中心点视为区域内部。"),
        ],
    },
    {
        "id": "detection",
        "title": "检测基础",
        "description": "检测框输出过滤与模型 NMS；与模态选择、融合共同决定最终输出框。",
        "fields": [
            _field("default_confidence", "输出置信度阈值", "float",
                   "融合/单模态最终输出到前端与告警的置信度下限。", min_=0.01, max_=0.99, step=0.01),
            _field("default_iou", "检测器 NMS IoU", "float",
                   "单模态检测器 NMS 的 IoU 阈值。", min_=0.05, max_=0.95, step=0.01),
        ],
    },
]

_FIELD_BY_KEY = {f["key"]: f for g in GROUPS for f in g["fields"]}
_ENGINE_SPEC = _field(
    "fusion_engine", "融合引擎", "select",
    "result＝结果级融合；feature＝OAFA-lite 特征级融合（双流输入；未就绪时拒绝保存）。",
    options=_opt(("result", "结果级融合（result-level）"), ("feature", "特征级融合 · OAFA-lite")),
)
_FIELD_BY_KEY["fusion_engine"] = _ENGINE_SPEC
DEFAULTS: dict[str, Any] = {key: getattr(settings, key) for key in _FIELD_BY_KEY}
_ENGINE_SPEC["default"] = DEFAULTS["fusion_engine"]

# 在 DEFAULTS 捕获后再固定每个字段的默认值，避免后续运行时修改影响“默认值”展示。
for _group in GROUPS:
    for _f in _group["fields"]:
        _f["default"] = DEFAULTS[_f["key"]]

def _engine_options(current: str, feature: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        {
            "id": "result",
            "name": "结果级融合",
            "badge": "当前启用" if current == "result" else "可切换",
            "available": True,
            "description": "RGB / IR 各跑一份检测器，再在框结果层做匹配、分数融合与 NMS；保留为默认引擎。",
        },
        {
            "id": "feature",
            "name": "特征级融合 · OAFA-lite",
            "badge": "当前启用" if current == "feature" else ("可切换" if feature["available"] else "未接入"),
            "available": bool(feature["available"]),
            "description": "OAFA-lite 双流特征对齐 + 残差融合：RGB/IR 各出一路 P3/P4/P5 特征，偏移引导对齐后送入 RGB 检测头；融合模式下使用。",
        },
    ]


def _feature_level_info() -> dict[str, Any]:
    from app.services.feature_detector import feature_weights_status

    st = feature_weights_status()
    present = [p for p in (st["ckpt"], st["rgb"], st["ir"]) if Path(p).is_file()]
    available = bool(st["available"])
    return {
        "id": "feature",
        "name": "特征级融合 · OAFA-lite",
        "description": "OAFA-lite 双流特征对齐 + 残差融合：RGB/IR 各出一路 P3/P4/P5 特征，偏移引导对齐后送入 RGB 检测头；融合模式下使用。",
        "status": "available" if available else "not_integrated",
        "badge": "可切换" if available else "未接入",
        "available": available,
        "weights_present": bool(present),
        "weights_found": present,
        "checkpoint": st["ckpt"] if st["ckpt_present"] else "",
        "reason": (
            "OAFA-lite 特征级融合已接入（checkpoint + 双流适配器就绪）；仅在 pipeline 走 fusion 模式时使用。"
            if available
            else "OAFA-lite 权重或双流适配器未就绪，尚不能切换到特征级；当前保留结果级融合。"
        ),
        "requirements": [] if available else [
            "提供 OAFA-lite checkpoint（或可复现的训练产物）",
            "补齐双流特征级推理适配器，并接入 pipeline 的模态选择",
            "用现有 AVID/UAV-CB 验证集评估后，再开放“引擎切换”开关",
        ],
    }


def _readonly_rows() -> list[dict[str, str]]:
    def _name(p: str) -> str:
        return Path(p).name if p else "未配置"

    return [
        {"label": "检测后端", "value": settings.detector_backend or "未配置"},
        {"label": "RGB 权重", "value": _name(settings.rgb_weights)},
        {"label": "IR 权重", "value": _name(settings.ir_weights)},
        {"label": "RGB 推理尺寸", "value": f"{settings.rgb_imgsz} px"},
        {"label": "IR 推理尺寸", "value": f"{settings.ir_imgsz} px"},
        {"label": "当前融合引擎", "value": "特征级 OAFA-lite" if settings.fusion_engine == "feature" else "结果级融合（result-level）"},
        {"label": "特征级引擎", "value": "OAFA-lite（已接入）" if _feature_level_info()["available"] else "未接入（不可切换）"},
    ]


def _read_updated_at() -> str | None:
    try:
        if SETTINGS_FILE.is_file():
            raw = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
            val = raw.get("updated_at") if isinstance(raw, dict) else None
            return str(val) if val else None
    except Exception:
        pass
    return None


def get_advanced_payload(running_tasks: int = 0) -> dict[str, Any]:
    feature = _feature_level_info()
    current = settings.fusion_engine if settings.fusion_engine in ("result", "feature") and feature["available"] else "result"
    groups = []
    for g in GROUPS:
        fields = []
        for f in g["fields"]:
            fields.append({
                **f,
                "value": getattr(settings, f["key"]),
                "default": DEFAULTS[f["key"]],
            })
        groups.append({**g, "fields": fields})
    return {
        "engine": {
            "current": current,
            "default": DEFAULTS["fusion_engine"],
            "options": _engine_options(current, feature),
            "feature_level": feature,
        },
        "groups": groups,
        "meta": {
            "running_tasks": int(running_tasks),
            "updated_at": _read_updated_at(),
            "readonly": _readonly_rows(),
            "effect": "保存后对新任务/重跑任务生效；已完成任务不重算；有排队/运行中任务时不能保存。",
        },
    }


def _coerce(spec: dict[str, Any], raw: Any) -> Any:
    key = spec["key"]
    typ = spec["type"]
    if typ == "bool":
        if not isinstance(raw, bool):
            raise ValueError(f"{key} 必须是 true/false")
        return raw
    if typ in ("int", "float"):
        if isinstance(raw, bool):
            raise ValueError(f"{key} 必须是数字")
        try:
            num = float(raw)
        except (TypeError, ValueError):
            raise ValueError(f"{key} 必须是数字") from None
        if not math.isfinite(num):
            raise ValueError(f"{key} 必须是有限数字")
        if typ == "int":
            if abs(num - round(num)) > 1e-9:
                raise ValueError(f"{key} 必须是整数")
            num = int(round(num))
        if spec.get("min") is not None and num < spec["min"]:
            raise ValueError(f"{key} 不能小于 {spec['min']}")
        if spec.get("max") is not None and num > spec["max"]:
            raise ValueError(f"{key} 不能大于 {spec['max']}")
        return num
    if typ == "select":
        text = str(raw)
        allowed = [o["value"] for o in spec.get("options", [])]
        if text not in allowed:
            raise ValueError(f"{key} 必须是 {allowed} 之一")
        return text
    raise ValueError(f"{key} 类型未知")


def _validate_cross(values: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    if values["selector_conf_threshold"] > values["selector_conf_high"]:
        errors.append("selector_conf_threshold 不能大于 selector_conf_high")
    if values["fusion_candidate_confidence"] > values["default_confidence"]:
        errors.append("fusion_candidate_confidence 不能大于 default_confidence")
    return errors


def _validate(values: dict[str, Any], partial: bool = True) -> tuple[dict[str, Any], list[str]]:
    errors: list[str] = []
    base = {key: getattr(settings, key) for key in _FIELD_BY_KEY}
    if not isinstance(values, dict):
        return base, ["values 必须是对象"]
    unknown = [k for k in values if k not in _FIELD_BY_KEY]
    if unknown:
        errors.append(f"未知参数：{', '.join(map(str, unknown))}")
    merged = dict(base)
    for key, raw in values.items():
        if key not in _FIELD_BY_KEY:
            continue
        try:
            merged[key] = _coerce(_FIELD_BY_KEY[key], raw)
        except ValueError as exc:
            errors.append(str(exc))
    if merged.get("fusion_engine") == "feature" and not _feature_level_info()["available"]:
        errors.append("特征级 OAFA-lite 尚未就绪，不能切换到 feature")
    if not errors:
        errors.extend(_validate_cross(merged))
    return merged, errors


def _write_file(values: dict[str, Any], updated_by: str | None = None) -> None:
    SETTINGS_FILE.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "updated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "updated_by": updated_by or "",
        "values": values,
    }
    tmp = SETTINGS_FILE.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, SETTINGS_FILE)


def update_advanced_settings(values: dict[str, Any], updated_by: str | None = None) -> dict[str, Any]:
    merged, errors = _validate(values)
    if errors:
        raise ApiError("INVALID_SETTINGS", "参数校验失败：" + "；".join(errors), 422, {"errors": errors})
    # 检测器实例在首次创建时固化了 conf/iou；这几个阈值变化时清缓存，
    # 让下一个任务按新配置重建（其余参数由 pipeline 在任务开始时读取）。
    detector_keys = {"default_confidence", "default_iou", "fusion_candidate_confidence"}
    detector_changed = any(getattr(settings, k) != merged[k] for k in detector_keys)
    _write_file(merged, updated_by)
    for key, value in merged.items():
        setattr(settings, key, value)
    if detector_changed:
        try:
            from app.services.detector import reset_detector

            reset_detector()
        except Exception as exc:  # noqa: BLE001
            print(f"[warn] 重置检测器缓存失败: {exc}")
    return merged


def load_saved_settings() -> int:
    """启动时恢复上次保存的高级设置；文件不存在/损坏时保持当前 env 默认值。"""
    if not SETTINGS_FILE.is_file():
        return 0
    try:
        raw = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
        values = raw.get("values", raw) if isinstance(raw, dict) else None
        merged, errors = _validate(values if isinstance(values, dict) else {})
        if errors:
            raise ValueError("；".join(errors))
        for key, value in merged.items():
            setattr(settings, key, value)
        return len(merged)
    except Exception as exc:  # noqa: BLE001
        print(f"[warn] 高级设置文件加载失败，继续使用 env 默认值: {exc}")
        return 0
