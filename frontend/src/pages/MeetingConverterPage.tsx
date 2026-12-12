import React, { useState, useEffect, useCallback } from 'react';
import {
  FileAudio,
  FileText,
  Cpu,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Plus,
  ArrowRight,
  Upload,
  Save,
  Download,
  Search,
  History,
  Check,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useWorkspaceControls, isWithinTimeframe } from '../context/WorkspaceControlsContext';
import { useLayout } from '../components/ui/LayoutContext';
import { DraftTask, MeetingRecordItem, TeamMember } from '../types';
import { API_BASE_URL } from '../config';
import { PageHeader, Card, Button, Badge, ErrorBanner, Modal } from '../components/ui/Primitives';

const SAMPLE_MEETING_NOTES = `Sprint Planning & Operations Sync — Q4 Deliverables
Date: Nov 24, 2026 | Attendees: Anush (Admin), Nicholas (Manager), Sidharth (HR), Hitesh (Employee)

Key Discussion Points & Decisions:
- Agreed to prioritize PostgreSQL connection pool hardening and SOC-2 compliance evidence ahead of December release freeze.
1. Enterprise Migration v2:
   - Hitesh to complete PostgreSQL connection pooling and load-test async session pool by Friday (2026-11-28). Estimated 12 hours of deep work.
   - Nicholas will review and merge Hitesh's microservice auth PR tomorrow. Needs 4 hours.

2. SOC-2 Type II Compliance Evidence:
   - Anush to finalize vendor risk assessments and sign off on external security audit policies by end of month (2026-11-30). Est 6 hours.
   - We need someone to perform IAM access control audit and revoke inactive test accounts. High priority, est 8 hours, no specific owner assigned yet.

3. People Ops & Workplace Policies:
   - Sidharth will update the Remote Work equipment stipend guidelines in the employee handbook by next Monday. Est 4 hours.
   - Action item: Draft quarterly engineering performance review schedule. Est 3 hours, due date pending HR leadership approval.
`;

