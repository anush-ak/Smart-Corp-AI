import os
import re
import json
import shutil
import traceback
from datetime import datetime, date, timedelta, timezone
from typing import Optional, List, Dict, Any
from fastapi import (
    FastAPI,
    Depends,
    HTTPException,
    status,
    UploadFile,
    File,
    Form,
    Query,
    WebSocket,
    WebSocketDisconnect,
    Request,
)
from fastapi.responses import JSONResponse, FileResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session
from sqlalchemy.sql import func

from backend.config import ALLOWED_ORIGINS
from backend.database import SessionLocal, get_db, Base, engine, run_safe_migrations
from backend.models import (
    User,
    Organization,
    Project,
    Task,
    TaskActivity,
    AuditEvent,
    Document,
    CalendarEvent,
    LeaveBalance,
    LeaveRequest,
    PayrollRecord,
    Announcement,
)
from backend.auth import verify_password, create_access_token, decode_token_to_user, get_current_user, require_roles
from backend.permissions import can_access_document, require_feature
from backend.rag_service import (
    ingest_pdf,
    ingest_text_file,
    delete_document_chunks,
    ask_knowledge_base,
    search_knowledge_chunks,
    get_document_pages_from_store,
    summarize_document,
)
from backend.meeting_service import extract_tasks_from_notes, DraftTaskItem
from backend.email_service import compose_ai_message
from backend.seed import ensure_new_feature_defaults, DEFAULT_LEAVE_QUOTAS
from backend.services.ws_manager import manager
from backend.services.audit_service import (
    record_audit_sync,
    record_audit_and_broadcast,
    serialize_audit_event,
    create_notification,
)
from backend.routers.users_router import router as users_router, serialize_user, resolve_user_avatar_url
from backend.routers.projects_router import router as projects_router
from backend.routers.payroll_router import router as payroll_router
from backend.routers.intelligence_router import router as intelligence_router

app = FastAPI(
    title="SmartCorp AI API",
    description="Multi-tenant Enterprise Operations Copilot",
    version="2.0.0",
)

app.include_router(users_router)
app.include_router(projects_router)
app.include_router(payroll_router)
app.include_router(intelligence_router)

# Middleware (Starlette executes LIFO: last added is outermost)
_ORIGIN_REGEX = r"(https?://(localhost|127\.0\.0\.1)(:\d+)?)|(https://.*\.vercel\.app)"
_origin_pattern = re.compile(rf"^(?:{_ORIGIN_REGEX})$")
_merged_origins = list(
    dict.fromkeys(
        origin.strip().rstrip("/")
        for origin in [
            "https://smart-corp-ai.vercel.app",
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            "http://localhost:8000",
            "http://127.0.0.1:8000",
            *ALLOWED_ORIGINS,
        ]
        if origin and origin.strip()
    )
)


def _cors_headers_for_request(request: Request) -> Dict[str, str]:
    origin = (request.headers.get("origin") or "").strip().rstrip("/")
    if not origin:
        return {}
    if origin in _merged_origins or _origin_pattern.match(origin):
        return {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Credentials": "true",
            "Vary": "Origin",
        }
    return {}


app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_merged_origins,
    allow_origin_regex=_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    cors_headers = _cors_headers_for_request(request)
    if isinstance(exc, HTTPException):
        merged_headers = {**cors_headers, **(getattr(exc, "headers", None) or {})}
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.detail},
            headers=merged_headers or None,
        )
    traceback.print_exc()
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error"},
        headers=cors_headers or None,
    )


# Schemas
class LoginRequest(BaseModel):
    email: str
    password: str


class UserResponse(BaseModel):
    id: int
    email: str
    name: str
    role: str
    org_id: int
    org_name: str
    department: Optional[str] = None
    designation: Optional[str] = None
    phone: Optional[str] = None
    bio: Optional[str] = None
    has_avatar: bool = False
    avatar_url: Optional[str] = None

    class Config:
        from_attributes = True


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse


@app.get("/health")
@app.get("/api/health")
def health_check():
    return {
        "status": "ok",
        "app": "SmartCorp AI",
        "version": "2.0.0",
    }


@app.post("/api/auth/login", response_model=LoginResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    email_clean = payload.email.strip().lower()
    user = db.query(User).filter(func.lower(User.email) == email_clean).first()
    if not user or not verify_password(payload.password, user.hashed_password):
        if user:
            try:
                record_audit_sync(
                    db=db,
                    org_id=user.org_id,
                    user_id=user.id,
                    user_name=user.name,
                    action="USER_LOGIN_FAILED",
                    resource_type="auth",
                    resource_id=str(user.id),
                    details=f"Failed login attempt for {user.email}.",
                    status="FAILURE",
                )
            except Exception:
                db.rollback()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is deactivated. Contact your administrator.",
        )

    org = db.query(Organization).filter(Organization.id == user.org_id).first()
    org_name = org.name if org else "Unknown Organization"

    user.last_login = datetime.now(timezone.utc)
    db.commit()

    token = create_access_token(
        user_id=user.id,
        org_id=user.org_id,
        role=user.role,
        name=user.name,
        email=user.email,
    )

    try:
        record_audit_sync(
            db=db,
            org_id=user.org_id,
            user_id=user.id,
            user_name=user.name,
            action="USER_LOGIN",
            resource_type="auth",
            resource_id=str(user.id),
            details=f"User {user.name} ({user.role}) logged in successfully.",
            status="SUCCESS",
        )
    except Exception as e:
        db.rollback()
        print(f"Warning: Failed to log audit event: {e}")

    return {
        "access_token": token,
        "token_type": "bearer",
        "user": serialize_user(user, org_name),
    }


@app.post("/api/auth/logout")
async def logout_endpoint(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="USER_LOGOUT",
        resource_type="auth",
        resource_id=str(current_user.id),
        details=f"User {current_user.name} ({current_user.role}) signed out.",
        status="SUCCESS",
    )
    return {"logged_out": True}


