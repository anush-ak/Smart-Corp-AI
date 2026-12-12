import base64
import json
import os
import re
from typing import Any, Dict, Optional
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.auth import (
    VALID_ROLES,
    decode_token_to_user,
    get_current_user,
    get_password_hash,
    require_roles,
    verify_password,
)
from backend.database import get_db
from backend.models import Announcement, Department, LeaveBalance, Project, RolePermissionOverride, Task, User
from backend.permissions import (
    FEATURE_CATALOG,
    FEATURE_LABEL_MAP,
    RBAC_CAPABILITY_CATALOG,
    build_default_role_matrix,
    get_or_create_feature_config,
    get_org_rbac_matrix,
    normalize_role_matrix,
    normalize_user_overrides,
    require_feature,
    resolve_user_allowed_features,
)
from backend.seed import DEFAULT_LEAVE_QUOTAS
from backend.services.audit_service import create_notification, record_audit_and_broadcast

router = APIRouter(tags=["Users, Profiles, Departments & Announcements"])

AVATAR_MAX_BYTES = 2 * 1024 * 1024  # 2 MB
AVATAR_DATA_URL_MAX_CHARS = 500 * 1024  # 500 KB compressed data URL
ALLOWED_AVATAR_EXTS = {".png", ".jpg", ".jpeg", ".webp"}


def resolve_user_avatar_url(u: Optional[User]) -> Optional[str]:
    """Prefer PostgreSQL-persisted avatar_url, falling back to legacy disk path if present."""
    if not u:
        return None
    if getattr(u, "avatar_url", None):
        return u.avatar_url
    if getattr(u, "avatar_filename", None):
        return f"/api/users/{u.id}/avatar"
    return None


def _validate_avatar_url(raw_url: str) -> str:
    cleaned = raw_url.strip()
    if len(cleaned) > AVATAR_DATA_URL_MAX_CHARS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Compressed avatar exceeds 500 KB limit.",
        )
    if cleaned.startswith("data:image/"):
        if ";base64," not in cleaned[:64]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid avatar data URL encoding.",
            )
        return cleaned
    if cleaned.startswith("https://"):
        return cleaned
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Avatar URL must be a compressed data:image/... base64 string or https:// URL.",
    )


def _avatars_dir(org_id: int) -> str:
    base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    path = os.path.join(base, "uploads", f"org_{org_id}", "avatars")
    os.makedirs(path, exist_ok=True)
    return path


def _validate_image_magic(data: bytes, ext: str) -> bool:
    if ext == ".png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in (".jpg", ".jpeg"):
        return data.startswith(b"\xff\xd8\xff")
    if ext == ".webp":
        return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    return False


def serialize_user(u: User, org_name: Optional[str] = None) -> dict:
    resolved_avatar = resolve_user_avatar_url(u)
    return {
        "id": u.id,
        "email": u.email,
        "name": u.name,
        "role": u.role,
        "org_id": u.org_id,
        "org_name": org_name or (u.organization.name if u.organization else "SmartCorp"),
        "department": u.department or "Operations",
        "designation": u.designation or u.role,
        "phone": u.phone,
        "bio": u.bio,
        "has_avatar": bool(resolved_avatar),
        "avatar_url": resolved_avatar,
        "is_active": u.is_active,
        "last_login": u.last_login.isoformat() if u.last_login else None,
        "created_at": u.created_at.isoformat() if u.created_at else None,
    }


# ---------------------------------------------------------------------------
# Profile & Avatar Management
# ---------------------------------------------------------------------------
class ProfileUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    phone: Optional[str] = Field(default=None, max_length=40)
    bio: Optional[str] = Field(default=None, max_length=600)
    designation: Optional[str] = Field(default=None, max_length=120)
    department: Optional[str] = Field(default=None, max_length=100)
    avatar_url: Optional[str] = Field(default=None)


class PasswordChangeRequest(BaseModel):
    current_password: str
    new_password: str = Field(..., min_length=8, max_length=128)


