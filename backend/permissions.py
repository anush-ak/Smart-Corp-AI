import json
from typing import Any, Dict, List, Optional, Set
from fastapi import Depends, HTTPException, status
from sqlalchemy.orm import Session
from backend.models import User
from backend.auth import get_current_user
from backend.database import get_db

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


# ---------------------------------------------------------------------------
# Dynamic Feature Visibility Engine (Role Matrix + Individual User Overrides)
# ---------------------------------------------------------------------------
FEATURE_CATALOG: List[Dict[str, str]] = [
    # Workspace
    {"key": "overview", "label": "Overview", "category": "Workspace"},
    {"key": "my_workspace", "label": "My Workspace", "category": "Workspace"},
    {"key": "projects", "label": "Projects", "category": "Workspace"},
    {"key": "tasks", "label": "Tasks", "category": "Workspace"},
    {"key": "calendar", "label": "Calendar", "category": "Workspace"},
    # Intelligence & AI
    {"key": "ai_assistant", "label": "SmartCorp AI Assistant", "category": "Intelligence & AI"},
    {"key": "company_brain", "label": "Company Brain", "category": "Intelligence & AI"},
    {"key": "company_brain_upload", "label": "Company Brain Upload", "category": "Intelligence & AI"},
    {"key": "data_analyst", "label": "Data Analyst", "category": "Intelligence & AI"},
    {"key": "meeting_intelligence", "label": "Meeting Intelligence", "category": "Intelligence & AI"},
    {"key": "project_intelligence", "label": "Project Intelligence", "category": "Intelligence & AI"},
    # People & Operations
    {"key": "team_management", "label": "Team Management", "category": "People & Operations"},
    {"key": "departments", "label": "Departments", "category": "People & Operations"},
    {"key": "approvals", "label": "Approvals", "category": "People & Operations"},
    {"key": "leave_management", "label": "Leave Management", "category": "People & Operations"},
    {"key": "payroll", "label": "Payroll", "category": "People & Operations"},
    # Governance & Admin
    {"key": "audit_trail", "label": "Audit Trail", "category": "Governance"},
    {"key": "admin_access_control", "label": "User & Access Governance", "category": "Governance"},
]

ALL_FEATURE_KEYS: List[str] = [f["key"] for f in FEATURE_CATALOG]
FEATURE_LABEL_MAP: Dict[str, str] = {f["key"]: f["label"] for f in FEATURE_CATALOG}

DEFAULT_ROLE_FEATURE_MATRIX: Dict[str, Dict[str, bool]] = {
    "Admin": {k: True for k in ALL_FEATURE_KEYS},
    "HR": {
        "overview": True,
        "my_workspace": True,
        "projects": True,
        "tasks": True,
        "calendar": True,
        "ai_assistant": True,
        "company_brain": True,
        "company_brain_upload": True,
        "data_analyst": False,
        "meeting_intelligence": False,
        "project_intelligence": False,
        "team_management": True,
        "departments": True,
        "approvals": True,
        "leave_management": True,
        "payroll": True,
        "audit_trail": False,
        "admin_access_control": True,
    },
    "Manager": {
        "overview": True,
        "my_workspace": True,
        "projects": True,
        "tasks": True,
        "calendar": True,
        "ai_assistant": True,
        "company_brain": True,
        "company_brain_upload": False,
        "data_analyst": True,
        "meeting_intelligence": True,
        "project_intelligence": True,
        "team_management": True,
        "departments": True,
        "approvals": True,
        "leave_management": True,
        "payroll": True,
        "audit_trail": True,
        "admin_access_control": False,
    },
    "Employee": {
        "overview": True,
        "my_workspace": True,
        "projects": True,
        "tasks": True,
        "calendar": True,
        "ai_assistant": True,
        "company_brain": True,
        "company_brain_upload": False,
        "data_analyst": False,
        "meeting_intelligence": False,
        "project_intelligence": False,
        "team_management": False,
        "departments": False,
        "approvals": False,
        "leave_management": True,
        "payroll": True,
        "audit_trail": False,
        "admin_access_control": False,
    },
}