@app.get("/api/auth/me", response_model=UserResponse)
def get_me(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    org = db.query(Organization).filter(Organization.id == current_user.org_id).first()
    org_name = org.name if org else "Unknown Organization"
    return serialize_user(current_user, org_name)


# Phase 2: Executive Dashboard & Audit Trail Schemas
class TaskStatusBreakdownItem(BaseModel):
    status: str
    count: int


class TeamWorkloadItem(BaseModel):
    user_id: int
    full_name: str
    role: str
    department: Optional[str] = None
    est_hours: float


class KpisResponse(BaseModel):
    active_projects: int
    overdue_tasks: int
    completed_tasks: int
    pending_approvals: int


class DashboardSummaryResponse(BaseModel):
    kpis: KpisResponse
    active_projects: int
    overdue_tasks: int
    completed_tasks: int
    pending_approvals: int
    task_status_breakdown: List[TaskStatusBreakdownItem]
    team_workload: List[TeamWorkloadItem]


class AuditEventResponse(BaseModel):
    id: int
    org_id: int
    user_id: Optional[int] = None
    user_name: Optional[str] = None
    action: str
    resource_type: Optional[str] = None
    resource_id: Optional[str] = None
    details: Optional[str] = None
    timestamp: datetime

    class Config:
        from_attributes = True


# Phase 2 Endpoints
@app.get("/api/dashboard/summary")
def get_dashboard_summary(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    org_id = current_user.org_id
    now = datetime.now(timezone.utc)

    # Base task & project queries
    all_org_tasks = db.query(Task).filter(Task.org_id == org_id).all()
    all_org_projects = db.query(Project).filter(Project.org_id == org_id).all()
    users = (
        db.query(User)
        .filter(User.org_id == org_id, User.is_active == True)
        .order_by(User.name.asc())
        .all()
    )
    user_map = {u.id: u for u in users}

    # Employees see personal metrics on primary KPIs when applicable, while Admin/Manager/HR see org-wide metrics
    scoped_tasks = (
        [t for t in all_org_tasks if t.assignee_id == current_user.id]
        if current_user.role == "Employee"
        else all_org_tasks
    )

    def _is_overdue(t: Task) -> bool:
        if t.status == "Done" or not t.due_date:
            return False
        dd = t.due_date.replace(tzinfo=timezone.utc) if t.due_date.tzinfo is None else t.due_date
        return dd < now

    total_tasks = len(scoped_tasks)
    completed_tasks = sum(1 for t in scoped_tasks if t.status == "Done")
    overdue_tasks = sum(1 for t in scoped_tasks if _is_overdue(t))
    pending_approvals = sum(1 for t in scoped_tasks if t.status in ("Pending Approval", "In Review"))
    active_projects = sum(1 for p in all_org_projects if p.status == "In Progress")

    # Task Status Breakdown for Donut Chart
    status_map = {
        "Todo": 0,
        "In Progress": 0,
        "Pending Approval": 0,
        "Done": 0,
    }
    for t in scoped_tasks:
        mapped_st = "Pending Approval" if t.status == "In Review" else t.status
        status_map[mapped_st] = status_map.get(mapped_st, 0) + 1

    ordered_statuses = ["Todo", "In Progress", "Pending Approval", "Done"]
    task_status_breakdown = [
        {"status": st, "count": status_map.get(st, 0)}
        for st in ordered_statuses
    ]

    # Team Workload
    team_workload = []
    for u in users:
        hours = sum(
            float(t.estimated_hours or 0.0)
            for t in all_org_tasks
            if t.assignee_id == u.id and t.status != "Done"
        )
        team_workload.append({
            "user_id": u.id,
            "full_name": u.name,
            "role": u.role,
            "department": u.department or "Operations",
            "avatar_url": resolve_user_avatar_url(u),
            "est_hours": round(float(hours), 1),
        })
    team_workload.sort(key=lambda x: x["est_hours"], reverse=True)

    # Completion Trend (Last 7 days deterministic from created_at / completed_at / due_date)
    completion_trend = []
    for offset in range(6, -1, -1):
        day_dt = (now - timedelta(days=offset)).date()
        created_cnt = sum(
            1
            for t in scoped_tasks
            if t.created_at and t.created_at.date() <= day_dt
        )
        done_cnt = sum(
            1
            for t in scoped_tasks
            if t.status == "Done" and (
                (t.completed_at and t.completed_at.date() <= day_dt)
                or (not t.completed_at and t.created_at and t.created_at.date() <= day_dt)
            )
        )
        completion_trend.append({
            "date": day_dt.strftime("%b %d"),
            "total": created_cnt,
            "completed": done_cnt,
        })

    # Project Health overview
    project_health = []
    for p in all_org_projects:
        pt = [t for t in all_org_tasks if t.project_id == p.id]
        pt_total = len(pt)
        pt_done = sum(1 for t in pt if t.status == "Done")
        pt_over = sum(1 for t in pt if _is_overdue(t))
        prog = round((pt_done / pt_total) * 100) if pt_total > 0 else (100 if p.status == "Completed" else 0)
        health = "Critical" if (pt_over >= 2 or p.status == "On Hold") else ("At Risk" if pt_over == 1 else "On Track")
        project_health.append({
            "id": p.id,
            "name": p.name,
            "status": p.status,
            "department": p.department or "Operations",
            "progress": prog,
            "health": health,
            "total_tasks": pt_total,
            "completed_tasks": pt_done,
            "overdue_tasks": pt_over,
            "deadline": p.deadline.isoformat() if p.deadline else None,
        })

    # Department performance
    dept_buckets: Dict[str, Dict[str, Any]] = {}
    for u in users:
        d = u.department or "Operations"
        dept_buckets.setdefault(d, {"department": d, "members": 0, "total_tasks": 0, "completed_tasks": 0, "active_hours": 0.0})
        dept_buckets[d]["members"] += 1
    for t in all_org_tasks:
        u = user_map.get(t.assignee_id) if t.assignee_id else None
        d = (u.department or "Operations") if u else "Unassigned"
        dept_buckets.setdefault(d, {"department": d, "members": 0, "total_tasks": 0, "completed_tasks": 0, "active_hours": 0.0})
        dept_buckets[d]["total_tasks"] += 1
        if t.status == "Done":
            dept_buckets[d]["completed_tasks"] += 1
        else:
            dept_buckets[d]["active_hours"] = round(dept_buckets[d]["active_hours"] + float(t.estimated_hours or 0.0), 1)
    department_performance = []
    for d in dept_buckets.values():
        rate = round((d["completed_tasks"] / d["total_tasks"]) * 100) if d["total_tasks"] > 0 else 0
        department_performance.append({**d, "completion_rate": rate})

    # Pending leave approvals count
    pending_leave_count = (
        db.query(LeaveRequest)
        .filter(LeaveRequest.org_id == org_id, LeaveRequest.status == "Pending")
        .count()
    )
    approved_leave_count = (
        db.query(LeaveRequest)
        .filter(LeaveRequest.org_id == org_id, LeaveRequest.status == "Approved")
        .count()
    )

    # Upcoming meetings & deadlines
    upcoming_cal = (
        db.query(CalendarEvent)
        .filter(CalendarEvent.org_id == org_id, CalendarEvent.end_time >= now)
        .order_by(CalendarEvent.start_time.asc())
        .limit(4)
        .all()
    )
    upcoming_items = [
        {
            "id": f"ev-{ev.id}",
            "title": ev.title,
            "type": ev.category,
            "date": ev.start_time.isoformat(),
            "meta": ev.location or "Workspace",
        }
        for ev in upcoming_cal
    ]
    for t in sorted([t for t in scoped_tasks if t.status != "Done" and t.due_date], key=lambda x: x.due_date)[:4]:
        upcoming_items.append({
            "id": f"task-{t.id}",
            "title": t.title,
            "type": "deadline",
            "date": t.due_date.isoformat(),
            "meta": f"{t.priority} priority",
        })
    upcoming_items.sort(key=lambda x: x["date"])
    upcoming_items = upcoming_items[:6]

    # Recent activities (Audit for Admin/Manager; own/project task activities for HR/Employee)
    recent_activities = []
    if current_user.role in ("Admin", "Manager"):
        evs = (
            db.query(AuditEvent)
            .filter(AuditEvent.org_id == org_id)
            .order_by(AuditEvent.timestamp.desc())
            .limit(8)
            .all()
        )
        recent_activities = [
            {
                "id": e.id,
                "actor": e.user_name or "System",
                "action": e.action,
                "details": e.details or e.action,
                "timestamp": e.timestamp.isoformat() if e.timestamp else now.isoformat(),
            }
            for e in evs
        ]
    else:
        acts = (
            db.query(TaskActivity)
            .filter(TaskActivity.org_id == org_id)
            .order_by(TaskActivity.created_at.desc())
            .limit(8)
            .all()
        )
        recent_activities = [
            {
                "id": a.id,
                "actor": a.user_name,
                "action": a.action,
                "details": a.details,
                "timestamp": a.created_at.isoformat() if a.created_at else now.isoformat(),
            }
            for a in acts
        ]

    # Announcements
    anns = (
        db.query(Announcement)
        .filter(Announcement.org_id == org_id)
        .order_by(Announcement.created_at.desc())
        .limit(3)
        .all()
    )
    announcements = [
        {
            "id": a.id,
            "title": a.title,
            "content": a.content,
            "priority": a.priority,
            "created_at": a.created_at.isoformat() if a.created_at else None,
        }
        for a in anns
    ]

    # Deterministic Business Insights (never fabricated!)
    insights: List[Dict[str, str]] = []
    if overdue_tasks > 0:
        insights.append({
            "severity": "critical",
            "title": f"{overdue_tasks} Overdue Deliverable{'s' if overdue_tasks > 1 else ''}",
            "detail": "Immediate triage recommended on past-due tasks to prevent milestone slippage.",
            "link": "/tasks?overdue=true",
        })
    overloaded = [w for w in team_workload if w["est_hours"] >= 36]
    if overloaded and current_user.role in ("Admin", "Manager"):
        insights.append({
            "severity": "warning",
            "title": f"Capacity Alert: {overloaded[0]['full_name']} at {overloaded[0]['est_hours']}h",
            "detail": "Exceeds 36h threshold against the 40h weekly benchmark. Consider rebalancing.",
            "link": "/project-intelligence",
        })
    if pending_leave_count > 0 and current_user.role in ("Admin", "Manager", "HR"):
        insights.append({
            "severity": "info",
            "title": f"{pending_leave_count} Pending Leave Request{'s' if pending_leave_count > 1 else ''}",
            "detail": "Awaiting manager/HR approval in the Approvals & Leave queue.",
            "link": "/approvals",
        })
    if not insights:
        insights.append({
            "severity": "positive",
            "title": "Operations On Track",
            "detail": f"{completed_tasks} of {total_tasks} tracked tasks completed with healthy capacity balance.",
            "link": "/tasks",
        })

    # Personal summary (Employee / HR / all roles)
    my_tasks_list = [t for t in all_org_tasks if t.assignee_id == current_user.id]
    my_balances = (
        db.query(LeaveBalance)
        .filter(LeaveBalance.org_id == org_id, LeaveBalance.user_id == current_user.id, LeaveBalance.year == now.year)
        .all()
    )
    my_latest_pay = (
        db.query(PayrollRecord)
        .filter(PayrollRecord.org_id == org_id, PayrollRecord.user_id == current_user.id)
        .order_by(PayrollRecord.pay_month.desc())
        .first()
    )
    my_summary = {
        "my_total_tasks": len(my_tasks_list),
        "my_completed_tasks": sum(1 for t in my_tasks_list if t.status == "Done"),
        "my_overdue_tasks": sum(1 for t in my_tasks_list if _is_overdue(t)),
        "my_open_hours": round(sum(float(t.estimated_hours or 0.0) for t in my_tasks_list if t.status != "Done"), 1),
        "my_leave_remaining": round(sum(max(0.0, float(b.total_days) - float(b.used_days)) for b in my_balances), 1),
        "latest_payslip_month": my_latest_pay.pay_month if my_latest_pay else None,
        "latest_payslip_status": my_latest_pay.status if my_latest_pay else None,
        "hr_pending_leaves": pending_leave_count,
        "hr_approved_leaves": approved_leave_count,
        "total_employees": len(users),
    }

    kpis_obj = {
        "total_tasks": total_tasks,
        "active_projects": active_projects,
        "overdue_tasks": overdue_tasks,
        "completed_tasks": completed_tasks,
        "pending_approvals": pending_approvals + (pending_leave_count if current_user.role in ("Admin", "Manager", "HR") else 0),
    }

    return {
        "kpis": kpis_obj,
        "total_tasks": total_tasks,
        "active_projects": active_projects,
        "overdue_tasks": overdue_tasks,
        "completed_tasks": completed_tasks,
        "pending_approvals": kpis_obj["pending_approvals"],
        "task_status_breakdown": task_status_breakdown,
        "team_workload": team_workload,
        "completion_trend": completion_trend,
        "project_health": project_health,
        "department_performance": department_performance,
        "upcoming_items": upcoming_items,
        "recent_activities": recent_activities,
        "announcements": announcements,
        "insights": insights,
        "my_summary": my_summary,
    }


@app.get("/api/audit-events")
def get_audit_events(
    q: Optional[str] = Query(None),
    user_id: Optional[int] = Query(None),
    action: Optional[str] = Query(None),
    status_filter: Optional[str] = Query(None, alias="status"),
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    limit: int = Query(150, ge=1, le=500),
    current_user: User = Depends(require_roles("Admin", "Manager")),
    _: User = Depends(require_feature("audit_trail")),
    db: Session = Depends(get_db),
):
    query = db.query(AuditEvent).filter(AuditEvent.org_id == current_user.org_id)
    if user_id:
        query = query.filter(AuditEvent.user_id == user_id)
    if action and action != "All":
        query = query.filter(AuditEvent.action == action)
    if status_filter and status_filter != "All":
        query = query.filter(AuditEvent.status == status_filter)
    if start_date:
        start_dt = datetime.combine(start_date, datetime.min.time(), tzinfo=timezone.utc)
        query = query.filter(AuditEvent.timestamp >= start_dt)
    if end_date:
        end_dt = datetime.combine(end_date, datetime.max.time(), tzinfo=timezone.utc)
        query = query.filter(AuditEvent.timestamp <= end_dt)

    events = query.order_by(AuditEvent.timestamp.desc()).limit(limit).all()
    serialized = [serialize_audit_event(ev) for ev in events]
    if q and q.strip():
        ql = q.strip().lower()
        serialized = [
            e
            for e in serialized
            if ql in (e["details"] or "").lower()
            or ql in (e["action"] or "").lower()
            or ql in (e["user_name"] or "").lower()
            or ql in (e["resource_type"] or "").lower()
        ]
    return serialized


def _background_bootstrap():
    """Fast, idempotent startup bootstrap. Never crashes the FastAPI process if DB/Neon is waking up."""
    try:
        already_seeded = False
        has_feature_config = False
        try:
            db = SessionLocal()
            try:
                org_row = db.execute(
                    text("SELECT 1 FROM organizations WHERE name = 'Acme Corp' LIMIT 1")
                ).first()
                already_seeded = org_row is not None
                if already_seeded:
                    fp_row = db.execute(text("SELECT 1 FROM feature_permissions LIMIT 1")).first()
                    has_feature_config = fp_row is not None
            finally:
                db.close()
        except Exception as probe_err:
            print(f"Startup DB readiness check notice (Neon may be waking up): {probe_err}")
            already_seeded = False

        if not already_seeded:
            try:
                Base.metadata.create_all(bind=engine)
                run_safe_migrations()
                print("Base.metadata.create_all and safe migrations executed successfully.")
            except Exception as ddl_err:
                print(f"Base.metadata.create_all notice: {ddl_err}")

            try:
                db = SessionLocal()
                try:
                    user_count = db.query(User).count()
                finally:
                    db.close()

                if user_count == 0:
                    print("Database empty: running seed_database()...")
                    from backend.seed import seed_database
                    seed_database()
                ensure_new_feature_defaults()
            except Exception as seed_err:
                print(f"Startup database seeding check error: {seed_err}")

            # Ensure metadata records exist in PostgreSQL documents table for Org 1 without initializing ChromaDB
            try:
                demo_dir = os.path.join(os.path.dirname(__file__), "demo_docs")
                pdf_hr = os.path.join(demo_dir, "HR_Leave_Policy.pdf")
                pdf_remote = os.path.join(demo_dir, "Remote_Work_Policy.pdf")
                db = SessionLocal()
                try:
                    admin_user = db.query(User).filter(User.org_id == 1, User.role == "Admin").first()
                    admin_id = admin_user.id if admin_user else None
                    demo_files = [
                        ("HR_Leave_Policy.pdf", "HR Leave & Time-Off Policy", "HR & People Ops", pdf_hr),
                        ("Remote_Work_Policy.pdf", "Remote & Hybrid Work Policy", "Operations", pdf_remote),
                    ]
                    for fn, title, cat, path in demo_files:
                        existing = db.query(Document).filter(Document.org_id == 1, Document.filename == fn).first()
                        if not existing:
                            chunk_count = 11 if "Leave" in fn else 10
                            size = os.path.getsize(path) if os.path.exists(path) else 0
                            db.add(
                                Document(
                                    org_id=1,
                                    uploaded_by=admin_id,
                                    title=title,
                                    filename=fn,
                                    file_path=path,
                                    file_size=size,
                                    category=cat,
                                    chunk_count=chunk_count,
                                )
                            )
                    db.commit()
                finally:
                    db.close()
            except Exception as doc_err:
                print(f"Startup document metadata sync notice: {doc_err}")
        else:
            try:
                run_safe_migrations()
            except Exception as mig_err:
                print(f"Startup safe migration notice: {mig_err}")
            if not has_feature_config:
                try:
                    ensure_new_feature_defaults()
                except Exception as feat_err:
                    print(f"Startup feature defaults notice: {feat_err}")
            print("Fast startup: Acme Corp already seeded, skipped heavy seeders.")
    except Exception as boot_err:
        print(f"Startup background bootstrap caught unexpected error: {boot_err}")


@app.on_event("startup")
def on_startup():
    import threading
    try:
        threading.Thread(target=_background_bootstrap, daemon=True).start()
    except Exception as start_err:
        print(f"Failed to start background bootstrap thread: {start_err}")


# Phase 3: Document Ingestion & RAG Knowledge Schemas
class DocumentResponse(BaseModel):
    id: int
    org_id: int
    title: str
    filename: str
    file_size: int
    category: str
    access_level: str = "all"
    description: Optional[str] = None
    chunk_count: int
    created_at: datetime
    uploaded_by: Optional[int] = None
    uploader_name: Optional[str] = None

    class Config:
        from_attributes = True


class KnowledgeAskRequest(BaseModel):
    question: str


class CitationItem(BaseModel):
    id: str
    filename: str
    page: int
    excerpt: str
    access_level: str = "all"


class RelatedDocumentItem(BaseModel):
    id: int
    title: str
    filename: str
    category: str


class KnowledgeAskResponse(BaseModel):
    answer: str
    citations: List[CitationItem]
    related_documents: List[RelatedDocumentItem] = []
    has_evidence: bool = True


def _allowed_org_docs(db: Session, user: User) -> List[Document]:
    docs = (
        db.query(Document)
        .filter(Document.org_id == user.org_id)
        .order_by(Document.created_at.desc())
        .all()
    )
    return [d for d in docs if can_access_document(user.role, d.access_level)]


# Phase 3 Endpoints
@app.get("/api/documents", response_model=List[DocumentResponse])
def get_documents(
    current_user: User = Depends(require_feature("company_brain")),
    db: Session = Depends(get_db),
):
    docs = _allowed_org_docs(db, current_user)
    res = []
    for d in docs:
        uploader = db.query(User).filter(User.id == d.uploaded_by).first() if d.uploaded_by else None
        res.append(
            DocumentResponse(
                id=d.id,
                org_id=d.org_id,
                title=d.title,
                filename=d.filename,
                file_size=d.file_size,
                category=d.category,
                access_level=d.access_level or "all",
                description=d.description,
                chunk_count=d.chunk_count,
                created_at=d.created_at,
                uploaded_by=d.uploaded_by,
                uploader_name=uploader.name if uploader else "System / HR",
            )
        )
    return res


@app.post("/api/documents/upload", response_model=DocumentResponse)
async def upload_document(
    file: UploadFile = File(...),
    title: Optional[str] = Form(None),
    category: Optional[str] = Form("General Policy"),
    access_level: Optional[str] = Form("all"),
    description: Optional[str] = Form(None),
    current_user: User = Depends(require_roles("Admin", "HR")),
    _: User = Depends(require_feature("company_brain_upload")),
    db: Session = Depends(get_db),
):
    import re as _re
    raw_name = os.path.basename(file.filename or "")
    safe_name = _re.sub(r"[^A-Za-z0-9._-]", "_", raw_name)
    lower_name = safe_name.lower()
    if not (lower_name.endswith(".pdf") or lower_name.endswith(".txt") or lower_name.endswith(".md")):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Supported formats are PDF (.pdf), Text (.txt), and Markdown (.md).",
        )

    file_bytes = await file.read()
    if len(file_bytes) == 0 or len(file_bytes) > 10 * 1024 * 1024:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Document size must be between 1 byte and 10 MB.",
        )
    if lower_name.endswith(".pdf") and not file_bytes.startswith(b"%PDF-"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid PDF file header.",
        )

    # Secure storage directory per tenant
    upload_dir = os.path.join(os.path.dirname(__file__), "uploads", f"org_{current_user.org_id}")
    os.makedirs(upload_dir, exist_ok=True)
    file_path = os.path.join(upload_dir, safe_name)

    try:
        with open(file_path, "wb") as buffer:
            buffer.write(file_bytes)
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to save file: {e}",
        )

    valid_levels = {"all", "managers", "hr_admin", "management", "hr_only", "admin_only"}
    clean_access = access_level if access_level in valid_levels else "all"

    # Run ingestion with strict tenant isolation & ACL metadata
    try:
        if lower_name.endswith(".pdf"):
            chunk_count = ingest_pdf(
                file_path=file_path,
                filename=safe_name,
                org_id=current_user.org_id,
                access_level=clean_access,
            )
        else:
            chunk_count = ingest_text_file(
                file_path=file_path,
                filename=safe_name,
                org_id=current_user.org_id,
                access_level=clean_access,
            )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Failed to parse and index document: {e}",
        )

    file_size = os.path.getsize(file_path)
    doc_title = title.strip() if title and title.strip() else os.path.splitext(safe_name)[0].replace("_", " ")

    doc_record = (
        db.query(Document)
        .filter(Document.org_id == current_user.org_id, Document.filename == safe_name)
        .first()
    )
    if doc_record:
        doc_record.title = doc_title
        doc_record.file_path = file_path
        doc_record.file_size = file_size
        doc_record.category = category or "General Policy"
        doc_record.access_level = clean_access
        doc_record.description = (description or "").strip() or None
        doc_record.chunk_count = chunk_count
        doc_record.uploaded_by = current_user.id
    else:
        doc_record = Document(
            org_id=current_user.org_id,
            uploaded_by=current_user.id,
            title=doc_title,
            filename=safe_name,
            file_path=file_path,
            file_size=file_size,
            category=category or "General Policy",
            access_level=clean_access,
            description=(description or "").strip() or None,
            chunk_count=chunk_count,
        )
        db.add(doc_record)

    db.commit()
    db.refresh(doc_record)

    try:
        await record_audit_and_broadcast(
            db=db,
            user=current_user,
            action="DOCUMENT_UPLOAD",
            resource_type="document",
            resource_id=str(doc_record.id),
            details=f"Uploaded and indexed '{safe_name}' ({chunk_count} chunks, access={clean_access}).",
            new_values={"title": doc_title, "access_level": clean_access},
        )
    except Exception as e:
        db.rollback()
        print(f"Warning: Failed to log audit event: {e}")

    return DocumentResponse(
        id=doc_record.id,
        org_id=doc_record.org_id,
        title=doc_record.title,
        filename=doc_record.filename,
        file_size=doc_record.file_size,
        category=doc_record.category,
        access_level=doc_record.access_level,
        description=doc_record.description,
        chunk_count=doc_record.chunk_count,
        created_at=doc_record.created_at,
        uploaded_by=doc_record.uploaded_by,
        uploader_name=current_user.name,
    )