@router.patch("/api/profile")
@router.put("/api/users/me")
@router.put("/api/settings/profile")
@router.patch("/api/settings/profile")
async def update_my_profile(
    payload: ProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    old_vals = {
        "name": current_user.name,
        "phone": current_user.phone,
        "bio": current_user.bio,
        "designation": current_user.designation,
        "department": current_user.department,
        "has_avatar": bool(current_user.avatar_url),
    }
    if payload.name is not None:
        current_user.name = payload.name.strip()
    if payload.phone is not None:
        current_user.phone = payload.phone.strip() or None
    if payload.bio is not None:
        current_user.bio = payload.bio.strip() or None
    # Only Admin/HR may modify department or official designation directly
    if payload.designation is not None and current_user.role in ("Admin", "HR", "Manager"):
        current_user.designation = payload.designation.strip() or None
    if payload.department is not None and current_user.role in ("Admin", "HR"):
        current_user.department = payload.department.strip() or "Operations"
    if "avatar_url" in payload.model_fields_set:
        if payload.avatar_url is None or not payload.avatar_url.strip():
            current_user.avatar_url = None
            current_user.avatar_filename = None
        else:
            current_user.avatar_url = _validate_avatar_url(payload.avatar_url)
            current_user.avatar_filename = None

    db.commit()
    db.refresh(current_user)

    serialized = serialize_user(current_user)
    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="PROFILE_UPDATED",
        resource_type="user",
        resource_id=str(current_user.id),
        details=f"{current_user.name} updated their profile details.",
        old_values=old_vals,
        new_values={
            "name": current_user.name,
            "phone": current_user.phone,
            "designation": current_user.designation,
            "department": current_user.department,
            "has_avatar": bool(current_user.avatar_url),
        },
        ws_event_type="USER_UPDATED",
        ws_payload=serialized,
    )
    return serialized


@router.post("/api/profile/password")
async def change_my_password(
    payload: PasswordChangeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(payload.current_password, current_user.hashed_password):
        await record_audit_and_broadcast(
            db=db,
            user=current_user,
            action="PASSWORD_CHANGE_FAILED",
            resource_type="user",
            resource_id=str(current_user.id),
            details=f"Failed password change attempt by {current_user.name} (incorrect current password).",
            status="FAILURE",
        )
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Current password is incorrect.")

    current_user.hashed_password = get_password_hash(payload.new_password)
    db.commit()

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="PASSWORD_CHANGED",
        resource_type="user",
        resource_id=str(current_user.id),
        details=f"{current_user.name} changed their account password.",
    )
    return {"message": "Password updated successfully."}


@router.post("/api/profile/avatar")
async def upload_profile_avatar(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    raw_name = os.path.basename(file.filename or "")
    _, ext = os.path.splitext(raw_name.lower())
    if ext not in ALLOWED_AVATAR_EXTS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported image format. Upload PNG, JPG, JPEG, or WEBP.",
        )

    data = await file.read()
    if len(data) == 0 or len(data) > AVATAR_MAX_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Image size must be between 1 byte and 2 MB.",
        )

    if not _validate_image_magic(data, ext):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid image file signature.",
        )

    mime_map = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
    encoded_b64 = base64.b64encode(data).decode("ascii")
    data_url = f"data:{mime_map.get(ext, 'image/webp')};base64,{encoded_b64}"
    if len(data_url) > AVATAR_DATA_URL_MAX_CHARS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Encoded image exceeds 500 KB limit. Please upload a smaller or compressed avatar.",
        )

    current_user.avatar_url = data_url
    current_user.avatar_filename = None
    db.commit()
    db.refresh(current_user)

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="AVATAR_UPDATED",
        resource_type="user",
        resource_id=str(current_user.id),
        details=f"{current_user.name} uploaded a new profile image.",
        ws_event_type="USER_UPDATED",
        ws_payload=serialize_user(current_user),
    )
    return serialize_user(current_user)


@router.delete("/api/profile/avatar")
async def remove_profile_avatar(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.avatar_filename:
        path = os.path.join(_avatars_dir(current_user.org_id), current_user.avatar_filename)
        if os.path.exists(path):
            try:
                os.remove(path)
            except Exception:
                pass
    current_user.avatar_filename = None
    current_user.avatar_url = None
    db.commit()
    db.refresh(current_user)

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="AVATAR_REMOVED",
        resource_type="user",
        resource_id=str(current_user.id),
        details=f"{current_user.name} removed their profile image.",
        ws_event_type="USER_UPDATED",
        ws_payload=serialize_user(current_user),
    )
    return serialize_user(current_user)


