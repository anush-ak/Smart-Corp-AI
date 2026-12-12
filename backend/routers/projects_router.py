from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.auth import get_current_user, require_roles
from backend.permissions import require_feature
from backend.routers.users_router import resolve_user_avatar_url
from backend.database import get_db
from backend.models import Project, ProjectMilestone, Task, TaskActivity, TaskComment, User
from backend.services.audit_service import create_notification, record_audit_and_broadcast

router = APIRouter(tags=["Projects & Tasks"])


def _parse_dt(raw: Optional[str]) -> Optional[datetime]:
    if not raw:
        return None
    try:
        if len(raw) == 10:
            return datetime.strptime(raw, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def serialize_project(p: Project, db: Session) -> dict:
    now = datetime.now(timezone.utc)
    tasks = db.query(Task).filter(Task.org_id == p.org_id, Task.project_id == p.id).all()
    milestones = (
        db.query(ProjectMilestone)
        .filter(ProjectMilestone.org_id == p.org_id, ProjectMilestone.project_id == p.id)
        .order_by(ProjectMilestone.due_date.asc(), ProjectMilestone.id.asc())
        .all()
    )

    total_tasks = len(tasks)
    completed_tasks = sum(1 for t in tasks if t.status == "Done")
    allocated_hours = round(sum(float(t.estimated_hours or 0.0) for t in tasks), 1)
    logged_hours = round(sum(float(getattr(t, "logged_hours", 0.0) or 0.0) for t in tasks), 1)
    overdue_tasks = sum(
        1
        for t in tasks
        if t.status != "Done"
        and t.due_date
        and (t.due_date.replace(tzinfo=timezone.utc) if t.due_date.tzinfo is None else t.due_date) < now
    )
    progress = round((completed_tasks / total_tasks) * 100) if total_tasks > 0 else (100 if p.status == "Completed" else 0)

    if overdue_tasks >= 2 or p.status == "On Hold":
        health = "Critical"
    elif overdue_tasks == 1:
        health = "At Risk"
    else:
        health = "On Track"

    member_ids = {t.assignee_id for t in tasks if t.assignee_id}
    if p.owner_id:
        member_ids.add(p.owner_id)
    members = db.query(User).filter(User.org_id == p.org_id, User.id.in_(member_ids)).all() if member_ids else []

    return {
        "id": p.id,
        "org_id": p.org_id,
        "name": p.name,
        "description": p.description,
        "status": p.status,
        "department": p.department or "Operations",
        "owner_id": p.owner_id,
        "owner_name": p.owner.name if p.owner else "Unassigned",
        "deadline": p.deadline.isoformat() if p.deadline else None,
        "budget_hours": float(p.budget_hours or 0.0),
        "allocated_hours": allocated_hours,
        "logged_hours": logged_hours,
        "progress": progress,
        "health": health,
        "total_tasks": total_tasks,
        "completed_tasks": completed_tasks,
        "overdue_tasks": overdue_tasks,
        "members": [
            {
                "id": m.id,
                "name": m.name,
                "role": m.role,
                "department": m.department or "Operations",
                "avatar_url": resolve_user_avatar_url(m),
            }
            for m in members
        ],
        "milestones": [
            {
                "id": ms.id,
                "title": ms.title,
                "due_date": ms.due_date.isoformat() if ms.due_date else None,
                "completed": ms.completed,
            }
            for ms in milestones
        ],
        "created_at": p.created_at.isoformat() if p.created_at else None,
    }


# ---------------------------------------------------------------------------
# Projects CRUD & Milestones
# ---------------------------------------------------------------------------
class ProjectCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=255)
    description: Optional[str] = None
    status: str = "In Progress"
    department: Optional[str] = "Operations"
    owner_id: Optional[int] = None
    deadline: Optional[str] = None
    budget_hours: float = 0.0


class ProjectUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=255)
    description: Optional[str] = None
    status: Optional[str] = None
    department: Optional[str] = None
    owner_id: Optional[int] = None
    deadline: Optional[str] = None
    budget_hours: Optional[float] = None


class MilestoneCreateRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=255)
    due_date: Optional[str] = None


class MilestoneUpdateRequest(BaseModel):
    completed: Optional[bool] = None
    title: Optional[str] = None