@app.post("/api/knowledge/ask", response_model=KnowledgeAskResponse)
def ask_knowledge(
    payload: KnowledgeAskRequest,
    current_user: User = Depends(require_feature("company_brain")),
    db: Session = Depends(get_db),
):
    allowed_docs = _allowed_org_docs(db, current_user)
    allowed_filenames = {d.filename for d in allowed_docs}
    doc_acl_map = {d.filename: (d.access_level or "all") for d in allowed_docs}

    result = ask_knowledge_base(
        question=payload.question,
        org_id=current_user.org_id,
        allowed_filenames=allowed_filenames,
        user_role=current_user.role,
    )
    citations = [
        CitationItem(
            id=c["id"],
            filename=c["filename"],
            page=c["page"],
            excerpt=c["excerpt"],
            access_level=doc_acl_map.get(c["filename"], c.get("access_level", "all")),
        )
        for c in result["citations"]
    ]
    cited_filenames = list({c.filename for c in citations})
    related_docs: List[RelatedDocumentItem] = []
    if cited_filenames:
        for d in allowed_docs:
            if d.filename in cited_filenames:
                related_docs.append(
                    RelatedDocumentItem(
                        id=d.id,
                        title=d.title,
                        filename=d.filename,
                        category=d.category,
                    )
                )
    has_evidence = (
        len(citations) > 0
        and "Insufficient evidence in uploaded documents." not in result["answer"]
    )
    return KnowledgeAskResponse(
        answer=result["answer"],
        citations=citations,
        related_documents=related_docs,
        has_evidence=has_evidence,
    )