@router.get("/api/users/{user_id}/avatar")
def get_user_avatar(
    user_id: int,
    request: Request,
    token: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    auth_token = token
    if not auth_token:
        auth_header = request.headers.get("Authorization", "")
        if auth_header.lower().startswith("bearer "):
            auth_token = auth_header[7:].strip()
    if not auth_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication token required for avatar access.")
    requester = decode_token_to_user(auth_token, db)
    if not requester:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token.")

    target = db.query(User).filter(User.id == user_id, User.org_id == requester.org_id).first()
    if not target or not target.avatar_filename:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Avatar not found.")

    safe_name = os.path.basename(target.avatar_filename)
    path = os.path.join(_avatars_dir(requester.org_id), safe_name)
    if not os.path.exists(path):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Avatar file not found.")

    ext = os.path.splitext(safe_name.lower())[1]
    media_map = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
    return FileResponse(path, media_type=media_map.get(ext, "image/png"))


# ---------------------------------------------------------------------------
# Admin / HR User Management
# ---------------------------------------------------------------------------
class UserCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    email: str
    password: str = Field(..., min_length=8, max_length=128)
    role: str = "Employee"
    department: str = "Operations"
    designation: Optional[str] = None


class UserAdminUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    role: Optional[str] = None
    department: Optional[str] = None
    designation: Optional[str] = None
    is_active: Optional[bool] = None
    reset_password: Optional[str] = Field(default=None, min_length=8, max_length=128)


@router.get("/api/users")
def list_users(
    current_user: User = Depends(require_roles("Admin", "HR", "Manager")),
    db: Session = Depends(get_db),
):
    users = (
        db.query(User)
        .filter(User.org_id == current_user.org_id)
        .order_by(User.id.asc())
        .all()
    )
    return [serialize_user(u) for u in users]


@router.post("/api/users", status_code=status.HTTP_201_CREATED)
async def create_user(
    payload: UserCreateRequest,
    current_user: User = Depends(require_roles("Admin", "HR")),
    db: Session = Depends(get_db),
):
    email_clean = payload.email.strip().lower()
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email_clean):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid email address format.")

    if payload.role not in VALID_ROLES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Invalid role. Must be one of {sorted(VALID_ROLES)}.")

    if current_user.role == "HR" and payload.role == "Admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only Admins can create Admin accounts.")

    existing = db.query(User).filter(User.email == email_clean).first()
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A user with this email already exists.")

    new_user = User(
        org_id=current_user.org_id,
        email=email_clean,
        name=payload.name.strip(),
        hashed_password=get_password_hash(payload.password),
        role=payload.role,
        department=payload.department.strip() or "Operations",
        designation=(payload.designation or payload.role).strip(),
        is_active=True,
    )
    db.add(new_user)
    db.commit()
    db.refresh(new_user)

    # Provision initial leave balances
    from datetime import datetime, timezone
    yr = datetime.now(timezone.utc).year
    for lt, quota in DEFAULT_LEAVE_QUOTAS.items():
        db.add(
            LeaveBalance(
                org_id=current_user.org_id,
                user_id=new_user.id,
                leave_type=lt,
                year=yr,
                total_days=quota,
                used_days=0.0,
            )
        )
    db.commit()

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="USER_CREATED",
        resource_type="user",
        resource_id=str(new_user.id),
        details=f"{current_user.name} created user {new_user.name} ({new_user.role}, {new_user.department}).",
        new_values={"email": new_user.email, "role": new_user.role, "department": new_user.department},
        ws_event_type="USER_UPDATED",
        ws_payload=serialize_user(new_user),
    )
    return serialize_user(new_user)


