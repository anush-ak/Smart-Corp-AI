import json
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
import google.generativeai as genai
from sqlalchemy.orm import Session

from backend.config import GEMINI_API_KEY
from backend.models import (
    User,
    Task,
    Project,
    Document,
    LeaveBalance,
    LeaveRequest,
    PayrollRecord,
    MeetingRecord,
    CalendarEvent,
    AssistantMessage,
)
from backend.permissions import can_access_document
from backend.rag_service import ask_knowledge_base


def _build_user_operational_context(db: Session, user: User) -> Dict[str, Any]:
    """Gather strictly permission-scoped operational context for the current user."""
    now = datetime.now(timezone.utc)

    # 1. Tasks (Admin/Manager see org tasks + own focus; Employee/HR see own assigned + summary)
    my_tasks = (
        db.query(Task)
        .filter(Task.org_id == user.org_id, Task.assignee_id == user.id)
        .order_by(Task.due_date.asc())
        .limit(12)
        .all()
    )
    my_tasks_data = [
        {
            "id": t.id,
            "title": t.title,
            "status": t.status,
            "priority": t.priority,
            "estimated_hours": t.estimated_hours,
            "due_date": t.due_date.strftime("%Y-%m-%d") if t.due_date else None,
            "project": t.project.name if t.project else "General",
        }
        for t in my_tasks
    ]

    # 2. Projects (org-wide summary)
    projects = db.query(Project).filter(Project.org_id == user.org_id).all()
    projects_data = [
        {
            "id": p.id,
            "name": p.name,
            "status": p.status,
            "department": p.department or "Operations",
            "deadline": p.deadline.strftime("%Y-%m-%d") if p.deadline else None,
        }
        for p in projects
    ]

    # 3. Leave balances & recent leave requests (strictly current user's own, unless HR/Manager/Admin asks about pending approvals)
    year = now.year
    balances = (
        db.query(LeaveBalance)
        .filter(LeaveBalance.org_id == user.org_id, LeaveBalance.user_id == user.id, LeaveBalance.year == year)
        .all()
    )
    balances_data = [
        {
            "leave_type": b.leave_type,
            "total": b.total_days,
            "used": b.used_days,
            "remaining": round(max(0.0, float(b.total_days) - float(b.used_days)), 1),
        }
        for b in balances
    ]

    my_leaves = (
        db.query(LeaveRequest)
        .filter(LeaveRequest.org_id == user.org_id, LeaveRequest.user_id == user.id)
        .order_by(LeaveRequest.created_at.desc())
        .limit(5)
        .all()
    )
    my_leaves_data = [
        {
            "leave_type": lv.leave_type,
            "start_date": lv.start_date.isoformat(),
            "end_date": lv.end_date.isoformat(),
            "days": lv.days_count,
            "status": lv.status,
        }
        for lv in my_leaves
    ]

    pending_team_leaves_count = 0
    if user.role in ("Admin", "Manager", "HR"):
        pending_team_leaves_count = (
            db.query(LeaveRequest)
            .filter(LeaveRequest.org_id == user.org_id, LeaveRequest.status == "Pending")
            .count()
        )

    # 4. Personal latest payslip ONLY for current_user
    latest_pay = (
        db.query(PayrollRecord)
        .filter(PayrollRecord.org_id == user.org_id, PayrollRecord.user_id == user.id)
        .order_by(PayrollRecord.pay_month.desc())
        .first()
    )
    payslip_data = (
        {
            "pay_month": latest_pay.pay_month,
            "net_salary": latest_pay.net_salary,
            "currency": latest_pay.currency,
            "status": latest_pay.status,
            "is_demo": latest_pay.is_demo,
        }
        if latest_pay
        else None
    )

    # 5. Recent meetings (Admin/Manager only, or if user created)
    meetings_data = []
    if user.role in ("Admin", "Manager"):
        recent_meetings = (
            db.query(MeetingRecord)
            .filter(MeetingRecord.org_id == user.org_id)
            .order_by(MeetingRecord.created_at.desc())
            .limit(4)
            .all()
        )
        meetings_data = [
            {
                "id": m.id,
                "title": m.title,
                "meeting_date": m.meeting_date,
                "summary": (m.summary or "")[:300],
            }
            for m in recent_meetings
        ]

    # 6. Upcoming calendar events
    upcoming_cal = (
        db.query(CalendarEvent)
        .filter(CalendarEvent.org_id == user.org_id, CalendarEvent.end_time >= now)
        .order_by(CalendarEvent.start_time.asc())
        .limit(5)
        .all()
    )
    cal_data = [
        {
            "title": ev.title,
            "category": ev.category,
            "start": ev.start_time.strftime("%Y-%m-%d %H:%M"),
            "location": ev.location,
        }
        for ev in upcoming_cal
    ]

    return {
        "user": {
            "name": user.name,
            "role": user.role,
            "department": user.department or "Operations",
            "org_id": user.org_id,
        },
        "my_tasks": my_tasks_data,
        "projects": projects_data,
        "my_leave_balances": balances_data,
        "my_recent_leaves": my_leaves_data,
        "pending_team_leaves_count": pending_team_leaves_count,
        "my_latest_payslip": payslip_data,
        "recent_meetings": meetings_data,
        "upcoming_events": cal_data,
    }


