import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckSquare,
  Calendar,
  AlertCircle,
  Search,
  Filter,
  Layers,
  RotateCw,
  Plus,
  LayoutGrid,
  List,
  MessageSquare,
  Trash2,
  Clock,
  Send,
  X,
  CheckCircle2,
  Circle,
  GripVertical,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useWorkspaceControls, isWithinTimeframe } from '../context/WorkspaceControlsContext';
import { useWebSocket } from '../hooks/useWebSocket';
import { useLayout } from '../components/ui/LayoutContext';
import { ProjectItem, SubtaskItem, TaskItem, TeamMember } from '../types';
import { API_BASE_URL } from '../config';
import { buildCacheScope, getCachedJson, setCachedJson } from '../utils/apiCache';
import {
  PageHeader,
  Badge,
  Button,
  Avatar,
  EmptyState,
  SkeletonBlock,
} from '../components/ui/Primitives';

const COLUMNS = [
  { id: 'Todo', title: 'Todo', dot: 'bg-slate-400' },
  { id: 'In Progress', title: 'In Progress', dot: 'bg-teal-600' },
  { id: 'Pending Approval', title: 'Pending Approval', dot: 'bg-amber-500' },
  { id: 'Done', title: 'Done', dot: 'bg-emerald-500' },
];

const PRIORITY_RANK: Record<string, number> = {
  Urgent: 4,
  High: 3,
  Medium: 2,
  Low: 1,
};

const PRIORITY_TONE: Record<string, 'rose' | 'amber' | 'teal' | 'neutral'> = {
  Urgent: 'rose',
  High: 'amber',
  Medium: 'teal',
  Low: 'neutral',
};

function normalizeStatus(st: string): string {
  if (st === 'In Review') return 'Pending Approval';
  return st;
}