export const MeetingConverterPage: React.FC = () => {
  const { user, token } = useAuth();
  const { searchQuery: globalSearch, timeframe, registerExport } = useWorkspaceControls();
  const { pushToast } = useLayout();
  const navigate = useNavigate();

  const [title, setTitle] = useState('');
  const [meetingDate, setMeetingDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [summary, setSummary] = useState('');
  const [keyPoints, setKeyPoints] = useState<string[]>([]);
  const [decisions, setDecisions] = useState<string[]>([]);
  const [blockers, setBlockers] = useState<string[]>([]);
  const [participants, setParticipants] = useState<string[]>([]);
  const [minutesMarkdown, setMinutesMarkdown] = useState('');
  const [draftTasks, setDraftTasks] = useState<DraftTask[]>([]);
  const [sourceType, setSourceType] = useState<'text' | 'audio'>('text');
  const [sourceFilename, setSourceFilename] = useState<string | null>(null);

  const [assignees, setAssignees] = useState<string[]>(['Unassigned']);
  const [isExtracting, setIsExtracting] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [isSavingRecord, setIsSavingRecord] = useState(false);
  const [confirmPublishOpen, setConfirmPublishOpen] = useState(false);
  const [publishSuccess, setPublishSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Saved Meeting History
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [savedMeetings, setSavedMeetings] = useState<MeetingRecordItem[]>([]);

  const canExtract = user?.role === 'Admin' || user?.role === 'Manager';

  useEffect(() => {
    if (!token) return;
    fetch(`${API_BASE_URL}/api/team`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : []))
      .then((members: TeamMember[]) => {
        if (members.length > 0) setAssignees(['Unassigned', ...members.map((m) => m.name)]);
      })
      .catch(() => {});
  }, [token]);

  const fetchSavedMeetings = useCallback(async () => {
    if (!token) return;
    const url = historySearch.trim()
      ? `${API_BASE_URL}/api/meetings?q=${encodeURIComponent(historySearch.trim())}`
      : `${API_BASE_URL}/api/meetings`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) setSavedMeetings(await res.json());
  }, [token, historySearch]);

  useEffect(() => {
    if (historyOpen) fetchSavedMeetings();
  }, [historyOpen, fetchSavedMeetings]);

  const handleLoadSample = () => {
    setNotes(SAMPLE_MEETING_NOTES);
    setTitle('Sprint Planning & Operations Sync — Q4 Deliverables');
    setSourceType('text');
    setSourceFilename(null);
    setError(null);
    setPublishSuccess(false);
  };

  const handleAudioOrTextUpload = async (file: File) => {
    if (!token) return;
    setIsTranscribing(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(`${API_BASE_URL}/api/meetings/transcribe-audio`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `Transcription failed (${res.status})`);
      }
      const data = await res.json();
      setTitle(data.title || file.name);
      setMeetingDate(data.meeting_date || new Date().toISOString().slice(0, 10));
      setNotes(data.transcript || '');
      setSummary(data.summary || '');
      setKeyPoints(data.key_points || []);
      setDecisions(data.decisions || []);
      setBlockers(data.blockers || []);
      setParticipants(data.participants || []);
      setMinutesMarkdown(data.minutes_markdown || '');
      setDraftTasks(data.tasks || []);
      setSourceType(data.source_type || 'audio');
      setSourceFilename(data.source_filename || file.name);
      pushToast({ tone: 'success', title: 'Meeting Transcribed & Analyzed' });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleAnalyze = async () => {
    if (!notes.trim() || !token) {
      setError('Please enter meeting notes or upload a recording.');
      return;
    }
    setIsExtracting(true);
    setError(null);
    setPublishSuccess(false);
    try {
      const res = await fetch(`${API_BASE_URL}/api/meetings/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ notes, title: title.trim() || undefined }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `Analysis failed (${res.status})`);
      }
      const data = await res.json();
      setTitle(data.title || title || 'Meeting Summary');
      setMeetingDate(data.meeting_date || meetingDate);
      setSummary(data.summary || '');
      setKeyPoints(data.key_points || []);
      setDecisions(data.decisions || []);
      setBlockers(data.blockers || []);
      setParticipants(data.participants || []);
      setMinutesMarkdown(data.minutes_markdown || '');
      setDraftTasks(data.tasks || []);
    } catch (err: any) {
      setError(err.message || 'Failed to analyze meeting.');
    } finally {
      setIsExtracting(false);
    }
  };

  const handleSaveMeeting = async () => {
    if (!token || !notes.trim()) return;
    setIsSavingRecord(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/meetings/save`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          title: title.trim() || 'Team Meeting',
          meeting_date: meetingDate,
          participants,
          transcript: notes,
          summary,
          key_points: keyPoints,
          decisions,
          tasks: draftTasks,
          minutes_markdown: minutesMarkdown,
          source_type: sourceType,
          source_filename: sourceFilename,
        }),
      });
      if (!res.ok) throw new Error('Failed to save meeting record.');
      pushToast({ tone: 'success', title: 'Meeting Minutes Saved to History' });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsSavingRecord(false);
    }
  };

  const handleConfirmPublish = async () => {
    if (draftTasks.length === 0 || !token) return;
    setIsPublishing(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/tasks/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ tasks: draftTasks }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Batch task creation failed.');
      }
      setConfirmPublishOpen(false);
      setPublishSuccess(true);
      pushToast({ tone: 'success', title: `Published ${draftTasks.length} Tasks to Task Board` });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsPublishing(false);
    }
  };

  const handleExportMinutes = () => {
    const content =
      minutesMarkdown ||
      `# ${title || 'Meeting Summary'}\nDate: ${meetingDate}\n\n## Summary\n${summary}\n\n## Key Points\n${keyPoints.map((k) => `- ${k}`).join('\n')}\n\n## Decisions\n${decisions.map((d) => `- ${d}`).join('\n')}`;
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'meeting_minutes').replace(/\s+/g, '_')}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const loadSavedMeeting = (m: MeetingRecordItem) => {
    setTitle(m.title);
    setMeetingDate(m.meeting_date || new Date().toISOString().slice(0, 10));
    setNotes(m.transcript);
    setSummary(m.summary);
    setKeyPoints(m.key_points || []);
    setDecisions(m.decisions || []);
    setParticipants(m.participants || []);
    setMinutesMarkdown(m.minutes_markdown || '');
    setDraftTasks(m.tasks || []);
    setHistoryOpen(false);
  };

  useEffect(() => {
    registerExport(() => {
      if (draftTasks.length > 0) {
        return {
          filename: `smartcorp_meeting_action_items_${timeframe.toLowerCase()}.csv`,
          rows: draftTasks.map((t, idx) => ({
            item_no: idx + 1,
            meeting_title: title || 'Meeting Notes',
            meeting_date: meetingDate,
            title: t.title,
            assignee: t.assignee,
            priority: t.priority,
            est_hours: t.est_hours,
            due_date: t.due_date || '',
          })),
        };
      }
      return {
        filename: `smartcorp_meetings_${timeframe.toLowerCase()}.csv`,
        rows: savedMeetings
          .filter((m) => isWithinTimeframe(m.meeting_date || m.created_at, timeframe))
          .map((m) => ({
            id: m.id,
            title: m.title,
            meeting_date: m.meeting_date,
            summary: m.summary,
            action_items_count: m.tasks?.length || 0,
          })),
      };
    });
  }, [registerExport, draftTasks, savedMeetings, title, meetingDate, timeframe]);

  const uncertainCount = draftTasks.filter((t) => t.assignee === 'Unassigned' || !t.due_date).length;

  const visibleSavedMeetings = savedMeetings.filter((m) => {
    if (!isWithinTimeframe(m.meeting_date || m.created_at, timeframe)) return false;
    const q = (historySearch || globalSearch).trim().toLowerCase();
    if (!q) return true;
    return m.title.toLowerCase().includes(q) || (m.summary || '').toLowerCase().includes(q);
  });

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[#FAF9F6] dark:bg-[#09090B]">
      <PageHeader
        title="Meeting Intelligence"
        subtitle="Transcribe audio or analyze meeting notes into summaries, decisions, minutes, and confirmed tasks"
        icon={FileAudio}
        badge={<Badge tone="teal">Audio + Structured JSON</Badge>}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setHistoryOpen(true)}>
              <History size={13} /> Meeting History
            </Button>
            {(summary || draftTasks.length > 0) && (
              <>
                <Button variant="secondary" size="sm" onClick={handleExportMinutes}>
                  <Download size={13} /> Export
                </Button>
                <Button variant="secondary" size="sm" isLoading={isSavingRecord} onClick={handleSaveMeeting}>
                  <Save size={13} /> Save Minutes
                </Button>
              </>
            )}
          </div>
        }
      />

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[#E6E4DD] dark:divide-zinc-800 overflow-hidden">
        {/* Left: Transcript / Audio Input */}
        <div className="flex flex-col h-full overflow-hidden bg-white dark:bg-[#111318] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center space-x-2">
              <FileText size={15} className="text-teal-600" />
              <span className="text-xs font-semibold uppercase tracking-wider">Transcript / Recording</span>
            </div>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-subtle hover:bg-elevated border border-border text-xs font-medium cursor-pointer">
                <Upload size={12} className="text-teal-600" />
                <span>{isTranscribing ? 'Transcribing...' : 'Upload Audio / Txt'}</span>
                <input
                  type="file"
                  accept=".mp3,.wav,.m4a,.webm,.ogg,.txt,.md"
                  className="hidden"
                  disabled={isTranscribing || !canExtract}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleAudioOrTextUpload(f);
                  }}
                />
              </label>
              <Button variant="secondary" size="sm" onClick={handleLoadSample}>
                Load Sample Meeting Notes
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Meeting Title..."
              className="col-span-2 bg-canvas border border-border rounded-lg px-3 py-1.5 text-xs"
            />
            <input
              type="date"
              value={meetingDate}
              onChange={(e) => setMeetingDate(e.target.value)}
              className="bg-canvas border border-border rounded-lg px-2.5 py-1.5 text-xs font-mono"
            />
          </div>

          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Paste meeting notes, transcripts, or upload an audio recording (.mp3, .wav, .m4a, .webm, .ogg)..."
            className="w-full flex-1 p-3.5 rounded-xl bg-canvas border border-border text-xs font-mono leading-relaxed resize-none focus:outline-none focus:border-teal-600"
          />

          {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

          <div className="flex items-center justify-between pt-2 border-t border-border">
            <span className="text-[11px] font-mono text-text-muted">
              {notes.split(/\s+/).filter(Boolean).length} words
            </span>
            <Button variant="primary" onClick={handleAnalyze} disabled={!canExtract || isExtracting || !notes.trim()} isLoading={isExtracting}>
              <Cpu size={13} />
              <span>{isExtracting ? 'Analyzing...' : 'Extract Action Items'}</span>
            </Button>
          </div>
        </div>

        {/* Right: Structured Summary, Decisions, Minutes & Action Items */}
        <div className="flex flex-col h-full overflow-y-auto bg-[#FAF9F6] dark:bg-[#09090B] p-5 space-y-4">
          {summary && (
            <Card className="p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold uppercase text-[10px] font-mono text-teal-600">Executive Summary</span>
                {participants.length > 0 && (
                  <span className="text-[10px] font-mono text-text-muted">
                    {participants.join(', ')}
                  </span>
                )}
              </div>
              <p className="text-text-primary leading-relaxed">{summary}</p>
              {keyPoints.length > 0 && (
                <div>
                  <div className="text-[10px] font-mono uppercase text-text-muted mb-1">Key Discussion Points</div>
                  <ul className="list-disc pl-4 space-y-1 text-text-muted">
                    {keyPoints.map((kp, idx) => <li key={idx}>{kp}</li>)}
                  </ul>
                </div>
              )}
              {(decisions.length > 0 || blockers.length > 0) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  {decisions.length > 0 && (
                    <div className="p-3 rounded-lg bg-emerald-500/[0.06] border border-emerald-500/20">
                      <div className="text-[10px] font-mono uppercase text-emerald-600 font-semibold mb-1">
                        Key Decisions
                      </div>
                      <ul className="list-disc pl-4 space-y-1 text-text-primary">
                        {decisions.map((d, idx) => <li key={idx}>{d}</li>)}
                      </ul>
                    </div>
                  )}
                  {blockers.length > 0 && (
                    <div className="p-3 rounded-lg bg-rose-500/[0.06] border border-rose-500/20">
                      <div className="text-[10px] font-mono uppercase text-rose-600 font-semibold mb-1">
                        Blockers & Risks
                      </div>
                      <ul className="list-disc pl-4 space-y-1 text-text-primary">
                        {blockers.map((b, idx) => <li key={idx}>{b}</li>)}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </Card>
          )}

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider">Action Items ({draftTasks.length})</span>
              {draftTasks.length > 0 && (
                <Badge tone="emerald">
                  <Check size={10} /> Review before saving
                </Badge>
              )}
            </div>
            {draftTasks.length > 0 && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  setDraftTasks((prev) => [
                    ...prev,
                    { title: 'New Action Item', assignee: 'Unassigned', priority: 'Medium', due_date: null, est_hours: 4.0 },
                  ])
                }
              >
                <Plus size={12} /> Add Item
              </Button>
            )}
          </div>

          {uncertainCount > 0 && (
            <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs flex items-center gap-2">
              <AlertTriangle size={14} className="shrink-0" />
              <span>{uncertainCount} item(s) have unassigned owners or missing deadlines (highlighted in amber).</span>
            </div>
          )}

          {publishSuccess && (
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-xs flex items-center justify-between">
              <span className="flex items-center gap-2">
                <CheckCircle2 size={15} /> Successfully published {draftTasks.length} tasks to Task Board!
              </span>
              <button type="button" onClick={() => navigate('/tasks')} className="font-semibold underline cursor-pointer inline-flex items-center gap-1">
                View Tasks <ArrowRight size={12} />
              </button>
            </div>
          )}

          {draftTasks.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center rounded-xl border border-dashed border-[#E6E4DD] dark:border-zinc-800 bg-white/60 dark:bg-[#111318]/60 text-xs text-text-muted">
              Run analysis on meeting notes or upload an audio file to extract structured minutes and confirmable tasks.
            </div>
          ) : (
            <div className="space-y-2.5">
              {draftTasks.map((t, idx) => {
                const q = globalSearch.trim().toLowerCase();
                if (q && !t.title.toLowerCase().includes(q) && !(t.assignee || '').toLowerCase().includes(q)) {
                  return null;
                }
                const uncertain = t.assignee === 'Unassigned' || !t.due_date;
                return (
                  <Card
                    key={idx}
                    className={`p-3.5 space-y-2.5 text-xs ${uncertain ? 'border-amber-500/50 bg-amber-500/[0.03]' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <input
                        type="text"
                        value={t.title}
                        onChange={(e) =>
                          setDraftTasks((prev) => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))
                        }
                        className="flex-1 bg-canvas border border-border rounded-lg px-2.5 py-1.5 font-medium"
                      />
                      <button
                        type="button"
                        onClick={() => setDraftTasks((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1.5 text-text-muted hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <select
                        value={t.assignee}
                        onChange={(e) =>
                          setDraftTasks((prev) => prev.map((x, i) => (i === idx ? { ...x, assignee: e.target.value } : x)))
                        }
                        className="bg-canvas border border-border rounded-lg px-2 py-1 text-[11px]"
                      >
                        {assignees.map((a) => (
                          <option key={a} value={a}>{a}</option>
                        ))}
                      </select>

                      <select
                        value={t.priority}
                        onChange={(e) =>
                          setDraftTasks((prev) => prev.map((x, i) => (i === idx ? { ...x, priority: e.target.value } : x)))
                        }
                        className="bg-canvas border border-border rounded-lg px-2 py-1 text-[11px]"
                      >
                        <option value="Low">Low</option>
                        <option value="Medium">Medium</option>
                        <option value="High">High</option>
                        <option value="Urgent">Urgent</option>
                      </select>

                      <input
                        type="date"
                        value={t.due_date || ''}
                        onChange={(e) =>
                          setDraftTasks((prev) => prev.map((x, i) => (i === idx ? { ...x, due_date: e.target.value || null } : x)))
                        }
                        className="bg-canvas border border-border rounded-lg px-2 py-1 text-[11px] font-mono"
                      />

                      <input
                        type="number"
                        min="0.5"
                        step="0.5"
                        value={t.est_hours}
                        onChange={(e) =>
                          setDraftTasks((prev) => prev.map((x, i) => (i === idx ? { ...x, est_hours: Number(e.target.value) } : x)))
                        }
                        className="bg-canvas border border-border rounded-lg px-2 py-1 text-[11px] font-mono"
                      />
                    </div>
                  </Card>
                );
              })}

              <div className="pt-2 flex justify-end">
                <Button variant="primary" onClick={() => setConfirmPublishOpen(true)}>
                  Publish All to Task Board ({draftTasks.length})
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Confirmation Modal before creating real tasks */}
      <Modal
        open={confirmPublishOpen}
        onClose={() => setConfirmPublishOpen(false)}
        title="Confirm Task Creation"
        subtitle="Tasks are only created after explicit manager confirmation"
        icon={CheckCircle2}
        maxWidth="max-w-md"
      >
        <div className="space-y-4 text-xs">
          <p className="text-text-muted">
            You are about to create <strong>{draftTasks.length}</strong> real task(s) on the organization Task Board and broadcast updates via WebSocket.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmPublishOpen(false)}>Cancel</Button>
            <Button variant="primary" isLoading={isPublishing} onClick={handleConfirmPublish}>
              Confirm & Publish Tasks
            </Button>
          </div>
        </div>
      </Modal>

      {/* Saved Meeting History Modal */}
      <Modal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title="Saved Meeting Intelligence History"
        subtitle="Search and reopen previous meeting minutes and action items"
        icon={History}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4 text-xs">
          <div className="relative">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search past meetings by title or summary..."
              className="w-full pl-8 pr-3 py-2 bg-canvas border border-border rounded-lg"
            />
          </div>

          <div className="space-y-2.5 max-h-80 overflow-y-auto">
            {visibleSavedMeetings.length === 0 ? (
              <div className="py-8 text-center text-text-muted">No saved meeting records found.</div>
            ) : (
              visibleSavedMeetings.map((m) => (
                <Card key={m.id} onClick={() => loadSavedMeeting(m)} className="p-3.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-text-primary">{m.title}</span>
                    <span className="text-[10px] font-mono text-text-muted tabular-nums">{m.meeting_date}</span>
                  </div>
                  <p className="text-[11px] text-text-muted line-clamp-2">{m.summary}</p>
                  <div className="text-[10px] font-mono text-teal-600 tabular-nums">{m.tasks?.length || 0} action items</div>
                </Card>
              ))
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
};