def _detect_sensitive_action_proposal(
    message: str,
    user: User,
    db: Session,
    rag_citations: Optional[List[Dict[str, Any]]] = None,
) -> Optional[Dict[str, Any]]:
    low = message.lower()
    today = datetime.now(timezone.utc).date()
    policy_cit = rag_citations[0] if rag_citations else None

    if any(k in low for k in ["apply for leave", "submit leave", "request leave", "book pto", "take leave", "leave request"]):
        leave_type = "Casual Leave"
        if "sick" in low:
            leave_type = "Sick Leave"
        elif "earned" in low or "annual" in low or "pto" in low:
            leave_type = "Earned Leave"
        elif "unpaid" in low or "lop" in low:
            leave_type = "Unpaid Leave"

        date_matches = re.findall(r"\b(\d{4}-\d{2}-\d{2})\b", message)
        start_d = date_matches[0] if len(date_matches) >= 1 else (today + timedelta(days=2)).isoformat()
        end_d = date_matches[1] if len(date_matches) >= 2 else start_d
        return {
            "action_type": "APPLY_LEAVE",
            "title": f"Submit {leave_type} Proposal",
            "description": f"Proposed {leave_type} from {start_d} to {end_d}. Requires your confirmation before writing to Leave Management.",
            "route": "/leaves",
            "policy_citation": policy_cit,
            "proposed_payload": {
                "leave_type": leave_type,
                "start_date": start_d,
                "end_date": end_d,
                "reason": message.strip()[:240],
            },
        }

    if any(k in low for k in ["create task", "assign task", "add task", "add a task", "new task"]):
        clean_title = re.sub(
            r"^(please\s+)?(create|assign|add)\s+(a\s+)?(new\s+)?task(\s+to|\s+for|\s*:)?\s*",
            "",
            message.strip(),
            flags=re.IGNORECASE,
        ).strip()
        if not clean_title or len(clean_title) < 3:
            clean_title = "Follow-up Operational Deliverable"
        prio = "High" if any(w in low for w in ["urgent", "high", "critical", "asap"]) else "Medium"
        due_match = re.search(r"\b(\d{4}-\d{2}-\d{2})\b", message)
        due_str = due_match.group(1) if due_match else (today + timedelta(days=3)).isoformat()

        org_users = db.query(User).filter(User.org_id == user.org_id, User.is_active == True).all()
        assignee_id = user.id
        assignee_name = user.name
        for m in org_users:
            if re.search(r"\b" + re.escape(m.name.split()[0]) + r"\b", message, re.IGNORECASE):
                assignee_id = m.id
                assignee_name = m.name
                break

        return {
            "action_type": "CREATE_TASK",
            "title": "Create Task on Kanban Board",
            "description": f"Proposed task '{clean_title[:80]}' assigned to {assignee_name} ({prio} priority, due {due_str}).",
            "route": "/tasks",
            "policy_citation": policy_cit,
            "proposed_payload": {
                "title": clean_title[:160],
                "priority": prio,
                "assignee_id": assignee_id,
                "assignee_name": assignee_name,
                "due_date": due_str,
                "estimated_hours": 4.0,
            },
        }

    if any(k in low for k in ["schedule meeting", "schedule a meeting", "book meeting", "set up a meeting", "calendar event"]):
        clean_title = re.sub(
            r"^(please\s+)?(schedule|book|set up)\s+(a\s+)?(meeting|sync|call)(\s+for|\s+about|\s+with|\s*:)?\s*",
            "",
            message.strip(),
            flags=re.IGNORECASE,
        ).strip() or "Team Sync & Alignment"
        tmrw = (today + timedelta(days=1)).isoformat()
        return {
            "action_type": "SCHEDULE_MEETING",
            "title": "Schedule Calendar Meeting",
            "description": f"Proposed meeting '{clean_title[:80]}' on {tmrw} at 10:00 AM UTC (30 mins).",
            "route": "/calendar",
            "policy_citation": policy_cit,
            "proposed_payload": {
                "title": clean_title[:140],
                "start_time": f"{tmrw}T10:00:00+00:00",
                "duration_minutes": 30,
                "location": "Google Meet / Conference Room",
            },
        }

    return None


