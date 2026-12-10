import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckSquare,
  Calendar,
  AlertCircle,
  ArrowRight,
  ArrowLeft,
  Check,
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
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useWorkspaceControls, isWithinTimeframe } from '../context/WorkspaceControlsContext';
import { useWebSocket } from '../hooks/useWebSocket';
import { useLayout } from '../components/ui/LayoutContext';
import { TaskItem, TeamMember } from '../types';
import { API_BASE_URL } from '../config';
import {
  PageHeader,
  Badge,
  Button,
  Modal,
  Avatar,
  EmptyState,
  LoadingState,
} from '../components/ui/Primitives';

const COLUMNS = [
  { id: 'Todo', title: 'To Do', dot: 'bg-slate-400' },
  { id: 'In Progress', title: 'In Progress', dot: 'bg-teal-600' },
  { id: 'Done', title: 'Completed', dot: 'bg-emerald-500' },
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

  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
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

  // Task Detail Modal (comments, activity, edit)
  const [detailTask, setDetailTask] = useState<TaskItem | null>(null);
  const [detailComments, setDetailComments] = useState<any[]>([]);
  const [detailActivities, setDetailActivities] = useState<any[]>([]);
  const [commentText, setCommentText] = useState('');
  const [isSavingDetail, setIsSavingDetail] = useState(false);

  const canManageAll = user?.role === 'Admin' || user?.role === 'Manager';

  // Sync URL query params if navigated from KPI cards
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
    setIsLoading(true);
    setError(null);
    try {
      const [tRes, teamRes] = await Promise.all([
        fetch(`${API_BASE_URL}/api/tasks`, { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`${API_BASE_URL}/api/team`, { headers: { Authorization: `Bearer ${token}` } }),
      ]);
      if (!tRes.ok) throw new Error(`Failed to load tasks (${tRes.status})`);
      setTasks(await tRes.json());
      if (teamRes.ok) setTeam(await teamRes.json());
    } catch (err: any) {
      setError(err.message || 'Unable to load task board');
    } finally {
      setIsLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks]);

  useEffect(() => {
    const onCreated = () => fetchTasks();
    window.addEventListener('smartcorp:entity-created', onCreated);
    return () => window.removeEventListener('smartcorp:entity-created', onCreated);
  }, [fetchTasks]);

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
        openTaskDetails(updatedTask);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to update task');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const openTaskDetails = async (task: TaskItem) => {
    setDetailTask(task);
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
      if (!isWithinTimeframe(task.due_date || task.created_at, timeframe)) {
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
        if (filterStatus === 'Pending Approval') {
          if (task.status !== 'Pending Approval' && task.status !== 'In Review') return false;
        } else if (task.status !== filterStatus) {
          return false;
        }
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

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-[#FAF9F6] dark:bg-[#09090B] text-text-primary">
      <PageHeader
        title="Live Task Board"
        subtitle="Kanban & list views with comments, activity history, and real-time tenant sync"
        icon={CheckSquare}
        badge={
          <Badge tone={isConnected ? 'emerald' : 'neutral'}>
            <span className={`w-1.5 h-1.5 rounded-full ${isConnected ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
            <span>{isConnected ? 'Live Sync' : 'Connecting'}</span>
          </Badge>
        }
        actions={
          <div className="flex items-center space-x-2">
            <div className="inline-flex rounded-lg p-0.5 bg-canvas border border-border">
              <button
                type="button"
                onClick={() => setViewMode('kanban')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                  viewMode === 'kanban' ? 'bg-surface text-text-primary shadow-2xs border border-border' : 'text-text-muted'
                }`}
              >
                <LayoutGrid size={12} /> Kanban
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                  viewMode === 'list' ? 'bg-surface text-text-primary shadow-2xs border border-border' : 'text-text-muted'
                }`}
              >
                <List size={12} /> List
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
              className="pl-8 pr-3 py-1.5 bg-canvas border border-border rounded-lg text-xs text-text-primary w-56"
            />
          </div>

          <div className="flex items-center space-x-1.5">
            <Filter size={13} className="text-text-muted" />
            <select
              value={filterAssignee}
              onChange={(e) => setFilterAssignee(e.target.value)}
              className="bg-canvas border border-border text-xs rounded-lg px-2.5 py-1.5"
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
              className="bg-canvas border border-border text-xs rounded-lg px-2.5 py-1.5"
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
                  : 'bg-canvas text-text-muted border-border hover:text-text-primary'
              }`}
            >
              Overdue Only
            </button>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="bg-canvas border border-border text-xs rounded-lg px-2.5 py-1.5"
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

        <span className="text-[11px] font-mono text-text-muted">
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
          <LoadingState label="Loading tenant task board..." />
        ) : viewMode === 'kanban' ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 min-h-full">
            {COLUMNS.map((col) => {
              const colTasks = filteredTasks.filter((t) => {
                if (col.id === 'Todo') return t.status === 'Todo';
                if (col.id === 'In Progress')
                  return t.status === 'In Progress' || t.status === 'In Review' || t.status === 'Pending Approval';
                if (col.id === 'Done') return t.status === 'Done';
                return false;
              });

              return (
                <div key={col.id} className="flex flex-col rounded-xl bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 overflow-hidden shadow-[0_1px_2px_rgba(17,19,24,0.03)]">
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

                  <div className="p-3 space-y-3 flex-1">
                    {colTasks.length === 0 ? (
                      <div className="py-10 text-center text-xs text-text-muted border border-dashed border-[#E6E4DD] dark:border-zinc-800 rounded-lg">
                        No tasks in {col.title}
                      </div>
                    ) : (
                      colTasks.map((task) => {
                        const isOverdue = task.status !== 'Done' && task.due_date && new Date(task.due_date) < now;
                        const editable = canUpdateTask(task);
                        return (
                          <div
                            key={task.id}
                            onClick={() => openTaskDetails(task)}
                            className={`p-3.5 rounded-xl bg-[#FAF9F6] dark:bg-[#09090B] border transition-colors cursor-pointer space-y-2.5 ${
                              isOverdue
                                ? 'border-rose-500/40 hover:border-rose-500'
                                : 'border-[#E6E4DD] dark:border-zinc-800 hover:border-teal-600/40'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <Badge tone={PRIORITY_TONE[task.priority] || 'neutral'}>{task.priority}</Badge>
                              {isOverdue && <Badge tone="rose">Overdue</Badge>}
                            </div>

                            <h4 className="text-xs font-semibold text-text-primary leading-snug">
                              {task.title}
                            </h4>

                            {task.project_name && (
                              <div className="text-[10px] font-mono text-text-muted flex items-center gap-1">
                                <Layers size={10} />
                                <span className="truncate">{task.project_name}</span>
                              </div>
                            )}

                            <div className="pt-2 border-t border-border flex items-center justify-between text-[11px]">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <Avatar
                                  name={task.assignee_name || 'U'}
                                  userId={task.assignee_id}
                                  avatarUrl={task.assignee_avatar_url}
                                  size="xs"
                                />
                                <span className="truncate text-text-muted">{task.assignee_name}</span>
                              </div>
                              <div className="flex items-center gap-2 font-mono text-[10px] text-text-muted shrink-0">
                                <span>{task.estimated_hours}h</span>
                                {task.due_date && (
                                  <span className={isOverdue ? 'text-rose-600 font-semibold' : ''}>
                                    {new Date(task.due_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                                  </span>
                                )}
                              </div>
                            </div>

                            {editable && (
                              <div
                                className="flex items-center justify-end gap-1 pt-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {col.id !== 'Todo' && (
                                  <button
                                    type="button"
                                    disabled={updatingTaskId === task.id}
                                    onClick={() => handlePatchTask(task.id, { status: col.id === 'Done' ? 'In Progress' : 'Todo' })}
                                    className="px-2 py-1 rounded text-[10px] bg-surface border border-border hover:bg-subtle inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <ArrowLeft size={10} /> Back
                                  </button>
                                )}
                                {col.id !== 'Done' && (
                                  <button
                                    type="button"
                                    disabled={updatingTaskId === task.id}
                                    onClick={() => handlePatchTask(task.id, { status: col.id === 'Todo' ? 'In Progress' : 'Done' })}
                                    className="px-2 py-1 rounded text-[10px] bg-teal-600 text-white hover:bg-teal-700 inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    {col.id === 'Todo' ? (
                                      <>Start <ArrowRight size={10} /></>
                                    ) : (
                                      <>Complete <Check size={10} /></>
                                    )}
                                  </button>
                                )}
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
          <div className="rounded-xl border border-border bg-surface overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-border bg-subtle/60 text-[10px] font-mono uppercase tracking-wider text-text-muted">
                  <th className="py-3 px-4">Task</th>
                  <th className="py-3 px-4">Project</th>
                  <th className="py-3 px-4">Assignee</th>
                  <th className="py-3 px-4">Priority</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Due Date</th>
                  <th className="py-3 px-4 text-right">Est. Hours</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredTasks.map((task) => {
                  const isOverdue = task.status !== 'Done' && task.due_date && new Date(task.due_date) < now;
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
                        <Badge tone={task.status === 'Done' ? 'emerald' : 'teal'}>{task.status}</Badge>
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
                      <td className="py-3 px-4 text-right font-mono">{task.estimated_hours}h</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Task Detail Modal with Edit + Comments + Activity */}
      <Modal
        open={!!detailTask}
        onClose={() => setDetailTask(null)}
        title={detailTask?.title || 'Task Details'}
        subtitle={detailTask ? `Task #${detailTask.id} • ${detailTask.project_name || 'General'}` : undefined}
        icon={CheckSquare}
        maxWidth="max-w-2xl"
      >
        {detailTask && (
          <div className="space-y-5 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[10px] font-mono uppercase text-text-muted mb-1">Status</label>
                <select
                  disabled={!canUpdateTask(detailTask)}
                  value={detailTask.status}
                  onChange={(e) => handlePatchTask(detailTask.id, { status: e.target.value })}
                  className="w-full bg-canvas border border-border rounded-lg px-2.5 py-1.5 text-xs"
                >
                  <option value="Todo">Todo</option>
                  <option value="In Progress">In Progress</option>
                  <option value="Pending Approval">Pending Approval</option>
                  <option value="Done">Done</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-text-muted mb-1">Priority</label>
                <select
                  disabled={!canManageAll}
                  value={detailTask.priority}
                  onChange={(e) => handlePatchTask(detailTask.id, { priority: e.target.value })}
                  className="w-full bg-canvas border border-border rounded-lg px-2.5 py-1.5 text-xs"
                >
                  <option value="Low">Low</option>
                  <option value="Medium">Medium</option>
                  <option value="High">High</option>
                  <option value="Urgent">Urgent</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-text-muted mb-1">Assignee</label>
                <select
                  disabled={!canManageAll}
                  value={detailTask.assignee_id || 0}
                  onChange={(e) => handlePatchTask(detailTask.id, { assignee_id: Number(e.target.value) })}
                  className="w-full bg-canvas border border-border rounded-lg px-2.5 py-1.5 text-xs"
                >
                  <option value={0}>Unassigned</option>
                  {team.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-text-muted mb-1">Est. Hours</label>
                <div className="px-2.5 py-1.5 rounded-lg bg-canvas border border-border font-mono flex items-center gap-1">
                  <Clock size={12} className="text-text-muted" /> {detailTask.estimated_hours}h
                </div>
              </div>
            </div>

            {detailTask.description && (
              <div className="p-3 rounded-lg bg-canvas border border-border text-text-muted">
                {detailTask.description}
              </div>
            )}

            {/* Comments */}
            <div className="space-y-2.5 pt-2 border-t border-border">
              <div className="flex items-center space-x-1.5 text-[10px] font-mono uppercase text-text-muted">
                <MessageSquare size={12} />
                <span>Comments ({detailComments.length})</span>
              </div>
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {detailComments.length === 0 ? (
                  <div className="text-text-muted italic">No comments yet.</div>
                ) : (
                  detailComments.map((c) => (
                    <div key={c.id} className="p-2.5 rounded-lg bg-canvas border border-border">
                      <div className="flex items-center justify-between text-[10px] font-mono text-text-muted">
                        <span className="font-semibold text-text-primary">{c.user_name}</span>
                        <span>{c.created_at ? new Date(c.created_at).toLocaleString() : ''}</span>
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
                  className="flex-1 bg-canvas border border-border rounded-lg px-3 py-1.5 text-xs"
                />
                <Button type="submit" variant="primary" size="sm" isLoading={isSavingDetail}>
                  <Send size={12} /> Post
                </Button>
              </form>
            </div>

            {/* Activity History */}
            <div className="space-y-2 pt-2 border-t border-border">
              <div className="text-[10px] font-mono uppercase text-text-muted">Activity History</div>
              <div className="space-y-1 max-h-28 overflow-y-auto text-[11px] font-mono text-text-muted">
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

            {canManageAll && (
              <div className="pt-3 border-t border-border flex justify-between items-center">
                <span className="text-[11px] text-text-muted font-mono">
                  <Calendar size={11} className="inline mr-1" />
                  Created {new Date(detailTask.created_at).toLocaleDateString()}
                </span>
                <Button variant="danger" size="sm" onClick={() => handleDeleteTask(detailTask.id)}>
                  <Trash2 size={12} /> Delete Task
                </Button>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
