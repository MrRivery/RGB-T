"""告警。"""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict

from app.models.enums import AlertStatus


class AlertOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    owner_id: int
    task_id: int
    media_id: int
    region_id: int
    detection_id: int | None = None

    frame_index: int
    frame_ts_ms: int | None = None
    score_max: float
    snapshot_path: str | None = None

    status: AlertStatus
    confirmed_by_id: int | None = None
    confirmed_at: datetime | None = None

    occurrence_count: int
    first_seen_at: datetime
    last_seen_at: datetime
    created_at: datetime

    # ---- 由接口层补齐的展示字段（不在表里）----
    # 缩略图地址：后端生成，前端拿去带 token 取图
    snapshot_url: str | None = None
    media_name: str | None = None
    media_width: int | None = None
    media_height: int | None = None
    # 缩略图叠加信息：预警区域 + 触发该告警的检测框（均为归一化坐标）
    region_name: str | None = None
    region_shape_type: str | None = None
    region_points: list[list[float]] | None = None
    bbox: list[float] | None = None
    bbox_score: float | None = None
    bbox_class: str | None = None
    # 轨迹摘要：告警帧所在 track 段的历史中心点（归一化 [cx,cy]）
    track_id: int | None = None
    track_points: list[list[float]] | None = None


class AlertConfirmOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    status: AlertStatus
    confirmed_by_id: int | None = None
    confirmed_at: datetime | None = None