@app.get("/api/documents/search")
def search_documents_and_knowledge(
    q: str = Query(..., min_length=1),
    current_user: User = Depends(require_feature("company_brain")),
    db: Session = Depends(get_db),
):
    clean_q = q.strip()
    allowed_docs = _allowed_org_docs(db, current_user)
    allowed_filenames = {d.filename for d in allowed_docs}
    matched_docs = [
        {
            "id": d.id,
            "title": d.title,
            "filename": d.filename,
            "category": d.category,
            "access_level": d.access_level or "all",
            "chunk_count": d.chunk_count,
            "file_size": d.file_size,
            "created_at": d.created_at,
        }
        for d in allowed_docs
        if clean_q.lower() in d.title.lower()
        or clean_q.lower() in d.filename.lower()
        or clean_q.lower() in d.category.lower()
    ]
    chunk_matches = search_knowledge_chunks(
        query=clean_q,
        org_id=current_user.org_id,
        n_results=6,
        allowed_filenames=allowed_filenames,
    )
    return {
        "query": clean_q,
        "documents": matched_docs,
        "chunks": chunk_matches,
    }


@app.get("/api/documents/{doc_id}")
def get_document_detail(
    doc_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doc = (
        db.query(Document)
        .filter(Document.id == doc_id, Document.org_id == current_user.org_id)
        .first()
    )
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    if not can_access_document(current_user.role, doc.access_level):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You do not have permission to view this restricted document.")

    uploader = db.query(User).filter(User.id == doc.uploaded_by).first() if doc.uploaded_by else None
    pages = get_document_pages_from_store(
        filename=doc.filename,
        org_id=current_user.org_id,
        file_path=doc.file_path,
    )
    has_pdf_file = bool(doc.file_path and os.path.exists(doc.file_path))

    allowed_related = [
        r for r in _allowed_org_docs(db, current_user) if r.id != doc.id
    ][:4]

    return {
        "id": doc.id,
        "org_id": doc.org_id,
        "title": doc.title,
        "filename": doc.filename,
        "file_size": doc.file_size,
        "category": doc.category,
        "access_level": doc.access_level or "all",
        "description": doc.description,
        "chunk_count": doc.chunk_count,
        "created_at": doc.created_at,
        "uploader_name": uploader.name if uploader else "System / HR",
        "has_pdf_file": has_pdf_file,
        "pages": pages,
        "related_documents": [
            {"id": r.id, "title": r.title, "filename": r.filename, "category": r.category}
            for r in allowed_related
        ],
    }


@app.post("/api/documents/{doc_id}/summarize")
def summarize_org_document(
    doc_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doc = (
        db.query(Document)
        .filter(Document.id == doc_id, Document.org_id == current_user.org_id)
        .first()
    )
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    if not can_access_document(current_user.role, doc.access_level):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to restricted document.")

    summary = summarize_document(
        filename=doc.filename,
        title=doc.title,
        org_id=current_user.org_id,
        file_path=doc.file_path,
    )
    return {
        "document_id": doc.id,
        "title": doc.title,
        "filename": doc.filename,
        "summary": summary,
    }


@app.get("/api/documents/{doc_id}/download")
def download_org_document(
    doc_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doc = (
        db.query(Document)
        .filter(Document.id == doc_id, Document.org_id == current_user.org_id)
        .first()
    )
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
    if not can_access_document(current_user.role, doc.access_level):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to restricted document.")
    if not doc.file_path or not os.path.exists(doc.file_path):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Original document binary is not on disk; view indexed pages in Company Brain.",
        )
    media = "application/pdf" if doc.filename.lower().endswith(".pdf") else "text/plain"
    return FileResponse(
        path=doc.file_path,
        media_type=media,
        filename=doc.filename,
    )


@app.delete("/api/documents/{doc_id}")
async def delete_org_document(
    doc_id: int,
    current_user: User = Depends(require_roles("Admin", "HR")),
    db: Session = Depends(get_db),
):
    doc = (
        db.query(Document)
        .filter(Document.id == doc_id, Document.org_id == current_user.org_id)
        .first()
    )
    if not doc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")

    fn = doc.filename
    if doc.file_path and os.path.exists(doc.file_path) and "demo_docs" not in doc.file_path:
        try:
            os.remove(doc.file_path)
        except Exception:
            pass
    delete_document_chunks(fn, current_user.org_id)
    db.delete(doc)
    db.commit()

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="DOCUMENT_DELETED",
        resource_type="document",
        resource_id=str(doc_id),
        details=f"{current_user.name} deleted document '{fn}'.",
    )
    return {"deleted": True, "id": doc_id}


# =============================================================================
# Phase 4: Real-Time WebSockets & Task Management
# =============================================================================

@app.websocket("/ws/{org_id}")
async def websocket_endpoint(websocket: WebSocket, org_id: int, token: Optional[str] = Query(None)):
    # Strictly verify JWT and tenant org_id membership before accepting socket
    db = SessionLocal()
    try:
        user = decode_token_to_user(token or "", db) if token else None
    finally:
        db.close()

    if not user or user.org_id != org_id:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    await manager.connect(org_id, websocket)
    try:
        while True:
            data = await websocket.receive_text()
            if data == "ping":
                await websocket.send_text("pong")
    except (WebSocketDisconnect, Exception):
        manager.disconnect(org_id, websocket)


# Phase 4 Schemas
class MeetingExtractRequest(BaseModel):
    notes: str


class MeetingExtractResponse(BaseModel):
    tasks: List[DraftTaskItem]


class BatchTaskItem(BaseModel):
    title: str
    assignee: Optional[str] = "Unassigned"
    priority: Optional[str] = "Medium"
    due_date: Optional[str] = None
    est_hours: Optional[float] = 4.0
    project_id: Optional[int] = None
    description: Optional[str] = None


class BatchTaskCreateRequest(BaseModel):
    tasks: List[BatchTaskItem]


class SubtaskItem(BaseModel):
    id: str
    title: str
    completed: bool = False


class TaskResponse(BaseModel):
    id: int
    org_id: int
    project_id: Optional[int] = None
    project_name: Optional[str] = None
    assignee_id: Optional[int] = None
    assignee_name: Optional[str] = None
    assignee_role: Optional[str] = None
    assignee_avatar_url: Optional[str] = None
    title: str
    description: Optional[str] = None
    status: str
    priority: str
    estimated_hours: float
    logged_hours: float = 0.0
    subtasks: List[SubtaskItem] = []
    comments_count: int = 0
    due_date: Optional[datetime] = None
    created_at: datetime

    class Config:
        from_attributes = True


class TaskUpdateRequest(BaseModel):
    status: Optional[str] = None
    assignee_id: Optional[int] = None
    assignee_name: Optional[str] = None
    project_id: Optional[int] = None
    priority: Optional[str] = None
    estimated_hours: Optional[float] = None
    logged_hours: Optional[float] = None
    subtasks: Optional[List[SubtaskItem]] = None
    due_date: Optional[str] = None
    title: Optional[str] = None
    description: Optional[str] = None


def serialize_task(task: Task) -> TaskResponse:
    project_name = task.project.name if task.project else None
    assignee_name = task.assignee.name if task.assignee else "Unassigned"
    assignee_role = task.assignee.role if task.assignee else None
    assignee_avatar = resolve_user_avatar_url(task.assignee)
    raw_subtasks = getattr(task, "subtasks_json", None) or "[]"
    try:
        parsed_subtasks = [SubtaskItem(**s) for s in json.loads(raw_subtasks) if isinstance(s, dict)]
    except Exception:
        parsed_subtasks = []
    comments_cnt = len(task.comments) if getattr(task, "comments", None) is not None else 0
    return TaskResponse(
        id=task.id,
        org_id=task.org_id,
        project_id=task.project_id,
        project_name=project_name,
        assignee_id=task.assignee_id,
        assignee_name=assignee_name,
        assignee_role=assignee_role,
        assignee_avatar_url=assignee_avatar,
        title=task.title,
        description=task.description,
        status=task.status,
        priority=task.priority,
        estimated_hours=float(task.estimated_hours or 0.0),
        logged_hours=float(getattr(task, "logged_hours", 0.0) or 0.0),
        subtasks=parsed_subtasks,
        comments_count=comments_cnt,
        due_date=task.due_date,
        created_at=task.created_at,
    )


@app.post("/api/meetings/extract", response_model=MeetingExtractResponse)
def extract_meeting_action_items(
    payload: MeetingExtractRequest,
    current_user: User = Depends(require_roles("Admin", "Manager")),
    _: User = Depends(require_feature("meeting_intelligence")),
    db: Session = Depends(get_db),
):
    users = (
        db.query(User)
        .filter(User.org_id == current_user.org_id, User.is_active == True)
        .all()
    )
    team_members = [u.name for u in users]
    draft_tasks = extract_tasks_from_notes(payload.notes, team_members)
    return MeetingExtractResponse(tasks=draft_tasks)


@app.post("/api/tasks/batch", response_model=List[TaskResponse])
async def create_tasks_batch(
    payload: BatchTaskCreateRequest,
    current_user: User = Depends(require_roles("Admin", "Manager")),
    db: Session = Depends(get_db),
):
    if not payload.tasks:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No tasks provided for batch creation",
        )

    org_users = (
        db.query(User)
        .filter(User.org_id == current_user.org_id, User.is_active == True)
        .all()
    )
    user_by_name = {u.name.lower(): u for u in org_users}
    user_by_first_name = {u.name.split()[0].lower(): u for u in org_users}

    default_project = (
        db.query(Project)
        .filter(Project.org_id == current_user.org_id, Project.status == "In Progress")
        .first()
    )
    if not default_project:
        default_project = db.query(Project).filter(Project.org_id == current_user.org_id).first()

    created_tasks: List[Task] = []

    for item in payload.tasks:
        assignee_id = None
        if item.assignee and item.assignee != "Unassigned":
            norm = item.assignee.strip().lower()
            matched_user = user_by_name.get(norm) or user_by_first_name.get(norm.split()[0])
            if matched_user:
                assignee_id = matched_user.id

        parsed_due = None
        if item.due_date:
            try:
                if len(item.due_date) == 10:
                    parsed_due = datetime.strptime(item.due_date, "%Y-%m-%d").replace(tzinfo=timezone.utc)
                else:
                    parsed_due = datetime.fromisoformat(item.due_date.replace("Z", "+00:00"))
            except Exception:
                parsed_due = None

        target_project_id = item.project_id or (default_project.id if default_project else None)

        task = Task(
            org_id=current_user.org_id,
            project_id=target_project_id,
            assignee_id=assignee_id,
            title=item.title.strip(),
            description=item.description,
            status="Todo",
            priority=item.priority or "Medium",
            estimated_hours=float(item.est_hours or 4.0),
            due_date=parsed_due,
        )
        db.add(task)
        created_tasks.append(task)

    db.commit()

    for t in created_tasks:
        db.refresh(t)

    audit_log = AuditEvent(
        org_id=current_user.org_id,
        user_id=current_user.id,
        user_name=current_user.name,
        action="TASKS_BATCH_CREATED",
        resource_type="task",
        resource_id=str(created_tasks[0].id) if created_tasks else "batch",
        details=f"Created {len(created_tasks)} tasks from meeting extraction.",
    )
    db.add(audit_log)
    db.commit()
    db.refresh(audit_log)

    serialized_tasks = [serialize_task(t) for t in created_tasks]
    task_dicts = [t.model_dump(mode="json") for t in serialized_tasks]

    # Broadcast to org via WebSocket
    await manager.broadcast_to_org(current_user.org_id, {
        "type": "TASK_UPDATED",
        "payload": task_dicts,
    })
    await manager.broadcast_to_org(current_user.org_id, {
        "type": "AUDIT_EVENT",
        "payload": {
            "id": audit_log.id,
            "org_id": audit_log.org_id,
            "user_id": audit_log.user_id,
            "user_name": audit_log.user_name,
            "action": audit_log.action,
            "resource_type": audit_log.resource_type,
            "resource_id": audit_log.resource_id,
            "details": audit_log.details,
            "timestamp": audit_log.timestamp.isoformat() if audit_log.timestamp else datetime.now(timezone.utc).isoformat(),
        },
    })

    return serialized_tasks


