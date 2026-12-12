import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { ShieldCheck, Search, RotateCw, Eye, Filter } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useWorkspaceControls, isWithinTimeframe } from '../context/WorkspaceControlsContext';
import { useWebSocket } from '../hooks/useWebSocket';
import { API_BASE_URL } from '../config';
import { AuditEvent, TeamMember } from '../types';
import {
  PageHeader,
  Card,
  Badge,
  Button,
  Modal,
  EmptyState,
  ErrorBanner,
  LoadingState,
} from '../components/ui/Primitives';

export const AuditTrailPage: React.FC = () => {
  const { user, token } = useAuth();
  const { searchQuery: globalSearch, timeframe, registerExport } = useWorkspaceControls();
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [userIdFilter, setUserIdFilter] = useState<string>('all');
  const [actionFilter, setActionFilter] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  const [selectedEvent, setSelectedEvent] = useState<AuditEvent | null>(null);

  const fetchEvents = useCallback(async () => {
    if (!token) return;
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (userIdFilter !== 'all') params.set('user_id', userIdFilter);
      if (actionFilter !== 'All') params.set('action', actionFilter);
      if (statusFilter !== 'All') params.set('status', statusFilter);
      if (startDate) params.set('start_date', startDate);
      if (endDate) params.set('end_date', endDate);

      const res = await fetch(`${API_BASE_URL}/api/audit-events?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`Failed to fetch audit log (${res.status})`);
      setEvents(await res.json());
    } catch (err: any) {
      setError(err.message || 'Unable to load audit trail.');
    } finally {
      setIsLoading(false);
    }
  }, [token, search, userIdFilter, actionFilter, statusFilter, startDate, endDate]);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  useEffect(() => {
    if (!token) return;
    fetch(`${API_BASE_URL}/api/team`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setTeam(d))
      .catch(() => {});
  }, [token]);

  useWebSocket({
    onAuditEvent: (payload: AuditEvent) => {
      if (payload && payload.id) {
        setEvents((prev) => (prev.some((e) => e.id === payload.id) ? prev : [payload, ...prev]));
      }
    },
  });

  const actionTypes = useMemo(() => {
    const s = new Set<string>();
    events.forEach((e) => s.add(e.action));
    return ['All', ...Array.from(s).sort()];
  }, [events]);

  const filteredEvents = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    return events.filter((ev) => {
      if (!isWithinTimeframe(ev.timestamp, timeframe)) return false;
      if (!q) return true;
      return (
        (ev.user_name || '').toLowerCase().includes(q) ||
        (ev.action || '').toLowerCase().includes(q) ||
        (ev.resource_type || '').toLowerCase().includes(q) ||
        (ev.resource_id || '').toLowerCase().includes(q) ||
        (ev.details || '').toLowerCase().includes(q) ||
        (ev.status || '').toLowerCase().includes(q)
      );
    });
  }, [events, globalSearch, timeframe]);

  useEffect(() => {
    registerExport(() => ({
      filename: `smartcorp_audit_trail_${timeframe.toLowerCase()}.csv`,
      rows: filteredEvents.map((ev) => ({
        id: ev.id,
        timestamp: ev.timestamp,
        actor: ev.user_name || 'System',
        action: ev.action,
        entity_type: ev.resource_type || '',
        entity_id: ev.resource_id || '',
        status: ev.status || 'SUCCESS',
        details: ev.details || '',
      })),
    }));
  }, [registerExport, filteredEvents, timeframe]);

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[#FAF9F6] dark:bg-[#09090B]">
      <PageHeader
        title="Tenant Audit Trail"
        subtitle="Immutable compliance log of authentication, permissions, tasks, leaves, payroll, and admin actions"
        icon={ShieldCheck}
        badge={<Badge tone="emerald">Tamper-Protected • Org #{user?.org_id}</Badge>}
        actions={
          <Button variant="secondary" size="sm" onClick={fetchEvents} disabled={isLoading}>
            <RotateCw size={13} className={isLoading ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </Button>
        }
      />

      {/* Filter Bar */}
      <div className="px-5 sm:px-6 py-3 border-b border-[#E6E4DD] dark:border-zinc-800 bg-white dark:bg-[#111318] flex flex-wrap items-center gap-2.5 text-xs">
        <div className="relative">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search details, action, actor..."
            className="pl-8 pr-3 py-1.5 bg-canvas border border-border rounded-lg text-xs w-56"
          />
        </div>

        <Filter size={13} className="text-text-muted" />

        <select
          value={userIdFilter}
          onChange={(e) => setUserIdFilter(e.target.value)}
          className="bg-canvas border border-border rounded-lg px-2.5 py-1.5 text-xs"
        >
          <option value="all">All Users</option>
          {team.map((m) => (
            <option key={m.id} value={String(m.id)}>{m.name}</option>
          ))}
        </select>

        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="bg-canvas border border-border rounded-lg px-2.5 py-1.5 text-xs"
        >
          {actionTypes.map((a) => (
            <option key={a} value={a}>{a === 'All' ? 'All Actions' : a}</option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="bg-canvas border border-border rounded-lg px-2.5 py-1.5 text-xs"
        >
          <option value="All">All Statuses</option>
          <option value="SUCCESS">Success</option>
          <option value="FAILURE">Failure</option>
        </select>

        <input
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          title="From Date"
          className="bg-canvas border border-border rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
        />
        <input
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          title="To Date"
          className="bg-canvas border border-border rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
        />
      </div>

      <div className="flex-1 overflow-y-auto p-5 sm:p-6">
        {error && <ErrorBanner message={error} onRetry={fetchEvents} />}

        {isLoading && events.length === 0 ? (
          <LoadingState label="Loading immutable audit records..." />
        ) : filteredEvents.length === 0 ? (
          <EmptyState
            icon={ShieldCheck}
            title="No Audit Events Match Filters"
            description="Try clearing search, timeframe, or action filters to inspect recorded tenant activity."
          />
        ) : (
          <Card className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E6E4DD] dark:border-zinc-800 bg-subtle/60 text-xs font-semibold uppercase tracking-wider text-text-muted">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Entity</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Details</th>
                  <th className="py-3 px-4 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6E4DD] dark:divide-zinc-800">
                {filteredEvents.map((ev) => (
                  <tr
                    key={ev.id}
                    onClick={() => setSelectedEvent(ev)}
                    className="hover:bg-subtle/40 cursor-pointer"
                  >
                    <td className="py-3 px-4 font-mono text-[11px] text-text-muted whitespace-nowrap tabular-nums">
                      {new Date(ev.timestamp).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 font-medium text-text-primary whitespace-nowrap">
                      {ev.user_name || 'System'}
                    </td>
                    <td className="py-3 px-4">
                      <Badge tone="teal">{ev.action}</Badge>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-text-muted whitespace-nowrap">
                      {ev.resource_type}
                      {ev.resource_id ? `#${ev.resource_id}` : ''}
                    </td>
                    <td className="py-3 px-4">
                      <Badge tone={ev.status === 'FAILURE' ? 'rose' : 'emerald'}>
                        {ev.status || 'SUCCESS'}
                      </Badge>
                    </td>
                    <td className="py-3 px-4 text-text-muted max-w-md truncate">{ev.details}</td>
                    <td className="py-3 px-4 text-right">
                      <Button variant="ghost" size="sm">
                        <Eye size={13} />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </div>

      {/* Detailed Audit Inspection Modal */}
      <Modal
        open={!!selectedEvent}
        onClose={() => setSelectedEvent(null)}
        title={`Audit Event #${selectedEvent?.id}`}
        subtitle={selectedEvent ? `${selectedEvent.action} • ${new Date(selectedEvent.timestamp).toLocaleString()}` : undefined}
        icon={ShieldCheck}
        maxWidth="max-w-lg"
      >
        {selectedEvent && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-lg bg-canvas border border-border">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">Actor</div>
                <div className="font-semibold text-text-primary mt-1">{selectedEvent.user_name || 'System'}</div>
              </div>
              <div className="p-3 rounded-lg bg-canvas border border-border">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">Status</div>
                <div className="mt-1">
                  <Badge tone={selectedEvent.status === 'FAILURE' ? 'rose' : 'emerald'}>
                    {selectedEvent.status || 'SUCCESS'}
                  </Badge>
                </div>
              </div>
              <div className="p-3 rounded-lg bg-canvas border border-border">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">Affected Entity</div>
                <div className="font-mono text-text-primary mt-1">
                  {selectedEvent.resource_type}#{selectedEvent.resource_id}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-canvas border border-border">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">Organization</div>
                <div className="font-mono text-text-primary mt-1">Org #{selectedEvent.org_id}</div>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-canvas border border-border space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">Summary</div>
              <p className="text-text-primary leading-relaxed">{selectedEvent.details}</p>
            </div>

            {selectedEvent.old_values && (
              <div className="p-3 rounded-lg bg-canvas border border-border space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">Previous Values</div>
                <pre className="text-[11px] font-mono text-text-muted overflow-x-auto">
                  {JSON.stringify(selectedEvent.old_values, null, 2)}
                </pre>
              </div>
            )}

            {selectedEvent.new_values && (
              <div className="p-3 rounded-lg bg-canvas border border-border space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">New Values</div>
                <pre className="text-[11px] font-mono text-teal-700 dark:text-teal-300 overflow-x-auto">
                  {JSON.stringify(selectedEvent.new_values, null, 2)}
                </pre>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
