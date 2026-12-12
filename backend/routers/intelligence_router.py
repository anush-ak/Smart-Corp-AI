import json
import os
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.auth import get_current_user, require_roles
from backend.database import get_db
from backend.models import (
    AssistantMessage,
    CalendarEvent,
    Document,
    LeaveBalance,
    LeaveRequest,
    MeetingRecord,
    Notification,
    Project,
    Task,
    TaskActivity,
    User,
)
from backend.permissions import can_access_document, require_feature
from backend.rag_service import search_knowledge_chunks
from backend.meeting_service import analyze_meeting_intelligence, transcribe_audio_bytes
from backend.services.analyst_service import analyze_dataset, answer_dataset_question
from backend.services.assistant_service import run_unified_assistant
from backend.services.audit_service import record_audit_and_broadcast
from backend.services.project_intel_service import analyze_project_intelligence

router = APIRouter(tags=["Intelligence, Search, Notifications & Approvals"])

AUDIO_MIME_MAP = {
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".webm": "audio/webm",
    ".ogg": "audio/ogg",
}
MAX_MEDIA_BYTES = 15 * 1024 * 1024  # 15 MB
MAX_DATA_BYTES = 5 * 1024 * 1024  # 5 MB


# ---------------------------------------------------------------------------
# Meeting Intelligence
# ---------------------------------------------------------------------------
class MeetingAnalyzeRequest(BaseModel):
    notes: str = Field(..., min_length=5)
    title: Optional[str] = None


class MeetingSaveRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=255)
    meeting_date: Optional[str] = None
    participants: List[str] = []
    transcript: str
    summary: Optional[str] = ""
    key_points: List[str] = []
    decisions: List[str] = []
    tasks: List[Dict[str, Any]] = []
    minutes_markdown: Optional[str] = ""
    source_type: str = "text"
    source_filename: Optional[str] = None
    published_task_ids: List[int] = []


def _serialize_meeting(m: MeetingRecord) -> dict:
    def _j(raw, default):
        if not raw:
            return default
        try:
            return json.loads(raw)
        except Exception:
            return default

    return {
        "id": m.id,
        "org_id": m.org_id,
        "title": m.title,
        "meeting_date": m.meeting_date,
        "participants": _j(m.participants, []),
        "transcript": m.transcript,
        "summary": m.summary or "",
        "key_points": _j(m.key_points, []),
        "decisions": _j(m.decisions, []),
        "tasks": _j(m.action_items_json, []),
        "minutes_markdown": m.minutes_markdown or "",
        "source_type": m.source_type,
        "source_filename": m.source_filename,
        "published_task_ids": _j(m.published_task_ids, []),
        "creator_name": m.creator.name if m.creator else "Manager",
        "created_at": m.created_at.isoformat() if m.created_at else None,
    }


@router.post("/api/meetings/analyze")
def analyze_meeting(
    payload: MeetingAnalyzeRequest,
    current_user: User = Depends(require_roles("Admin", "Manager")),
    _: User = Depends(require_feature("meeting_intelligence")),
    db: Session = Depends(get_db),
):
    users = db.query(User).filter(User.org_id == current_user.org_id, User.is_active == True).all()
    team_members = [u.name for u in users]
    return analyze_meeting_intelligence(
        notes=payload.notes,
        team_members=team_members,
        title_hint=payload.title,
    )


