import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import {
  FolderKanban,
  Plus,
  Search,
  Calendar,
  CheckCircle2,
  Circle,
  AlertTriangle,
  Users,
  Trash2,
  ArrowRight,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useWorkspaceControls, isWithinTimeframe } from '../context/WorkspaceControlsContext';
import { useLayout } from '../components/ui/LayoutContext';
import { useWebSocket } from '../hooks/useWebSocket';
import { API_BASE_URL } from '../config';
import { buildCacheScope, getCachedJson, setCachedJson } from '../utils/apiCache';
import {
  PageHeader,
  Card,
  Badge,
  Button,
  Modal,
  Avatar,
  EmptyState,
  ErrorBanner,
  LoadingState,
} from '../components/ui/Primitives';
import { ProjectItem } from '../types';

const HEALTH_TONE: Record<string, 'emerald' | 'amber' | 'rose'> = {
  'On Track': 'emerald',
  'At Risk': 'amber',
  Critical: 'rose',
};

export const ProjectsPage: React.FC = () => {
  const { user, token } = useAuth();
  const { searchQuery: globalSearch, timeframe, registerExport } = useWorkspaceControls();
  const { openCreateModal, pushToast } = useLayout();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const cacheScope = useMemo(() => buildCacheScope(user), [user]);
  const [projects, setProjects] = useState<ProjectItem[]>(
    () => getCachedJson<ProjectItem[]>('projects_list', buildCacheScope(user)) || []
  );
  const [isLoading, setIsLoading] = useState(
    () => !getCachedJson<ProjectItem[]>('projects_list', buildCacheScope(user))
  );
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>(() => searchParams.get('status') || 'All');

  const [selectedProject, setSelectedProject] = useState<any | null>(null);
  const [newMilestoneTitle, setNewMilestoneTitle] = useState('');
  const [newMilestoneDue, setNewMilestoneDue] = useState('');

  const canManage = user?.role === 'Admin' || user?.role === 'Manager';
  const canDelete = user?.role === 'Admin';

  const fetchProjects = useCallback(async () => {
    if (!token) return;
    if (!getCachedJson<ProjectItem[]>('projects_list', cacheScope)) {
      setIsLoading(true);
    }
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/projects`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`Failed to fetch projects (${res.status})`);
      const nextProjects: ProjectItem[] = await res.json();
      setProjects(nextProjects);
      setCachedJson('projects_list', nextProjects, cacheScope);
    } catch (err: any) {
      if (!getCachedJson<ProjectItem[]>('projects_list', cacheScope)) {
        setError(err.message || 'Unable to load projects.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [token, cacheScope]);

  useEffect(() => {
    fetchProjects();
  }, [fetchProjects]);

  useEffect(() => {
    const onCreated = () => fetchProjects();
    window.addEventListener('smartcorp:entity-created', onCreated);
    return () => window.removeEventListener('smartcorp:entity-created', onCreated);
  }, [fetchProjects]);

  useWebSocket({
    onMessage: (msg) => {
      if (msg.type === 'PROJECT_UPDATED' || msg.type === 'TASK_UPDATED') {
        fetchProjects();
      }
    },
  });

  const openDetail = async (projId: number) => {
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/projects/${projId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setSelectedProject(await res.json());
      }
    } catch {
      // ignore
    }
  };

  const toggleMilestone = async (msId: number, currentCompleted: boolean) => {
    if (!token || !selectedProject || !canManage) return;
    const res = await fetch(`${API_BASE_URL}/api/milestones/${msId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ completed: !currentCompleted }),
    });
    if (res.ok) {
      await openDetail(selectedProject.id);
      fetchProjects();
    }
  };

  const addMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !selectedProject || !newMilestoneTitle.trim()) return;
    const res = await fetch(`${API_BASE_URL}/api/projects/${selectedProject.id}/milestones`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: newMilestoneTitle.trim(), due_date: newMilestoneDue || null }),
    });
    if (res.ok) {
      setNewMilestoneTitle('');
      setNewMilestoneDue('');
      await openDetail(selectedProject.id);
      fetchProjects();
    }
  };

  const updateProjectStatus = async (projId: number, nextStatus: string) => {
    if (!token || !canManage) return;
    const res = await fetch(`${API_BASE_URL}/api/projects/${projId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) {
      pushToast({ tone: 'success', title: 'Project Status Updated' });
      await openDetail(projId);
      fetchProjects();
    }
  };

  const deleteProject = async (projId: number) => {
    if (!token || !canDelete) return;
    const res = await fetch(`${API_BASE_URL}/api/projects/${projId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setSelectedProject(null);
      pushToast({ tone: 'info', title: 'Project Deleted' });
      fetchProjects();
    }
  };

  const filtered = useMemo(() => {
    const activeSearch = (search || globalSearch).trim().toLowerCase();
    return projects.filter((p) => {
      if (!isWithinTimeframe(p.deadline || p.created_at, timeframe)) return false;
      if (statusFilter !== 'All' && p.status !== statusFilter) return false;
      if (activeSearch) {
        return (
          p.name.toLowerCase().includes(activeSearch) ||
          (p.department || '').toLowerCase().includes(activeSearch) ||
          (p.description || '').toLowerCase().includes(activeSearch)
        );
      }
      return true;
    });
  }, [projects, statusFilter, search, globalSearch, timeframe]);

  useEffect(() => {
    registerExport(() => ({
      filename: `smartcorp_projects_${timeframe.toLowerCase()}.csv`,
      rows: filtered.map((p) => ({
        id: p.id,
        name: p.name,
        department: p.department,
        status: p.status,
        progress: p.progress ?? 0,
        deadline: p.deadline || '',
        created_at: p.created_at || '',
      })),
    }));
  }, [registerExport, filtered, timeframe]);

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-canvas">
      <PageHeader
        title="Projects"
        subtitle="Project progress, milestones, team allocation, deadlines, and health status"
        icon={FolderKanban}
        badge={<Badge tone="neutral">{projects.length} Projects</Badge>}
        actions={
          canManage && (
            <Button variant="primary" size="sm" onClick={() => openCreateModal('project')}>
              <Plus size={14} />
              <span>New Project</span>
            </Button>
          )
        }
      />

      <div className="px-5 sm:px-6 py-3 border-b border-border bg-surface flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects..."
              className="pl-8 pr-3 py-1.5 bg-canvas border border-border rounded-lg text-xs text-text-primary w-56"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              if (e.target.value === 'All') searchParams.delete('status');
              else searchParams.set('status', e.target.value);
              setSearchParams(searchParams);
            }}
            className="bg-canvas border border-border rounded-lg px-2.5 py-1.5 text-xs text-text-primary"
          >
            <option value="All">All Statuses</option>
            <option value="Planning">Planning</option>
            <option value="In Progress">In Progress</option>
            <option value="On Hold">On Hold</option>
            <option value="Completed">Completed</option>
          </select>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-5 sm:p-6">
        {error && <ErrorBanner message={error} onRetry={fetchProjects} />}

        {isLoading ? (
          <LoadingState label="Loading projects..." />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={FolderKanban}
            title="No Matching Projects"
            description="Adjust filters or create a new project to start tracking milestones and deliverables."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filtered.map((p) => (
              <Card key={p.id} onClick={() => openDetail(p.id)} className="p-5 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-text-primary truncate">{p.name}</h3>
                    <div className="text-[11px] font-mono text-text-muted mt-0.5">
                      {p.department} • Owner: {p.owner_name}
                    </div>
                  </div>
                  <Badge tone={HEALTH_TONE[p.health] || 'neutral'}>{p.health}</Badge>
                </div>

                {p.description && (
                  <p className="text-xs text-text-muted line-clamp-2">{p.description}</p>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span className="text-text-muted">Progress</span>
                    <span className="font-semibold text-text-primary">{p.progress}%</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-elevated overflow-hidden">
                    <div className="h-full bg-teal-600 rounded-full transition-all" style={{ width: `${p.progress}%` }} />
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs pt-2 border-t border-border">
                  <div className="flex items-center -space-x-1.5">
                    {p.members.slice(0, 4).map((m) => (
                      <Avatar key={m.id} name={m.name} userId={m.id} avatarUrl={m.avatar_url} size="xs" className="ring-2 ring-surface" />
                    ))}
                    {p.members.length === 0 && (
                      <span className="text-[11px] text-text-muted inline-flex items-center gap-1">
                        <Users size={12} /> No members
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-mono text-text-muted tabular-nums">
                    <span>{p.completed_tasks}/{p.total_tasks} tasks</span>
                    <span>• {p.allocated_hours ?? 0}h alloc</span>
                    {(p.logged_hours ?? 0) > 0 && <span>• {p.logged_hours}h logged</span>}
                    {p.overdue_tasks > 0 && (
                      <span className="text-rose-600 inline-flex items-center gap-0.5 font-semibold">
                        <AlertTriangle size={11} /> {p.overdue_tasks}
                      </span>
                    )}
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Project Detail Modal */}
      <Modal
        open={!!selectedProject}
        onClose={() => setSelectedProject(null)}
        title={selectedProject?.name || 'Project Details'}
        subtitle={
          selectedProject
            ? `${selectedProject.department} • Owner: ${selectedProject.owner_name}`
            : undefined
        }
        icon={FolderKanban}
        maxWidth="max-w-2xl"
      >
        {selectedProject && (
          <div className="space-y-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border">
              <div className="flex items-center gap-2">
                <Badge tone={HEALTH_TONE[selectedProject.health] || 'neutral'}>
                  {selectedProject.health}
                </Badge>
                <Badge tone="neutral">{selectedProject.status}</Badge>
                <span className="text-[11px] font-mono text-text-muted tabular-nums">
                  {selectedProject.completed_tasks}/{selectedProject.total_tasks} tasks ({selectedProject.progress}%) • {selectedProject.allocated_hours ?? 0}h alloc / {selectedProject.logged_hours ?? 0}h logged
                </span>
                {selectedProject.deadline && (
                  <span className="text-[11px] font-mono text-text-muted inline-flex items-center gap-1">
                    <Calendar size={12} /> Due {new Date(selectedProject.deadline).toLocaleDateString()}
                  </span>
                )}
              </div>

              {canManage && (
                <div className="flex items-center gap-2">
                  <select
                    value={selectedProject.status}
                    onChange={(e) => updateProjectStatus(selectedProject.id, e.target.value)}
                    className="bg-canvas border border-border rounded-lg px-2.5 py-1 text-xs"
                  >
                    <option value="Planning">Planning</option>
                    <option value="In Progress">In Progress</option>
                    <option value="On Hold">On Hold</option>
                    <option value="Completed">Completed</option>
                  </select>
                  {canDelete && (
                    <Button variant="danger" size="sm" onClick={() => deleteProject(selectedProject.id)}>
                      <Trash2 size={12} />
                    </Button>
                  )}
                </div>
              )}
            </div>

            {selectedProject.description && (
              <p className="text-text-muted leading-relaxed">{selectedProject.description}</p>
            )}

            {/* Milestones */}
            <div className="space-y-2.5">
              <div className="font-semibold text-text-primary uppercase text-[10px] font-mono tracking-wider">
                Milestones ({selectedProject.milestones?.filter((m: any) => m.completed).length || 0}/
                {selectedProject.milestones?.length || 0})
              </div>
              <div className="space-y-1.5">
                {(selectedProject.milestones || []).map((ms: any) => (
                  <button
                    key={ms.id}
                    type="button"
                    disabled={!canManage}
                    onClick={() => toggleMilestone(ms.id, ms.completed)}
                    className="w-full text-left p-2.5 rounded-lg bg-canvas border border-border flex items-center justify-between gap-2 hover:bg-subtle cursor-pointer disabled:cursor-default"
                  >
                    <span className="flex items-center gap-2">
                      {ms.completed ? (
                        <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
                      ) : (
                        <Circle size={14} className="text-text-muted shrink-0" />
                      )}
                      <span className={ms.completed ? 'line-through text-text-muted' : 'text-text-primary font-medium'}>
                        {ms.title}
                      </span>
                    </span>
                    {ms.due_date && (
                      <span className="text-[10px] font-mono text-text-muted">
                        {new Date(ms.due_date).toLocaleDateString()}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {canManage && (
                <form onSubmit={addMilestone} className="flex flex-wrap gap-2 pt-1">
                  <input
                    type="text"
                    value={newMilestoneTitle}
                    onChange={(e) => setNewMilestoneTitle(e.target.value)}
                    placeholder="Add project milestone..."
                    className="flex-1 min-w-[180px] bg-canvas border border-border rounded-lg px-3 py-1.5 text-xs"
                  />
                  <input
                    type="date"
                    value={newMilestoneDue}
                    onChange={(e) => setNewMilestoneDue(e.target.value)}
                    className="bg-canvas border border-border rounded-lg px-2.5 py-1.5 text-xs font-mono"
                  />
                  <Button type="submit" variant="secondary" size="sm">Add</Button>
                </form>
              )}
            </div>

            {/* Linked Tasks */}
            <div className="space-y-2.5 pt-2 border-t border-border">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-text-primary uppercase text-[10px] font-mono tracking-wider">
                  Linked Tasks ({selectedProject.tasks?.length || 0})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const pid = selectedProject.id;
                    setSelectedProject(null);
                    navigate(`/tasks?project_id=${pid}`);
                  }}
                  className="text-xs text-teal-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  Open on Task Board <ArrowRight size={12} />
                </button>
              </div>
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {(selectedProject.tasks || []).map((t: any) => (
                  <div key={t.id} className="p-2.5 rounded-lg bg-canvas border border-border flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-text-primary truncate">{t.title}</div>
                      <div className="text-[10px] font-mono text-text-muted">
                        {t.assignee_name} • {t.priority} • {t.estimated_hours}h
                      </div>
                    </div>
                    <Badge tone={t.status === 'Done' ? 'emerald' : 'neutral'}>{t.status}</Badge>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
