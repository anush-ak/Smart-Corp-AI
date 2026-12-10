import json
from datetime import datetime, timezone
from typing import Optional, Any, Dict
from sqlalchemy.orm import Session

from backend.models import AuditEvent, Notification, User
from backend.services.ws_manager import manager


def _safe_json(val: Optional[Any]) -> Optional[str]:
    if val is None:
        return None
    if isinstance(val, str):
        return val
    try:
        return json.dumps(val, default=str)
    except Exception:
        return str(val)


def record_audit_sync(
    db: Session,
    org_id: int,
    user_id: Optional[int],
    user_name: Optional[str],
    action: str,
    resource_type: str,
    resource_id: str,
    details: str,
    status: str = "SUCCESS",
    old_values: Optional[Any] = None,
    new_values: Optional[Any] = None,
    metadata: Optional[Dict[str, Any]] = None,
) -> AuditEvent:
    """Persist an immutable org-scoped audit event synchronously."""
    audit_log = AuditEvent(
        org_id=org_id,
        user_id=user_id,
        user_name=user_name,
        action=action,
        resource_type=resource_type,
        resource_id=str(resource_id),
        details=details,
        status=status,
        old_values=_safe_json(old_values),
        new_values=_safe_json(new_values),
        metadata_json=_safe_json(metadata),
    )
    db.add(audit_log)
    db.commit()
    db.refresh(audit_log)
    return audit_log


def serialize_audit_event(ev: AuditEvent) -> Dict[str, Any]:
    def _parse(raw: Optional[str]):
        if not raw:
            return None
        try:
            return json.loads(raw)
        except Exception:
            return raw

    return {
        "id": ev.id,
        "org_id": ev.org_id,
        "user_id": ev.user_id,
        "user_name": ev.user_name,
        "action": ev.action,
        "resource_type": ev.resource_type,
        "resource_id": ev.resource_id,
        "details": ev.details,
        "status": ev.status or "SUCCESS",
        "old_values": _parse(ev.old_values),
        "new_values": _parse(ev.new_values),
        "metadata": _parse(ev.metadata_json),
        "timestamp": ev.timestamp.isoformat() if ev.timestamp else datetime.now(timezone.utc).isoformat(),
    }


async def record_audit_and_broadcast(
    db: Session,
    user: User,
    action: str,
    resource_type: str,
    resource_id: str,
    details: str,
    status: str = "SUCCESS",
    old_values: Optional[Any] = None,
    new_values: Optional[Any] = None,
    metadata: Optional[Dict[str, Any]] = None,
    ws_event_type: Optional[str] = None,
    ws_payload: Optional[Any] = None,
) -> AuditEvent:
    audit_log = record_audit_sync(
        db=db,
        org_id=user.org_id,
        user_id=user.id,
        user_name=user.name,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        details=details,
        status=status,
        old_values=old_values,
        new_values=new_values,
        metadata=metadata,
    )

    if ws_event_type:
        await manager.broadcast_to_org(
            user.org_id,
            {"type": ws_event_type, "payload": ws_payload if ws_payload is not None else {}},
        )

    await manager.broadcast_to_org(
        user.org_id,
        {
            "type": "AUDIT_EVENT",
            "payload": serialize_audit_event(audit_log),
        },
    )
    return audit_log


async def create_notification(
    db: Session,
    org_id: int,
    title: str,
    message: str,
    category: str = "system",
    user_id: Optional[int] = None,
    link: Optional[str] = None,
) -> Notification:
    notif = Notification(
        org_id=org_id,
        user_id=user_id,
        title=title,
        message=message,
        category=category,
        link=link,
        is_read=False,
    )
    db.add(notif)
    db.commit()
    db.refresh(notif)

    await manager.broadcast_to_org(
        org_id,
        {
            "type": "NOTIFICATION",
            "payload": {
                "id": notif.id,
                "org_id": notif.org_id,
                "user_id": notif.user_id,
                "title": notif.title,
                "message": notif.message,
                "category": notif.category,
                "link": notif.link,
                "is_read": notif.is_read,
                "created_at": notif.created_at.isoformat() if notif.created_at else datetime.now(timezone.utc).isoformat(),
            },
        },
    )
    return notif