@router.patch("/api/users/{user_id}")
async def update_user_admin(
    user_id: int,
    payload: UserAdminUpdateRequest,
    current_user: User = Depends(require_roles("Admin", "HR")),
    db: Session = Depends(get_db),
):
    target = db.query(User).filter(User.id == user_id, User.org_id == current_user.org_id).first()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    old_vals = {
        "name": target.name,
        "role": target.role,
        "department": target.department,
        "designation": target.designation,
        "is_active": target.is_active,
    }

    if payload.role is not None:
        if payload.role not in VALID_ROLES:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid role.")
        if current_user.role != "Admin" and payload.role != target.role:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only Admins can change user roles.")
        target.role = payload.role

    if payload.name is not None:
        target.name = payload.name.strip()
    if payload.department is not None:
        target.department = payload.department.strip() or "Operations"
    if payload.designation is not None:
        target.designation = payload.designation.strip() or None
    if payload.is_active is not None:
        if target.id == current_user.id and not payload.is_active:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You cannot deactivate your own account.")
        target.is_active = payload.is_active
    if payload.reset_password:
        if current_user.role != "Admin":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only Admins can reset user passwords.")
        target.hashed_password = get_password_hash(payload.reset_password)

    db.commit()
    db.refresh(target)

    action_name = "ROLE_CHANGED" if old_vals["role"] != target.role else "USER_UPDATED"
    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action=action_name,
        resource_type="user",
        resource_id=str(target.id),
        details=f"{current_user.name} updated account for {target.name} ({target.role}).",
        old_values=old_vals,
        new_values={
            "name": target.name,
            "role": target.role,
            "department": target.department,
            "designation": target.designation,
            "is_active": target.is_active,
        },
        ws_event_type="USER_UPDATED",
        ws_payload=serialize_user(target),
    )
    return serialize_user(target)


# ---------------------------------------------------------------------------
# Departments Management
# ---------------------------------------------------------------------------
class DepartmentCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    code: Optional[str] = Field(default=None, max_length=30)
    description: Optional[str] = None
    head_user_id: Optional[int] = None


class DepartmentUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    code: Optional[str] = None
    description: Optional[str] = None
    head_user_id: Optional[int] = None


@router.get("/api/departments")
def list_departments(
    current_user: User = Depends(require_feature("departments")),
    db: Session = Depends(get_db),
):
    depts = (
        db.query(Department)
        .filter(Department.org_id == current_user.org_id)
        .order_by(Department.name.asc())
        .all()
    )
    users = db.query(User).filter(User.org_id == current_user.org_id, User.is_active == True).all()
    projects = db.query(Project).filter(Project.org_id == current_user.org_id).all()
    tasks = db.query(Task).filter(Task.org_id == current_user.org_id).all()

    user_map = {u.id: u for u in users}
    res = []
    for d in depts:
        dept_users = [u for u in users if (u.department or "").lower() == d.name.lower()]
        dept_projects = [p for p in projects if (p.department or "").lower() == d.name.lower()]
        dept_user_ids = {u.id for u in dept_users}
        dept_tasks = [t for t in tasks if t.assignee_id in dept_user_ids]
        done_tasks = sum(1 for t in dept_tasks if t.status == "Done")
        head = user_map.get(d.head_user_id) if d.head_user_id else None
        res.append({
            "id": d.id,
            "org_id": d.org_id,
            "name": d.name,
            "code": d.code or d.name[:3].upper(),
            "description": d.description,
            "head_user_id": d.head_user_id,
            "head_name": head.name if head else "Unassigned",
            "member_count": len(dept_users),
            "project_count": len(dept_projects),
            "task_count": len(dept_tasks),
            "completed_task_count": done_tasks,
            "created_at": d.created_at.isoformat() if d.created_at else None,
        })
    return res


@router.post("/api/departments", status_code=status.HTTP_201_CREATED)
async def create_department(
    payload: DepartmentCreateRequest,
    current_user: User = Depends(require_roles("Admin", "HR")),
    db: Session = Depends(get_db),
):
    clean_name = payload.name.strip()
    existing = (
        db.query(Department)
        .filter(Department.org_id == current_user.org_id, Department.name.ilike(clean_name))
        .first()
    )
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Department '{clean_name}' already exists.")

    head_id = None
    if payload.head_user_id:
        head = db.query(User).filter(User.id == payload.head_user_id, User.org_id == current_user.org_id).first()
        if head:
            head_id = head.id

    dept = Department(
        org_id=current_user.org_id,
        name=clean_name,
        code=(payload.code or clean_name[:3]).strip().upper(),
        description=(payload.description or "").strip() or None,
        head_user_id=head_id,
    )
    db.add(dept)
    db.commit()
    db.refresh(dept)

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="DEPARTMENT_CREATED",
        resource_type="department",
        resource_id=str(dept.id),
        details=f"{current_user.name} created department '{dept.name}' ({dept.code}).",
    )
    return {
        "id": dept.id,
        "org_id": dept.org_id,
        "name": dept.name,
        "code": dept.code,
        "description": dept.description,
        "head_user_id": dept.head_user_id,
        "head_name": dept.head_user.name if dept.head_user else "Unassigned",
        "member_count": 0,
        "project_count": 0,
        "task_count": 0,
        "completed_task_count": 0,
    }