@router.post("/api/meetings/transcribe-audio")
async def transcribe_meeting_file(
    file: UploadFile = File(...),
    current_user: User = Depends(require_roles("Admin", "Manager")),
    db: Session = Depends(get_db),
):
    raw_name = os.path.basename(file.filename or "recording")
    _, ext = os.path.splitext(raw_name.lower())
    data = await file.read()
    if len(data) == 0 or len(data) > MAX_MEDIA_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="File size must be between 1 byte and 15 MB.",
        )

    if ext in (".txt", ".md"):
        transcript = data.decode("utf-8", errors="replace").strip()
        source_type = "text"
    elif ext in AUDIO_MIME_MAP:
        try:
            transcript = transcribe_audio_bytes(data, AUDIO_MIME_MAP[ext], raw_name)
            source_type = "audio"
        except RuntimeError as e:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(e))
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported meeting file format. Supported: .mp3, .wav, .m4a, .webm, .ogg, .txt, .md.",
        )

    users = db.query(User).filter(User.org_id == current_user.org_id, User.is_active == True).all()
    intel = analyze_meeting_intelligence(
        notes=transcript,
        team_members=[u.name for u in users],
        title_hint=os.path.splitext(raw_name)[0].replace("_", " "),
    )
    intel["transcript"] = transcript
    intel["source_type"] = source_type
    intel["source_filename"] = raw_name
    return intel


@router.get("/api/meetings")
def list_saved_meetings(
    q: Optional[str] = Query(None),
    current_user: User = Depends(require_roles("Admin", "Manager")),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(MeetingRecord)
        .filter(MeetingRecord.org_id == current_user.org_id)
        .order_by(MeetingRecord.created_at.desc())
        .limit(50)
        .all()
    )
    items = [_serialize_meeting(m) for m in rows]
    if q and q.strip():
        ql = q.strip().lower()
        items = [
            it
            for it in items
            if ql in it["title"].lower()
            or ql in it["summary"].lower()
            or ql in it["transcript"].lower()
        ]
    return items


@router.post("/api/meetings/save", status_code=status.HTTP_201_CREATED)
async def save_meeting_record(
    payload: MeetingSaveRequest,
    current_user: User = Depends(require_roles("Admin", "Manager")),
    db: Session = Depends(get_db),
):
    rec = MeetingRecord(
        org_id=current_user.org_id,
        created_by=current_user.id,
        title=payload.title.strip(),
        meeting_date=payload.meeting_date,
        participants=json.dumps(payload.participants),
        transcript=payload.transcript,
        summary=payload.summary or "",
        key_points=json.dumps(payload.key_points),
        decisions=json.dumps(payload.decisions),
        action_items_json=json.dumps(payload.tasks),
        minutes_markdown=payload.minutes_markdown or "",
        source_type=payload.source_type,
        source_filename=payload.source_filename,
        published_task_ids=json.dumps(payload.published_task_ids),
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="MEETING_SAVED",
        resource_type="meeting",
        resource_id=str(rec.id),
        details=f"{current_user.name} saved meeting intelligence record '{rec.title}'.",
    )
    return _serialize_meeting(rec)


@router.delete("/api/meetings/{meeting_id}")
async def delete_meeting_record(
    meeting_id: int,
    current_user: User = Depends(require_roles("Admin", "Manager")),
    db: Session = Depends(get_db),
):
    rec = db.query(MeetingRecord).filter(MeetingRecord.id == meeting_id, MeetingRecord.org_id == current_user.org_id).first()
    if not rec:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meeting record not found.")
    title = rec.title
    db.delete(rec)
    db.commit()
    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="MEETING_DELETED",
        resource_type="meeting",
        resource_id=str(meeting_id),
        details=f"{current_user.name} deleted meeting record '{title}'.",
    )
    return {"deleted": True, "id": meeting_id}


# ---------------------------------------------------------------------------
# Data Analyst Module
# ---------------------------------------------------------------------------
class AnalystAskRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=1500)
    analysis: Dict[str, Any]


@router.post("/api/analyst/analyze")
async def analyze_uploaded_dataset(
    file: UploadFile = File(...),
    current_user: User = Depends(require_feature("data_analyst")),
    db: Session = Depends(get_db),
):
    raw_name = os.path.basename(file.filename or "")
    if not (raw_name.lower().endswith(".csv") or raw_name.lower().endswith(".xlsx")):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported dataset format. Please upload a .csv or .xlsx file.",
        )

    data = await file.read()
    if len(data) == 0 or len(data) > MAX_DATA_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Dataset file must be between 1 byte and 5 MB.",
        )

    try:
        result = analyze_dataset(raw_name, data)
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))
    except Exception as e:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"Failed to parse dataset: {e}")

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="DATASET_ANALYZED",
        resource_type="data_analyst",
        resource_id=raw_name,
        details=f"{current_user.name} analyzed dataset '{raw_name}' ({result['row_count']} rows, {result['column_count']} cols).",
    )
    return result


