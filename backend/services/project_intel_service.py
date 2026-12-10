import os
from datetime import datetime, timezone
from typing import Any, Dict, List
import google.generativeai as genai
from sqlalchemy.orm import Session

from backend.config import GEMINI_API_KEY
from backend.models import Project, Task, User, ProjectMilestone


def analyze_project_intelligence(db: Session, org_id: int) -> Dict[str, Any]:
    """
    100% deterministic project health, overdue risk, workload imbalance, bottleneck,
    and deadline risk analysis grounded strictly in PostgreSQL records.
    Clearly separates confirmed_facts from predictions_and_recommendations.
    """
    now = datetime.now(timezone.utc)
    projects = db.query(Project).filter(Project.org_id == org_id).order_by(Project.id.asc()).all()
    tasks = db.query(Task).filter(Task.org_id == org_id).all()
    users = db.query(User).filter(User.org_id == org_id, User.is_active == True).all()
    milestones = db.query(ProjectMilestone).filter(ProjectMilestone.org_id == org_id).all()

    user_map = {u.id: u for u in users}
    tasks_by_proj: Dict[int, List[Task]] = {}
    for t in tasks:
        if t.project_id:
            tasks_by_proj.setdefault(t.project_id, []).append(t)

    milestones_by_proj: Dict[int, List[ProjectMilestone]] = {}
    for m in milestones:
        milestones_by_proj.setdefault(m.project_id, []).append(m)

    # Team workload map (open tasks)
    workload_by_user: Dict[int, Dict[str, Any]] = {}
    for u in users:
        u_tasks = [t for t in tasks if t.assignee_id == u.id and t.status != "Done"]
        u_overdue = [
            t for t in u_tasks
            if t.due_date and (t.due_date.replace(tzinfo=timezone.utc) if t.due_date.tzinfo is None else t.due_date) < now
        ]
        hours = round(sum(float(t.estimated_hours or 0.0) for t in u_tasks), 1)
        workload_by_user[u.id] = {
            "user_id": u.id,
            "name": u.name,
            "role": u.role,
            "department": u.department or "Operations",
            "open_tasks": len(u_tasks),
            "overdue_tasks": len(u_overdue),
            "est_hours": hours,
            "status": "Overloaded" if hours >= 36 else ("Available" if hours <= 16 else "Balanced"),
        }

    project_analyses: List[Dict[str, Any]] = []
    bottlenecks: List[Dict[str, Any]] = []
    recommendations: List[Dict[str, Any]] = []

    for p in projects:
        p_tasks = tasks_by_proj.get(p.id, [])
        p_milestones = milestones_by_proj.get(p.id, [])
        total_t = len(p_tasks)
        done_t = sum(1 for t in p_tasks if t.status == "Done")
        in_progress_t = sum(1 for t in p_tasks if t.status == "In Progress")
        pending_approval_t = sum(1 for t in p_tasks if t.status in ("Pending Approval", "In Review"))

        overdue_list = []
        urgent_open = 0
        unassigned_open = 0
        total_est = 0.0
        remaining_est = 0.0

        for t in p_tasks:
            hrs = float(t.estimated_hours or 0.0)
            total_est += hrs
            if t.status != "Done":
                remaining_est += hrs
                if t.priority in ("Urgent", "High"):
                    urgent_open += 1
                if not t.assignee_id:
                    unassigned_open += 1
                if t.due_date:
                    dd = t.due_date.replace(tzinfo=timezone.utc) if t.due_date.tzinfo is None else t.due_date
                    if dd < now:
                        days_late = max(1, (now - dd).days)
                        overdue_list.append({
                            "task_id": t.id,
                            "title": t.title,
                            "assignee": user_map[t.assignee_id].name if t.assignee_id in user_map else "Unassigned",
                            "days_overdue": days_late,
                            "priority": t.priority,
                        })

        progress_pct = round((done_t / total_t) * 100) if total_t > 0 else 0
        deadline_days_left = None
        deadline_risk = "Low"
        if p.deadline:
            dl = p.deadline.replace(tzinfo=timezone.utc) if p.deadline.tzinfo is None else p.deadline
            deadline_days_left = (dl - now).days
            if deadline_days_left < 0 and p.status != "Completed":
                deadline_risk = "Critical"
            elif deadline_days_left <= 7 and progress_pct < 75:
                deadline_risk = "High"
            elif deadline_days_left <= 14 and progress_pct < 50:
                deadline_risk = "Medium"

        # Health score deterministic rule
        if len(overdue_list) >= 2 or deadline_risk == "Critical" or (p.status == "On Hold"):
            health = "Critical"
        elif len(overdue_list) == 1 or deadline_risk == "High" or unassigned_open >= 2 or pending_approval_t >= 2:
            health = "At Risk"
        else:
            health = "On Track"

        if unassigned_open > 0:
            bottlenecks.append({
                "type": "Unassigned Work",
                "severity": "Medium",
                "project_id": p.id,
                "project_name": p.name,
                "fact": f"{unassigned_open} open task(s) in '{p.name}' have no assignee.",
            })
        if pending_approval_t > 0:
            bottlenecks.append({
                "type": "Approval Gate",
                "severity": "Medium",
                "project_id": p.id,
                "project_name": p.name,
                "fact": f"{pending_approval_t} task(s) in '{p.name}' are waiting in review/approval.",
            })
        if overdue_list:
            bottlenecks.append({
                "type": "Overdue Deliverables",
                "severity": "High",
                "project_id": p.id,
                "project_name": p.name,
                "fact": f"{len(overdue_list)} overdue task(s) detected in '{p.name}'.",
            })

        done_ms = sum(1 for m in p_milestones if m.completed)
        project_analyses.append({
            "project_id": p.id,
            "name": p.name,
            "department": p.department or "Operations",
            "status": p.status,
            "health": health,
            "deadline_risk": deadline_risk,
            "deadline": p.deadline.isoformat() if p.deadline else None,
            "deadline_days_left": deadline_days_left,
            "progress_pct": progress_pct,
            "total_tasks": total_t,
            "completed_tasks": done_t,
            "in_progress_tasks": in_progress_t,
            "pending_approval_tasks": pending_approval_t,
            "overdue_count": len(overdue_list),
            "overdue_tasks": overdue_list,
            "urgent_open_count": urgent_open,
            "unassigned_open_count": unassigned_open,
            "total_estimated_hours": round(total_est, 1),
            "remaining_hours": round(remaining_est, 1),
            "milestones_total": len(p_milestones),
            "milestones_completed": done_ms,
        })

    # Workload imbalance detection
    workloads = sorted(workload_by_user.values(), key=lambda x: x["est_hours"], reverse=True)
    overloaded = [w for w in workloads if w["est_hours"] >= 36]
    available = [w for w in workloads if w["est_hours"] <= 16]

    for ov in overloaded:
        bottlenecks.append({
            "type": "Workload Overload",
            "severity": "High",
            "project_id": None,
            "project_name": "Cross-Project Capacity",
            "fact": f"{ov['name']} ({ov['department']}) carries {ov['est_hours']}h across {ov['open_tasks']} open tasks (40h weekly benchmark).",
        })
        if available:
            rec_target = available[-1]
            shift_hrs = min(12, round((ov["est_hours"] - 28), 1))
            if shift_hrs > 0:
                recommendations.append({
                    "category": "Predicted Rebalancing Impact",
                    "confidence": "Deterministic Heuristic",
                    "action": f"Reallocate ~{shift_hrs}h of non-urgent tasks from {ov['name']} ({ov['est_hours']}h) to {rec_target['name']} ({rec_target['est_hours']}h).",
                    "rationale": f"Reduces {ov['name']}'s backlog below 30h and utilizes {rec_target['name']}'s spare weekly capacity.",
                })

    for pa in project_analyses:
        if pa["overdue_count"] > 0:
            recommendations.append({
                "category": "Deadline Risk Mitigation",
                "confidence": "Fact-Derived Recommendation",
                "action": f"Triage {pa['overdue_count']} overdue task(s) in '{pa['name']}' immediately.",
                "rationale": f"Top overdue item: '{pa['overdue_tasks'][0]['title']}' ({pa['overdue_tasks'][0]['days_overdue']}d overdue).",
            })
        if pa["pending_approval_tasks"] > 0:
            recommendations.append({
                "category": "Review Queue Unblocking",
                "confidence": "Fact-Derived Recommendation",
                "action": f"Complete manager sign-off on {pa['pending_approval_tasks']} pending item(s) in '{pa['name']}'.",
                "rationale": "Clearing review gates increases project completion velocity without adding engineering hours.",
            })

    summary_facts = {
        "total_projects": len(project_analyses),
        "on_track": sum(1 for p in project_analyses if p["health"] == "On Track"),
        "at_risk": sum(1 for p in project_analyses if p["health"] == "At Risk"),
        "critical": sum(1 for p in project_analyses if p["health"] == "Critical"),
        "total_overdue_tasks": sum(p["overdue_count"] for p in project_analyses),
        "overloaded_members": len(overloaded),
    }

    return {
        "generated_at": now.isoformat(),
        "confirmed_facts": {
            "summary": summary_facts,
            "projects": project_analyses,
            "workload_distribution": workloads,
            "bottlenecks": bottlenecks,
        },
        "predictions_and_recommendations": {
            "note": "Predictions and recommendations are heuristic projections derived from confirmed task/deadline metrics, clearly separated from confirmed facts.",
            "recommendations": recommendations,
        },
    }