def build_default_role_matrix() -> Dict[str, Dict[str, bool]]:
    return {role: dict(perms) for role, perms in DEFAULT_ROLE_FEATURE_MATRIX.items()}


def normalize_role_matrix(raw_matrix: Optional[Dict[str, Any]]) -> Dict[str, Dict[str, bool]]:
    merged = build_default_role_matrix()
    if isinstance(raw_matrix, dict):
        for role_name in ("Admin", "HR", "Manager", "Employee"):
            role_in = raw_matrix.get(role_name)
            if isinstance(role_in, dict):
                for key in ALL_FEATURE_KEYS:
                    if key in role_in:
                        merged[role_name][key] = bool(role_in[key])
    # Admin safety lock: Admin always keeps admin_access_control & overview
    merged["Admin"]["admin_access_control"] = True
    merged["Admin"]["overview"] = True
    return merged


def normalize_user_overrides(raw_overrides: Optional[Dict[str, Any]]) -> Dict[str, Dict[str, bool]]:
    cleaned: Dict[str, Dict[str, bool]] = {}
    if not isinstance(raw_overrides, dict):
        return cleaned
    valid_keys = set(ALL_FEATURE_KEYS)
    for email_raw, perms in raw_overrides.items():
        if not isinstance(email_raw, str) or not isinstance(perms, dict):
            continue
        email = email_raw.strip().lower()
        if not email:
            continue
        user_map = {k: bool(v) for k, v in perms.items() if k in valid_keys and v is not None}
        if user_map:
            cleaned[email] = user_map
    return cleaned


def get_or_create_feature_config(db: Session, org_id: int) -> Dict[str, Any]:
    from backend.models import FeaturePermissionConfig

    cfg = (
        db.query(FeaturePermissionConfig)
        .filter(FeaturePermissionConfig.org_id == org_id)
        .first()
    )
    if not cfg:
        default_matrix = build_default_role_matrix()
        cfg = FeaturePermissionConfig(
            org_id=org_id,
            role_matrix_json=json.dumps(default_matrix),
            user_overrides_json="{}",
        )
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
        return {"record": cfg, "role_matrix": default_matrix, "user_overrides": {}}

    try:
        parsed_matrix = json.loads(cfg.role_matrix_json or "{}")
    except Exception:
        parsed_matrix = {}
    try:
        parsed_overrides = json.loads(cfg.user_overrides_json or "{}")
    except Exception:
        parsed_overrides = {}

    return {
        "record": cfg,
        "role_matrix": normalize_role_matrix(parsed_matrix),
        "user_overrides": normalize_user_overrides(parsed_overrides),
    }


def resolve_user_allowed_features(db: Session, user: User) -> List[str]:
    state = get_or_create_feature_config(db, user.org_id)
    role_perms = dict(state["role_matrix"].get(user.role, state["role_matrix"]["Employee"]))
    email_key = (user.email or "").strip().lower()
    user_ov = state["user_overrides"].get(email_key, {})
    for key, val in user_ov.items():
        role_perms[key] = bool(val)
    if user.role == "Admin":
        role_perms["admin_access_control"] = True
        role_perms["overview"] = True
    return [k for k in ALL_FEATURE_KEYS if role_perms.get(k, False)]


def require_feature(feature_key: str):
    """Reusable FastAPI dependency verifying a feature_key is enabled for current_user."""
    def checker(
        current_user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ) -> User:
        allowed = resolve_user_allowed_features(db, current_user)
        if feature_key not in allowed:
            label = FEATURE_LABEL_MAP.get(feature_key, feature_key)
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Feature '{label}' ({feature_key}) is disabled for your account by the Workspace Admin.",
            )
        return current_user

    return checker