@app.get("/api/tasks", response_model=List[TaskResponse])
def get_tasks(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    tasks = (
        db.query(Task)
        .filter(Task.org_id == current_user.org_id)
        .order_by(Task.id.desc())
        .all()
    )
    return [serialize_task(t) for t in tasks]


@app.patch("/api/tasks/{task_id}", response_model=TaskResponse)
async def update_task(
    task_id: int,
    payload: TaskUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task = db.query(Task).filter(Task.id == task_id, Task.org_id == current_user.org_id).first()
    if not task:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Task not found",
        )

    # Permission check:
    # Employees can update their own tasks; Admin/Manager can update any.
    if current_user.role == "Employee" and task.assignee_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Employees can only update tasks assigned to them",
        )

    details_parts = []

    if payload.status is not None:
        old_status = task.status
        task.status = payload.status
        details_parts.append(f"status from '{old_status}' to '{payload.status}'")

    if payload.assignee_id is not None:
        if current_user.role not in ["Admin", "Manager"] and payload.assignee_id != task.assignee_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only Admins and Managers can reassign tasks",
            )
        target_user = db.query(User).filter(User.id == payload.assignee_id, User.org_id == current_user.org_id).first()
        if target_user or payload.assignee_id == 0:
            task.assignee_id = target_user.id if target_user else None
            details_parts.append(f"assignee to '{target_user.name if target_user else 'Unassigned'}'")
    elif payload.assignee_name is not None:
        if current_user.role not in ["Admin", "Manager"]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only Admins and Managers can reassign tasks",
            )
        if payload.assignee_name == "Unassigned":
            task.assignee_id = None
            details_parts.append("assignee to 'Unassigned'")
        else:
            target_user = (
                db.query(User)
                .filter(User.org_id == current_user.org_id, User.name.ilike(f"%{payload.assignee_name}%"))
                .first()
            )
            if target_user:
                task.assignee_id = target_user.id
                details_parts.append(f"assignee to '{target_user.name}'")

    if payload.priority is not None:
        task.priority = payload.priority
        details_parts.append(f"priority to '{payload.priority}'")

    if payload.estimated_hours is not None:
        task.estimated_hours = float(payload.estimated_hours)
        details_parts.append(f"est hours to '{payload.estimated_hours}'")

    if payload.logged_hours is not None:
        task.logged_hours = max(0.0, float(payload.logged_hours))
        details_parts.append(f"logged hours to '{task.logged_hours}h'")

    if payload.subtasks is not None:
        task.subtasks_json = json.dumps([s.model_dump() for s in payload.subtasks])
        done_cnt = sum(1 for s in payload.subtasks if s.completed)
        details_parts.append(f"subtasks ({done_cnt}/{len(payload.subtasks)} done)")

    if payload.project_id is not None:
        if payload.project_id == 0:
            task.project_id = None
        else:
            proj = db.query(Project).filter(Project.id == payload.project_id, Project.org_id == current_user.org_id).first()
            if proj:
                task.project_id = proj.id
                details_parts.append(f"project to '{proj.name}'")

    if payload.title is not None:
        task.title = payload.title.strip()

    if payload.description is not None:
        task.description = payload.description.strip() or None

    if payload.due_date is not None:
        try:
            if payload.due_date:
                if len(payload.due_date) == 10:
                    task.due_date = datetime.strptime(payload.due_date, "%Y-%m-%d").replace(tzinfo=timezone.utc)
                else:
                    task.due_date = datetime.fromisoformat(payload.due_date.replace("Z", "+00:00"))
            else:
                task.due_date = None
        except Exception:
            pass

    db.commit()
    db.refresh(task)

    change_desc = ", ".join(details_parts) if details_parts else "updated task details"
    if payload.status == "Done":
        task.completed_at = datetime.now(timezone.utc)
        db.commit()

    db.add(
        TaskActivity(
            org_id=current_user.org_id,
            task_id=task.id,
            user_id=current_user.id,
            user_name=current_user.name,
            action="UPDATED",
            details=change_desc,
        )
    )
    db.commit()

    audit_log = record_audit_sync(
        db=db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        user_name=current_user.name,
        action="TASK_UPDATED",
        resource_type="task",
        resource_id=str(task.id),
        details=f"{current_user.name} ({current_user.role}) updated task #{task.id} '{task.title}': {change_desc}.",
        new_values={"status": task.status, "priority": task.priority, "assignee_id": task.assignee_id},
    )

    resp = serialize_task(task)
    resp_dict = resp.model_dump(mode="json")

    await manager.broadcast_to_org(current_user.org_id, {
        "type": "TASK_UPDATED",
        "payload": resp_dict,
    })
    await manager.broadcast_to_org(current_user.org_id, {
        "type": "AUDIT_EVENT",
        "payload": serialize_audit_event(audit_log),
    })

    return resp


async def _record_audit_and_broadcast(
    db: Session,
    user: User,
    action: str,
    resource_type: str,
    resource_id: str,
    details: str,
    ws_event_type: Optional[str] = None,
    ws_payload: Optional[Any] = None,
):
    await record_audit_and_broadcast(
        db=db,
        user=user,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        details=details,
        ws_event_type=ws_event_type,
        ws_payload=ws_payload,
    )