@router.patch("/api/departments/{dept_id}")
async def update_department(
    dept_id: int,
    payload: DepartmentUpdateRequest,
    current_user: User = Depends(require_roles("Admin", "HR")),
    db: Session = Depends(get_db),
):
    dept = db.query(Department).filter(Department.id == dept_id, Department.org_id == current_user.org_id).first()
    if not dept:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Department not found.")

    if payload.name is not None:
        dept.name = payload.name.strip()
    if payload.code is not None:
        dept.code = payload.code.strip().upper()
    if payload.description is not None:
        dept.description = payload.description.strip() or None
    if payload.head_user_id is not None:
        if payload.head_user_id == 0:
            dept.head_user_id = None
        else:
            head = db.query(User).filter(User.id == payload.head_user_id, User.org_id == current_user.org_id).first()
            if head:
                dept.head_user_id = head.id

    db.commit()
    db.refresh(dept)

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="DEPARTMENT_UPDATED",
        resource_type="department",
        resource_id=str(dept.id),
        details=f"{current_user.name} updated department '{dept.name}'.",
    )
    return {"id": dept.id, "name": dept.name, "code": dept.code, "description": dept.description, "head_user_id": dept.head_user_id}


@router.delete("/api/departments/{dept_id}")
async def delete_department(
    dept_id: int,
    current_user: User = Depends(require_roles("Admin")),
    db: Session = Depends(get_db),
):
    dept = db.query(Department).filter(Department.id == dept_id, Department.org_id == current_user.org_id).first()
    if not dept:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Department not found.")
    name = dept.name
    db.delete(dept)
    db.commit()

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="DEPARTMENT_DELETED",
        resource_type="department",
        resource_id=str(dept_id),
        details=f"{current_user.name} deleted department '{name}'.",
    )
    return {"deleted": True, "id": dept_id}


# ---------------------------------------------------------------------------
# Announcements
# ---------------------------------------------------------------------------
class AnnouncementCreateRequest(BaseModel):
    title: str = Field(..., min_length=3, max_length=255)
    content: str = Field(..., min_length=5, max_length=4000)
    priority: str = "Normal"
    department: Optional[str] = None


@router.get("/api/announcements")
def list_announcements(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(Announcement)
        .filter(Announcement.org_id == current_user.org_id)
        .order_by(Announcement.created_at.desc())
        .limit(20)
        .all()
    )
    return [
        {
            "id": a.id,
            "org_id": a.org_id,
            "title": a.title,
            "content": a.content,
            "priority": a.priority,
            "department": a.department or "Company-Wide",
            "author_name": a.creator.name if a.creator else "Leadership",
            "created_at": a.created_at.isoformat() if a.created_at else None,
        }
        for a in rows
    ]


@router.post("/api/announcements", status_code=status.HTTP_201_CREATED)
async def create_announcement(
    payload: AnnouncementCreateRequest,
    current_user: User = Depends(require_roles("Admin", "HR")),
    db: Session = Depends(get_db),
):
    prio = payload.priority if payload.priority in ("Normal", "Important", "Urgent") else "Normal"
    ann = Announcement(
        org_id=current_user.org_id,
        created_by=current_user.id,
        title=payload.title.strip(),
        content=payload.content.strip(),
        priority=prio,
        department=(payload.department or "").strip() or None,
    )
    db.add(ann)
    db.commit()
    db.refresh(ann)

    await create_notification(
        db=db,
        org_id=current_user.org_id,
        title=f"Announcement: {ann.title}",
        message=ann.content[:140],
        category="announcement",
        user_id=None,
        link="/",
    )
    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="ANNOUNCEMENT_CREATED",
        resource_type="announcement",
        resource_id=str(ann.id),
        details=f"{current_user.name} published announcement '{ann.title}' ({prio}).",
    )
    return {
        "id": ann.id,
        "org_id": ann.org_id,
        "title": ann.title,
        "content": ann.content,
        "priority": ann.priority,
        "department": ann.department or "Company-Wide",
        "author_name": current_user.name,
        "created_at": ann.created_at.isoformat() if ann.created_at else None,
    }


