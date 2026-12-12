import os
import re
import json
from datetime import datetime, timedelta, timezone
from typing import List, Optional, Dict, Any
from pydantic import BaseModel, Field
import google.generativeai as genai

from backend.config import GEMINI_API_KEY

if GEMINI_API_KEY:
    try:
        genai.configure(api_key=GEMINI_API_KEY, transport="rest")
    except Exception:
        genai.configure(api_key=GEMINI_API_KEY)


class DraftTaskItem(BaseModel):
    title: str = Field(description="Clear, actionable title of the task")
    assignee: str = Field(default="Unassigned", description="Name of the team member assigned or 'Unassigned'")
    priority: str = Field(default="Medium", description="Priority level: Low, Medium, High, or Urgent")
    due_date: Optional[str] = Field(default=None, description="Due date in YYYY-MM-DD format, or null if uncertain")
    est_hours: float = Field(default=4.0, description="Estimated work hours required for completion")


class MeetingExtractionResponse(BaseModel):
    tasks: List[DraftTaskItem]


def fallback_extract_tasks(notes: str, team_members: List[str]) -> List[DraftTaskItem]:
    extracted: List[DraftTaskItem] = []
    lines = [line.strip() for line in notes.splitlines() if line.strip()]
    today = datetime.now(timezone.utc).date()

    for line in lines:
        is_bullet = line.startswith(("-", "*", "•", "1.", "2.", "3.", "4.", "5.", "6.", "7.", "8.", "9."))
        lower_line = line.lower()
        has_action_kw = any(
            kw in lower_line
            for kw in ["todo", "action", "assign", "deliver", "deploy", "review", "draft", "prepare", "build", "fix", "implement", "update", "complete", "finalize"]
        )

        if not (is_bullet or has_action_kw):
            continue

        clean_text = re.sub(r"^[-*•\d.]+\s*", "", line).strip()
        if len(clean_text) < 5:
            continue

        matched_assignee = "Unassigned"
        for member in team_members:
            first_name = member.split()[0]
            if re.search(r"\b" + re.escape(member) + r"\b", clean_text, re.IGNORECASE) or \
               re.search(r"\b" + re.escape(first_name) + r"\b", clean_text, re.IGNORECASE):
                matched_assignee = member
                break

        priority = "Medium"
        if any(w in lower_line for w in ["urgent", "critical", "asap", "blocker"]):
            priority = "Urgent"
        elif any(w in lower_line for w in ["high", "priority", "important", "major"]):
            priority = "High"
        elif any(w in lower_line for w in ["low", "minor", "optional", "backlog"]):
            priority = "Low"

        due_date_str = None
        date_match = re.search(r"\b(\d{4}-\d{2}-\d{2})\b", clean_text)
        if date_match:
            due_date_str = date_match.group(1)
        elif "by friday" in lower_line or "end of week" in lower_line:
            days_until_friday = (4 - today.weekday()) % 7 or 7
            due_date_str = (today + timedelta(days=days_until_friday)).isoformat()
        elif "by next week" in lower_line or "next monday" in lower_line:
            days_until_monday = (7 - today.weekday()) % 7 or 7
            due_date_str = (today + timedelta(days=days_until_monday)).isoformat()
        elif "tomorrow" in lower_line:
            due_date_str = (today + timedelta(days=1)).isoformat()

        hours_match = re.search(r"(\d+(\.\d+)?)\s*(hours|hrs|h)\b", lower_line)
        if hours_match:
            try:
                est_hours = float(hours_match.group(1))
            except ValueError:
                est_hours = 4.0
        else:
            est_hours = 6.0 if priority == "Urgent" else (8.0 if priority == "High" else 4.0)

        title = re.sub(r"^(Action\s+Item\s*:|TODO\s*:|Task\s*:)\s*", "", clean_text, flags=re.IGNORECASE).strip()

        try:
            extracted.append(
                DraftTaskItem(
                    title=title,
                    assignee=matched_assignee,
                    priority=priority,
                    due_date=due_date_str,
                    est_hours=round(est_hours, 1),
                )
            )
        except Exception:
            pass

    return extracted