@router.get("/api/projects")
def list_projects(
    current_user: User = Depends(require_feature("projects")),
    db: Session = Depends(get_db),
):
    projects = (
        db.query(Project)
        .filter(Project.org_id == current_user.org_id)
        .order_by(Project.id.desc())
        .all()
    )
    return [serialize_project(p, db) for p in projects]


@router.post("/api/projects", status_code=status.HTTP_201_CREATED)
async def create_project(
    payload: ProjectCreateRequest,
    current_user: User = Depends(require_roles("Admin", "Manager")),
    _: User = Depends(require_feature("projects")),
    db: Session = Depends(get_db),
):
    valid_statuses = {"Planning", "In Progress", "On Hold", "Completed"}
    st = payload.status if payload.status in valid_statuses else "In Progress"
    owner_id = payload.owner_id or current_user.id
    owner = db.query(User).filter(User.id == owner_id, User.org_id == current_user.org_id).first()

    proj = Project(
        org_id=current_user.org_id,
        name=payload.name.strip(),
        description=(payload.description or "").strip() or None,
        status=st,
        department=(payload.department or current_user.department or "Operations").strip(),
        owner_id=owner.id if owner else current_user.id,
        deadline=_parse_dt(payload.deadline),
        budget_hours=float(payload.budget_hours or 0.0),
    )
    db.add(proj)
    db.commit()
    db.refresh(proj)

    serialized = serialize_project(proj, db)
    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="PROJECT_CREATED",
        resource_type="project",
        resource_id=str(proj.id),
        details=f"{current_user.name} created project '{proj.name}' ({proj.department}).",
        new_values={"name": proj.name, "status": proj.status, "department": proj.department},
        ws_event_type="PROJECT_UPDATED",
        ws_payload=serialized,
    )
    return serialized


@router.get("/api/projects/{project_id}")
def get_project_detail(
    project_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    proj = db.query(Project).filter(Project.id == project_id, Project.org_id == current_user.org_id).first()
    if not proj:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

    data = serialize_project(proj, db)
    tasks = (
        db.query(Task)
        .filter(Task.org_id == current_user.org_id, Task.project_id == proj.id)
        .order_by(Task.id.desc())
        .all()
    )
    data["tasks"] = [
        {
            "id": t.id,
            "title": t.title,
            "status": t.status,
            "priority": t.priority,
            "estimated_hours": float(t.estimated_hours or 0.0),
            "due_date": t.due_date.isoformat() if t.due_date else None,
            "assignee_id": t.assignee_id,
            "assignee_name": t.assignee.name if t.assignee else "Unassigned",
        }
        for t in tasks
    ]
    return data


@router.patch("/api/projects/{project_id}")
async def update_project(
    project_id: int,
    payload: ProjectUpdateRequest,
    current_user: User = Depends(require_roles("Admin", "Manager")),
    db: Session = Depends(get_db),
):
    proj = db.query(Project).filter(Project.id == project_id, Project.org_id == current_user.org_id).first()
    if not proj:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

    old_vals = {"name": proj.name, "status": proj.status, "department": proj.department}
    if payload.name is not None:
        proj.name = payload.name.strip()
    if payload.description is not None:
        proj.description = payload.description.strip() or None
    if payload.status is not None:
        proj.status = payload.status
    if payload.department is not None:
        proj.department = payload.department.strip()
    if payload.owner_id is not None:
        owner = db.query(User).filter(User.id == payload.owner_id, User.org_id == current_user.org_id).first()
        if owner:
            proj.owner_id = owner.id
    if payload.deadline is not None:
        proj.deadline = _parse_dt(payload.deadline)
    if payload.budget_hours is not None:
        proj.budget_hours = float(payload.budget_hours)

    db.commit()
    db.refresh(proj)

    serialized = serialize_project(proj, db)
    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="PROJECT_UPDATED",
        resource_type="project",
        resource_id=str(proj.id),
        details=f"{current_user.name} updated project '{proj.name}' ({proj.status}).",
        old_values=old_vals,
        new_values={"name": proj.name, "status": proj.status, "department": proj.department},
        ws_event_type="PROJECT_UPDATED",
        ws_payload=serialized,
    )
    return serialized