# ---------------------------------------------------------------------------
# Interactive RBAC Matrix (Rippling-Style Settings Governance)
# ---------------------------------------------------------------------------
class RbacToggleRequest(BaseModel):
    role: str
    permission_key: str
    enabled: bool


@router.get("/api/settings/rbac")
def get_rbac_settings(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    matrix = get_org_rbac_matrix(db, current_user.org_id)
    return {
        "roles": ["Admin", "Manager", "HR", "Employee"],
        "capabilities": RBAC_CAPABILITY_CATALOG,
        "matrix": matrix,
        "can_edit": current_user.role == "Admin",
    }


@router.put("/api/settings/rbac")
async def update_rbac_permission(
    payload: RbacToggleRequest,
    current_user: User = Depends(require_roles("Admin")),
    db: Session = Depends(get_db),
):
    if payload.role not in VALID_ROLES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid role.")
    valid_keys = {c["key"] for c in RBAC_CAPABILITY_CATALOG}
    if payload.permission_key not in valid_keys:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid capability key.")
    if payload.role == "Admin" and payload.permission_key == "users.manage" and not payload.enabled:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Safety lock: Admin cannot disable 'users.manage' governance permission.",
        )

    matrix_before = get_org_rbac_matrix(db, current_user.org_id)
    old_val = matrix_before.get(payload.role, {}).get(payload.permission_key, False)

    ov = (
        db.query(RolePermissionOverride)
        .filter(
            RolePermissionOverride.org_id == current_user.org_id,
            RolePermissionOverride.role == payload.role,
            RolePermissionOverride.permission_key == payload.permission_key,
        )
        .first()
    )
    if not ov:
        ov = RolePermissionOverride(
            org_id=current_user.org_id,
            role=payload.role,
            permission_key=payload.permission_key,
            enabled=payload.enabled,
            updated_by=current_user.id,
        )
        db.add(ov)
    else:
        ov.enabled = payload.enabled
        ov.updated_by = current_user.id

    db.commit()

    await record_audit_and_broadcast(
        db=db,
        user=current_user,
        action="RBAC_PERMISSION_UPDATED",
        resource_type="rbac_policy",
        resource_id=f"{payload.role}:{payload.permission_key}",
        details=f"{current_user.name} set RBAC capability '{payload.permission_key}' for {payload.role} to {'ENABLED' if payload.enabled else 'RESTRICTED'}.",
        old_values={"role": payload.role, "permission_key": payload.permission_key, "enabled": old_val},
        new_values={"role": payload.role, "permission_key": payload.permission_key, "enabled": payload.enabled},
    )

    matrix_after = get_org_rbac_matrix(db, current_user.org_id)
    return {
        "roles": ["Admin", "Manager", "HR", "Employee"],
        "capabilities": RBAC_CAPABILITY_CATALOG,
        "matrix": matrix_after,
        "can_edit": True,
    }


# ---------------------------------------------------------------------------
# Dynamic Feature Visibility Engine Endpoints (/api/permissions/*)
# ---------------------------------------------------------------------------
class FeatureMatrixUpdateRequest(BaseModel):
    role_matrix: Optional[Dict[str, Dict[str, bool]]] = None
    user_overrides: Optional[Dict[str, Dict[str, bool]]] = None
    reset_defaults: bool = False