@router.post("/api/analyst/ask")
def ask_dataset_question_endpoint(
    payload: AnalystAskRequest,
    current_user: User = Depends(require_feature("data_analyst")),
):
    return answer_dataset_question(payload.question, payload.analysis)


# ---------------------------------------------------------------------------
# Project Intelligence
# ---------------------------------------------------------------------------
@router.get("/api/project-intelligence")
def get_project_intelligence(
    current_user: User = Depends(require_roles("Admin", "Manager")),
    _: User = Depends(require_feature("project_intelligence")),
    db: Session = Depends(get_db),
):
    return analyze_project_intelligence(db, current_user.org_id)


# ---------------------------------------------------------------------------
# Unified SmartCorp AI Assistant
# ---------------------------------------------------------------------------
class AssistantChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=3000)


@router.get("/api/assistant/history")
def get_assistant_history(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(AssistantMessage)
        .filter(AssistantMessage.org_id == current_user.org_id, AssistantMessage.user_id == current_user.id)
        .order_by(AssistantMessage.id.asc())
        .limit(60)
        .all()
    )
    out = []
    for r in rows:
        citations = []
        if r.citations_json:
            try:
                citations = json.loads(r.citations_json)
            except Exception:
                citations = []
        out.append({
            "id": str(r.id),
            "role": r.role,
            "content": r.content,
            "citations": citations,
            "tool_used": r.tool_used,
            "timestamp": r.created_at.strftime("%H:%M") if r.created_at else "",
        })
    return out


@router.post("/api/assistant/chat")
def chat_with_unified_assistant(
    payload: AssistantChatRequest,
    current_user: User = Depends(require_feature("ai_assistant")),
    db: Session = Depends(get_db),
):
    return run_unified_assistant(db, current_user, payload.message)


class AssistantExecuteRequest(BaseModel):
    action_type: str
    payload: Dict[str, Any] = {}