# =============================================================================
# Phase 5: Team Directory
# =============================================================================
@app.get("/api/team")
def get_team_directory(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    users = (
        db.query(User)
        .filter(User.org_id == current_user.org_id, User.is_active == True)
        .order_by(User.name.asc())
        .all()
    )
    res = []
    for u in users:
        active_hours = (
            db.query(func.coalesce(func.sum(Task.estimated_hours), 0.0))
            .filter(
                Task.org_id == current_user.org_id,
                Task.assignee_id == u.id,
                Task.status != "Done",
            )
            .scalar()
        )
        open_tasks = (
            db.query(func.count(Task.id))
            .filter(
                Task.org_id == current_user.org_id,
                Task.assignee_id == u.id,
                Task.status != "Done",
            )
            .scalar()
        )
        res.append({
            "id": u.id,
            "name": u.name,
            "email": u.email,
            "role": u.role,
            "department": u.department or "Operations",
            "designation": u.designation or u.role,
            "has_avatar": bool(resolve_user_avatar_url(u)),
            "avatar_url": resolve_user_avatar_url(u),
            "est_hours": round(float(active_hours or 0.0), 1),
            "open_tasks": int(open_tasks or 0),
        })
    return res


# =============================================================================
# Phase 6: AI Email & Message Writer
# =============================================================================
class EmailWriterRequest(BaseModel):
    description: str = Field(..., min_length=3, max_length=4000)
    message_type: str = "Professional email"
    tone: str = "Professional"
    recipient: Optional[str] = None
    subject: Optional[str] = None
    important_points: Optional[str] = None
    action: str = "generate"  # generate, rewrite, shorten, improve, regenerate
    current_draft: Optional[str] = None


class EmailWriterResponse(BaseModel):
    subject: str
    body: str
    message_type: str
    tone: str
    action: str


@app.post("/api/ai/email-writer", response_model=EmailWriterResponse)
async def generate_email_message(
    payload: EmailWriterRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    org = db.query(Organization).filter(Organization.id == current_user.org_id).first()
    org_name = org.name if org else "SmartCorp"

    result = compose_ai_message(
        description=payload.description,
        message_type=payload.message_type,
        tone=payload.tone,
        recipient=payload.recipient,
        subject=payload.subject,
        important_points=payload.important_points,
        action=payload.action,
        current_draft=payload.current_draft,
        sender_name=current_user.name,
        sender_role=current_user.role,
        org_name=org_name,
    )

    try:
        await _record_audit_and_broadcast(
            db=db,
            user=current_user,
            action="EMAIL_DRAFT_GENERATED",
            resource_type="ai_writer",
            resource_id=payload.action,
            details=f"{current_user.name} ran AI Email Writer ({payload.action}: {payload.message_type}, tone={payload.tone}).",
        )
    except Exception as audit_err:
        db.rollback()
        print(f"Email writer audit warning: {audit_err}")

    return EmailWriterResponse(
        subject=result["subject"],
        body=result["body"],
        message_type=payload.message_type,
        tone=payload.tone,
        action=payload.action,
    )


# =============================================================================
# Phase 7: Smart Calendar (Events + Integrated Task Deadlines + Approved Leaves)
# =============================================================================
VALID_EVENT_CATEGORIES = {"meeting", "deadline", "review", "company", "focus"}


class CalendarEventCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    category: str = "meeting"
    start_time: datetime
    end_time: datetime
    all_day: bool = False
    location: Optional[str] = None
    attendees: List[str] = []


class CalendarEventUpdateRequest(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=255)
    description: Optional[str] = None
    category: Optional[str] = None
    start_time: Optional[datetime] = None
    end_time: Optional[datetime] = None
    all_day: Optional[bool] = None
    location: Optional[str] = None
    attendees: Optional[List[str]] = None


def _parse_attendees(raw: Optional[str]) -> List[str]:
    if not raw:
        return []
    try:
        data = json.loads(raw)
        return [str(x) for x in data] if isinstance(data, list) else []
    except Exception:
        return []


def _serialize_calendar_event(ev: CalendarEvent, creator_name: Optional[str] = None) -> Dict[str, Any]:
    return {
        "id": f"event-{ev.id}",
        "source": "event",
        "source_id": ev.id,
        "org_id": ev.org_id,
        "title": ev.title,
        "description": ev.description,
        "category": ev.category,
        "start_time": ev.start_time.isoformat() if ev.start_time else None,
        "end_time": ev.end_time.isoformat() if ev.end_time else None,
        "all_day": ev.all_day,
        "location": ev.location,
        "attendees": _parse_attendees(ev.attendees),
        "created_by": ev.created_by,
        "creator_name": creator_name or (ev.creator.name if ev.creator else "System"),
        "editable": True,
    }


@app.get("/api/calendar/events")
def list_calendar_items(
    start: Optional[datetime] = Query(None),
    end: Optional[datetime] = Query(None),
    category: Optional[str] = Query(None),
    include_tasks: bool = Query(True),
    include_leaves: bool = Query(True),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    items: List[Dict[str, Any]] = []

    # 1. Native Calendar Events (strictly org_id scoped)
    ev_query = db.query(CalendarEvent).filter(CalendarEvent.org_id == current_user.org_id)
    if start:
        ev_query = ev_query.filter(CalendarEvent.end_time >= start)
    if end:
        ev_query = ev_query.filter(CalendarEvent.start_time <= end)
    if category and category != "all":
        ev_query = ev_query.filter(CalendarEvent.category == category)

    for ev in ev_query.order_by(CalendarEvent.start_time.asc()).all():
        serialized = _serialize_calendar_event(ev)
        serialized["editable"] = (
            current_user.role in ("Admin", "Manager") or ev.created_by == current_user.id
        )
        items.append(serialized)

    # 2. Integrated Task Deadlines (strictly org_id scoped)
    if include_tasks and (not category or category in ("all", "deadline")):
        task_query = db.query(Task).filter(
            Task.org_id == current_user.org_id,
            Task.due_date.isnot(None),
        )
        if start:
            task_query = task_query.filter(Task.due_date >= start)
        if end:
            task_query = task_query.filter(Task.due_date <= end)

        for t in task_query.all():
            due_dt = t.due_date
            if due_dt.tzinfo is None:
                due_dt = due_dt.replace(tzinfo=timezone.utc)
            end_dt = due_dt + timedelta(hours=1)
            assignee_name = t.assignee.name if t.assignee else "Unassigned"
            items.append({
                "id": f"task-{t.id}",
                "source": "task",
                "source_id": t.id,
                "org_id": t.org_id,
                "title": f"Deadline: {t.title}",
                "description": t.description or f"Project: {t.project.name if t.project else 'General'} | Status: {t.status} | Priority: {t.priority}",
                "category": "deadline",
                "start_time": due_dt.isoformat(),
                "end_time": end_dt.isoformat(),
                "all_day": True,
                "location": t.project.name if t.project else "Task Board",
                "attendees": [assignee_name] if assignee_name != "Unassigned" else [],
                "created_by": None,
                "creator_name": assignee_name,
                "editable": False,
                "task_status": t.status,
                "task_priority": t.priority,
            })

    # 3. Approved Leave Requests (strictly org_id scoped)
    if include_leaves and (not category or category in ("all", "leave")):
        leave_query = db.query(LeaveRequest).filter(
            LeaveRequest.org_id == current_user.org_id,
            LeaveRequest.status == "Approved",
        )
        if start:
            leave_query = leave_query.filter(LeaveRequest.end_date >= start.date())
        if end:
            leave_query = leave_query.filter(LeaveRequest.start_date <= end.date())

        for lv in leave_query.all():
            emp_name = lv.employee.name if lv.employee else "Team Member"
            lv_start = datetime.combine(lv.start_date, datetime.min.time(), tzinfo=timezone.utc)
            lv_end = datetime.combine(lv.end_date, datetime.max.time().replace(microsecond=0), tzinfo=timezone.utc)
            items.append({
                "id": f"leave-{lv.id}",
                "source": "leave",
                "source_id": lv.id,
                "org_id": lv.org_id,
                "title": f"{emp_name} — {lv.leave_type}",
                "description": lv.reason,
                "category": "leave",
                "start_time": lv_start.isoformat(),
                "end_time": lv_end.isoformat(),
                "all_day": True,
                "location": "Out of Office",
                "attendees": [emp_name],
                "created_by": lv.user_id,
                "creator_name": emp_name,
                "editable": False,
            })

    items.sort(key=lambda x: x["start_time"] or "")
    return items


@app.post("/api/calendar/events", status_code=status.HTTP_201_CREATED)
async def create_calendar_event(
    payload: CalendarEventCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    start_dt = payload.start_time if payload.start_time.tzinfo else payload.start_time.replace(tzinfo=timezone.utc)
    end_dt = payload.end_time if payload.end_time.tzinfo else payload.end_time.replace(tzinfo=timezone.utc)

    if end_dt < start_dt:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Event end time must be after or equal to start time.",
        )

    cat = payload.category.lower() if payload.category.lower() in VALID_EVENT_CATEGORIES else "meeting"
    ev = CalendarEvent(
        org_id=current_user.org_id,
        created_by=current_user.id,
        title=payload.title.strip(),
        description=(payload.description or "").strip() or None,
        category=cat,
        start_time=start_dt,
        end_time=end_dt,
        all_day=payload.all_day,
        location=(payload.location or "").strip() or None,
        attendees=json.dumps([a.strip() for a in payload.attendees if a.strip()]),
    )
    db.add(ev)
    db.commit()
    db.refresh(ev)

    serialized = _serialize_calendar_event(ev, creator_name=current_user.name)
    await _record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="CALENDAR_EVENT_CREATED",
        resource_type="calendar",
        resource_id=str(ev.id),
        details=f"{current_user.name} scheduled '{ev.title}' ({cat}) for {start_dt.strftime('%Y-%m-%d %H:%M UTC')}.",
        ws_event_type="CALENDAR_UPDATED",
        ws_payload=serialized,
    )
    return serialized


@app.patch("/api/calendar/events/{event_id}")
async def update_calendar_event(
    event_id: int,
    payload: CalendarEventUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ev = (
        db.query(CalendarEvent)
        .filter(CalendarEvent.id == event_id, CalendarEvent.org_id == current_user.org_id)
        .first()
    )
    if not ev:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Calendar event not found")

    if current_user.role not in ("Admin", "Manager") and ev.created_by != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to edit this calendar event.",
        )

    new_start = payload.start_time or ev.start_time
    new_end = payload.end_time or ev.end_time
    if new_start.tzinfo is None:
        new_start = new_start.replace(tzinfo=timezone.utc)
    if new_end.tzinfo is None:
        new_end = new_end.replace(tzinfo=timezone.utc)

    if new_end < new_start:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Event end time must be after or equal to start time.",
        )

    if payload.title is not None:
        ev.title = payload.title.strip()
    if payload.description is not None:
        ev.description = payload.description.strip() or None
    if payload.category is not None and payload.category.lower() in VALID_EVENT_CATEGORIES:
        ev.category = payload.category.lower()
    if payload.start_time is not None:
        ev.start_time = new_start
    if payload.end_time is not None:
        ev.end_time = new_end
    if payload.all_day is not None:
        ev.all_day = payload.all_day
    if payload.location is not None:
        ev.location = payload.location.strip() or None
    if payload.attendees is not None:
        ev.attendees = json.dumps([a.strip() for a in payload.attendees if a.strip()])

    db.commit()
    db.refresh(ev)

    serialized = _serialize_calendar_event(ev)
    await _record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="CALENDAR_EVENT_UPDATED",
        resource_type="calendar",
        resource_id=str(ev.id),
        details=f"{current_user.name} updated calendar event '{ev.title}'.",
        ws_event_type="CALENDAR_UPDATED",
        ws_payload=serialized,
    )
    return serialized