def run_unified_assistant(db: Session, user: User, message: str) -> Dict[str, Any]:
    clean_msg = message.strip()
    if not clean_msg:
        return {
            "answer": "Please enter a question about company policies, your tasks, projects, leaves, meetings, or payslips.",
            "citations": [],
            "tool_used": "none",
            "pending_confirmation": None,
        }

    # Save user message to DB history
    user_row = AssistantMessage(
        org_id=user.org_id,
        user_id=user.id,
        role="user",
        content=clean_msg,
    )
    db.add(user_row)
    db.commit()

    # Determine allowed documents for this user's role
    org_docs = db.query(Document).filter(Document.org_id == user.org_id).all()
    allowed_filenames = {
        d.filename for d in org_docs if can_access_document(user.role, d.access_level)
    }

    # Query Company Brain RAG (strictly tenant & role-permission filtered)
    doc_acl_map = {d.filename: (d.access_level or "all") for d in org_docs}
    rag_res = ask_knowledge_base(
        question=clean_msg,
        org_id=user.org_id,
        allowed_filenames=allowed_filenames,
        user_role=user.role,
    )
    rag_citations = [
        {**c, "access_level": doc_acl_map.get(c["filename"], c.get("access_level", "all"))}
        for c in (rag_res.get("citations") or [])
    ]
    rag_has_evidence = (
        len(rag_citations) > 0
        and "Insufficient evidence in uploaded documents." not in rag_res.get("answer", "")
    )

    op_ctx = _build_user_operational_context(db, user)
    pending_confirmation = _detect_sensitive_action_proposal(
        clean_msg, user, db, rag_citations=rag_citations if rag_has_evidence else None
    )

    # Recent conversation history for multi-turn context
    history_rows = (
        db.query(AssistantMessage)
        .filter(AssistantMessage.org_id == user.org_id, AssistantMessage.user_id == user.id)
        .order_by(AssistantMessage.id.desc())
        .limit(8)
        .all()
    )
    history_text = "\n".join(
        f"{r.role.upper()}: {r.content[:300]}" for r in reversed(history_rows[1:])
    )

    tool_used = "workspace_context"
    if rag_has_evidence:
        tool_used = "company_brain+workspace"

    answer_text = None
    active_key = os.getenv("GEMINI_API_KEY") or GEMINI_API_KEY
    if active_key:
        rag_excerpt_block = (
            "\n".join(f"- [{c['filename']}, Page {c['page']}]: {c['excerpt']}" for c in rag_citations)
            if rag_has_evidence
            else "No matching policy document excerpts."
        )
        prompt = f"""You are SmartCorp AI Assistant — the unified, access-aware enterprise employee assistant.
You must answer strictly from the verified workspace data and document excerpts below.

RULES:
1. NEVER fabricate company policies, leave balances, salary figures, task statuses, or meeting facts.
2. When referencing policy documents, keep inline citations formatted exactly as [Filename, Page X].
3. Respect privacy: you only have access to {user.name}'s personal leaves, personal payslip, and permitted org documents. If asked for another employee's salary/confidential info, politely refuse.
4. If the user asks to perform a state-changing action (like applying for leave or creating/deleting tasks), tell them you have prepared a confirmation prompt and do not claim it was already executed.
5. If neither workspace data nor documents answer the question, state clearly what is not available.

Recent Conversation:
{history_text or 'None'}

Verified User & Workspace Data (JSON):
{json.dumps(op_ctx, default=str)}

Authorized Company Brain Excerpts:
{rag_excerpt_block}

User Message: {clean_msg}

Assistant Response:"""
        try:
            try:
                genai.configure(api_key=active_key, transport="rest")
            except Exception:
                genai.configure(api_key=active_key)
            for m_name in ("gemini-2.5-flash", "gemini-2.0-flash"):
                try:
                    model = genai.GenerativeModel(m_name)
                    resp = model.generate_content(
                        prompt,
                        generation_config=genai.types.GenerationConfig(
                            temperature=0.15,
                            max_output_tokens=900,
                        ),
                        request_options={"timeout": 10},
                    )
                    if resp and resp.text:
                        answer_text = resp.text.strip()
                        break
                except Exception:
                    continue
        except Exception as e:
            print(f"Assistant Gemini fallback triggered: {e}")

    if not answer_text:
        answer_text = _deterministic_assistant_fallback(
            clean_msg, user, op_ctx, rag_res, rag_has_evidence
        )

    ai_row = AssistantMessage(
        org_id=user.org_id,
        user_id=user.id,
        role="assistant",
        content=answer_text,
        citations_json=json.dumps(rag_citations) if rag_citations else None,
        tool_used=tool_used,
    )
    db.add(ai_row)
    db.commit()

    return {
        "answer": answer_text,
        "citations": rag_citations if rag_has_evidence else [],
        "tool_used": tool_used,
        "pending_confirmation": pending_confirmation,
    }


