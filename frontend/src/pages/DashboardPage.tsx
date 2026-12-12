import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';
import {
  Layers,
  AlertTriangle,
  CheckCircle2,
  ListChecks,
  Sliders,
  RotateCw,
  Info,
  TrendingDown,
  ArrowUpRight,
  Calendar,
  Clock,
  Activity,
  Megaphone,
  Lightbulb,
  Bot,
  Plus,
  ClipboardCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../context/PermissionsContext';
import { useTheme } from '../context/ThemeContext';
import { useWebSocket } from '../hooks/useWebSocket';
import { useLayout } from '../components/ui/LayoutContext';
import { useWorkspaceControls, isWithinTimeframe, TimeframeOption } from '../context/WorkspaceControlsContext';
import { Card, Badge, Button, ErrorBanner, SkeletonBlock, Avatar } from '../components/ui/Primitives';
import { DashboardSummary, TaskItem, TeamWorkloadMember } from '../types';
import { API_BASE_URL } from '../config';
import { buildCacheScope, getCachedJson, setCachedJson } from '../utils/apiCache';

const STATUS_COLORS: Record<string, string> = {
  Todo: '#64748B',
  'In Progress': '#0D9488',
  'Pending Approval': '#F59E0B',
  Done: '#10B981',
};

const HEALTH_TONE: Record<string, 'emerald' | 'amber' | 'rose'> = {
  'On Track': 'emerald',
  'At Risk': 'amber',
  Critical: 'rose',
};

const TREND_SUBTITLES: Record<TimeframeOption, string> = {
  Today: "Today's cumulative backlog vs. validated completions",
  '7D': '7-day cumulative backlog vs. validated completions',
  '30D': '30-day cumulative backlog vs. validated completions',
  Quarter: 'Quarter (90-day) cumulative backlog vs. validated completions',
};

export const DashboardPage: React.FC = () => {
  const { user, token } = useAuth();
  const { hasFeature } = usePermissions();
  const { theme } = useTheme();
  const { openCreateModal } = useLayout();
  const { searchQuery, timeframe, registerExport } = useWorkspaceControls();
  const navigate = useNavigate();
  const isDark = theme === 'dark';
  const cacheScope = useMemo(() => buildCacheScope(user), [user]);

  const [summary, setSummary] = useState<DashboardSummary | null>(() =>
    getCachedJson<DashboardSummary>('dashboard_summary', buildCacheScope(user))
  );
  const [tasksList, setTasksList] = useState<TaskItem[]>(
    () => getCachedJson<TaskItem[]>('tasks_list', buildCacheScope(user)) || []
  );
  const [isLoading, setIsLoading] = useState<boolean>(
    () => !getCachedJson<DashboardSummary>('dashboard_summary', buildCacheScope(user))
  );
  const [error, setError] = useState<string | null>(null);

  const axisStroke = isDark ? '#334155' : '#CBD5E1';
  const axisTickColor = isDark ? '#94A3B8' : '#64748B';
  const gridStroke = isDark ? '#1E293B' : '#F1F5F9';
  const baselineBarFill = isDark ? '#475569' : '#94A3B8';

  const [employeeAId, setEmployeeAId] = useState<number | null>(null);
  const [employeeBId, setEmployeeBId] = useState<number | null>(null);
  const [shiftHours, setShiftHours] = useState<number>(12);

  const fetchSummary = useCallback(async () => {
    if (!token) return;
    const cachedSummary = getCachedJson<DashboardSummary>('dashboard_summary', cacheScope);
    if (!cachedSummary) setIsLoading(true);
    setError(null);

    try {
      const headers = {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      };
      const [summaryResult, tasksResult] = await Promise.allSettled([
        fetch(`${API_BASE_URL}/api/dashboard/summary`, { headers }),
        fetch(`${API_BASE_URL}/api/tasks`, { headers }),
      ]);

      if (summaryResult.status !== 'fulfilled' || !summaryResult.value.ok) {
        const statusCode =
          summaryResult.status === 'fulfilled' ? summaryResult.value.status : 'network error';
        throw new Error(`Failed to fetch dashboard summary (${statusCode})`);
      }

      const data: DashboardSummary = await summaryResult.value.json();
      setSummary(data);
      setCachedJson('dashboard_summary', data, cacheScope);

      if (tasksResult.status === 'fulfilled' && tasksResult.value.ok) {
        const nextTasks: TaskItem[] = await tasksResult.value.json();
        setTasksList(nextTasks);
        setCachedJson('tasks_list', nextTasks, cacheScope);
      }

      if (data.team_workload && data.team_workload.length >= 2) {
        setEmployeeAId((prev) => (prev !== null ? prev : data.team_workload[0].user_id));
        setEmployeeBId((prev) =>
          prev !== null ? prev : data.team_workload[data.team_workload.length - 1].user_id
        );
      }
    } catch (err: any) {
      if (!getCachedJson<DashboardSummary>('dashboard_summary', cacheScope)) {
        setError(err.message || 'Unable to load dashboard telemetry.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [token, cacheScope]);

  useEffect(() => {
    fetchSummary();
  }, [fetchSummary]);

  useEffect(() => {
    const handler = () => fetchSummary();
    window.addEventListener('smartcorp:entity-created', handler);
    return () => window.removeEventListener('smartcorp:entity-created', handler);
  }, [fetchSummary]);

  useWebSocket({
    onTaskUpdated: fetchSummary,
    onAuditEvent: fetchSummary,
    onMessage: (msg) => {
      if (msg.type === 'LEAVE_UPDATED' || msg.type === 'PROJECT_UPDATED') {
        fetchSummary();
      }
    },
  });

  // Filter tasks deterministically by active Timeframe + Quick Search
  const qLower = searchQuery.trim().toLowerCase();

  const timeframeTasks = useMemo(() => {
    return tasksList.filter((t) => {
      const matchesTime =
        timeframe === '30D'
          ? true
          : isWithinTimeframe(t.due_date || t.created_at, timeframe);
      if (!matchesTime) return false;
      if (qLower) {
        const hit =
          t.title.toLowerCase().includes(qLower) ||
          (t.assignee_name || '').toLowerCase().includes(qLower) ||
          (t.project_name || '').toLowerCase().includes(qLower);
        if (!hit) return false;
      }
      return true;
    });
  }, [tasksList, timeframe, qLower]);

  const useComputedTasks = tasksList.length > 0 && (timeframe !== '30D' || Boolean(qLower));

  const computedKpis = useMemo(() => {
    if (!useComputedTasks) {
      if (summary) {
        return {
          total: typeof summary.total_tasks === 'number' ? summary.total_tasks : tasksList.length,
          completed: summary.completed_tasks ?? 0,
          overdue: summary.overdue_tasks ?? 0,
          activeProjects: summary.active_projects ?? 0,
        };
      }
      const now = new Date();
      return {
        total: tasksList.length,
        completed: tasksList.filter((t) => t.status === 'Done').length,
        overdue: tasksList.filter(
          (t) => t.status !== 'Done' && t.due_date && new Date(t.due_date) < now
        ).length,
        activeProjects: 0,
      };
    }
    const now = new Date();
    const total = timeframeTasks.length;
    const completed = timeframeTasks.filter((t) => t.status === 'Done').length;
    const overdue = timeframeTasks.filter(
      (t) => t.status !== 'Done' && t.due_date && new Date(t.due_date) < now
    ).length;
    return {
      total,
      completed,
      overdue,
      activeProjects: summary?.active_projects ?? 0,
    };
  }, [useComputedTasks, timeframeTasks, tasksList, summary]);

  const computedStatusBreakdown = useMemo(() => {
    if (!useComputedTasks && summary?.task_status_breakdown?.length) {
      return summary.task_status_breakdown;
    }
    const sourceTasks = useComputedTasks ? timeframeTasks : tasksList;
    if (sourceTasks.length === 0) return summary?.task_status_breakdown || [];
    const counts: Record<string, number> = {
      Todo: 0,
      'In Progress': 0,
      'Pending Approval': 0,
      Done: 0,
    };
    sourceTasks.forEach((t) => {
      const st = t.status === 'In Review' ? 'Pending Approval' : t.status;
      counts[st] = (counts[st] || 0) + 1;
    });
    return ['Todo', 'In Progress', 'Pending Approval', 'Done'].map((st) => ({
      status: st,
      count: counts[st] || 0,
    }));
  }, [useComputedTasks, timeframeTasks, tasksList, summary]);

  const teamWorkload = useMemo(() => {
    const base = summary?.team_workload || [];
    const scaled =
      useComputedTasks && (timeframe !== '30D' || qLower)
        ? base.map((member) => {
            const hrs = timeframeTasks
              .filter((t) => t.assignee_id === member.user_id && t.status !== 'Done')
              .reduce((acc, t) => acc + (Number(t.estimated_hours) || 0), 0);
            return { ...member, est_hours: Math.round(hrs * 10) / 10 };
          })
        : base;

    const filtered = qLower
      ? scaled.filter(
          (m) =>
            m.full_name.toLowerCase().includes(qLower) ||
            (m.department || '').toLowerCase().includes(qLower) ||
            m.role.toLowerCase().includes(qLower)
        )
      : scaled;

    return [...filtered].sort((a, b) => b.est_hours - a.est_hours);
  }, [summary, useComputedTasks, timeframe, timeframeTasks, qLower]);

  const filteredProjectHealth = useMemo(() => {
    const list = summary?.project_health || [];
    if (!qLower) return list;
    return list.filter(
      (p) =>
        p.name.toLowerCase().includes(qLower) ||
        (p.department || '').toLowerCase().includes(qLower) ||
        p.health.toLowerCase().includes(qLower)
    );
  }, [summary, qLower]);

  const filteredDepts = useMemo(() => {
    const list = summary?.department_performance || [];
    if (!qLower) return list;
    return list.filter((d) => d.department.toLowerCase().includes(qLower));
  }, [summary, qLower]);

  const filteredActivities = useMemo(() => {
    const list = summary?.recent_activities || [];
    if (!qLower) return list;
    return list.filter(
      (a) =>
        a.actor.toLowerCase().includes(qLower) ||
        a.details.toLowerCase().includes(qLower) ||
        a.action.toLowerCase().includes(qLower)
    );
  }, [summary, qLower]);

  const filteredUpcoming = useMemo(() => {
    const list = summary?.upcoming_items || [];
    if (!qLower) return list;
    return list.filter(
      (u) => u.title.toLowerCase().includes(qLower) || u.meta.toLowerCase().includes(qLower)
    );
  }, [summary, qLower]);

  const totalTasksCount = computedKpis.total;

  const completionTrendData = useMemo(() => {
    if (timeframe === '30D' && !qLower && summary?.completion_trend?.length) {
      return summary.completion_trend;
    }

    const filteredTasks = qLower
      ? tasksList.filter(
          (t) =>
            t.title.toLowerCase().includes(qLower) ||
            (t.assignee_name || '').toLowerCase().includes(qLower) ||
            (t.project_name || '').toLowerCase().includes(qLower)
        )
      : tasksList;

    if (filteredTasks.length === 0) {
      const fallback = summary?.completion_trend || [];
      if (timeframe === 'Today' && fallback.length > 0) {
        return fallback.slice(-1);
      }
      return fallback;
    }

    const now = new Date();
    const points: Array<{ label: string; cutoff: number }> = [];

    if (timeframe === 'Today') {
      const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
      const currentHour = now.getHours();
      const hours = [0, 4, 8, 12, 16, 20];
      for (const h of hours) {
        if (h <= currentHour || points.length === 0) {
          const pt = new Date(startOfDay);
          pt.setHours(h, 0, 0, 0);
          points.push({
            label: `${String(h).padStart(2, '0')}:00`,
            cutoff: pt.getTime(),
          });
        }
      }
      points.push({ label: 'Now', cutoff: now.getTime() });
    } else {
      const totalDays = timeframe === '7D' ? 7 : timeframe === '30D' ? 30 : 90;
      const stepDays = timeframe === '7D' ? 1 : timeframe === '30D' ? 2 : 6;
      for (let offset = totalDays - 1; offset >= 0; offset -= stepDays) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset, 23, 59, 59, 999);
        points.push({
          label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
          cutoff: d.getTime(),
        });
      }
      const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
      const todayLabel = todayEnd.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      if (points[points.length - 1]?.label !== todayLabel) {
        points.push({ label: todayLabel, cutoff: todayEnd.getTime() });
      }
    }

    return points.map(({ label, cutoff }) => {
      let total = 0;
      let completed = 0;
      for (const task of filteredTasks) {
        const createdMs = task.created_at ? new Date(task.created_at).getTime() : 0;
        if (!Number.isNaN(createdMs) && createdMs <= cutoff) {
          total += 1;
          if (task.status === 'Done') {
            completed += 1;
          }
        }
      }
      return { date: label, total, completed };
    });
  }, [tasksList, qLower, summary, timeframe]);

  // Register CSV Export for Global Controls Bar
  useEffect(() => {
    registerExport(() => {
      const rows: Array<Record<string, any>> = [
        {
          Section: 'KPI_Summary',
          Timeframe: timeframe,
          Metric: 'Total Tasks',
          Value: computedKpis.total,
          Context: user?.org_name || 'Organization',
        },
        {
          Section: 'KPI_Summary',
          Timeframe: timeframe,
          Metric: 'Completed Tasks',
          Value: computedKpis.completed,
          Context: user?.org_name || 'Organization',
        },
        {
          Section: 'KPI_Summary',
          Timeframe: timeframe,
          Metric: 'Overdue Tasks',
          Value: computedKpis.overdue,
          Context: user?.org_name || 'Organization',
        },
        {
          Section: 'KPI_Summary',
          Timeframe: timeframe,
          Metric: 'Active Projects',
          Value: computedKpis.activeProjects,
          Context: user?.org_name || 'Organization',
        },
        ...teamWorkload.map((w) => ({
          Section: 'Team_Workload',
          Timeframe: timeframe,
          Metric: w.full_name,
          Value: `${w.est_hours}h`,
          Context: `${w.role} (${w.department || 'Operations'})`,
        })),
        ...filteredProjectHealth.map((p) => ({
          Section: 'Project_Health',
          Timeframe: timeframe,
          Metric: p.name,
          Value: `${p.progress}% (${p.health})`,
          Context: `${p.completed_tasks}/${p.total_tasks} tasks`,
        })),
      ];
      return {
        filename: `smartcorp_dashboard_${timeframe.toLowerCase()}.csv`,
        rows,
      };
    });
    return () => registerExport(null);
  }, [registerExport, timeframe, computedKpis, teamWorkload, filteredProjectHealth, user]);

  const employeeA = useMemo<TeamWorkloadMember | undefined>(() => {
    return teamWorkload.find((u) => u.user_id === employeeAId) || teamWorkload[0];
  }, [teamWorkload, employeeAId]);

  const employeeB = useMemo<TeamWorkloadMember | undefined>(() => {
    return teamWorkload.find((u) => u.user_id === employeeBId) || teamWorkload[teamWorkload.length - 1];
  }, [teamWorkload, employeeBId]);

  // 100% Deterministic What-If Calculation
  const simulation = useMemo(() => {
    const hoursA = employeeA ? employeeA.est_hours : 0;
    const hoursB = employeeB ? employeeB.est_hours : 0;
    const newHoursA = Math.max(0, hoursA - shiftHours);
    const newHoursB = hoursB + shiftHours;
    const baselineBottleneck = Math.max(hoursA, hoursB);
    const baselineDays = Math.ceil(baselineBottleneck / 8);
    const simulatedBottleneck = Math.max(newHoursA, newHoursB);
    const simulatedDays = Math.ceil(simulatedBottleneck / 8);
    const daysSaved = Math.max(0, baselineDays - simulatedDays);
    return {
      hoursA,
      hoursB,
      newHoursA,
      newHoursB,
      baselineBottleneck,
      baselineDays,
      simulatedBottleneck,
      simulatedDays,
      daysSaved,
    };
  }, [employeeA, employeeB, shiftHours]);

  const whatIfChartData = useMemo(() => {
    if (!employeeA || !employeeB) return [];
    return [
      {
        name: employeeA.full_name.split(' ')[0],
        fullName: employeeA.full_name,
        Baseline: simulation.hoursA,
        Simulated: simulation.newHoursA,
      },
      {
        name: employeeB.full_name.split(' ')[0],
        fullName: employeeB.full_name,
        Baseline: simulation.hoursB,
        Simulated: simulation.newHoursB,
      },
    ];
  }, [employeeA, employeeB, simulation]);

  const greeting = useMemo(() => {
    const hr = new Date().getHours();
    if (hr < 12) return 'Good morning';
    if (hr < 17) return 'Good afternoon';
    return 'Good evening';
  }, []);

  const todayFormatted = useMemo(
    () =>
      new Date().toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }),
    []
  );

  const isExecutive = user?.role === 'Admin' || user?.role === 'Manager';
  const isHR = user?.role === 'HR';

  return (
    <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6 bg-[#FAF9F6] dark:bg-[#09090B] text-text-primary">
      {/* Top Welcome & Quick Actions Header */}
      <section className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-text-primary">
              {greeting}, {user?.name}
            </h1>
            <Badge tone="teal">{user?.role}</Badge>
            <Badge tone="neutral">{user?.department || 'Operations'}</Badge>
          </div>
          <p className="text-xs text-text-muted font-sans">
            {todayFormatted} • {user?.org_name} Executive Overview
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isHR && hasFeature('admin_access_control') && (
            <Button variant="primary" size="sm" onClick={() => openCreateModal('user')}>
              <Plus size={14} />
              <span>Add Employee</span>
            </Button>
          )}
          {isExecutive && hasFeature('tasks') && (
            <Button variant="primary" size="sm" onClick={() => openCreateModal('task')}>
              <Plus size={14} />
              <span>New Task</span>
            </Button>
          )}
          {hasFeature('ai_assistant') && (
            <Button variant="secondary" size="sm" onClick={() => navigate('/assistant')}>
              <Bot size={14} className="text-teal-600" />
              <span>AI Assistant</span>
            </Button>
          )}
          {hasFeature('leave_management') && (
            <Button variant="secondary" size="sm" onClick={() => navigate('/leaves')}>
              <Calendar size={14} className="text-text-muted" />
              <span>Apply Leave</span>
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={fetchSummary}
            disabled={isLoading}
            title="Refresh Dashboard"
          >
            <RotateCw size={13} className={isLoading ? 'animate-spin text-teal-600' : ''} />
          </Button>
        </div>
      </section>

      {error && <ErrorBanner message={error} onRetry={fetchSummary} />}

      {/* 1. Primary Clickable KPI Cards */}
      {(hasFeature('tasks') || hasFeature('projects')) && (
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {hasFeature('tasks') && (
            <>
              <Card
                onClick={() => navigate('/tasks')}
                className="p-5 space-y-2.5 group"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-text-muted">Total Tasks</span>
                  <div className="w-8 h-8 rounded-lg bg-teal-500/10 text-teal-700 dark:text-teal-400 flex items-center justify-center">
                    <ListChecks size={16} strokeWidth={1.75} />
                  </div>
                </div>
                {isLoading && !summary ? (
                  <SkeletonBlock className="h-8 w-16" />
                ) : (
                  <div className="text-3xl font-bold tabular-nums text-text-primary">
                    {totalTasksCount}
                  </div>
                )}
                <div className="flex items-center justify-between text-[11px] text-text-muted pt-1">
                  <span>Organization backlog</span>
                  <span className="inline-flex items-center gap-0.5 text-teal-600 font-medium group-hover:underline">
                    View all <ArrowUpRight size={12} />
                  </span>
                </div>
              </Card>

              <Card
                onClick={() => navigate('/tasks?status=Done')}
                className="p-5 space-y-2.5 group"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-text-muted">Completed Tasks</span>
                  <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                    <CheckCircle2 size={16} strokeWidth={1.75} />
                  </div>
                </div>
                {isLoading && !summary ? (
                  <SkeletonBlock className="h-8 w-16" />
                ) : (
                  <div className="text-3xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {computedKpis.completed}
                  </div>
                )}
                <div className="flex items-center justify-between text-[11px] text-text-muted pt-1">
                  <span>
                    {totalTasksCount > 0
                      ? `${Math.round((computedKpis.completed / totalTasksCount) * 100)}% completion rate`
                      : 'Validated deliverables'}
                  </span>
                  <span className="inline-flex items-center gap-0.5 text-emerald-600 font-medium group-hover:underline">
                    Filter Done <ArrowUpRight size={12} />
                  </span>
                </div>
              </Card>

              <Card
                onClick={() => navigate('/tasks?overdue=true')}
                className="p-5 space-y-2.5 group"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-text-muted">Overdue Tasks</span>
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                      computedKpis.overdue > 0
                        ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                        : 'bg-subtle text-text-muted'
                    }`}
                  >
                    <AlertTriangle size={16} strokeWidth={1.75} />
                  </div>
                </div>
                {isLoading && !summary ? (
                  <SkeletonBlock className="h-8 w-16" />
                ) : (
                  <div
                    className={`text-3xl font-bold tabular-nums ${
                      computedKpis.overdue > 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-text-primary'
                    }`}
                  >
                    {computedKpis.overdue}
                  </div>
                )}
                <div className="flex items-center justify-between text-[11px] text-text-muted pt-1">
                  <span>{computedKpis.overdue > 0 ? 'Needs immediate triage' : 'Zero overdue items'}</span>
                  <span className="inline-flex items-center gap-0.5 text-rose-600 font-medium group-hover:underline">
                    Inspect <ArrowUpRight size={12} />
                  </span>
                </div>
              </Card>
            </>
          )}

          {hasFeature('projects') && (
            <Card
              onClick={() => navigate('/projects?status=In%20Progress')}
              className="p-5 space-y-2.5 group"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-text-muted">Active Projects</span>
                <div className="w-8 h-8 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                  <Layers size={16} strokeWidth={1.75} />
                </div>
              </div>
                {isLoading && !summary ? (
                  <SkeletonBlock className="h-8 w-16" />
                ) : (
                  <div className="text-3xl font-bold tabular-nums text-text-primary">
                    {computedKpis.activeProjects}
                  </div>
                )}
              <div className="flex items-center justify-between text-[11px] text-text-muted pt-1">
                <span>{summary?.pending_approvals ?? 0} pending approvals</span>
                <span className="inline-flex items-center gap-0.5 text-sky-600 font-medium group-hover:underline">
                  Open Projects <ArrowUpRight size={12} />
                </span>
              </div>
            </Card>
          )}
        </section>
      )}

      {/* Role-Specific Strip for HR or Employee */}
      {isHR && summary?.my_summary && (hasFeature('team_management') || hasFeature('approvals') || hasFeature('payroll')) && (
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {hasFeature('team_management') && (
            <Card onClick={() => navigate('/team')} className="p-4 flex items-center justify-between">
              <div>
                <div className="text-xs text-text-muted">Active Employees</div>
                <div className="text-2xl font-bold tabular-nums mt-1">{summary.my_summary.total_employees}</div>
              </div>
              <Users size={20} className="text-teal-600" />
            </Card>
          )}
          {hasFeature('approvals') && (
            <Card onClick={() => navigate('/approvals')} className="p-4 flex items-center justify-between">
              <div>
                <div className="text-xs text-text-muted">Pending Leave Requests</div>
                <div className="text-2xl font-bold tabular-nums text-amber-600 mt-1">
                  {summary.my_summary.hr_pending_leaves}
                </div>
              </div>
              <ClipboardCheck size={20} className="text-amber-600" />
            </Card>
          )}
          {hasFeature('payroll') && (
            <Card onClick={() => navigate('/payroll')} className="p-4 flex items-center justify-between">
              <div>
                <div className="text-xs text-text-muted">Payroll & Approved Leaves</div>
                <div className="text-sm font-semibold text-text-primary mt-1">
                  {summary.my_summary.hr_approved_leaves} Approved • Manage Payroll →
                </div>
              </div>
              <Wallet size={20} className="text-emerald-600" />
            </Card>
          )}
        </section>
      )}

      {user?.role === 'Employee' && summary?.my_summary && (hasFeature('my_workspace') || hasFeature('leave_management') || hasFeature('payroll')) && (
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {hasFeature('my_workspace') && (
            <Card onClick={() => navigate('/workspace')} className="p-4 flex items-center justify-between">
              <div>
                <div className="text-xs text-text-muted">My Open Workload</div>
                <div className="text-2xl font-bold tabular-nums mt-1">{summary.my_summary.my_open_hours}h</div>
              </div>
              <Clock size={20} className="text-teal-600" />
            </Card>
          )}
          {hasFeature('leave_management') && (
            <Card onClick={() => navigate('/leaves')} className="p-4 flex items-center justify-between">
              <div>
                <div className="text-xs text-text-muted">Available Leave Balance</div>
                <div className="text-2xl font-bold tabular-nums text-emerald-600 mt-1">
                  {summary.my_summary.my_leave_remaining}d
                </div>
              </div>
              <Calendar size={20} className="text-emerald-600" />
            </Card>
          )}
          {hasFeature('payroll') && (
            <Card onClick={() => navigate('/payroll')} className="p-4 flex items-center justify-between">
              <div>
                <div className="text-xs text-text-muted">Latest Payslip</div>
                <div className="text-sm font-semibold text-text-primary mt-1 tabular-nums">
                  {summary.my_summary.latest_payslip_month || 'N/A'} ({summary.my_summary.latest_payslip_status || 'View'})
                </div>
              </div>
              <Wallet size={20} className="text-sky-600" />
            </Card>
          )}
        </section>
      )}

      {/* 2. Charts Row: Task Completion Trend + Task Distribution */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-7 p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-xs font-semibold text-text-primary uppercase tracking-wider">
                Task Completion Trends
              </h3>
              <p className="text-[11px] text-text-muted mt-0.5">
                {TREND_SUBTITLES[timeframe]}
              </p>
            </div>
            <Badge tone="teal">Live DB</Badge>
          </div>
          <div className="h-60 w-full">
            {isLoading && !summary ? (
              <SkeletonBlock className="h-full w-full" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={completionTrendData} margin={{ top: 10, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                  <XAxis dataKey="date" stroke={axisStroke} tick={{ fill: axisTickColor, fontSize: 10 }} minTickGap={20} />
                  <YAxis stroke={axisStroke} tick={{ fill: axisTickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: isDark ? '#11161E' : '#FFFFFF',
                      borderColor: isDark ? '#232B38' : '#E2E8F0',
                      borderRadius: '10px',
                      fontSize: '11px',
                    }}
                  />
                  <Area type="monotone" dataKey="total" name="Total Tasks" stroke="#0284C7" fill="#0284C7" fillOpacity={0.12} strokeWidth={2} />
                  <Area type="monotone" dataKey="completed" name="Completed" stroke="#10B981" fill="#10B981" fillOpacity={0.18} strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card className="lg:col-span-5 p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <div>
              <h3 className="text-xs font-semibold text-text-primary uppercase tracking-wider">
                Task Distribution
              </h3>
              <p className="text-[11px] text-text-muted mt-0.5">Status breakdown across workflow stages</p>
            </div>
            <Badge tone="neutral">{totalTasksCount} Total</Badge>
          </div>

          <div className="h-52 w-full relative flex items-center justify-center">
            {isLoading && !summary ? (
              <SkeletonBlock className="h-44 w-44 rounded-full" />
            ) : (
              <>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Tooltip />
                    <Pie
                      data={computedStatusBreakdown}
                      cx="50%"
                      cy="50%"
                      innerRadius={56}
                      outerRadius={78}
                      paddingAngle={3}
                      dataKey="count"
                      nameKey="status"
                    >
                      {computedStatusBreakdown.map((entry) => (
                        <Cell
                          key={entry.status}
                          fill={STATUS_COLORS[entry.status] || '#0D9488'}
                          stroke={isDark ? '#111318' : '#FFFFFF'}
                          strokeWidth={2}
                        />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <span className="text-2xl font-bold tabular-nums text-text-primary">{totalTasksCount}</span>
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">Tasks</span>
                </div>
              </>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-border">
            {computedStatusBreakdown.map((item) => (
              <div key={item.status} className="px-2.5 py-1.5 rounded-lg bg-canvas border border-border flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5 truncate text-text-muted">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: STATUS_COLORS[item.status] || '#0D9488' }} />
                  <span className="truncate">{item.status}</span>
                </span>
                <span className="font-semibold text-text-primary tabular-nums">{item.count}</span>
              </div>
            ))}
          </div>
        </Card>
      </section>

      {/* 3. Team Workload & Department Performance */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-7 p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-xs font-semibold text-text-primary uppercase tracking-wider">
                Team Workload Distribution
              </h3>
              <p className="text-[11px] text-text-muted mt-0.5">
                Active backlog hours vs. 40h weekly benchmark
              </p>
            </div>
            <div className="flex items-center space-x-2 text-[11px] text-text-muted">
              <span className="w-2 h-2 rounded-full bg-rose-500 inline-block" />
              <span>≥36h Overload</span>
            </div>
          </div>

          <div className="h-56 w-full">
            {isLoading && !summary ? (
              <SkeletonBlock className="h-full w-full" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart layout="vertical" data={teamWorkload} margin={{ top: 5, right: 24, left: 6, bottom: 5 }}>
                  <XAxis type="number" domain={[0, 50]} stroke={axisStroke} tick={{ fill: axisTickColor, fontSize: 10, fontFamily: 'JetBrains Mono' }} unit="h" />
                  <YAxis type="category" dataKey="full_name" stroke={axisStroke} width={92} tick={{ fill: axisTickColor, fontSize: 11 }} tickLine={false} />
                  <Tooltip />
                  <ReferenceLine x={40} stroke="#F43F5E" strokeDasharray="3 3" />
                  <Bar dataKey="est_hours" name="Active Hours" radius={[0, 5, 5, 0]}>
                    {teamWorkload.map((entry) => (
                      <Cell key={entry.user_id} fill={entry.est_hours >= 36 ? '#F43F5E' : '#0D9488'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card className="lg:col-span-5 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xs font-semibold text-text-primary uppercase tracking-wider">
                Department Performance
              </h3>
              <p className="text-[11px] text-text-muted mt-0.5">Completion rate & active capacity</p>
            </div>
            {hasFeature('departments') && (
              <button
                type="button"
                onClick={() => navigate('/departments')}
                className="text-[11px] font-medium text-teal-600 hover:underline cursor-pointer"
              >
                Manage →
              </button>
            )}
          </div>

          <div className="space-y-3">
            {filteredDepts.slice(0, 5).map((dept) => (
              <div key={dept.department} className="p-3 rounded-lg bg-[#FAF9F6] dark:bg-[#09090B] border border-[#E6E4DD] dark:border-zinc-800 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-text-primary">{dept.department}</span>
                  <span className="text-[11px] text-text-muted tabular-nums">
                    {dept.completed_tasks}/{dept.total_tasks} done ({dept.completion_rate}%)
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-elevated overflow-hidden">
                  <div className="h-full bg-teal-600 rounded-full" style={{ width: `${dept.completion_rate}%` }} />
                </div>
                <div className="flex justify-between text-[11px] text-text-muted tabular-nums">
                  <span>{dept.members} members</span>
                  <span>{dept.active_hours}h active load</span>
                </div>
              </div>
            ))}
            {filteredDepts.length === 0 && (
              <p className="text-xs text-text-muted py-4 text-center">No departments match the active filter.</p>
            )}
          </div>
        </Card>
      </section>

      {/* 4. Project Health, Business Insights, Upcoming & Recent Activity */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Project Health */}
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-text-primary uppercase tracking-wider">
              Project Health
            </h3>
            {hasFeature('projects') && (
              <button
                type="button"
                onClick={() => navigate('/projects')}
                className="text-[11px] font-medium text-teal-600 hover:underline cursor-pointer"
              >
                All Projects →
              </button>
            )}
          </div>
          <div className="space-y-3">
            {filteredProjectHealth.map((proj) => (
              <div
                key={proj.id}
                onClick={() => navigate('/projects')}
                className="p-3 rounded-lg bg-[#FAF9F6] dark:bg-[#09090B] border border-[#E6E4DD] dark:border-zinc-800 hover:border-teal-600/40 cursor-pointer space-y-2 transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text-primary truncate">{proj.name}</span>
                  <Badge tone={HEALTH_TONE[proj.health] || 'neutral'}>{proj.health}</Badge>
                </div>
                <div className="w-full h-1.5 rounded-full bg-elevated overflow-hidden">
                  <div className="h-full bg-teal-600 rounded-full" style={{ width: `${proj.progress}%` }} />
                </div>
                <div className="flex items-center justify-between text-[11px] text-text-muted tabular-nums">
                  <span>{proj.completed_tasks}/{proj.total_tasks} tasks ({proj.progress}%)</span>
                  {proj.overdue_tasks > 0 && <span className="text-rose-600">{proj.overdue_tasks} overdue</span>}
                </div>
              </div>
            ))}
            {filteredProjectHealth.length === 0 && (
              <p className="text-xs text-text-muted py-4 text-center">No projects match the active filter.</p>
            )}
          </div>
        </Card>

        {/* AI & Deterministic Business Insights + Announcements */}
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-1.5">
              <Lightbulb size={14} className="text-amber-500" />
              <h3 className="text-xs font-semibold text-text-primary uppercase tracking-wider">
                Operational Insights
              </h3>
            </div>
            <Badge tone="neutral">Deterministic</Badge>
          </div>

          <div className="space-y-2.5">
            {(summary?.insights || []).map((ins, i) => (
              <button
                key={i}
                type="button"
                onClick={() => navigate(ins.link)}
                className="w-full text-left p-3 rounded-lg bg-canvas border border-border hover:border-teal-600/40 transition-colors cursor-pointer space-y-1"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-text-primary">{ins.title}</span>
                  <Badge
                    tone={
                      ins.severity === 'critical'
                        ? 'rose'
                        : ins.severity === 'warning'
                        ? 'amber'
                        : ins.severity === 'positive'
                        ? 'emerald'
                        : 'teal'
                    }
                  >
                    {ins.severity}
                  </Badge>
                </div>
                <p className="text-[11px] text-text-muted leading-relaxed">{ins.detail}</p>
              </button>
            ))}
          </div>

          {(summary?.announcements || []).length > 0 && (
            <div className="pt-3 border-t border-border space-y-2">
              <div className="flex items-center space-x-1.5 text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                <Megaphone size={12} className="text-teal-600" />
                <span>Announcements</span>
              </div>
              {(summary?.announcements || []).slice(0, 2).map((ann) => (
                <div key={ann.id} className="p-2.5 rounded-lg bg-subtle border border-border text-xs">
                  <div className="font-semibold text-text-primary">{ann.title}</div>
                  <div className="text-[11px] text-text-muted mt-0.5 line-clamp-2">{ann.content}</div>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Upcoming Deadlines/Meetings & Recent Activity */}
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-text-primary uppercase tracking-wider">
              Upcoming & Activity
            </h3>
            {hasFeature('calendar') && (
              <button
                type="button"
                onClick={() => navigate('/calendar')}
                className="text-[11px] font-medium text-teal-600 hover:underline cursor-pointer"
              >
                Calendar →
              </button>
            )}
          </div>

          <div className="space-y-2">
            {filteredUpcoming.slice(0, 3).map((item) => (
              <div key={item.id} className="p-2.5 rounded-lg bg-[#FAF9F6] dark:bg-[#09090B] border border-[#E6E4DD] dark:border-zinc-800 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-text-primary truncate">{item.title}</div>
                  <div className="text-[11px] text-text-muted tabular-nums">{item.meta}</div>
                </div>
                <Badge tone={item.type === 'deadline' ? 'rose' : 'teal'}>
                  {new Date(item.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                </Badge>
              </div>
            ))}
            {filteredUpcoming.length === 0 && (
              <p className="text-[11px] text-text-muted py-2">No upcoming items in this view.</p>
            )}
          </div>

          <div className="pt-3 border-t border-[#E6E4DD] dark:border-zinc-800 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              <span className="flex items-center gap-1">
                <Activity size={12} /> Recent Activity
              </span>
              {hasFeature('audit_trail') && (
                <button type="button" onClick={() => navigate('/audit')} className="text-teal-600 hover:underline cursor-pointer">
                  Audit Trail →
                </button>
              )}
            </div>
            <div className="space-y-2 max-h-44 overflow-y-auto">
              {filteredActivities.slice(0, 5).map((act) => (
                <div key={act.id} className="text-[11px] flex items-start gap-2">
                  <Avatar name={act.actor} size="xs" />
                  <div className="min-w-0 flex-1">
                    <span className="font-medium text-text-primary">{act.actor}</span>{' '}
                    <span className="text-text-muted">{act.details}</span>
                  </div>
                </div>
              ))}
              {filteredActivities.length === 0 && (
                <p className="text-[11px] text-text-muted py-2">No recent activity matches the active filter.</p>
              )}
            </div>
          </div>
        </Card>
      </section>

      {/* 5. Deterministic What-If Workload Rebalancer (Admin / Manager) */}
      {isExecutive && teamWorkload.length >= 2 && (
        <Card className="p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-border">
            <div className="flex items-center space-x-2.5">
              <div className="w-8 h-8 rounded-lg bg-teal-600/10 border border-teal-600/20 flex items-center justify-center text-teal-700 dark:text-teal-400">
                <Sliders size={15} strokeWidth={1.75} />
              </div>
              <div>
                <div className="flex items-center space-x-2">
                  <h3 className="text-sm font-semibold text-text-primary">
                    What-If Workload Rebalancer
                  </h3>
                  <Badge tone="teal">Deterministic Model</Badge>
                </div>
                <p className="text-xs text-text-muted mt-0.5">
                  Simulate turnaround speedup by shifting backlog hours across teammates without mutating database state.
                </p>
              </div>
            </div>

            <div className="flex items-center space-x-1.5 text-[11px] text-text-muted bg-subtle border border-border px-2.5 py-1 rounded-lg">
              <Info size={13} className="text-teal-600" />
              <span>Client-side simulation</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center bg-canvas p-4 rounded-xl border border-border">
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">Source Teammate (A)</label>
              <select
                value={employeeAId || ''}
                onChange={(e) => setEmployeeAId(Number(e.target.value))}
                className="w-full bg-surface border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
              >
                {teamWorkload.map((u) => (
                  <option key={u.user_id} value={u.user_id}>
                    {u.full_name} ({u.est_hours}h - {u.role})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-text-primary">Reallocation Shift</span>
                <span className="font-mono text-teal-700 dark:text-teal-300 font-semibold bg-teal-500/10 px-2 py-0.5 rounded border border-teal-500/20">
                  +{shiftHours}h
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={30}
                step={1}
                value={shiftHours}
                onChange={(e) => setShiftHours(Number(e.target.value))}
                className="w-full accent-teal-600 h-1.5 rounded-lg cursor-pointer"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">Target Teammate (B)</label>
              <select
                value={employeeBId || ''}
                onChange={(e) => setEmployeeBId(Number(e.target.value))}
                className="w-full bg-surface border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
              >
                {teamWorkload.map((u) => (
                  <option key={u.user_id} value={u.user_id}>
                    {u.full_name} ({u.est_hours}h - {u.role})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-canvas border border-border space-y-2 text-xs">
              <div className="font-semibold text-text-primary uppercase tracking-wider text-[11px]">Baseline State</div>
              <div className="flex justify-between"><span>{employeeA?.full_name}:</span><span className="tabular-nums font-semibold">{simulation.hoursA}h</span></div>
              <div className="flex justify-between"><span>{employeeB?.full_name}:</span><span className="tabular-nums font-semibold">{simulation.hoursB}h</span></div>
              <div className="pt-2 border-t border-border flex justify-between font-bold">
                <span>Bottleneck:</span><span className="tabular-nums">{simulation.baselineDays} Days</span>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-canvas border border-teal-600/30 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-teal-700 dark:text-teal-300 uppercase tracking-wider text-[11px]">Simulated State</span>
                {simulation.daysSaved > 0 ? (
                  <Badge tone="emerald">
                    <TrendingDown size={11} /> Saves {simulation.daysSaved} {simulation.daysSaved === 1 ? 'Day' : 'Days'}
                  </Badge>
                ) : (
                  <Badge tone="neutral">0 Days Saved</Badge>
                )}
              </div>
              <div className="flex justify-between"><span>{employeeA?.full_name}:</span><span className="tabular-nums font-semibold text-teal-600">{simulation.newHoursA}h</span></div>
              <div className="flex justify-between"><span>{employeeB?.full_name}:</span><span className="tabular-nums font-semibold text-teal-600">{simulation.newHoursB}h</span></div>
              <div className="pt-2 border-t border-border flex justify-between font-bold">
                <span>New Turnaround:</span><span className="tabular-nums text-emerald-600">{simulation.simulatedDays} Days</span>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-canvas border border-border">
              <div className="h-28 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={whatIfChartData} margin={{ top: 5, right: 8, left: -22, bottom: 0 }}>
                    <XAxis dataKey="name" stroke={axisStroke} tick={{ fill: axisTickColor, fontSize: 10 }} tickLine={false} />
                    <YAxis stroke={axisStroke} tick={{ fill: axisTickColor, fontSize: 9, fontFamily: 'JetBrains Mono' }} tickLine={false} />
                    <Tooltip />
                    <Bar dataKey="Baseline" fill={baselineBarFill} radius={[3, 3, 0, 0]} />
                    <Bar dataKey="Simulated" fill="#0D9488" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
};

export default DashboardPage;