@app.delete("/api/calendar/events/{event_id}")
async def delete_calendar_event(
    event_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ev = (
        db.query(CalendarEvent)
        .filter(CalendarEvent.id == event_id, CalendarEvent.org_id == current_user.org_id)
        .first()
    )
    if not ev:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Calendar event not found")

    if current_user.role not in ("Admin", "Manager") and ev.created_by != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to delete this calendar event.",
        )

    ev_title = ev.title
    db.delete(ev)
    db.commit()

    await _record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="CALENDAR_EVENT_DELETED",
        resource_type="calendar",
        resource_id=str(event_id),
        details=f"{current_user.name} deleted calendar event '{ev_title}'.",
        ws_event_type="CALENDAR_UPDATED",
        ws_payload={"deleted_id": f"event-{event_id}"},
    )
    return {"deleted": True, "id": event_id}


# =============================================================================
# Phase 8: Leave Management System
# =============================================================================
VALID_LEAVE_TYPES = {"Casual Leave", "Sick Leave", "Earned Leave", "Unpaid Leave"}


class LeaveCreateRequest(BaseModel):
    leave_type: str
    start_date: date
    end_date: date
    reason: str = Field(..., min_length=3, max_length=1500)


class LeaveApproveRequest(BaseModel):
    review_note: Optional[str] = None


class LeaveRejectRequest(BaseModel):
    reason: str = Field(..., min_length=2, max_length=1000)


class LeaveBalanceUpdateRequest(BaseModel):
    user_id: int
    leave_type: str
    total_days: float = Field(..., ge=0, le=365)
    year: Optional[int] = None


def _ensure_user_leave_balances(db: Session, user: User, year: int) -> List[LeaveBalance]:
    existing = (
        db.query(LeaveBalance)
        .filter(
            LeaveBalance.org_id == user.org_id,
            LeaveBalance.user_id == user.id,
            LeaveBalance.year == year,
        )
        .all()
    )
    if not existing:
        for lt, quota in DEFAULT_LEAVE_QUOTAS.items():
            bal = LeaveBalance(
                org_id=user.org_id,
                user_id=user.id,
                leave_type=lt,
                year=year,
                total_days=quota,
                used_days=0.0,
            )
            db.add(bal)
        db.commit()
        existing = (
            db.query(LeaveBalance)
            .filter(
                LeaveBalance.org_id == user.org_id,
                LeaveBalance.user_id == user.id,
                LeaveBalance.year == year,
            )
            .all()
        )
    return existing


def _calculate_working_days(start_d: date, end_d: date) -> float:
    if end_d < start_d:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="End date cannot be earlier than start date.",
        )
    if (end_d - start_d).days > 90:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Single leave request cannot exceed 90 calendar days.",
        )
    cur = start_d
    working = 0
    while cur <= end_d:
        if cur.weekday() < 5:  # Mon-Fri
            working += 1
        cur += timedelta(days=1)
    if working == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Selected date range contains no working days (Monday–Friday).",
        )
    return float(working)


def _serialize_leave_request(lv: LeaveRequest) -> Dict[str, Any]:
    emp = lv.employee
    rev = lv.reviewer
    return {
        "id": lv.id,
        "org_id": lv.org_id,
        "user_id": lv.user_id,
        "employee_name": emp.name if emp else "Unknown",
        "employee_email": emp.email if emp else None,
        "employee_role": emp.role if emp else None,
        "department": (emp.department or "Operations") if emp else "Operations",
        "leave_type": lv.leave_type,
        "start_date": lv.start_date.isoformat(),
        "end_date": lv.end_date.isoformat(),
        "days_count": float(lv.days_count),
        "reason": lv.reason,
        "status": lv.status,
        "reviewed_by": lv.reviewed_by,
        "reviewer_name": rev.name if rev else None,
        "review_note": lv.review_note,
        "reviewed_at": lv.reviewed_at.isoformat() if lv.reviewed_at else None,
        "created_at": lv.created_at.isoformat() if lv.created_at else None,
    }


@app.get("/api/leaves/summary")
def get_leave_summary(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    year = datetime.now(timezone.utc).year
    balances = _ensure_user_leave_balances(db, current_user, year)

    my_pending = (
        db.query(LeaveRequest)
        .filter(
            LeaveRequest.org_id == current_user.org_id,
            LeaveRequest.user_id == current_user.id,
            LeaveRequest.status == "Pending",
        )
        .count()
    )
    my_approved = (
        db.query(LeaveRequest)
        .filter(
            LeaveRequest.org_id == current_user.org_id,
            LeaveRequest.user_id == current_user.id,
            LeaveRequest.status == "Approved",
        )
        .count()
    )
    my_rejected = (
        db.query(LeaveRequest)
        .filter(
            LeaveRequest.org_id == current_user.org_id,
            LeaveRequest.user_id == current_user.id,
            LeaveRequest.status == "Rejected",
        )
        .count()
    )

    is_approver = current_user.role in ("Admin", "Manager", "HR")
    org_pending = (
        db.query(LeaveRequest)
        .filter(LeaveRequest.org_id == current_user.org_id, LeaveRequest.status == "Pending")
        .count()
        if is_approver
        else my_pending
    )
    org_approved = (
        db.query(LeaveRequest)
        .filter(LeaveRequest.org_id == current_user.org_id, LeaveRequest.status == "Approved")
        .count()
        if is_approver
        else my_approved
    )
    org_rejected = (
        db.query(LeaveRequest)
        .filter(LeaveRequest.org_id == current_user.org_id, LeaveRequest.status == "Rejected")
        .count()
        if is_approver
        else my_rejected
    )

    return {
        "year": year,
        "my_counts": {
            "pending": my_pending,
            "approved": my_approved,
            "rejected": my_rejected,
        },
        "org_counts": {
            "pending": org_pending,
            "approved": org_approved,
            "rejected": org_rejected,
        },
        "balances": [
            {
                "id": b.id,
                "user_id": b.user_id,
                "leave_type": b.leave_type,
                "year": b.year,
                "total_days": float(b.total_days),
                "used_days": float(b.used_days),
                "remaining_days": round(max(0.0, float(b.total_days) - float(b.used_days)), 1),
            }
            for b in balances
        ],
    }


@app.get("/api/leaves/balances")
def get_leave_balances(
    user_id: Optional[int] = Query(None),
    all_users: bool = Query(False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    year = datetime.now(timezone.utc).year
    is_approver = current_user.role in ("Admin", "Manager", "HR")

    if all_users:
        if not is_approver:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only Admin, Manager, or HR can view all team leave balances.",
            )
        org_users = (
            db.query(User)
            .filter(User.org_id == current_user.org_id, User.is_active == True)
            .order_by(User.name.asc())
            .all()
        )
        out = []
        for u in org_users:
            bals = _ensure_user_leave_balances(db, u, year)
            for b in bals:
                out.append({
                    "id": b.id,
                    "user_id": u.id,
                    "user_name": u.name,
                    "department": u.department or "Operations",
                    "role": u.role,
                    "leave_type": b.leave_type,
                    "year": b.year,
                    "total_days": float(b.total_days),
                    "used_days": float(b.used_days),
                    "remaining_days": round(max(0.0, float(b.total_days) - float(b.used_days)), 1),
                })
        return out

    target_uid = user_id or current_user.id
    if target_uid != current_user.id and not is_approver:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Employees can only view their own leave balances.",
        )

    target_user = (
        db.query(User)
        .filter(User.id == target_uid, User.org_id == current_user.org_id)
        .first()
    )
    if not target_user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    bals = _ensure_user_leave_balances(db, target_user, year)
    return [
        {
            "id": b.id,
            "user_id": target_user.id,
            "user_name": target_user.name,
            "department": target_user.department or "Operations",
            "role": target_user.role,
            "leave_type": b.leave_type,
            "year": b.year,
            "total_days": float(b.total_days),
            "used_days": float(b.used_days),
            "remaining_days": round(max(0.0, float(b.total_days) - float(b.used_days)), 1),
        }
        for b in bals
    ]


@app.put("/api/leaves/balances")
async def update_leave_balance(
    payload: LeaveBalanceUpdateRequest,
    current_user: User = Depends(require_roles("Admin", "HR")),
    db: Session = Depends(get_db),
):
    if payload.leave_type not in DEFAULT_LEAVE_QUOTAS and payload.leave_type not in VALID_LEAVE_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported leave type: {payload.leave_type}",
        )

    target_user = (
        db.query(User)
        .filter(User.id == payload.user_id, User.org_id == current_user.org_id)
        .first()
    )
    if not target_user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Employee not found in organization")

    year = payload.year or datetime.now(timezone.utc).year
    _ensure_user_leave_balances(db, target_user, year)

    bal = (
        db.query(LeaveBalance)
        .filter(
            LeaveBalance.org_id == current_user.org_id,
            LeaveBalance.user_id == target_user.id,
            LeaveBalance.leave_type == payload.leave_type,
            LeaveBalance.year == year,
        )
        .first()
    )
    if not bal:
        bal = LeaveBalance(
            org_id=current_user.org_id,
            user_id=target_user.id,
            leave_type=payload.leave_type,
            year=year,
            total_days=payload.total_days,
            used_days=0.0,
        )
        db.add(bal)
    else:
        if payload.total_days < bal.used_days:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Total days ({payload.total_days}) cannot be less than already used days ({bal.used_days}).",
            )
        bal.total_days = float(payload.total_days)

    db.commit()
    db.refresh(bal)

    await _record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="LEAVE_BALANCE_UPDATED",
        resource_type="leave_balance",
        resource_id=str(bal.id),
        details=f"{current_user.name} set {target_user.name}'s {bal.leave_type} ({year}) quota to {bal.total_days} days.",
        ws_event_type="LEAVE_UPDATED",
        ws_payload={"user_id": target_user.id},
    )

    return {
        "id": bal.id,
        "user_id": target_user.id,
        "leave_type": bal.leave_type,
        "year": bal.year,
        "total_days": float(bal.total_days),
        "used_days": float(bal.used_days),
        "remaining_days": round(max(0.0, float(bal.total_days) - float(bal.used_days)), 1),
    }