def extract_tasks_from_notes(notes: str, team_members: List[str]) -> List[DraftTaskItem]:
    clean_notes = notes.strip()
    if not clean_notes:
        return []

    team_members_str = ", ".join(f'"{m}"' for m in team_members) if team_members else '"Unassigned"'
    today_str = datetime.now(timezone.utc).date().isoformat()

    prompt = f"""You are an executive operational AI for SmartCorp.
Your task is to extract all actionable tasks and deliverables from the meeting notes below.

Available Team Members: [{team_members_str}]
Today's Date: {today_str}

Rules:
1. Extract every concrete action item, task, or deliverable.
2. Assignee matching:
   - Match the assignee to EXACTLY one of the provided Available Team Members: [{team_members_str}].
   - If a person is mentioned by first name, match them to the corresponding full name in the team members list.
   - If the assignee is unspecified, ambiguous, or not in the team list, set "assignee": "Unassigned".
3. Priority: "Low", "Medium", "High", or "Urgent".
4. Due date: ISO "YYYY-MM-DD" or null if uncertain.
5. Estimated Hours: reasonable positive float.
6. Return ONLY valid JSON:
{{
  "tasks": [
    {{
      "title": "string",
      "assignee": "string",
      "priority": "Low" | "Medium" | "High" | "Urgent",
      "due_date": "YYYY-MM-DD" | null,
      "est_hours": number
    }}
  ]
}}

Meeting Notes:
\"\"\"
{clean_notes}
\"\"\"
"""

    active_key = os.getenv("GEMINI_API_KEY") or GEMINI_API_KEY
    if active_key:
        try:
            try:
                genai.configure(api_key=active_key, transport="rest")
            except Exception:
                genai.configure(api_key=active_key)

            model = genai.GenerativeModel("gemini-2.5-flash")
            response = model.generate_content(
                prompt,
                generation_config=genai.types.GenerationConfig(
                    response_mime_type="application/json",
                    temperature=0.1,
                    max_output_tokens=2048,
                ),
                request_options={"timeout": 12},
            )
            if response and response.text:
                data = json.loads(response.text)
                raw_tasks = data.get("tasks", []) if isinstance(data, dict) else (data if isinstance(data, list) else [])
                validated_tasks: List[DraftTaskItem] = []
                for item in raw_tasks:
                    try:
                        raw_assignee = str(item.get("assignee", "Unassigned"))
                        matched_assignee = "Unassigned"
                        for m in team_members:
                            if m.lower() == raw_assignee.lower() or m.split()[0].lower() == raw_assignee.lower():
                                matched_assignee = m
                                break

                        raw_priority = str(item.get("priority", "Medium")).capitalize()
                        if raw_priority not in ["Low", "Medium", "High", "Urgent"]:
                            raw_priority = "Medium"

                        raw_hours = float(item.get("est_hours", 4.0) or 4.0)
                        if raw_hours <= 0:
                            raw_hours = 2.0

                        validated_tasks.append(
                            DraftTaskItem(
                                title=str(item.get("title", "Untitled Task")).strip(),
                                assignee=matched_assignee,
                                priority=raw_priority,
                                due_date=item.get("due_date"),
                                est_hours=round(raw_hours, 1),
                            )
                        )
                    except Exception:
                        continue
                if validated_tasks:
                    return validated_tasks
        except Exception as e:
            print(f"Gemini meeting extraction warning: {e}. Using deterministic fallback.")

    return fallback_extract_tasks(clean_notes, team_members)