@router.delete("/api/projects/{project_id}")
async def delete_project(
    project_id: int,
    current_user: User = Depends(require_roles("Admin")),
    db: Session = Depends(get_db),
):
    proj = db.query(Project).filter(Project.id == project_id, Project.org_id == current_user.org_id).first()
    if not proj:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")
    name = proj.name
    db.delete(proj)
    db.commit()

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="PROJECT_DELETED",
        resource_type="project",
        resource_id=str(project_id),
        details=f"{current_user.name} deleted project '{name}'.",
        ws_event_type="PROJECT_UPDATED",
        ws_payload={"deleted_id": project_id},
    )
    return {"deleted": True, "id": project_id}


@router.post("/api/projects/{project_id}/milestones", status_code=status.HTTP_201_CREATED)
async def add_milestone(
    project_id: int,
    payload: MilestoneCreateRequest,
    current_user: User = Depends(require_roles("Admin", "Manager")),
    db: Session = Depends(get_db),
):
    proj = db.query(Project).filter(Project.id == project_id, Project.org_id == current_user.org_id).first()
    if not proj:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found.")

    ms = ProjectMilestone(
        org_id=current_user.org_id,
        project_id=proj.id,
        title=payload.title.strip(),
        due_date=_parse_dt(payload.due_date),
        completed=False,
    )
    db.add(ms)
    db.commit()
    db.refresh(ms)

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="MILESTONE_CREATED",
        resource_type="project_milestone",
        resource_id=str(ms.id),
        details=f"{current_user.name} added milestone '{ms.title}' to project '{proj.name}'.",
    )
    return {"id": ms.id, "title": ms.title, "due_date": ms.due_date.isoformat() if ms.due_date else None, "completed": ms.completed}


@router.patch("/api/milestones/{milestone_id}")
async def update_milestone(
    milestone_id: int,
    payload: MilestoneUpdateRequest,
    current_user: User = Depends(require_roles("Admin", "Manager")),
    db: Session = Depends(get_db),
):
    ms = db.query(ProjectMilestone).filter(ProjectMilestone.id == milestone_id, ProjectMilestone.org_id == current_user.org_id).first()
    if not ms:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Milestone not found.")
    if payload.completed is not None:
        ms.completed = payload.completed
    if payload.title is not None:
        ms.title = payload.title.strip()
    db.commit()
    db.refresh(ms)
    return {"id": ms.id, "title": ms.title, "due_date": ms.due_date.isoformat() if ms.due_date else None, "completed": ms.completed}


# ---------------------------------------------------------------------------
# Single Task Create, Delete, Comments & Activity History
# ---------------------------------------------------------------------------
class TaskCreateRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=255)
    description: Optional[str] = None
    project_id: Optional[int] = None
    assignee_id: Optional[int] = None
    status: str = "Todo"
    priority: str = "Medium"
    estimated_hours: float = 4.0
    due_date: Optional[str] = None


class TaskCommentCreateRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=2000)


@router.post("/api/tasks", status_code=status.HTTP_201_CREATED)
async def create_single_task(
    payload: TaskCreateRequest,
    current_user: User = Depends(require_roles("Admin", "Manager")),
    db: Session = Depends(get_db),
):
    assignee = None
    if payload.assignee_id:
        assignee = db.query(User).filter(User.id == payload.assignee_id, User.org_id == current_user.org_id).first()

    proj = None
    if payload.project_id:
        proj = db.query(Project).filter(Project.id == payload.project_id, Project.org_id == current_user.org_id).first()

    valid_statuses = {"Todo", "In Progress", "Pending Approval", "In Review", "Done"}
    st = payload.status if payload.status in valid_statuses else "Todo"
    valid_prios = {"Low", "Medium", "High", "Urgent"}
    pr = payload.priority if payload.priority in valid_prios else "Medium"

    task = Task(
        org_id=current_user.org_id,
        project_id=proj.id if proj else None,
        assignee_id=assignee.id if assignee else None,
        created_by=current_user.id,
        title=payload.title.strip(),
        description=(payload.description or "").strip() or None,
        status=st,
        priority=pr,
        estimated_hours=max(0.5, float(payload.estimated_hours or 4.0)),
        due_date=_parse_dt(payload.due_date),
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
            action="CREATED",
            details=f"Created task ({pr} priority)" + (f" assigned to {assignee.name}" if assignee else ""),
        )
    )
    db.commit()

    if assignee and assignee.id != current_user.id:
        await create_notification(
            db=db,
            org_id=current_user.org_id,
            user_id=assignee.id,
            title="New Task Assigned",
            message=f"{current_user.name} assigned you '{task.title}' ({pr}).",
            category="task",
            link="/tasks",
        )

    resp = {
        "id": task.id,
        "org_id": task.org_id,
        "project_id": task.project_id,
        "project_name": proj.name if proj else None,
        "assignee_id": task.assignee_id,
        "assignee_name": assignee.name if assignee else "Unassigned",
        "assignee_role": assignee.role if assignee else None,
        "title": task.title,
        "description": task.description,
        "status": task.status,
        "priority": task.priority,
        "estimated_hours": float(task.estimated_hours or 0.0),
        "logged_hours": float(getattr(task, "logged_hours", 0.0) or 0.0),
        "subtasks": [],
        "comments_count": 0,
        "due_date": task.due_date.isoformat() if task.due_date else None,
        "created_at": task.created_at.isoformat() if task.created_at else None,
    }
    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="TASK_CREATED",
        resource_type="task",
        resource_id=str(task.id),
        details=f"{current_user.name} created task '{task.title}'.",
        new_values={"title": task.title, "priority": task.priority, "assignee": resp["assignee_name"]},
        ws_event_type="TASK_UPDATED",
        ws_payload=resp,
    )
    return resp


