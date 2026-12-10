import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  UserCircle,
  CheckSquare,
  Calendar,
  CalendarCheck2,
  Wallet,
  Bot,
  Mail,
  ArrowRight,
  Download,
  Clock,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../config';
import { PageHeader, Card, Badge, Button, LoadingState, ErrorBanner } from '../components/ui/Primitives';
import { CalendarEventItem, LeaveSummary, PayrollRecordItem, TaskItem } from '../types';

export const MyWorkspacePage: React.FC = () => {
  const { user, token } = useAuth();
  const navigate = useNavigate();

  const [myTasks, setMyTasks] = useState<TaskItem[]>([]);
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [leaveSummary, setLeaveSummary] = useState<LeaveSummary | null>(null);
  const [payslips, setPayslips] = useState<PayrollRecordItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchPersonal = useCallback(async () => {
    if (!token || !user) return;
    setIsLoading(true);
    setError(null);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [tRes, cRes, lRes, pRes] = await Promise.all([
        fetch(`${API_BASE_URL}/api/tasks`, { headers }),
        fetch(`${API_BASE_URL}/api/calendar/events`, { headers }),
        fetch(`${API_BASE_URL}/api/leaves/summary`, { headers }),
        fetch(`${API_BASE_URL}/api/payroll/my`, { headers }),
      ]);
      if (tRes.ok) {
        const allTasks: TaskItem[] = await tRes.json();
        setMyTasks(allTasks.filter((t) => t.assignee_id === user.id));
      }
      if (cRes.ok) {
        const allCal: CalendarEventItem[] = await cRes.json();
        const now = new Date();
        setEvents(allCal.filter((e) => new Date(e.end_time) >= now).slice(0, 6));
      }
      if (lRes.ok) setLeaveSummary(await lRes.json());
      if (pRes.ok) setPayslips(await pRes.json());
    } catch (err: any) {
      setError(err.message || 'Unable to load personal workspace.');
    } finally {
      setIsLoading(false);
    }
  }, [token, user]);

  useEffect(() => {
    fetchPersonal();
  }, [fetchPersonal]);

  const toggleDone = async (task: TaskItem) => {
    if (!token) return;
    const nextStatus = task.status === 'Done' ? 'In Progress' : 'Done';
    setMyTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)));
    try {
      await fetch(`${API_BASE_URL}/api/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
    } catch {
      fetchPersonal();
    }
  };

  const downloadLatestPayslip = async (id: number, payMonth: string) => {
    if (!token) return;
    const res = await fetch(`${API_BASE_URL}/api/payroll/${id}/pdf`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Payslip_${payMonth}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const openTasks = myTasks.filter((t) => t.status !== 'Done');
  const latestPayslip = payslips[0];

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-canvas">
      <PageHeader
        title="My Workspace"
        subtitle={`Personal deliverables, schedule, leave balances, and payslips for ${user?.name}`}
        icon={UserCircle}
        actions={
          <div className="flex items-center space-x-2">
            <Button variant="secondary" size="sm" onClick={() => navigate('/email-writer')}>
              <Mail size={13} />
              <span>Email Writer</span>
            </Button>
            <Button variant="primary" size="sm" onClick={() => navigate('/assistant')}>
              <Bot size={13} />
              <span>Ask AI Assistant</span>
            </Button>
          </div>
        }
      />

      <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
        {error && <ErrorBanner message={error} onRetry={fetchPersonal} />}

        {isLoading ? (
          <LoadingState label="Loading your personal workspace..." />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* My Assigned Tasks */}
            <Card className="lg:col-span-7 p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <div className="flex items-center space-x-2">
                  <CheckSquare size={15} className="text-teal-600" />
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-text-primary">
                    My Assigned Tasks ({openTasks.length} Open)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/tasks?assignee=me')}
                  className="text-xs text-teal-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  Open Board <ArrowRight size={12} />
                </button>
              </div>

              {myTasks.length === 0 ? (
                <div className="py-8 text-center text-xs text-text-muted">No tasks assigned to you yet.</div>
              ) : (
                <div className="space-y-2.5">
                  {myTasks.slice(0, 8).map((t) => (
                    <div
                      key={t.id}
                      className="p-3 rounded-lg bg-canvas border border-border flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={t.status === 'Done'}
                          onChange={() => toggleDone(t)}
                          className="w-4 h-4 accent-teal-600 cursor-pointer shrink-0"
                        />
                        <div className="min-w-0">
                          <div
                            className={`text-xs font-medium truncate ${
                              t.status === 'Done' ? 'line-through text-text-muted' : 'text-text-primary'
                            }`}
                          >
                            {t.title}
                          </div>
                          <div className="text-[10px] font-mono text-text-muted mt-0.5">
                            {t.project_name || 'General'} • {t.estimated_hours}h
                            {t.due_date ? ` • Due ${new Date(t.due_date).toLocaleDateString()}` : ''}
                          </div>
                        </div>
                      </div>
                      <Badge tone={t.status === 'Done' ? 'emerald' : t.priority === 'Urgent' ? 'rose' : 'neutral'}>
                        {t.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {/* Right Column: Schedule + Leave Balances + Latest Payslip */}
            <div className="lg:col-span-5 space-y-5">
              <Card className="p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-border pb-2.5">
                  <div className="flex items-center space-x-2">
                    <Calendar size={15} className="text-sky-600" />
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-text-primary">
                      Upcoming Schedule
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/calendar')}
                    className="text-xs text-teal-600 hover:underline cursor-pointer"
                  >
                    Calendar →
                  </button>
                </div>

                {events.length === 0 ? (
                  <div className="py-4 text-xs text-text-muted">No upcoming events.</div>
                ) : (
                  <div className="space-y-2">
                    {events.map((ev) => (
                      <div key={ev.id} className="p-2.5 rounded-lg bg-canvas border border-border flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-text-primary truncate">{ev.title}</div>
                          <div className="text-[10px] font-mono text-text-muted flex items-center gap-1">
                            <Clock size={10} />
                            {new Date(ev.start_time).toLocaleDateString()} • {ev.location || ev.category}
                          </div>
                        </div>
                        <Badge tone="neutral">{ev.category}</Badge>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-border pb-2.5">
                  <div className="flex items-center space-x-2">
                    <CalendarCheck2 size={15} className="text-emerald-600" />
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-text-primary">
                      My Leave Balances
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/leaves')}
                    className="text-xs text-teal-600 hover:underline cursor-pointer"
                  >
                    Apply / History →
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {(leaveSummary?.balances || []).map((b) => (
                    <div key={b.id} className="p-2.5 rounded-lg bg-canvas border border-border text-center">
                      <div className="text-[10px] text-text-muted truncate">{b.leave_type.replace(' Leave', '')}</div>
                      <div className="text-lg font-bold font-mono text-teal-600 mt-0.5">{b.remaining_days}d</div>
                      <div className="text-[9px] font-mono text-text-muted">of {b.total_days}d</div>
                    </div>
                  ))}
                </div>
              </Card>

              <Card className="p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-border pb-2.5">
                  <div className="flex items-center space-x-2">
                    <Wallet size={15} className="text-amber-600" />
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-text-primary">
                      Latest Payslip
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/payroll')}
                    className="text-xs text-teal-600 hover:underline cursor-pointer"
                  >
                    All Payslips →
                  </button>
                </div>

                {latestPayslip ? (
                  <div className="p-3 rounded-lg bg-canvas border border-border flex items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-text-primary font-mono">{latestPayslip.pay_month}</span>
                        <Badge tone="emerald">{latestPayslip.status}</Badge>
                        {latestPayslip.is_demo && <Badge tone="amber">Demo</Badge>}
                      </div>
                      <div className="text-sm font-bold font-mono text-text-primary mt-1">
                        {latestPayslip.currency} {latestPayslip.net_salary.toLocaleString()}
                      </div>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => downloadLatestPayslip(latestPayslip.id, latestPayslip.pay_month)}
                    >
                      <Download size={12} />
                      <span>PDF</span>
                    </Button>
                  </div>
                ) : (
                  <div className="text-xs text-text-muted">No payslips available yet.</div>
                )}
              </Card>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
