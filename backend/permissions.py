from typing import Dict, Set
from fastapi import Depends, HTTPException, status
from backend.models import User
from backend.auth import get_current_user

# Central extensible RBAC permission matrix
ROLE_PERMISSIONS: Dict[str, Set[str]] = {
    "Admin": {
        "dashboard.view",
        "dashboard.org_metrics",
        "users.manage",
        "users.view_directory",
        "departments.manage",
        "projects.view",
        "projects.manage",
        "tasks.view",
        "tasks.manage_all",
        "tasks.update_own",
        "meetings.intelligence",
        "documents.view",
        "documents.upload",
        "documents.manage",
        "documents.access_restricted",
        "leaves.apply",
        "leaves.approve",
        "leaves.manage_balances",
        "payroll.view_own",
        "payroll.manage_all",
        "audit.view",
        "announcements.manage",
        "data_analyst.use",
        "project_intelligence.view",
    },
    "Manager": {
        "dashboard.view",
        "dashboard.org_metrics",
        "users.view_directory",
        "projects.view",
        "projects.manage",
        "tasks.view",
        "tasks.manage_all",
        "tasks.update_own",
        "meetings.intelligence",
        "documents.view",
        "documents.access_management",
        "leaves.apply",
        "leaves.approve",
        "payroll.view_own",
        "audit.view",
        "data_analyst.use",
        "project_intelligence.view",
    },
    "HR": {
        "dashboard.view",
        "dashboard.hr_metrics",
        "users.view_directory",
        "users.manage_hr",
        "departments.manage",
        "projects.view",
        "tasks.view",
        "tasks.update_own",
        "documents.view",
        "documents.upload",
        "documents.manage",
        "documents.access_hr",
        "leaves.apply",
        "leaves.approve",
        "leaves.manage_balances",
        "payroll.view_own",
        "payroll.manage_all",
        "announcements.manage",
        "data_analyst.use",
    },
    "Employee": {
        "dashboard.view",
        "users.view_directory",
        "projects.view",
        "tasks.view",
        "tasks.update_own",
        "documents.view",
        "leaves.apply",
        "payroll.view_own",
        "data_analyst.use",
    },
}


def get_user_permissions(role: str) -> Set[str]:
    return ROLE_PERMISSIONS.get(role, ROLE_PERMISSIONS["Employee"])


def has_permission(user: User, permission: str) -> bool:
    return permission in get_user_permissions(user.role)


def require_permission(permission: str):
    """FastAPI dependency that checks a fine-grained permission for the authenticated user."""
    def checker(current_user: User = Depends(get_current_user)) -> User:
        if not has_permission(current_user, permission):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied: missing permission '{permission}' for role '{current_user.role}'.",
            )
        return current_user

    return checker


def can_access_document(role: str, access_level: str) -> bool:
    """Determine if a user's role is permitted to view/retrieve a document of a given access_level."""
    lvl = (access_level or "all").lower()
    if lvl == "all":
        return True
    if role == "Admin":
        return True
    if lvl in ("management", "managers"):
        return role in ("Admin", "Manager")
    if lvl in ("hr_only", "hr_admin"):
        return role in ("Admin", "HR")
    if lvl == "admin_only":
        return role == "Admin"
    return False


# Structured capability catalog for Settings RBAC Matrix (Rippling-style)
RBAC_CAPABILITY_CATALOG = [
    {"key": "dashboard.org_metrics", "label": "Dashboard & Organization Metrics", "category": "Workspace"},
    {"key": "projects.manage", "label": "Create & Manage Projects", "category": "Workspace"},
    {"key": "tasks.manage_all", "label": "Manage & Assign All Team Tasks", "category": "Workspace"},
    {"key": "meetings.intelligence", "label": "Meeting Intelligence & Task Publish", "category": "Intelligence"},
    {"key": "documents.upload", "label": "Company Brain Document Upload & ACLs", "category": "Intelligence"},
    {"key": "documents.access_management", "label": "Access Manager-Scoped Documents", "category": "Intelligence"},
    {"key": "documents.access_hr", "label": "Access HR & Admin Restricted Documents", "category": "Intelligence"},
    {"key": "leaves.approve", "label": "Approve / Reject Leave Requests", "category": "People & Ops"},
    {"key": "payroll.manage_all", "label": "Batch Payroll Run, CTC & Tax Admin", "category": "People & Ops"},
    {"key": "audit.view", "label": "Inspect Tenant Audit Trail", "category": "Administration"},
    {"key": "users.manage", "label": "User Provisioning & Role Governance", "category": "Administration"},
]


def get_org_rbac_matrix(db, org_id: int) -> Dict[str, Dict[str, bool]]:
    """Return effective role -> {capability_key: bool} matrix merged with PostgreSQL overrides."""
    from backend.models import RolePermissionOverride

    matrix: Dict[str, Dict[str, bool]] = {}
    for role_name in ("Admin", "Manager", "HR", "Employee"):
        base_set = ROLE_PERMISSIONS.get(role_name, set())
        matrix[role_name] = {cap["key"]: (cap["key"] in base_set) for cap in RBAC_CAPABILITY_CATALOG}

    overrides = (
        db.query(RolePermissionOverride)
        .filter(RolePermissionOverride.org_id == org_id)
        .all()
    )
    for ov in overrides:
        if ov.role in matrix and ov.permission_key in matrix[ov.role]:
            if ov.role == "Admin" and ov.permission_key == "users.manage":
                continue  # Safety guard: Admin cannot lock out user/RBAC management
            matrix[ov.role][ov.permission_key] = bool(ov.enabled)

    return matrix