def analyze_meeting_intelligence(
    notes: str,
    team_members: List[str],
    title_hint: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Full Meeting Intelligence analyzer returning structured summary, key discussion points,
    decisions, participants, meeting minutes markdown, and validated action items.
    """
    clean_notes = notes.strip()
    if not clean_notes:
        return {
            "title": title_hint or "Untitled Meeting",
            "meeting_date": datetime.now(timezone.utc).date().isoformat(),
            "participants": [],
            "summary": "",
            "key_points": [],
            "decisions": [],
            "blockers": [],
            "minutes_markdown": "",
            "tasks": [],
        }

    team_members_str = ", ".join(f'"{m}"' for m in team_members) if team_members else '"Unassigned"'
    today_str = datetime.now(timezone.utc).date().isoformat()

    active_key = os.getenv("GEMINI_API_KEY") or GEMINI_API_KEY
    if active_key:
        prompt = f"""You are SmartCorp Meeting Intelligence AI.
Analyze the meeting transcript/notes below and produce structured executive meeting intelligence.

Available Team Members: [{team_members_str}]
Today's Date: {today_str}
Title Hint: {title_hint or 'Auto-detect from notes'}

Return ONLY valid JSON matching this schema:
{{
  "title": "concise meeting title",
  "meeting_date": "YYYY-MM-DD",
  "participants": ["participant names found in text"],
  "summary": "2-4 sentence executive summary grounded strictly in the transcript",
  "key_points": ["bullet point 1", "bullet point 2"],
  "decisions": ["confirmed decision 1", "confirmed decision 2"],
  "blockers": ["blocker or risk 1", "blocker or risk 2"],
  "tasks": [
    {{
      "title": "actionable task title",
      "assignee": "exact name from Available Team Members or 'Unassigned'",
      "priority": "Low" | "Medium" | "High" | "Urgent",
      "due_date": "YYYY-MM-DD" | null,
      "est_hours": number
    }}
  ]
}}

Meeting Transcript:
\"\"\"
{clean_notes[:12000]}
\"\"\"
"""
        try:
            try:
                genai.configure(api_key=active_key, transport="rest")
            except Exception:
                genai.configure(api_key=active_key)

            for model_name in ("gemini-2.5-flash", "gemini-2.0-flash"):
                try:
                    model = genai.GenerativeModel(model_name)
                    resp = model.generate_content(
                        prompt,
                        generation_config=genai.types.GenerationConfig(
                            response_mime_type="application/json",
                            temperature=0.1,
                            max_output_tokens=2500,
                        ),
                        request_options={"timeout": 14},
                    )
                    if resp and resp.text:
                        parsed = json.loads(resp.text)
                        validated_tasks: List[DraftTaskItem] = []
                        for item in parsed.get("tasks", []):
                            raw_assignee = str(item.get("assignee", "Unassigned"))
                            matched = "Unassigned"
                            for m in team_members:
                                if m.lower() == raw_assignee.lower() or m.split()[0].lower() == raw_assignee.lower():
                                    matched = m
                                    break
                            prio = str(item.get("priority", "Medium")).capitalize()
                            if prio not in ("Low", "Medium", "High", "Urgent"):
                                prio = "Medium"
                            hrs = float(item.get("est_hours", 4.0) or 4.0)
                            validated_tasks.append(
                                DraftTaskItem(
                                    title=str(item.get("title", "Untitled Action Item")).strip(),
                                    assignee=matched,
                                    priority=prio,
                                    due_date=item.get("due_date"),
                                    est_hours=round(max(0.5, hrs), 1),
                                )
                            )
                        title = str(parsed.get("title") or title_hint or "Meeting Summary").strip()
                        m_date = str(parsed.get("meeting_date") or today_str)
                        participants = [str(x) for x in parsed.get("participants", []) if str(x).strip()]
                        summary = str(parsed.get("summary") or "").strip()
                        key_points = [str(x) for x in parsed.get("key_points", []) if str(x).strip()]
                        decisions = [str(x) for x in parsed.get("decisions", []) if str(x).strip()]
                        blockers = [str(x) for x in parsed.get("blockers", []) if str(x).strip()]
                        minutes_md = _format_minutes_markdown(
                            title, m_date, participants, summary, key_points, decisions, validated_tasks, blockers
                        )
                        return {
                            "title": title,
                            "meeting_date": m_date,
                            "participants": participants,
                            "summary": summary,
                            "key_points": key_points,
                            "decisions": decisions,
                            "blockers": blockers,
                            "minutes_markdown": minutes_md,
                            "tasks": [t.model_dump() for t in validated_tasks],
                        }
                except Exception:
                    continue
        except Exception as e:
            print(f"Meeting intelligence Gemini fallback: {e}")

    # Deterministic fallback analysis
    lines = [ln.strip() for ln in clean_notes.splitlines() if ln.strip()]
    title = title_hint or (lines[0][:90] if lines else "Team Operations Meeting")
    participants = [m for m in team_members if re.search(r"\b" + re.escape(m.split()[0]) + r"\b", clean_notes, re.I)]
    tasks = fallback_extract_tasks(clean_notes, team_members)
    key_points = [re.sub(r"^[-*•\d.]+\s*", "", ln) for ln in lines[1:7] if len(ln) > 12][:5]
    decisions = [
        re.sub(r"^[-*•\d.]+\s*", "", ln)
        for ln in lines
        if any(w in ln.lower() for w in ["decided", "approved", "agreed", "confirmed", "sign off", "finalize"])
    ][:4]
    blockers = [
        re.sub(r"^[-*•\d.]+\s*", "", ln)
        for ln in lines
        if any(w in ln.lower() for w in ["blocker", "blocked", "risk", "waiting on", "pending", "dependency", "delayed", "issue"])
    ][:4]
    summary = (
        f"Meeting covered {len(key_points)} discussion topics with {len(tasks)} extracted action item(s)."
        + (f" Participants referenced: {', '.join(participants)}." if participants else "")
    )
    minutes_md = _format_minutes_markdown(
        title, today_str, participants, summary, key_points, decisions, tasks, blockers
    )
    return {
        "title": title,
        "meeting_date": today_str,
        "participants": participants,
        "summary": summary,
        "key_points": key_points,
        "decisions": decisions,
        "blockers": blockers,
        "minutes_markdown": minutes_md,
        "tasks": [t.model_dump() for t in tasks],
    }


def transcribe_audio_bytes(audio_bytes: bytes, mime_type: str, filename: str) -> str:
    """Transcribe uploaded meeting audio via Gemini multimodal API."""
    active_key = os.getenv("GEMINI_API_KEY") or GEMINI_API_KEY
    if not active_key:
        raise RuntimeError(
            "Audio transcription requires GEMINI_API_KEY to be configured on the backend server."
        )
    try:
        try:
            genai.configure(api_key=active_key, transport="rest")
        except Exception:
            genai.configure(api_key=active_key)

        for model_name in ("gemini-2.5-flash", "gemini-2.0-flash"):
            try:
                model = genai.GenerativeModel(model_name)
                resp = model.generate_content(
                    [
                        "Transcribe this meeting audio verbatim with speaker turns if detectable. Return only the clean transcript text.",
                        {"mime_type": mime_type, "data": audio_bytes},
                    ],
                    request_options={"timeout": 45},
                )
                if resp and resp.text:
                    return resp.text.strip()
            except Exception as inner_e:
                print(f"Audio transcribe {model_name} warning: {inner_e}")
                continue
    except Exception as e:
        raise RuntimeError(f"Audio transcription failed for '{filename}': {e}")

    raise RuntimeError(f"Could not transcribe audio file '{filename}'. Please verify audio quality or paste transcript text.")


def _format_minutes_markdown(
    title: str,
    meeting_date: str,
    participants: List[str],
    summary: str,
    key_points: List[str],
    decisions: List[str],
    tasks: List[DraftTaskItem],
    blockers: Optional[List[str]] = None,
) -> str:
    parts = [f"# {title}", f"**Date:** {meeting_date}"]
    if participants:
        parts.append(f"**Participants:** {', '.join(participants)}")
    parts.append(f"\n## Executive Summary\n{summary}")
    if key_points:
        parts.append("\n## Key Discussion Points\n" + "\n".join(f"- {p}" for p in key_points))
    if decisions:
        parts.append("\n## Decisions\n" + "\n".join(f"- {d}" for d in decisions))
    if blockers:
        parts.append("\n## Blockers & Risks\n" + "\n".join(f"- {b}" for b in blockers))
    if tasks:
        parts.append(
            "\n## Action Items\n"
            + "\n".join(
                f"- **{t.title}** — Owner: {t.assignee} | Priority: {t.priority} | Due: {t.due_date or 'TBD'} ({t.est_hours}h)"
                for t in tasks
            )
        )
    return "\n".join(parts)