def _deterministic_assistant_fallback(
    msg: str,
    user: User,
    ctx: Dict[str, Any],
    rag_res: Dict[str, Any],
    rag_has_evidence: bool,
) -> str:
    low = msg.lower()

    # Guard confidential cross-user salary/private questions
    if any(w in low for w in ["someone else", "other employee", "colleague salary", "anush salary", "hitesh salary", "nicholas salary", "sidharth salary"]):
        return "Access denied: Salary and confidential HR records are strictly private. You can only view your own payslip and leave details."

    if any(w in low for w in ["payslip", "salary", "pay", "payroll"]):
        ps = ctx.get("my_latest_payslip")
        if not ps:
            return "You do not have any payroll records on file yet. Check the Payroll module or contact HR."
        demo_note = " (Demo Payroll Record)" if ps.get("is_demo") else ""
        return (
            f"Your latest payslip is for **{ps['pay_month']}**{demo_note}:\n"
            f"- Net Salary: **{ps['currency']} {ps['net_salary']:,.2f}**\n"
            f"- Status: **{ps['status']}**\n\n"
            "You can view the full earnings/deductions breakdown and download the PDF in **Payroll**."
        )

    if any(w in low for w in ["leave", "pto", "vacation", "sick", "balance"]):
        bals = ctx.get("my_leave_balances") or []
        bal_lines = [f"- **{b['leave_type']}**: {b['remaining']}d remaining (used {b['used']}d of {b['total']}d)" for b in bals]
        extra = ""
        if rag_has_evidence:
            extra = "\n\n**Policy Reference:**\n" + rag_res["answer"]
        return (
            f"Here are your current leave balances, {user.name}:\n"
            + ("\n".join(bal_lines) if bal_lines else "- No leave balance records found.")
            + extra
        )

    if any(w in low for w in ["task", "todo", "deadline", "overdue", "assigned"]):
        tasks = ctx.get("my_tasks") or []
        if not tasks:
            return "You currently have no tasks assigned to you."
        lines = [
            f"- **#{t['id']} {t['title']}** — {t['status']} ({t['priority']} priority"
            + (f", due {t['due_date']}" if t["due_date"] else "")
            + ")"
            for t in tasks[:6]
        ]
        return f"You have **{len(tasks)}** assigned task(s):\n" + "\n".join(lines)

    if any(w in low for w in ["project", "roadmap", "milestone"]):
        projs = ctx.get("projects") or []
        if not projs:
            return "No active projects found in your organization."
        lines = [
            f"- **{p['name']}** ({p['department']}) — Status: {p['status']}"
            + (f", Deadline: {p['deadline']}" if p["deadline"] else "")
            for p in projs
        ]
        return "Current organization projects:\n" + "\n".join(lines)

    if any(w in low for w in ["meeting", "minutes", "notes"]):
        mts = ctx.get("recent_meetings") or []
        if not mts:
            return (
                "No saved meeting summaries are accessible for your role yet."
                if user.role not in ("Admin", "Manager")
                else "No meeting records have been saved yet in Meeting Intelligence."
            )
        lines = [f"- **{m['title']}** ({m['meeting_date'] or 'Recent'}): {m['summary']}" for m in mts]
        return "Recent saved meetings:\n" + "\n".join(lines)

    if rag_has_evidence:
        return rag_res["answer"]

    return (
        f"Hi {user.name} ({user.role}), I checked your workspace and authorized Company Brain documents, "
        "and couldn't find specific document evidence for that query. Try asking about:\n"
        "- Company leave or remote work policies\n"
        "- Your assigned tasks, project statuses, or upcoming calendar events\n"
        "- Your leave balances or latest payslip"
    )
