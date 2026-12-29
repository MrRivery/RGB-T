"""管理员高级设置 API。

只开放已接入的结果级融合 / 模态选择 / tracker / 告警归并 / 检测基础参数；
特征级 OAFA-lite 在返回值和页面里只展示“未接入”，没有可切换的假开关。
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.deps import get_db, require_admin
from app.core.errors import ApiError
from app.models import DetectTask
from app.models.enums import TaskStatus
from app.models.user import User
from app.services.advanced_settings import get_advanced_payload, update_advanced_settings

router = APIRouter(prefix="/settings", tags=["settings"])


class AdvancedSettingsPayload(BaseModel):
    values: dict[str, Any]


def _running_tasks(db: Session) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(DetectTask)
            .where(DetectTask.status.in_([TaskStatus.pending, TaskStatus.running]))
        )
        or 0
    )


@router.get("/advanced", summary="读取高级设置与可用引擎")
def read_advanced_settings(
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return get_advanced_payload(_running_tasks(db))


@router.put("/advanced", summary="保存并应用高级设置")
def save_advanced_settings(
    body: AdvancedSettingsPayload,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    running = _running_tasks(db)
    if running:
        raise ApiError(
            "TASKS_RUNNING",
            f"当前有 {running} 个排队/运行中的任务，请等待任务结束后再保存高级设置",
            409,
            {"running_tasks": running},
        )
    update_advanced_settings(body.values, updated_by=user.username)
    return get_advanced_payload(0)
