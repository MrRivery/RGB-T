"""告警（docs/api.md §8）。"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.deps import current_user, get_db, owned_or_admin
from app.core.errors import ApiError, not_found
from app.models import Alert, AlertStatus, Detection, Media, Region, User
from app.schemas import AlertConfirmOut, AlertOut, Page
from app.services.frames import frame_image_path

router = APIRouter(prefix="/alerts", tags=["alerts"])


def _enrich(db: Session, alerts: list[Alert]) -> list[AlertOut]:
    """补上展示用字段：缩略图地址、媒体名。

    媒体名一次查完再映射，避免每行都去查一次库（N+1）。
    """
    media_ids = {a.media_id for a in alerts}
    names: dict[int, str] = {}
    media_objs: dict[int, Media] = {}
    if media_ids:
        rows = db.scalars(select(Media).where(Media.id.in_(media_ids))).all()
        names = {m.id: m.original_name for m in rows}
        media_objs = {m.id: m for m in rows}

    # 缩略图所需的区域与检测框：批量取，避免每张卡片单独 N+1。
    region_ids = {a.region_id for a in alerts}
    region_rows = (
        db.scalars(select(Region).where(Region.id.in_(region_ids))).all()
        if region_ids else []
    )
    regions = {r.id: r for r in region_rows}

    det_ids = {a.detection_id for a in alerts if a.detection_id is not None}
    det_rows = (
        db.scalars(select(Detection).where(Detection.id.in_(det_ids))).all()
        if det_ids else []
    )
    dets = {d.id: d for d in det_rows}

    # 为缩略图下方的轨迹小图准备数据：按 task 取全部检测框，再按 track_id 重建
    # 告警帧所在的那一段路径。tracker reset 后同一 track_id 可能被复用，
    # 这里用与前端一致的断帧/状态回退切段规则。
    task_ids = {a.task_id for a in alerts}
    task_dets: dict[int, list[Detection]] = {}
    if task_ids:
        rows = db.scalars(
            select(Detection)
            .where(Detection.task_id.in_(task_ids))
            .order_by(Detection.frame_index.asc())
        ).all()
        for d in rows:
            task_dets.setdefault(d.task_id, []).append(d)

    # 兼容 detection_id 为空/已删除的旧告警：按 task+frame 取最高分检测框。
    missing = [(a.task_id, a.frame_index) for a in alerts if a.detection_id not in dets]
    best_by_frame: dict[tuple[int, int], Detection] = {}
    if missing:
        task_ids = {t for t, _ in missing}
        frame_ids = {f for _, f in missing}
        rows = db.scalars(
            select(Detection).where(
                Detection.task_id.in_(task_ids),
                Detection.frame_index.in_(frame_ids),
            )
        ).all()
        for d in rows:
            key = (d.task_id, d.frame_index)
            old = best_by_frame.get(key)
            if old is None or d.score > old.score:
                best_by_frame[key] = d

    out: list[AlertOut] = []
    for a in alerts:
        item = AlertOut.model_validate(a)
        item.media_name = names.get(a.media_id)
        m = media_objs.get(a.media_id)
        if m is not None:
            item.media_width = m.width
            item.media_height = m.height
        if frame_image_path(a.media_id, a.frame_index).exists():
            # 相对接口路径，前端自己拼 base 并带 token 取图
            item.snapshot_url = f"/media/{a.media_id}/frames/{a.frame_index}"
        r = regions.get(a.region_id)
        if r is not None:
            item.region_name = r.name
            item.region_shape_type = r.shape_type.value
            item.region_points = r.points
        d = dets.get(a.detection_id) or best_by_frame.get((a.task_id, a.frame_index))
        if d is not None:
            item.bbox = [d.x1, d.y1, d.x2, d.y2]
            item.bbox_score = d.score
            item.bbox_class = d.class_name
            item.track_id = d.track_id
            if d.track_id is not None:
                pts: list[list[float]] = []
                last_frame = -1
                last_state = ""
                for x in task_dets.get(a.task_id, []):
                    if x.track_id != d.track_id:
                        continue
                    if x.frame_index > a.frame_index:
                        break
                    state = x.track_state or ""
                    if pts and (
                        x.frame_index - last_frame > 4
                        or (last_state in ("confirmed", "static") and state == "tentative")
                    ):
                        pts = []
                    pts.append([
                        round((x.x1 + x.x2) / 2, 5),
                        round((x.y1 + x.y2) / 2, 5),
                    ])
                    last_frame = x.frame_index
                    last_state = state
                item.track_points = pts
        out.append(item)
    return out


@router.get("", response_model=Page[AlertOut], summary="告警列表")
def list_alerts(
    status: AlertStatus | None = Query(None),
    media_id: int | None = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> Page[AlertOut]:
    stmt = select(Alert)
    if user.role.value != "admin":
        stmt = stmt.where(Alert.owner_id == user.id)
    if status is not None:
        stmt = stmt.where(Alert.status == status)
    if media_id is not None:
        stmt = stmt.where(Alert.media_id == media_id)

    rows = db.scalars(
        stmt.order_by(Alert.created_at.desc()).offset((page - 1) * page_size).limit(page_size)
    ).all()
    return Page[AlertOut](
        items=_enrich(db, list(rows)),
        total=len(db.scalars(stmt).all()), page=page, page_size=page_size,
    )


@router.post("/{alert_id}/confirm", response_model=AlertConfirmOut, summary="确认告警")
def confirm_alert(
    alert_id: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
) -> AlertConfirmOut:
    alert = db.get(Alert, alert_id)
    if alert is None:
        raise not_found("告警")
    owned_or_admin(user, alert.owner_id)

    if alert.status == AlertStatus.confirmed:
        raise ApiError("ALERT_ALREADY_CONFIRMED", "该告警已确认过", 409)

    alert.status = AlertStatus.confirmed
    alert.confirmed_by_id = user.id
    alert.confirmed_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(alert)
    return AlertConfirmOut.model_validate(alert)