@router.post("/api/assistant/execute")
async def execute_assistant_proposal(
    req: AssistantExecuteRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    action_type = req.action_type.strip().upper()
    data = req.payload or {}

    if action_type == "CREATE_TASK":
        if current_user.role not in ("Admin", "Manager"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only Admins and Managers can create tasks on the team Kanban board.",
            )
        title = str(data.get("title") or "Assistant Task").strip()
        prio = str(data.get("priority") or "Medium")
        if prio not in ("Low", "Medium", "High", "Urgent"):
            prio = "Medium"
        assignee_id = data.get("assignee_id") or current_user.id
        assignee = db.query(User).filter(User.id == int(assignee_id), User.org_id == current_user.org_id).first()
        proj = db.query(Project).filter(Project.org_id == current_user.org_id).first()
        due_dt = None
        if data.get("due_date"):
            try:
                due_dt = datetime.strptime(str(data["due_date"])[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
            except Exception:
                due_dt = None
        task = Task(
            org_id=current_user.org_id,
            project_id=proj.id if proj else None,
            assignee_id=assignee.id if assignee else current_user.id,
            created_by=current_user.id,
            title=title[:250],
            status="Todo",
            priority=prio,
            estimated_hours=float(data.get("estimated_hours") or 4.0),
            due_date=due_dt,
        )
        db.add(task)
        db.commit()
        db.refresh(task)
        db.add(
            TaskActivity(
                org_id=current_user.org_id,
                task_id=task.id,
                user_id=current_user.id,
                user_name=current_user.name,
                action="CREATED_BY_AI",
                details=f"Confirmed via SmartCorp AI Assistant ({prio} priority).",
            )
        )
        db.commit()
        await record_audit_and_broadcast(
            db=db,
            user=current_user,
            action="ASSISTANT_TASK_CREATED",
            resource_type="task",
            resource_id=str(task.id),
            details=f"{current_user.name} confirmed AI proposal to create task #{task.id} '{task.title}'.",
            ws_event_type="TASK_UPDATED",
            ws_payload={"id": task.id, "title": task.title, "status": task.status},
        )
        return {"executed": True, "action_type": action_type, "message": f"Task #{task.id} '{task.title}' added to Kanban board.", "route": "/tasks"}

    if action_type == "APPLY_LEAVE":
        leave_type = str(data.get("leave_type") or "Casual Leave")
        if leave_type not in ("Casual Leave", "Sick Leave", "Earned Leave", "Unpaid Leave"):
            leave_type = "Casual Leave"
        try:
            s_dt = datetime.strptime(str(data.get("start_date"))[:10], "%Y-%m-%d").date()
            e_dt = datetime.strptime(str(data.get("end_date") or data.get("start_date"))[:10], "%Y-%m-%d").date()
        except Exception:
            s_dt = (datetime.now(timezone.utc) + timedelta(days=2)).date()
            e_dt = s_dt
        if e_dt < s_dt:
            e_dt = s_dt
        days_cnt = max(1.0, float((e_dt - s_dt).days + 1))

        if leave_type != "Unpaid Leave":
            bal = (
                db.query(LeaveBalance)
                .filter(
                    LeaveBalance.org_id == current_user.org_id,
                    LeaveBalance.user_id == current_user.id,
                    LeaveBalance.leave_type == leave_type,
                    LeaveBalance.year == s_dt.year,
                )
                .first()
            )
            if bal and (float(bal.total_days) - float(bal.used_days)) < days_cnt:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Insufficient {leave_type} balance.")

        lv = LeaveRequest(
            org_id=current_user.org_id,
            user_id=current_user.id,
            leave_type=leave_type,
            start_date=s_dt,
            end_date=e_dt,
            days_count=days_cnt,
            reason=str(data.get("reason") or "Submitted via SmartCorp AI Assistant")[:500],
            status="Pending",
        )
        db.add(lv)
        db.commit()
        db.refresh(lv)
        await record_audit_and_broadcast(
            db=db,
            user=current_user,
            action="ASSISTANT_LEAVE_REQUESTED",
            resource_type="leave",
            resource_id=str(lv.id),
            details=f"{current_user.name} confirmed AI proposal for {leave_type} ({s_dt} to {e_dt}).",
            ws_event_type="LEAVE_UPDATED",
            ws_payload={"id": lv.id, "status": lv.status},
        )
        return {"executed": True, "action_type": action_type, "message": f"{leave_type} request #{lv.id} submitted for approval.", "route": "/leaves"}

    if action_type == "SCHEDULE_MEETING":
        title = str(data.get("title") or "Team Sync").strip()
        try:
            start_dt = datetime.fromisoformat(str(data.get("start_time")).replace("Z", "+00:00"))
        except Exception:
            start_dt = (datetime.now(timezone.utc) + timedelta(days=1)).replace(hour=10, minute=0, second=0, microsecond=0)
        dur = int(data.get("duration_minutes") or 30)
        ev = CalendarEvent(
            org_id=current_user.org_id,
            created_by=current_user.id,
            title=title[:240],
            description="Scheduled via SmartCorp AI Assistant",
            category="meeting",
            start_time=start_dt,
            end_time=start_dt + timedelta(minutes=dur),
            all_day=False,
            location=str(data.get("location") or "Google Meet"),
            attendees=json.dumps([current_user.name]),
        )
        db.add(ev)
        db.commit()
        db.refresh(ev)
        await record_audit_and_broadcast(
            db=db,
            user=current_user,
            action="ASSISTANT_MEETING_SCHEDULED",
            resource_type="calendar_event",
            resource_id=str(ev.id),
            details=f"{current_user.name} confirmed AI proposal to schedule '{ev.title}'.",
        )
        return {"executed": True, "action_type": action_type, "message": f"Meeting '{ev.title}' scheduled on Smart Calendar.", "route": "/calendar"}

    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unsupported action_type: {action_type}")


@router.delete("/api/assistant/history")
def clear_assistant_history(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db.query(AssistantMessage).filter(
        AssistantMessage.org_id == current_user.org_id,
        AssistantMessage.user_id == current_user.id,
    ).delete()
    db.commit()
    return {"cleared": True}


# ---------------------------------------------------------------------------
# Global Search (Permission-Aware)
# ---------------------------------------------------------------------------
@router.get("/api/search")
def global_search(
    q: str = Query(..., min_length=1),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ql = q.strip().lower()
    org_id = current_user.org_id

    # Tasks
    tasks = (
        db.query(Task)
        .filter(Task.org_id == org_id, Task.title.ilike(f"%{ql}%"))
        .order_by(Task.id.desc())
        .limit(6)
        .all()
    )
    task_hits = [
        {"id": t.id, "title": t.title, "status": t.status, "priority": t.priority, "link": f"/tasks?search={t.id}"}
        for t in tasks
    ]

    # Projects
    projects = (
        db.query(Project)
        .filter(Project.org_id == org_id, Project.name.ilike(f"%{ql}%"))
        .limit(5)
        .all()
    )
    project_hits = [
        {"id": p.id, "name": p.name, "status": p.status, "department": p.department or "Operations", "link": "/projects"}
        for p in projects
    ]

    # Documents (strictly role-access filtered!)
    docs = db.query(Document).filter(Document.org_id == org_id).all()
    allowed_docs = [d for d in docs if can_access_document(current_user.role, d.access_level)]
    doc_hits = [
        {"id": d.id, "title": d.title, "filename": d.filename, "category": d.category, "link": "/knowledge"}
        for d in allowed_docs
        if ql in d.title.lower() or ql in d.filename.lower() or ql in d.category.lower()
    ][:5]

    # Also semantic chunk match if short text query didn't match title
    if len(doc_hits) < 3 and allowed_docs:
        allowed_names = {d.filename for d in allowed_docs}
        chunk_hits = search_knowledge_chunks(ql, org_id=org_id, n_results=3, allowed_filenames=allowed_names)
        seen_fn = {d["filename"] for d in doc_hits}
        for ch in chunk_hits:
            if ch["filename"] not in seen_fn:
                match_doc = next((d for d in allowed_docs if d.filename == ch["filename"]), None)
                if match_doc:
                    doc_hits.append({
                        "id": match_doc.id,
                        "title": match_doc.title,
                        "filename": match_doc.filename,
                        "category": match_doc.category,
                        "link": "/knowledge",
                    })
                    seen_fn.add(match_doc.filename)

    # Users
    users = (
        db.query(User)
        .filter(User.org_id == org_id, User.is_active == True)
        .all()
    )
    user_hits = [
        {
            "id": u.id,
            "name": u.name,
            "role": u.role,
            "department": u.department or "Operations",
            "link": "/team",
        }
        for u in users
        if ql in u.name.lower() or ql in u.email.lower() or ql in (u.department or "").lower()
    ][:5]

    # Meetings (Admin/Manager only)
    meeting_hits = []
    if current_user.role in ("Admin", "Manager"):
        mts = (
            db.query(MeetingRecord)
            .filter(MeetingRecord.org_id == org_id, MeetingRecord.title.ilike(f"%{ql}%"))
            .limit(4)
            .all()
        )
        meeting_hits = [
            {"id": m.id, "title": m.title, "meeting_date": m.meeting_date, "link": "/meetings"}
            for m in mts
        ]

    return {
        "query": q.strip(),
        "tasks": task_hits,
        "projects": project_hits,
        "documents": doc_hits,
        "users": user_hits,
        "meetings": meeting_hits,
    }


# ---------------------------------------------------------------------------
# Notifications Center
# ---------------------------------------------------------------------------
@router.get("/api/notifications")
def list_notifications(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(Notification)
        .filter(
            Notification.org_id == current_user.org_id,
            (Notification.user_id == current_user.id) | (Notification.user_id.is_(None)),
        )
        .order_by(Notification.created_at.desc())
        .limit(30)
        .all()
    )
    unread_count = sum(1 for n in rows if not n.is_read)
    return {
        "unread_count": unread_count,
        "items": [
            {
                "id": n.id,
                "title": n.title,
                "message": n.message,
                "category": n.category,
                "link": n.link,
                "is_read": n.is_read,
                "created_at": n.created_at.isoformat() if n.created_at else None,
            }
            for n in rows
        ],
    }


@router.post("/api/notifications/{notif_id}/read")
def mark_notification_read(
    notif_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    n = (
        db.query(Notification)
        .filter(
            Notification.id == notif_id,
            Notification.org_id == current_user.org_id,
            (Notification.user_id == current_user.id) | (Notification.user_id.is_(None)),
        )
        .first()
    )
    if not n:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    n.is_read = True
    db.commit()
    return {"id": n.id, "is_read": True}


@router.post("/api/notifications/read-all")
def mark_all_notifications_read(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(Notification)
        .filter(
            Notification.org_id == current_user.org_id,
            (Notification.user_id == current_user.id) | (Notification.user_id.is_(None)),
            Notification.is_read == False,
        )
        .all()
    )
    for n in rows:
        n.is_read = True
    db.commit()
    return {"updated": len(rows)}


# ---------------------------------------------------------------------------
# Unified Approvals Center
# ---------------------------------------------------------------------------
@router.get("/api/approvals")
def get_pending_approvals_center(
    current_user: User = Depends(require_feature("approvals")),
    db: Session = Depends(get_db),
):
    is_approver = current_user.role in ("Admin", "Manager", "HR")
    org_id = current_user.org_id

    # Leave requests
    lv_query = db.query(LeaveRequest).filter(LeaveRequest.org_id == org_id)
    if not is_approver:
        lv_query = lv_query.filter(LeaveRequest.user_id == current_user.id)
    leaves = lv_query.order_by(LeaveRequest.created_at.desc()).limit(40).all()

    leave_items = [
        {
            "id": lv.id,
            "kind": "leave",
            "title": f"{lv.employee.name if lv.employee else 'Employee'} — {lv.leave_type}",
            "subtitle": f"{lv.start_date.isoformat()} to {lv.end_date.isoformat()} ({lv.days_count}d)",
            "reason": lv.reason,
            "status": lv.status,
            "requester_id": lv.user_id,
            "requester_name": lv.employee.name if lv.employee else "Unknown",
            "department": (lv.employee.department or "Operations") if lv.employee else "Operations",
            "can_act": is_approver and lv.status == "Pending" and lv.user_id != current_user.id,
            "created_at": lv.created_at.isoformat() if lv.created_at else None,
        }
        for lv in leaves
    ]

    # Tasks awaiting approval/review
    task_query = db.query(Task).filter(
        Task.org_id == org_id,
        Task.status.in_(["Pending Approval", "In Review"]),
    )
    if current_user.role == "Employee":
        task_query = task_query.filter(Task.assignee_id == current_user.id)
    pending_tasks = task_query.order_by(Task.id.desc()).all()

    task_items = [
        {
            "id": t.id,
            "kind": "task",
            "title": t.title,
            "subtitle": f"Project: {t.project.name if t.project else 'General'} • {t.priority} Priority • {t.estimated_hours}h",
            "reason": t.description or "Deliverable submitted for manager sign-off.",
            "status": t.status,
            "requester_id": t.assignee_id,
            "requester_name": t.assignee.name if t.assignee else "Unassigned",
            "department": (t.assignee.department or "Operations") if t.assignee else "Operations",
            "can_act": current_user.role in ("Admin", "Manager"),
            "created_at": t.created_at.isoformat() if t.created_at else None,
        }
        for t in pending_tasks
    ]

    return {
        "pending_leave_count": sum(1 for x in leave_items if x["status"] == "Pending"),
        "pending_task_count": len(task_items),
        "leave_requests": leave_items,
        "task_approvals": task_items,
    }