@router.get("/api/permissions/me")
def get_my_feature_permissions(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    allowed = resolve_user_allowed_features(db, current_user)
    return {
        "user_id": current_user.id,
        "user_email": current_user.email,
        "role": current_user.role,
        "allowed_features": allowed,
        "catalog": FEATURE_CATALOG,
    }


@router.get("/api/permissions/matrix")
def get_feature_permissions_matrix(
    current_user: User = Depends(require_roles("Admin")),
    db: Session = Depends(get_db),
):
    state = get_or_create_feature_config(db, current_user.org_id)
    users = (
        db.query(User)
        .filter(User.org_id == current_user.org_id, User.is_active == True)
        .order_by(User.id.asc())
        .all()
    )
    return {
        "catalog": FEATURE_CATALOG,
        "roles": ["Admin", "HR", "Manager", "Employee"],
        "role_matrix": state["role_matrix"],
        "user_overrides": state["user_overrides"],
        "users": [
            {"id": u.id, "name": u.name, "email": u.email, "role": u.role, "department": u.department or "Operations"}
            for u in users
        ],
    }


@router.put("/api/permissions/matrix")
async def update_feature_permissions_matrix(
    payload: FeatureMatrixUpdateRequest,
    current_user: User = Depends(require_roles("Admin")),
    db: Session = Depends(get_db),
):
    state = get_or_create_feature_config(db, current_user.org_id)
    cfg = state["record"]
    old_matrix = state["role_matrix"]
    old_overrides = state["user_overrides"]

    if payload.reset_defaults:
        new_matrix = build_default_role_matrix()
        new_overrides: Dict[str, Dict[str, bool]] = {}
    else:
        new_matrix = normalize_role_matrix(payload.role_matrix if payload.role_matrix is not None else old_matrix)
        new_overrides = normalize_user_overrides(payload.user_overrides if payload.user_overrides is not None else old_overrides)

    cfg.role_matrix_json = json.dumps(new_matrix)
    cfg.user_overrides_json = json.dumps(new_overrides)
    cfg.updated_by = current_user.id
    db.commit()
    db.refresh(cfg)

    # Record clear Audit Trail entries for every changed role or user override
    change_logs = []
    if payload.reset_defaults:
        change_logs.append(f"Admin {current_user.name} reset feature visibility matrix to role defaults.")
    else:
        for role_name in ("Admin", "HR", "Manager", "Employee"):
            old_r = old_matrix.get(role_name, {})
            new_r = new_matrix.get(role_name, {})
            for fkey, new_val in new_r.items():
                if bool(old_r.get(fkey)) != bool(new_val):
                    label = FEATURE_LABEL_MAP.get(fkey, fkey)
                    verb = "enabled" if new_val else "disabled"
                    change_logs.append(
                        f"Admin {current_user.name} updated feature visibility for [{role_name}]: {verb} [{label}]"
                    )

        all_emails = set(old_overrides.keys()) | set(new_overrides.keys())
        for em in sorted(all_emails):
            o_map = old_overrides.get(em, {})
            n_map = new_overrides.get(em, {})
            for fkey in set(o_map.keys()) | set(n_map.keys()):
                if o_map.get(fkey) != n_map.get(fkey):
                    label = FEATURE_LABEL_MAP.get(fkey, fkey)
                    if fkey not in n_map:
                        state_desc = "reset to Inherit from Role"
                    elif n_map[fkey]:
                        state_desc = "Force Show"
                    else:
                        state_desc = "Force Hide"
                    change_logs.append(
                        f"Admin {current_user.name} updated user override for [{em}]: [{label}] -> {state_desc}"
                    )

    if not change_logs:
        change_logs.append(f"Admin {current_user.name} saved feature visibility configuration.")

    for detail_line in change_logs[:12]:
        await record_audit_and_broadcast(
            db=db,
            user=current_user,
            action="FEATURE_VISIBILITY_UPDATED",
            resource_type="feature_permissions",
            resource_id=str(cfg.id),
            details=detail_line,
            old_values={"role_matrix": old_matrix, "user_overrides": old_overrides},
            new_values={"role_matrix": new_matrix, "user_overrides": new_overrides},
            ws_event_type="PERMISSIONS_UPDATED",
            ws_payload={"org_id": current_user.org_id},
        )

    users = (
        db.query(User)
        .filter(User.org_id == current_user.org_id, User.is_active == True)
        .order_by(User.id.asc())
        .all()
    )
    return {
        "catalog": FEATURE_CATALOG,
        "roles": ["Admin", "HR", "Manager", "Employee"],
        "role_matrix": new_matrix,
        "user_overrides": new_overrides,
        "users": [
            {"id": u.id, "name": u.name, "email": u.email, "role": u.role, "department": u.department or "Operations"}
            for u in users
        ],
    }
