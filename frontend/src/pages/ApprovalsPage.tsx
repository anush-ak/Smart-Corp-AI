import React, { useEffect, useState, useCallback } from 'react';
import { ClipboardCheck, Check, X, CalendarCheck2, CheckSquare } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useWebSocket } from '../hooks/useWebSocket';
import { useLayout } from '../components/ui/LayoutContext';
import { API_BASE_URL } from '../config';
import { PageHeader, Card, Badge, Button, EmptyState, ErrorBanner, LoadingState, Modal } from '../components/ui/Primitives';

export const ApprovalsPage: React.FC = () => {
  const { token } = useAuth();
  const { pushToast } = useLayout();

  const [data, setData] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rejectItem, setRejectItem] = useState<any | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const fetchApprovals = useCallback(async () => {
    if (!token) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/approvals`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`Failed to fetch approvals (${res.status})`);
      setData(await res.json());
    } catch (err: any) {
      setError(err.message || 'Unable to load approvals queue.');
    } finally {
      setIsLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchApprovals();
  }, [fetchApprovals]);

  useWebSocket({
    onTaskUpdated: fetchApprovals,
    onMessage: (msg) => {
      if (msg.type === 'LEAVE_UPDATED') fetchApprovals();
    },
  });

  const approveLeave = async (id: number) => {
    if (!token) return;
    setIsBusy(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/leaves/${id}/approve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ review_note: 'Approved via Approvals Center' }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Approval failed');
      }
      pushToast({ tone: 'success', title: 'Leave Approved' });
      fetchApprovals();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsBusy(false);
    }
  };

  const confirmRejectLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !rejectItem || !rejectReason.trim()) return;
    setIsBusy(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/leaves/${rejectItem.id}/reject`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Rejection failed');
      }
      setRejectItem(null);
      setRejectReason('');
      pushToast({ tone: 'info', title: 'Leave Rejected' });
      fetchApprovals();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsBusy(false);
    }
  };

  const decideTask = async (taskId: number, status: 'Done' | 'In Progress') => {
    if (!token) return;
    setIsBusy(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Task update failed');
      }
      pushToast({
        tone: 'success',
        title: status === 'Done' ? 'Task Sign-Off Approved' : 'Task Returned to In Progress',
      });
      fetchApprovals();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsBusy(false);
    }
  };

  const pendingLeaves = (data?.leave_requests || []).filter((l: any) => l.status === 'Pending');
  const historyLeaves = (data?.leave_requests || []).filter((l: any) => l.status !== 'Pending');
  const taskApprovals = data?.task_approvals || [];

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-canvas">
      <PageHeader
        title="Approvals Center"
        subtitle="Review pending leave requests and task sign-offs across your organization"
        icon={ClipboardCheck}
        badge={
          <Badge tone="amber">
            {(data?.pending_leave_count || 0) + (data?.pending_task_count || 0)} Pending
          </Badge>
        }
      />

      <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        {isLoading ? (
          <LoadingState label="Loading approvals queue..." />
        ) : (
          <>
            {/* Pending Leave Approvals */}
            <section className="space-y-3">
              <div className="flex items-center space-x-2 text-xs font-semibold uppercase tracking-wider text-text-primary">
                <CalendarCheck2 size={14} className="text-amber-600" />
                <span>Pending Leave Requests ({pendingLeaves.length})</span>
              </div>

              {pendingLeaves.length === 0 ? (
                <EmptyState
                  icon={CalendarCheck2}
                  title="No Pending Leave Requests"
                  description="All leave applications in your scope have been reviewed."
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {pendingLeaves.map((item: any) => (
                    <Card key={`lv-${item.id}`} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-text-primary">{item.title}</div>
                          <div className="text-[11px] font-mono text-text-muted mt-0.5">
                            {item.subtitle} • {item.department}
                          </div>
                        </div>
                        <Badge tone="amber">{item.status}</Badge>
                      </div>
                      <p className="text-xs text-text-muted bg-canvas p-2.5 rounded-lg border border-border">
                        {item.reason}
                      </p>
                      <div className="flex justify-end gap-2">
                        {item.can_act ? (
                          <>
                            <Button size="sm" variant="success" disabled={isBusy} onClick={() => approveLeave(item.id)}>
                              <Check size={12} /> Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={isBusy}
                              onClick={() => {
                                setRejectItem(item);
                                setRejectReason('');
                              }}
                            >
                              <X size={12} /> Reject
                            </Button>
                          </>
                        ) : (
                          <span className="text-[10px] font-mono text-text-muted italic">
                            Self-approval restricted
                          </span>
                        )}
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </section>

            {/* Task Sign-offs */}
            <section className="space-y-3">
              <div className="flex items-center space-x-2 text-xs font-semibold uppercase tracking-wider text-text-primary">
                <CheckSquare size={14} className="text-teal-600" />
                <span>Task Sign-Off Queue ({taskApprovals.length})</span>
              </div>

              {taskApprovals.length === 0 ? (
                <EmptyState
                  icon={CheckSquare}
                  title="No Tasks Awaiting Sign-Off"
                  description="Tasks moved to Pending Approval or In Review appear here."
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {taskApprovals.map((item: any) => (
                    <Card key={`tk-${item.id}`} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-text-primary">{item.title}</div>
                          <div className="text-[11px] font-mono text-text-muted mt-0.5">
                            Owner: {item.requester_name} • {item.subtitle}
                          </div>
                        </div>
                        <Badge tone="amber">{item.status}</Badge>
                      </div>
                      <div className="flex justify-end gap-2">
                        {item.can_act && (
                          <>
                            <Button size="sm" variant="success" disabled={isBusy} onClick={() => decideTask(item.id, 'Done')}>
                              <Check size={12} /> Approve & Complete
                            </Button>
                            <Button size="sm" variant="secondary" disabled={isBusy} onClick={() => decideTask(item.id, 'In Progress')}>
                              Return to In Progress
                            </Button>
                          </>
                        )}
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </section>

            {/* Recent Approval History */}
            {historyLeaves.length > 0 && (
              <section className="space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-text-muted">
                  Recent Leave Decisions
                </div>
                <Card className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border bg-subtle/60 text-[10px] font-mono uppercase text-text-muted">
                        <th className="py-2.5 px-4">Request</th>
                        <th className="py-2.5 px-4">Period</th>
                        <th className="py-2.5 px-4">Department</th>
                        <th className="py-2.5 px-4">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {historyLeaves.slice(0, 10).map((h: any) => (
                        <tr key={`h-${h.id}`}>
                          <td className="py-2.5 px-4 font-medium">{h.title}</td>
                          <td className="py-2.5 px-4 font-mono text-text-muted">{h.subtitle}</td>
                          <td className="py-2.5 px-4 text-text-muted">{h.department}</td>
                          <td className="py-2.5 px-4">
                            <Badge tone={h.status === 'Approved' ? 'emerald' : h.status === 'Rejected' ? 'rose' : 'neutral'}>
                              {h.status}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              </section>
            )}
          </>
        )}
      </div>

      <Modal
        open={!!rejectItem}
        onClose={() => setRejectItem(null)}
        title="Reject Leave Request"
        subtitle={rejectItem?.title}
        icon={X}
        maxWidth="max-w-md"
      >
        <form onSubmit={confirmRejectLeave} className="space-y-4 text-xs">
          <div>
            <label className="block font-medium mb-1">Reason <span className="text-rose-500">*</span></label>
            <textarea
              rows={3}
              required
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Explain why this request is rejected..."
              className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRejectItem(null)}>Cancel</Button>
            <Button type="submit" variant="danger" isLoading={isBusy}>Reject Request</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