export const TaskBoardPage: React.FC = () => {
  const { user, token } = useAuth();
  const { openCreateModal, pushToast } = useLayout();
  const {
    searchQuery: globalSearch,
    setSearchQuery: setGlobalSearch,
    timeframe,
    registerExport,
  } = useWorkspaceControls();
  const [searchParams, setSearchParams] = useSearchParams();

  const cacheScope = useMemo(() => buildCacheScope(user), [user]);

  const [tasks, setTasks] = useState<TaskItem[]>(
    () => getCachedJson<TaskItem[]>('tasks_list', buildCacheScope(user)) || []
  );
  const [team, setTeam] = useState<TeamMember[]>(
    () => getCachedJson<TeamMember[]>('team_list', buildCacheScope(user)) || []
  );
  const [projects, setProjects] = useState<ProjectItem[]>(
    () => getCachedJson<ProjectItem[]>('projects_list', buildCacheScope(user)) || []
  );
  const [isLoading, setIsLoading] = useState<boolean>(
    () => !getCachedJson<TaskItem[]>('tasks_list', buildCacheScope(user))
  );
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<'kanban' | 'list'>('kanban');
  const [searchQuery, setSearchQuery] = useState<string>(() => searchParams.get('search') || '');
  const [filterAssignee, setFilterAssignee] = useState<string>(() =>
    searchParams.get('assignee') === 'me' && user ? user.name : 'all'
  );
  const [filterPriority, setFilterPriority] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>(() => searchParams.get('status') || 'all');
  const [filterOverdue, setFilterOverdue] = useState<boolean>(() => searchParams.get('overdue') === 'true');
  const [filterProjectId, setFilterProjectId] = useState<string>(() => searchParams.get('project_id') || 'all');
  const [sortBy, setSortBy] = useState<'newest' | 'due' | 'priority' | 'hours'>('newest');
  const [updatingTaskId, setUpdatingTaskId] = useState<number | null>(null);

  // Drag & Drop State
  const [draggedTaskId, setDraggedTaskId] = useState<number | null>(null);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);

  // Slide-over Task Detail Drawer
  const [detailTask, setDetailTask] = useState<TaskItem | null>(null);
  const [detailComments, setDetailComments] = useState<any[]>([]);
  const [detailActivities, setDetailActivities] = useState<any[]>([]);
  const [commentText, setCommentText] = useState('');
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const [loggedHoursInput, setLoggedHoursInput] = useState('0');
  const [isSavingDetail, setIsSavingDetail] = useState(false);

  const canManageAll = user?.role === 'Admin' || user?.role === 'Manager';

  useEffect(() => {
    const st = searchParams.get('status');
    const ov = searchParams.get('overdue') === 'true';
    const asg = searchParams.get('assignee');
    const pid = searchParams.get('project_id');
    const q = searchParams.get('search');

    if (st) {
      setFilterStatus(st);
      setViewMode('list');
    }
    if (ov) {
      setFilterOverdue(true);
      setViewMode('list');
    }
    if (asg === 'me' && user) setFilterAssignee(user.name);
    if (pid) setFilterProjectId(pid);
    if (q) setSearchQuery(q);
  }, [searchParams, user]);

  const fetchTasks = useCallback(async () => {
    if (!token) return;
    if (!getCachedJson<TaskItem[]>('tasks_list', cacheScope)) {
      setIsLoading(true);
    }
    setError(null);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [tResult, teamResult, projResult] = await Promise.allSettled([
        fetch(`${API_BASE_URL}/api/tasks`, { headers }),
        fetch(`${API_BASE_URL}/api/team`, { headers }),
        fetch(`${API_BASE_URL}/api/projects`, { headers }),
      ]);
      if (tResult.status !== 'fulfilled' || !tResult.value.ok) {
        const statusCode = tResult.status === 'fulfilled' ? tResult.value.status : 'network error';
        throw new Error(`Failed to load tasks (${statusCode})`);
      }
      const nextTasks: TaskItem[] = await tResult.value.json();
      setTasks(nextTasks);
      setCachedJson('tasks_list', nextTasks, cacheScope);

      if (teamResult.status === 'fulfilled' && teamResult.value.ok) {
        const nextTeam: TeamMember[] = await teamResult.value.json();
        setTeam(nextTeam);
        setCachedJson('team_list', nextTeam, cacheScope);
      }
      if (projResult.status === 'fulfilled' && projResult.value.ok) {
        const nextProjects: ProjectItem[] = await projResult.value.json();
        setProjects(nextProjects);
        setCachedJson('projects_list', nextProjects, cacheScope);
      }
    } catch (err: any) {
      if (!getCachedJson<TaskItem[]>('tasks_list', cacheScope)) {
        setError(err.message || 'Unable to load task board');
      }
    } finally {
      setIsLoading(false);
    }
  }, [token, cacheScope]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks]);

  useEffect(() => {
    const onCreated = () => fetchTasks();
    window.addEventListener('smartcorp:entity-created', onCreated);
    return () => window.removeEventListener('smartcorp:entity-created', onCreated);
  }, [fetchTasks]);

  useEffect(() => {
    if (!detailTask) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetailTask(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [detailTask]);

  const handleTaskUpdatedWs = useCallback((payload: any) => {
    if (!payload) return;
    setTasks((prevTasks) => {
      if (Array.isArray(payload)) {
        const payloadMap = new Map(payload.map((t: TaskItem) => [t.id, t]));
        const updated = prevTasks.map((t) => (payloadMap.has(t.id) ? payloadMap.get(t.id)! : t));
        for (const item of payload) {
          if (!prevTasks.some((t) => t.id === item.id)) updated.unshift(item);
        }
        return updated;
      }
      const singleTask = payload as TaskItem;
      const index = prevTasks.findIndex((t) => t.id === singleTask.id);
      if (index >= 0) {
        const copy = [...prevTasks];
        copy[index] = singleTask;
        return copy;
      }
      return [singleTask, ...prevTasks];
    });
  }, []);

  const { isConnected } = useWebSocket({
    onTaskUpdated: handleTaskUpdatedWs,
    onMessage: (msg) => {
      if (msg.type === 'TASK_DELETED' && msg.payload?.id) {
        setTasks((prev) => prev.filter((t) => t.id !== msg.payload.id));
      }
    },
  });

  const canUpdateTask = (task: TaskItem): boolean => {
    if (canManageAll) return true;
    if (user?.role === 'Employee' && task.assignee_id === user.id) return true;
    return false;
  };

  const openTaskDetails = async (task: TaskItem) => {
    setDetailTask(task);
    setLoggedHoursInput(String(task.logged_hours ?? 0));
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/tasks/${task.id}/details`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setDetailComments(data.comments || []);
        setDetailActivities(data.activities || []);
      }
    } catch {
      // ignore
    }
  };

  const handlePatchTask = async (taskId: number, patch: Record<string, any>) => {
    if (!token) return;
    setUpdatingTaskId(taskId);
    try {
      const response = await fetch(`${API_BASE_URL}/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(patch),
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.detail || `Update failed (${response.status})`);
      }
      const updatedTask: TaskItem = await response.json();
      setTasks((prev) => prev.map((t) => (t.id === taskId ? updatedTask : t)));
      if (detailTask?.id === taskId) {
        setDetailTask(updatedTask);
        setLoggedHoursInput(String(updatedTask.logged_hours ?? 0));
        openTaskDetails(updatedTask);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to update task');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleToggleSubtask = async (subId: string) => {
    if (!detailTask || !canUpdateTask(detailTask)) return;
    const nextSubs: SubtaskItem[] = (detailTask.subtasks || []).map((s) =>
      s.id === subId ? { ...s, completed: !s.completed } : s
    );
    await handlePatchTask(detailTask.id, { subtasks: nextSubs });
  };

  const handleAddSubtask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailTask || !newSubtaskTitle.trim() || !canUpdateTask(detailTask)) return;
    const nextSubs: SubtaskItem[] = [
      ...(detailTask.subtasks || []),
      {
        id: `st-${detailTask.id}-${Date.now()}`,
        title: newSubtaskTitle.trim(),
        completed: false,
      },
    ];
    setNewSubtaskTitle('');
    await handlePatchTask(detailTask.id, { subtasks: nextSubs });
  };

  const handleSaveLoggedHours = async () => {
    if (!detailTask || !canUpdateTask(detailTask)) return;
    const val = Math.max(0, Number(loggedHoursInput) || 0);
    await handlePatchTask(detailTask.id, { logged_hours: val });
    pushToast({ tone: 'success', title: 'Logged Hours Saved', message: `${val}h recorded on #${detailTask.id}.` });
  };

  const submitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !detailTask || !commentText.trim()) return;
    setIsSavingDetail(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/tasks/${detailTask.id}/comments`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: commentText.trim() }),
      });
      if (res.ok) {
        setCommentText('');
        await openTaskDetails(detailTask);
      }
    } finally {
      setIsSavingDetail(false);
    }
  };

  const handleDeleteTask = async (taskId: number) => {
    if (!token || !canManageAll) return;
    const res = await fetch(`${API_BASE_URL}/api/tasks/${taskId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      setDetailTask(null);
      pushToast({ tone: 'info', title: 'Task Deleted' });
    }
  };

  const clearAllFilters = () => {
    setSearchQuery('');
    setGlobalSearch('');
    setFilterAssignee('all');
    setFilterPriority('all');
    setFilterStatus('all');
    setFilterOverdue(false);
    setFilterProjectId('all');
    setSearchParams({});
  };

  const now = new Date();

  const filteredTasks = useMemo(() => {
    const activeSearch = (searchQuery || globalSearch).trim();
    const list = tasks.filter((task) => {
      if (timeframe !== '30D' && !isWithinTimeframe(task.due_date || task.created_at, timeframe)) {
        return false;
      }
      if (filterAssignee !== 'all') {
        if (filterAssignee === 'unassigned') {
          if (task.assignee_name && task.assignee_name !== 'Unassigned') return false;
        } else if (task.assignee_name !== filterAssignee) {
          return false;
        }
      }
      if (filterPriority !== 'all' && task.priority !== filterPriority) return false;
      if (filterStatus !== 'all') {
        if (normalizeStatus(task.status) !== normalizeStatus(filterStatus)) return false;
      }
      if (filterProjectId !== 'all' && String(task.project_id || '') !== filterProjectId) return false;
      if (filterOverdue) {
        const isOv = task.status !== 'Done' && task.due_date && new Date(task.due_date) < now;
        if (!isOv) return false;
      }
      if (activeSearch) {
        const q = activeSearch.toLowerCase();
        const matchId = String(task.id) === q;
        const matchTitle = task.title.toLowerCase().includes(q);
        const matchAssignee = (task.assignee_name || '').toLowerCase().includes(q);
        const matchProject = (task.project_name || '').toLowerCase().includes(q);
        if (!matchId && !matchTitle && !matchAssignee && !matchProject) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sortBy === 'due') {
      sorted.sort((a, b) => {
        if (!a.due_date) return 1;
        if (!b.due_date) return -1;
        return new Date(a.due_date).getTime() - new Date(b.due_date).getTime();
      });
    } else if (sortBy === 'priority') {
      sorted.sort((a, b) => (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0));
    } else if (sortBy === 'hours') {
      sorted.sort((a, b) => (b.estimated_hours || 0) - (a.estimated_hours || 0));
    }
    return sorted;
  }, [tasks, filterAssignee, filterPriority, filterStatus, filterOverdue, filterProjectId, searchQuery, globalSearch, timeframe, sortBy]);

  useEffect(() => {
    registerExport(() => ({
      filename: `smartcorp_tasks_${timeframe.toLowerCase()}.csv`,
      rows: filteredTasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        priority: t.priority,
        assignee: t.assignee_name || 'Unassigned',
        project: t.project_name || '',
        estimated_hours: t.estimated_hours ?? 0,
        logged_hours: t.logged_hours ?? 0,
        due_date: t.due_date || '',
        created_at: t.created_at || '',
      })),
    }));
  }, [registerExport, filteredTasks, timeframe]);

  const uniqueAssignees = useMemo(() => {
    const s = new Set<string>();
    tasks.forEach((t) => {
      if (t.assignee_name && t.assignee_name !== 'Unassigned') s.add(t.assignee_name);
    });
    return Array.from(s).sort();
  }, [tasks]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    globalSearch.trim() !== '' ||
    filterAssignee !== 'all' ||
    filterPriority !== 'all' ||
    filterStatus !== 'all' ||
    filterOverdue ||
    filterProjectId !== 'all';

  const handleDropOnColumn = async (targetColId: string) => {
    setDragOverCol(null);
    if (draggedTaskId === null) return;
    const task = tasks.find((t) => t.id === draggedTaskId);
    setDraggedTaskId(null);
    if (!task || !canUpdateTask(task)) return;
    if (normalizeStatus(task.status) === targetColId) return;
    await handlePatchTask(task.id, { status: targetColId });
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-[#FAF9F6] dark:bg-[#09090B] text-text-primary relative">
      <PageHeader
        title="Live Task Board"
        subtitle="Linear-style 4-stage Kanban & table views with slide-over subtasks, hours logging, and live project sync"
        icon={CheckSquare}
        badge={
          <Badge tone={isConnected ? 'emerald' : 'neutral'}>
            <span className={`w-1.5 h-1.5 rounded-full ${isConnected ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
            <span>{isConnected ? 'Live Sync' : 'Connecting'}</span>
          </Badge>
        }
        actions={
          <div className="flex items-center space-x-2">
            <div className="inline-flex rounded-lg p-0.5 bg-canvas border border-[#E6E4DD] dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setViewMode('kanban')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                  viewMode === 'kanban' ? 'bg-white dark:bg-[#181B22] text-text-primary shadow-2xs border border-[#E6E4DD] dark:border-zinc-700' : 'text-text-muted'
                }`}
              >
                <LayoutGrid size={12} /> Kanban
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                  viewMode === 'list' ? 'bg-white dark:bg-[#181B22] text-text-primary shadow-2xs border border-[#E6E4DD] dark:border-zinc-700' : 'text-text-muted'
                }`}
              >
                <List size={12} /> Table View
              </button>
            </div>
            {canManageAll && (
              <Button variant="primary" size="sm" onClick={() => openCreateModal('task')}>
                <Plus size={13} />
                <span>New Task</span>
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={fetchTasks} title="Refresh Tasks">
              <RotateCw size={13} className={isLoading ? 'animate-spin' : ''} />
            </Button>
          </div>
        }
      />

      {/* Filter & Sort Toolbar */}
      <div className="px-4 sm:px-6 py-2.5 border-b border-[#E6E4DD] dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-white dark:bg-[#111318]">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
            <input
              type="text"
              placeholder="Search tasks, assignees, projects..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-8 pr-3 py-1.5 bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg text-xs text-text-primary w-52"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Filter size={13} className="text-text-muted" />
            <select
              value={filterAssignee}
              onChange={(e) => setFilterAssignee(e.target.value)}
              className="bg-canvas border border-[#E6E4DD] dark:border-zinc-800 text-xs rounded-lg px-2.5 py-1.5"
            >
              <option value="all">All Assignees</option>
              <option value="unassigned">Unassigned</option>
              {uniqueAssignees.map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>

            <select
              value={filterPriority}
              onChange={(e) => setFilterPriority(e.target.value)}
              className="bg-canvas border border-[#E6E4DD] dark:border-zinc-800 text-xs rounded-lg px-2.5 py-1.5"
            >
              <option value="all">All Priorities</option>
              <option value="Urgent">Urgent</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>

            <button
              type="button"
              onClick={() => setFilterOverdue((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                filterOverdue
                  ? 'bg-rose-500/10 text-rose-600 border-rose-500/30'
                  : 'bg-canvas text-text-muted border-[#E6E4DD] dark:border-zinc-800 hover:text-text-primary'
              }`}
            >
              Overdue Only
            </button>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="bg-canvas border border-[#E6E4DD] dark:border-zinc-800 text-xs rounded-lg px-2.5 py-1.5"
            >
              <option value="newest">Sort: Newest</option>
              <option value="due">Sort: Due Date</option>
              <option value="priority">Sort: Priority</option>
              <option value="hours">Sort: Est. Hours</option>
            </select>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs text-teal-600 hover:underline cursor-pointer"
              >
                <X size={12} /> Clear
              </button>
            )}
          </div>
        </div>

        <span className="text-[11px] text-text-muted tabular-nums">
          Showing {filteredTasks.length} of {tasks.length} tasks
        </span>
      </div>

      {error && (
        <div className="px-6 pt-3">
          <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-600 flex items-center gap-2">
            <AlertCircle size={14} /> <span>{error}</span>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 p-4 sm:p-6 overflow-y-auto">
        {isLoading && tasks.length === 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {COLUMNS.map((col) => (
              <div
                key={col.id}
                className="rounded-xl bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <SkeletonBlock className="h-4 w-24" />
                  <SkeletonBlock className="h-4 w-8" />
                </div>
                <SkeletonBlock className="h-24 rounded-lg" />
                <SkeletonBlock className="h-24 rounded-lg" />
              </div>
            ))}
          </div>
        ) : viewMode === 'kanban' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 min-h-full">
            {COLUMNS.map((col) => {
              const colTasks = filteredTasks.filter((t) => normalizeStatus(t.status) === col.id);
              const isDropTarget = dragOverCol === col.id;

              return (
                <div
                  key={col.id}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverCol(col.id);
                  }}
                  onDragLeave={() => setDragOverCol((cur) => (cur === col.id ? null : cur))}
                  onDrop={() => handleDropOnColumn(col.id)}
                  className={`flex flex-col rounded-xl bg-white dark:bg-[#111318] border transition-colors overflow-hidden ${
                    isDropTarget
                      ? 'border-teal-600 ring-1 ring-teal-600/30'
                      : 'border-[#E6E4DD] dark:border-zinc-800'
                  }`}
                >
                  <div className="p-3.5 border-b border-[#E6E4DD] dark:border-zinc-800 bg-subtle/60 flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <span className={`w-2 h-2 rounded-full ${col.dot}`} />
                      <span className="text-xs font-semibold text-text-primary">{col.title}</span>
                      <Badge tone="neutral">{colTasks.length}</Badge>
                    </div>
                    <span className="text-[10px] font-mono text-text-muted tabular-nums">
                      {colTasks.reduce((s, t) => s + (t.estimated_hours || 0), 0)}h
                    </span>
                  </div>

                  <div className="p-3 space-y-2.5 flex-1">
                    {colTasks.length === 0 ? (
                      <div className="py-10 text-center text-xs text-text-muted border border-dashed border-[#E6E4DD] dark:border-zinc-800 rounded-lg">
                        Drop tasks into {col.title}
                      </div>
                    ) : (
                      colTasks.map((task) => {
                        const isOverdue = task.status !== 'Done' && task.due_date && new Date(task.due_date) < now;
                        const editable = canUpdateTask(task);
                        const subs = task.subtasks || [];
                        const subsDone = subs.filter((s) => s.completed).length;

                        return (
                          <div
                            key={task.id}
                            draggable={editable}
                            onDragStart={() => setDraggedTaskId(task.id)}
                            onDragEnd={() => {
                              setDraggedTaskId(null);
                              setDragOverCol(null);
                            }}
                            onClick={() => openTaskDetails(task)}
                            className={`p-3.5 rounded-xl bg-[#FAF9F6] dark:bg-[#09090B] border transition-colors cursor-pointer space-y-2.5 ${
                              isOverdue
                                ? 'border-rose-500/40 hover:border-rose-500'
                                : 'border-[#E6E4DD] dark:border-zinc-800 hover:border-teal-600/40'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                {editable && <GripVertical size={12} className="text-text-muted/60" />}
                                <Badge tone={PRIORITY_TONE[task.priority] || 'neutral'}>{task.priority}</Badge>
                              </div>
                              {isOverdue && <Badge tone="rose">Overdue</Badge>}
                            </div>

                            <h4 className="text-xs font-semibold text-text-primary leading-snug">
                              {task.title}
                            </h4>

                            <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono text-text-muted">
                              {task.project_name && (
                                <span className="flex items-center gap-1 truncate max-w-[160px]">
                                  <Layers size={10} />
                                  <span className="truncate">{task.project_name}</span>
                                </span>
                              )}
                              {subs.length > 0 && (
                                <span className="inline-flex items-center gap-1 text-teal-600">
                                  <CheckCircle2 size={10} /> {subsDone}/{subs.length}
                                </span>
                              )}
                            </div>

                            <div className="pt-2 border-t border-[#E6E4DD] dark:border-zinc-800 flex items-center justify-between text-[11px]">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <Avatar
                                  name={task.assignee_name || 'U'}
                                  userId={task.assignee_id}
                                  avatarUrl={task.assignee_avatar_url}
                                  size="xs"
                                />
                                <span className="truncate text-text-muted">{task.assignee_name}</span>
                              </div>
                              <div className="flex items-center gap-2 font-mono text-[10px] text-text-muted shrink-0 tabular-nums">
                                <span>{task.logged_hours ? `${task.logged_hours}/` : ''}{task.estimated_hours}h</span>
                                {task.due_date && (
                                  <span className={isOverdue ? 'text-rose-600 font-semibold' : ''}>
                                    {new Date(task.due_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                                  </span>
                                )}
                              </div>
                            </div>

                            {editable && (
                              <div
                                className="flex items-center justify-between gap-1 pt-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <span className="text-[10px] font-mono text-text-muted">Stage:</span>
                                <select
                                  disabled={updatingTaskId === task.id}
                                  value={normalizeStatus(task.status)}
                                  onChange={(e) => handlePatchTask(task.id, { status: e.target.value })}
                                  className="bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 rounded px-2 py-0.5 text-[10px] font-mono cursor-pointer"
                                >
                                  {COLUMNS.map((c) => (
                                    <option key={c.id} value={c.id}>{c.title}</option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : filteredTasks.length === 0 ? (
          <EmptyState
            icon={CheckSquare}
            title="No Tasks Match Current Filters"
            description="Try adjusting your search or clearing the active KPI filters."
            action={
              hasActiveFilters && (
                <Button variant="secondary" size="sm" onClick={clearAllFilters}>
                  Reset Filters
                </Button>
              )
            }
          />
        ) : (
          <div className="rounded-xl border border-[#E6E4DD] dark:border-zinc-800 bg-white dark:bg-[#111318] overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E6E4DD] dark:border-zinc-800 bg-subtle/60 text-xs font-semibold uppercase tracking-wider text-text-muted">
                  <th className="py-3 px-4">Task</th>
                  <th className="py-3 px-4">Project</th>
                  <th className="py-3 px-4">Assignee</th>
                  <th className="py-3 px-4">Priority</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Subtasks</th>
                  <th className="py-3 px-4">Due Date</th>
                  <th className="py-3 px-4 text-right">Logged / Est</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6E4DD] dark:divide-zinc-800">
                {filteredTasks.map((task) => {
                  const isOverdue = task.status !== 'Done' && task.due_date && new Date(task.due_date) < now;
                  const subs = task.subtasks || [];
                  const subsDone = subs.filter((s) => s.completed).length;
                  return (
                    <tr
                      key={task.id}
                      onClick={() => openTaskDetails(task)}
                      className="hover:bg-subtle/40 cursor-pointer"
                    >
                      <td className="py-3 px-4 font-medium text-text-primary max-w-xs truncate">
                        {task.title}
                      </td>
                      <td className="py-3 px-4 text-text-muted">{task.project_name || 'General'}</td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <Avatar
                            name={task.assignee_name || 'U'}
                            userId={task.assignee_id}
                            avatarUrl={task.assignee_avatar_url}
                            size="xs"
                          />
                          <span>{task.assignee_name}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <Badge tone={PRIORITY_TONE[task.priority] || 'neutral'}>{task.priority}</Badge>
                      </td>
                      <td className="py-3 px-4">
                        <Badge tone={task.status === 'Done' ? 'emerald' : 'teal'}>
                          {normalizeStatus(task.status)}
                        </Badge>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-text-muted tabular-nums">
                        {subs.length > 0 ? `${subsDone}/${subs.length}` : '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px]">
                        {task.due_date ? (
                          <span className={isOverdue ? 'text-rose-600 font-semibold' : 'text-text-muted'}>
                            {new Date(task.due_date).toLocaleDateString()} {isOverdue ? '(Overdue)' : ''}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {task.logged_hours ?? 0}h / {task.estimated_hours}h
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Right Slide-Over Task Detail Drawer */}
      {detailTask && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDetailTask(null);
          }}
        >
          <div className="w-full max-w-xl h-full bg-white dark:bg-[#111318] border-l border-[#E6E4DD] dark:border-zinc-800 shadow-2xl flex flex-col overflow-hidden">
            {/* Drawer Header */}
            <div className="px-5 py-4 border-b border-[#E6E4DD] dark:border-zinc-800 flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[11px] font-mono text-text-muted">
                  <span>TASK-{detailTask.id}</span>
                  <span>•</span>
                  <span>{detailTask.project_name || 'General'}</span>
                </div>
                <h3 className="text-base font-semibold text-text-primary mt-0.5 leading-snug">
                  {detailTask.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailTask(null)}
                className="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-subtle cursor-pointer"
                aria-label="Close drawer"
              >
                <X size={16} strokeWidth={1.75} />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-1">Status</label>
                  <select
                    disabled={!canUpdateTask(detailTask)}
                    value={normalizeStatus(detailTask.status)}
                    onChange={(e) => handlePatchTask(detailTask.id, { status: e.target.value })}
                    className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs"
                  >
                    {COLUMNS.map((c) => (
                      <option key={c.id} value={c.id}>{c.title}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-1">Priority</label>
                  <select
                    disabled={!canManageAll}
                    value={detailTask.priority}
                    onChange={(e) => handlePatchTask(detailTask.id, { priority: e.target.value })}
                    className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs"
                  >
                    <option value="Low">Low</option>
                    <option value="Medium">Medium</option>
                    <option value="High">High</option>
                    <option value="Urgent">Urgent</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-1">Assignee</label>
                  <select
                    disabled={!canManageAll}
                    value={detailTask.assignee_id || 0}
                    onChange={(e) => handlePatchTask(detailTask.id, { assignee_id: Number(e.target.value) })}
                    className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs"
                  >
                    <option value={0}>Unassigned</option>
                    {team.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-1">Project</label>
                  <select
                    disabled={!canManageAll}
                    value={detailTask.project_id || 0}
                    onChange={(e) => handlePatchTask(detailTask.id, { project_id: Number(e.target.value) })}
                    className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs"
                  >
                    <option value={0}>Unlinked</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-1">Due Date</label>
                  <input
                    type="date"
                    disabled={!canManageAll}
                    value={detailTask.due_date ? detailTask.due_date.slice(0, 10) : ''}
                    onChange={(e) => handlePatchTask(detailTask.id, { due_date: e.target.value })}
                    className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-1">
                    Log Hours (Est: {detailTask.estimated_hours}h)
                  </label>
                  <div className="flex gap-1">
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      disabled={!canUpdateTask(detailTask)}
                      value={loggedHoursInput}
                      onChange={(e) => setLoggedHoursInput(e.target.value)}
                      className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2 py-1.5 text-xs tabular-nums"
                    />
                    {canUpdateTask(detailTask) && (
                      <Button variant="secondary" size="sm" onClick={handleSaveLoggedHours}>
                        <Clock size={11} />
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              {detailTask.description && (
                <div className="p-3 rounded-lg bg-canvas border border-[#E6E4DD] dark:border-zinc-800 text-text-muted leading-relaxed">
                  {detailTask.description}
                </div>
              )}

              {/* Subtasks Checklist */}
              <div className="space-y-2.5 pt-3 border-t border-[#E6E4DD] dark:border-zinc-800">
                <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-text-muted">
                  <span>Subtasks ({(detailTask.subtasks || []).filter((s) => s.completed).length}/{(detailTask.subtasks || []).length})</span>
                </div>
                <div className="space-y-1.5">
                  {(detailTask.subtasks || []).length === 0 ? (
                    <div className="text-text-muted italic">No subtasks yet.</div>
                  ) : (
                    (detailTask.subtasks || []).map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        disabled={!canUpdateTask(detailTask)}
                        onClick={() => handleToggleSubtask(sub.id)}
                        className="w-full text-left p-2.5 rounded-lg bg-canvas border border-[#E6E4DD] dark:border-zinc-800 hover:border-teal-600/40 flex items-center gap-2.5 cursor-pointer"
                      >
                        {sub.completed ? (
                          <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
                        ) : (
                          <Circle size={14} className="text-text-muted shrink-0" />
                        )}
                        <span className={sub.completed ? 'line-through text-text-muted' : 'text-text-primary'}>
                          {sub.title}
                        </span>
                      </button>
                    ))
                  )}
                </div>

                {canUpdateTask(detailTask) && (
                  <form onSubmit={handleAddSubtask} className="flex gap-2">
                    <input
                      type="text"
                      value={newSubtaskTitle}
                      onChange={(e) => setNewSubtaskTitle(e.target.value)}
                      placeholder="Add a subtask..."
                      className="flex-1 bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-3 py-1.5 text-xs"
                    />
                    <Button type="submit" variant="secondary" size="sm">
                      <Plus size={12} /> Add
                    </Button>
                  </form>
                )}
              </div>

              {/* Comments */}
              <div className="space-y-2.5 pt-3 border-t border-[#E6E4DD] dark:border-zinc-800">
                <div className="flex items-center space-x-1.5 text-xs font-semibold uppercase tracking-wider text-text-muted">
                  <MessageSquare size={12} />
                  <span>Comments ({detailComments.length})</span>
                </div>
                <div className="space-y-2 max-h-44 overflow-y-auto">
                  {detailComments.length === 0 ? (
                    <div className="text-text-muted italic">No comments yet.</div>
                  ) : (
                    detailComments.map((c) => (
                      <div key={c.id} className="p-2.5 rounded-lg bg-canvas border border-[#E6E4DD] dark:border-zinc-800">
                        <div className="flex items-center justify-between text-[11px] text-text-muted">
                          <span className="font-semibold text-text-primary">{c.user_name}</span>
                          <span className="tabular-nums">{c.created_at ? new Date(c.created_at).toLocaleString() : ''}</span>
                        </div>
                        <p className="mt-1 text-text-primary">{c.content}</p>
                      </div>
                    ))
                  )}
                </div>

                <form onSubmit={submitComment} className="flex gap-2">
                  <input
                    type="text"
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder="Write a comment or update..."
                    className="flex-1 bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-3 py-1.5 text-xs"
                  />
                  <Button type="submit" variant="primary" size="sm" isLoading={isSavingDetail}>
                    <Send size={12} /> Post
                  </Button>
                </form>
              </div>

              {/* Activity History */}
              <div className="space-y-2 pt-3 border-t border-[#E6E4DD] dark:border-zinc-800">
                <div className="text-xs font-semibold uppercase tracking-wider text-text-muted">Activity History</div>
                <div className="space-y-1 max-h-32 overflow-y-auto text-[11px] text-text-muted">
                  {detailActivities.length === 0 ? (
                    <div>Task created.</div>
                  ) : (
                    detailActivities.map((a) => (
                      <div key={a.id}>
                        • <strong>{a.user_name}</strong>: {a.details} ({a.created_at ? new Date(a.created_at).toLocaleDateString() : ''})
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {canManageAll && (
              <div className="px-5 py-3 border-t border-[#E6E4DD] dark:border-zinc-800 flex justify-between items-center shrink-0 bg-subtle/40">
                <span className="text-[11px] text-text-muted tabular-nums">
                  <Calendar size={11} className="inline mr-1" />
                  Created {new Date(detailTask.created_at).toLocaleDateString()}
                </span>
                <Button variant="danger" size="sm" onClick={() => handleDeleteTask(detailTask.id)}>
                  <Trash2 size={12} /> Delete Task
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