@app.get("/api/leaves")
def list_leave_requests(
    scope: str = Query("mine"),  # mine | team
    status_filter: Optional[str] = Query(None, alias="status"),
    employee_id: Optional[int] = Query(None),
    department: Optional[str] = Query(None),
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    current_user: User = Depends(require_feature("leave_management")),
    db: Session = Depends(get_db),
):
    is_approver = current_user.role in ("Admin", "Manager", "HR")
    query = db.query(LeaveRequest).filter(LeaveRequest.org_id == current_user.org_id)

    if scope == "mine" or not is_approver:
        query = query.filter(LeaveRequest.user_id == current_user.id)
    elif employee_id:
        query = query.filter(LeaveRequest.user_id == employee_id)

    if status_filter and status_filter != "All":
        query = query.filter(LeaveRequest.status == status_filter)
    if start_date:
        query = query.filter(LeaveRequest.end_date >= start_date)
    if end_date:
        query = query.filter(LeaveRequest.start_date <= end_date)

    leaves = query.order_by(LeaveRequest.created_at.desc()).all()
    if department and department != "All":
        leaves = [
            lv for lv in leaves
            if ((lv.employee.department or "Operations") if lv.employee else "Operations") == department
        ]

    return [_serialize_leave_request(lv) for lv in leaves]


@app.get("/api/leaves/team-calendar")
def get_team_leave_calendar(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    is_approver = current_user.role in ("Admin", "Manager", "HR")
    allowed_statuses = ["Approved", "Pending"] if is_approver else ["Approved"]
    leaves = (
        db.query(LeaveRequest)
        .filter(
            LeaveRequest.org_id == current_user.org_id,
            LeaveRequest.status.in_(allowed_statuses),
        )
        .order_by(LeaveRequest.start_date.asc())
        .all()
    )
    return [_serialize_leave_request(lv) for lv in leaves]


@app.post("/api/leaves", status_code=status.HTTP_201_CREATED)
async def apply_for_leave(
    payload: LeaveCreateRequest,
    current_user: User = Depends(require_feature("leave_management")),
    db: Session = Depends(get_db),
):
    if payload.leave_type not in VALID_LEAVE_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid leave type. Choose one of: {', '.join(sorted(VALID_LEAVE_TYPES))}",
        )

    days_count = _calculate_working_days(payload.start_date, payload.end_date)

    # Prevent duplicate or overlapping Pending/Approved requests
    overlapping = (
        db.query(LeaveRequest)
        .filter(
            LeaveRequest.org_id == current_user.org_id,
            LeaveRequest.user_id == current_user.id,
            LeaveRequest.status.in_(["Pending", "Approved"]),
            LeaveRequest.start_date <= payload.end_date,
            LeaveRequest.end_date >= payload.start_date,
        )
        .first()
    )
    if overlapping:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Overlapping {overlapping.status.lower()} leave request exists ({overlapping.start_date} to {overlapping.end_date}).",
        )

    # Check leave balance for paid leave types
    if payload.leave_type != "Unpaid Leave":
        year = payload.start_date.year
        balances = _ensure_user_leave_balances(db, current_user, year)
        bal = next((b for b in balances if b.leave_type == payload.leave_type), None)
        available = (float(bal.total_days) - float(bal.used_days)) if bal else 0.0
        if days_count > available:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Insufficient {payload.leave_type} balance: requested {days_count}d, available {available}d.",
            )

    lv = LeaveRequest(
        org_id=current_user.org_id,
        user_id=current_user.id,
        leave_type=payload.leave_type,
        start_date=payload.start_date,
        end_date=payload.end_date,
        days_count=days_count,
        reason=payload.reason.strip(),
        status="Pending",
    )
    db.add(lv)
    db.commit()
    db.refresh(lv)

    serialized = _serialize_leave_request(lv)
    await _record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="LEAVE_REQUESTED",
        resource_type="leave",
        resource_id=str(lv.id),
        details=f"{current_user.name} applied for {lv.leave_type} ({lv.start_date} to {lv.end_date}, {lv.days_count} working days).",
        ws_event_type="LEAVE_UPDATED",
        ws_payload=serialized,
    )
    return serialized


@app.post("/api/leaves/{leave_id}/approve")
async def approve_leave_request(
    leave_id: int,
    payload: LeaveApproveRequest = LeaveApproveRequest(),
    current_user: User = Depends(require_roles("Admin", "Manager", "HR")),
    _: User = Depends(require_feature("approvals")),
    db: Session = Depends(get_db),
):
    lv = (
        db.query(LeaveRequest)
        .filter(LeaveRequest.id == leave_id, LeaveRequest.org_id == current_user.org_id)
        .first()
    )
    if not lv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Leave request not found")

    if lv.user_id == current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Self-approval is prohibited. Another Manager, HR, or Admin must review your request.",
        )

    if lv.status != "Pending":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Only pending leave requests can be approved (current status: {lv.status}).",
        )

    # Deduct leave balance only upon approval
    if lv.leave_type != "Unpaid Leave":
        emp = db.query(User).filter(User.id == lv.user_id, User.org_id == current_user.org_id).first()
        if not emp:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Employee not found")
        balances = _ensure_user_leave_balances(db, emp, lv.start_date.year)
        bal = next((b for b in balances if b.leave_type == lv.leave_type), None)
        available = (float(bal.total_days) - float(bal.used_days)) if bal else 0.0
        if lv.days_count > available:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot approve: employee only has {available}d remaining in {lv.leave_type}.",
            )
        bal.used_days = round(float(bal.used_days) + float(lv.days_count), 1)

    lv.status = "Approved"
    lv.reviewed_by = current_user.id
    lv.review_note = (payload.review_note or "").strip() or "Approved"
    lv.reviewed_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(lv)

    serialized = _serialize_leave_request(lv)
    await create_notification(
        db=db,
        org_id=current_user.org_id,
        user_id=lv.user_id,
        title="Leave Request Approved",
        message=f"Your {lv.leave_type} ({lv.start_date} to {lv.end_date}) was approved by {current_user.name}.",
        category="leave",
        link="/leaves",
    )
    await _record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="LEAVE_APPROVED",
        resource_type="leave",
        resource_id=str(lv.id),
        details=f"{current_user.name} ({current_user.role}) approved {serialized['employee_name']}'s {lv.leave_type} ({lv.start_date} to {lv.end_date}, {lv.days_count}d).",
        ws_event_type="LEAVE_UPDATED",
        ws_payload=serialized,
    )
    return serialized


@app.post("/api/leaves/{leave_id}/reject")
async def reject_leave_request(
    leave_id: int,
    payload: LeaveRejectRequest,
    current_user: User = Depends(require_roles("Admin", "Manager", "HR")),
    _: User = Depends(require_feature("approvals")),
    db: Session = Depends(get_db),
):
    lv = (
        db.query(LeaveRequest)
        .filter(LeaveRequest.id == leave_id, LeaveRequest.org_id == current_user.org_id)
        .first()
    )
    if not lv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Leave request not found")

    if lv.user_id == current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot reject your own leave request.",
        )

    if lv.status != "Pending":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Only pending leave requests can be rejected (current status: {lv.status}).",
        )

    lv.status = "Rejected"
    lv.reviewed_by = current_user.id
    lv.review_note = payload.reason.strip()
    lv.reviewed_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(lv)

    serialized = _serialize_leave_request(lv)
    await create_notification(
        db=db,
        org_id=current_user.org_id,
        user_id=lv.user_id,
        title="Leave Request Rejected",
        message=f"Your {lv.leave_type} ({lv.start_date} to {lv.end_date}) was rejected: {lv.review_note}",
        category="leave",
        link="/leaves",
    )
    await _record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="LEAVE_REJECTED",
        resource_type="leave",
        resource_id=str(lv.id),
        details=f"{current_user.name} ({current_user.role}) rejected {serialized['employee_name']}'s {lv.leave_type}: {lv.review_note}",
        ws_event_type="LEAVE_UPDATED",
        ws_payload=serialized,
    )
    return serialized


@app.post("/api/leaves/{leave_id}/cancel")
async def cancel_leave_request(
    leave_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    lv = (
        db.query(LeaveRequest)
        .filter(LeaveRequest.id == leave_id, LeaveRequest.org_id == current_user.org_id)
        .first()
    )
    if not lv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Leave request not found")

    if lv.user_id != current_user.id and current_user.role not in ("Admin", "HR"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only cancel your own pending leave requests.",
        )

    if lv.status != "Pending":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Only pending leave requests can be cancelled (current status: {lv.status}).",
        )

    lv.status = "Cancelled"
    lv.reviewed_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(lv)

    serialized = _serialize_leave_request(lv)
    await _record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="LEAVE_CANCELLED",
        resource_type="leave",
        resource_id=str(lv.id),
        details=f"{current_user.name} cancelled pending {lv.leave_type} request ({lv.start_date} to {lv.end_date}).",
        ws_event_type="LEAVE_UPDATED",
        ws_payload=serialized,
    )
    return serialized