@router.delete("/api/tasks/{task_id}")
async def delete_task(
    task_id: int,
    current_user: User = Depends(require_roles("Admin", "Manager")),
    db: Session = Depends(get_db),
):
    task = db.query(Task).filter(Task.id == task_id, Task.org_id == current_user.org_id).first()
    if not task:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")
    title = task.title
    db.delete(task)
    db.commit()

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="TASK_DELETED",
        resource_type="task",
        resource_id=str(task_id),
        details=f"{current_user.name} deleted task #{task_id} '{title}'.",
        ws_event_type="TASK_DELETED",
        ws_payload={"id": task_id},
    )
    return {"deleted": True, "id": task_id}


@router.get("/api/tasks/{task_id}/details")
def get_task_comments_and_activity(
    task_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task = db.query(Task).filter(Task.id == task_id, Task.org_id == current_user.org_id).first()
    if not task:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")

    comments = (
        db.query(TaskComment)
        .filter(TaskComment.org_id == current_user.org_id, TaskComment.task_id == task_id)
        .order_by(TaskComment.created_at.asc())
        .all()
    )
    activities = (
        db.query(TaskActivity)
        .filter(TaskActivity.org_id == current_user.org_id, TaskActivity.task_id == task_id)
        .order_by(TaskActivity.created_at.desc())
        .all()
    )
    return {
        "task_id": task.id,
        "comments": [
            {
                "id": c.id,
                "user_id": c.user_id,
                "user_name": c.user_name,
                "content": c.content,
                "created_at": c.created_at.isoformat() if c.created_at else None,
            }
            for c in comments
        ],
        "activities": [
            {
                "id": a.id,
                "user_name": a.user_name,
                "action": a.action,
                "details": a.details,
                "created_at": a.created_at.isoformat() if a.created_at else None,
            }
            for a in activities
        ],
    }


@router.post("/api/tasks/{task_id}/comments", status_code=status.HTTP_201_CREATED)
async def add_task_comment(
    task_id: int,
    payload: TaskCommentCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task = db.query(Task).filter(Task.id == task_id, Task.org_id == current_user.org_id).first()
    if not task:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found.")

    c = TaskComment(
        org_id=current_user.org_id,
        task_id=task.id,
        user_id=current_user.id,
        user_name=current_user.name,
        content=payload.content.strip(),
    )
    db.add(c)
    db.add(
        TaskActivity(
            org_id=current_user.org_id,
            task_id=task.id,
            user_id=current_user.id,
            user_name=current_user.name,
            action="COMMENTED",
            details=f"Added comment: {payload.content.strip()[:100]}",
        )
    )
    db.commit()
    db.refresh(c)
    return {
        "id": c.id,
        "user_id": c.user_id,
        "user_name": c.user_name,
        "content": c.content,
        "created_at": c.created_at.isoformat() if c.created_at else None,
    }
