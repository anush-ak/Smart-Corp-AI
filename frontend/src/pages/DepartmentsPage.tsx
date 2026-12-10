import React, { useEffect, useState, useCallback } from 'react';
import { Building2, Plus, Users, FolderKanban, CheckSquare, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLayout } from '../components/ui/LayoutContext';
import { API_BASE_URL } from '../config';
import { PageHeader, Card, Badge, Button, EmptyState, ErrorBanner, LoadingState } from '../components/ui/Primitives';
import { DepartmentItem } from '../types';

export const DepartmentsPage: React.FC = () => {
  const { user, token } = useAuth();
  const { openCreateModal, pushToast } = useLayout();
  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const canManage = user?.role === 'Admin' || user?.role === 'HR';
  const canDelete = user?.role === 'Admin';

  const fetchDepartments = useCallback(async () => {
    if (!token) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/departments`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`Failed to fetch departments (${res.status})`);
      setDepartments(await res.json());
    } catch (err: any) {
      setError(err.message || 'Unable to load departments.');
    } finally {
      setIsLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchDepartments();
  }, [fetchDepartments]);

  useEffect(() => {
    const onCreated = () => fetchDepartments();
    window.addEventListener('smartcorp:entity-created', onCreated);
    return () => window.removeEventListener('smartcorp:entity-created', onCreated);
  }, [fetchDepartments]);

  const handleDelete = async (id: number, name: string) => {
    if (!token || !canDelete) return;
    const res = await fetch(`${API_BASE_URL}/api/departments/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      pushToast({ tone: 'info', title: `Deleted ${name}` });
      fetchDepartments();
    }
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-canvas">
      <PageHeader
        title="Departments"
        subtitle="Organizational units, department heads, headcount, and delivery throughput"
        icon={Building2}
        badge={<Badge tone="neutral">{departments.length} Units</Badge>}
        actions={
          canManage && (
            <Button variant="primary" size="sm" onClick={() => openCreateModal('department')}>
              <Plus size={14} />
              <span>New Department</span>
            </Button>
          )
        }
      />

      <div className="flex-1 overflow-y-auto p-5 sm:p-6">
        {error && <ErrorBanner message={error} onRetry={fetchDepartments} />}

        {isLoading ? (
          <LoadingState label="Loading organizational departments..." />
        ) : departments.length === 0 ? (
          <EmptyState
            icon={Building2}
            title="No Departments Configured"
            description="Create departments to organize teams, projects, and performance analytics."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {departments.map((d) => {
              const rate = d.task_count > 0 ? Math.round((d.completed_task_count / d.task_count) * 100) : 0;
              return (
                <Card key={d.id} className="p-5 space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-text-primary">{d.name}</h3>
                        <Badge tone="teal">{d.code}</Badge>
                      </div>
                      <div className="text-[11px] font-mono text-text-muted mt-1">
                        Lead: {d.head_name}
                      </div>
                    </div>
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => handleDelete(d.id, d.name)}
                        className="p-1.5 rounded-lg text-text-muted hover:text-rose-600 hover:bg-rose-500/10 cursor-pointer"
                        title="Delete department"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>

                  {d.description && (
                    <p className="text-xs text-text-muted line-clamp-2">{d.description}</p>
                  )}

                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="p-2.5 rounded-lg bg-canvas border border-border">
                      <Users size={13} className="mx-auto text-teal-600 mb-1" />
                      <div className="text-sm font-bold font-mono">{d.member_count}</div>
                      <div className="text-[10px] text-text-muted">Members</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-canvas border border-border">
                      <FolderKanban size={13} className="mx-auto text-sky-600 mb-1" />
                      <div className="text-sm font-bold font-mono">{d.project_count}</div>
                      <div className="text-[10px] text-text-muted">Projects</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-canvas border border-border">
                      <CheckSquare size={13} className="mx-auto text-emerald-600 mb-1" />
                      <div className="text-sm font-bold font-mono">{d.task_count}</div>
                      <div className="text-[10px] text-text-muted">Tasks</div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px] font-mono text-text-muted">
                      <span>Completion Rate</span>
                      <span>{rate}%</span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-elevated overflow-hidden">
                      <div className="h-full bg-teal-600 rounded-full" style={{ width: `${rate}%` }} />
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
