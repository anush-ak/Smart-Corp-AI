import React, { useEffect, useState, useCallback } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  TrendingUp,
  RotateCw,
  ShieldAlert,
  Lightbulb,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../config';
import { PageHeader, Card, Badge, Button, ErrorBanner, LoadingState } from '../components/ui/Primitives';

const HEALTH_TONE: Record<string, 'emerald' | 'amber' | 'rose'> = {
  'On Track': 'emerald',
  'At Risk': 'amber',
  Critical: 'rose',
};

export const ProjectIntelligencePage: React.FC = () => {
  const { token } = useAuth();
  const [data, setData] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchIntel = useCallback(async () => {
    if (!token) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/project-intelligence`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`Failed to fetch project intelligence (${res.status})`);
      setData(await res.json());
    } catch (err: any) {
      setError(err.message || 'Unable to compute project intelligence.');
    } finally {
      setIsLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchIntel();
  }, [fetchIntel]);

  const facts = data?.confirmed_facts;
  const recs = data?.predictions_and_recommendations;

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-canvas">
      <PageHeader
        title="Project Intelligence"
        subtitle="Traceable project health, deadline risk detection, workload bottlenecks, and recommendations"
        icon={Activity}
        badge={<Badge tone="teal">Facts vs. Predictions</Badge>}
        actions={
          <Button variant="secondary" size="sm" onClick={fetchIntel} disabled={isLoading}>
            <RotateCw size={13} className={isLoading ? 'animate-spin' : ''} /> Refresh
          </Button>
        }
      />

      <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
        {error && <ErrorBanner message={error} onRetry={fetchIntel} />}

        {isLoading ? (
          <LoadingState label="Computing deterministic project risk telemetry..." />
        ) : facts && (
          <>
            {/* Confirmed Facts Summary */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-text-primary">
                  Confirmed Facts (Direct PostgreSQL Telemetry)
                </span>
                <Badge tone="emerald">100% Traceable</Badge>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3.5">
                <Card className="p-4">
                  <div className="text-[11px] text-text-muted">Total Projects</div>
                  <div className="text-2xl font-bold font-mono mt-1">{facts.summary.total_projects}</div>
                </Card>
                <Card className="p-4">
                  <div className="text-[11px] text-text-muted">On Track</div>
                  <div className="text-2xl font-bold font-mono text-emerald-600 mt-1">{facts.summary.on_track}</div>
                </Card>
                <Card className="p-4">
                  <div className="text-[11px] text-text-muted">At Risk</div>
                  <div className="text-2xl font-bold font-mono text-amber-600 mt-1">{facts.summary.at_risk}</div>
                </Card>
                <Card className="p-4">
                  <div className="text-[11px] text-text-muted">Critical</div>
                  <div className="text-2xl font-bold font-mono text-rose-600 mt-1">{facts.summary.critical}</div>
                </Card>
                <Card className="p-4">
                  <div className="text-[11px] text-text-muted">Overloaded Staff</div>
                  <div className="text-2xl font-bold font-mono text-rose-600 mt-1">{facts.summary.overloaded_members}</div>
                </Card>
              </div>
            </section>

            {/* Project Health Matrix */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {(facts.projects || []).map((p: any) => (
                <Card key={p.project_id} className="p-5 space-y-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-text-primary">{p.name}</h3>
                      <div className="text-[11px] font-mono text-text-muted mt-0.5">
                        {p.department} • {p.status} • Deadline Risk: <strong>{p.deadline_risk}</strong>
                      </div>
                    </div>
                    <Badge tone={HEALTH_TONE[p.health] || 'neutral'}>{p.health}</Badge>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] font-mono">
                      <span>Completion Progress</span>
                      <span>{p.completed_tasks}/{p.total_tasks} tasks ({p.progress_pct}%)</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-elevated overflow-hidden">
                      <div className="h-full bg-teal-600 rounded-full" style={{ width: `${p.progress_pct}%` }} />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center text-[11px] font-mono">
                    <div className="p-2 rounded-lg bg-canvas border border-border">
                      <div className="text-text-muted">Remaining</div>
                      <div className="font-semibold text-text-primary">{p.remaining_hours}h</div>
                    </div>
                    <div className="p-2 rounded-lg bg-canvas border border-border">
                      <div className="text-text-muted">Overdue</div>
                      <div className={`font-semibold ${p.overdue_count > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                        {p.overdue_count}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-canvas border border-border">
                      <div className="text-text-muted">Milestones</div>
                      <div className="font-semibold text-text-primary">
                        {p.milestones_completed}/{p.milestones_total}
                      </div>
                    </div>
                  </div>

                  {p.overdue_tasks?.length > 0 && (
                    <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs space-y-1">
                      <div className="font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                        <AlertTriangle size={13} /> Overdue Deliverables
                      </div>
                      {p.overdue_tasks.map((ot: any) => (
                        <div key={ot.task_id} className="text-[11px] text-text-primary font-mono">
                          • #{ot.task_id} {ot.title} ({ot.assignee}, {ot.days_overdue}d late)
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              ))}
            </div>

            {/* Bottlenecks & Heuristic Predictions */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <Card className="p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-border pb-2.5">
                  <span className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5">
                    <ShieldAlert size={14} className="text-rose-600" /> Confirmed Bottlenecks
                  </span>
                  <Badge tone="rose">{facts.bottlenecks?.length || 0} Detected</Badge>
                </div>
                {facts.bottlenecks?.length === 0 ? (
                  <div className="py-6 text-center text-xs text-text-muted flex items-center justify-center gap-2">
                    <CheckCircle2 size={15} className="text-emerald-600" /> No active bottlenecks detected.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {facts.bottlenecks.map((b: any, idx: number) => (
                      <div key={idx} className="p-3 rounded-lg bg-canvas border border-border text-xs space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-text-primary">{b.type}</span>
                          <Badge tone={b.severity === 'High' ? 'rose' : 'amber'}>{b.severity}</Badge>
                        </div>
                        <p className="text-text-muted">{b.fact}</p>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-border pb-2.5">
                  <span className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5">
                    <Lightbulb size={14} className="text-amber-500" /> Predictions & Recommendations
                  </span>
                  <Badge tone="amber">Heuristic Projection</Badge>
                </div>
                <p className="text-[11px] text-text-muted italic">{recs?.note}</p>
                <div className="space-y-2.5">
                  {(recs?.recommendations || []).map((r: any, idx: number) => (
                    <div key={idx} className="p-3 rounded-lg bg-canvas border border-border text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-teal-700 dark:text-teal-300 flex items-center gap-1.5">
                          <TrendingUp size={13} /> {r.category}
                        </span>
                        <Badge tone="neutral">{r.confidence}</Badge>
                      </div>
                      <p className="font-medium text-text-primary">{r.action}</p>
                      <p className="text-[11px] text-text-muted">{r.rationale}</p>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
