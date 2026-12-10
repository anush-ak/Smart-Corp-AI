import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { Wallet, Download, Plus, Edit3, ShieldAlert, Info } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useWorkspaceControls } from '../context/WorkspaceControlsContext';
import { useLayout } from '../components/ui/LayoutContext';
import { API_BASE_URL } from '../config';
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
import { PayrollRecordItem, TeamMember } from '../types';

export const PayrollPage: React.FC = () => {
  const { user, token } = useAuth();
  const { searchQuery: globalSearch, registerExport } = useWorkspaceControls();
  const { pushToast } = useLayout();
  const canManagePayroll = user?.role === 'Admin' || user?.role === 'HR';

  const [tab, setTab] = useState<'mine' | 'manage'>('mine');
  const [myPayslips, setMyPayslips] = useState<PayrollRecordItem[]>([]);
  const [orgPayslips, setOrgPayslips] = useState<PayrollRecordItem[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [selectedMonth, setSelectedMonth] = useState<string>('All');
  const [activePayslip, setActivePayslip] = useState<PayrollRecordItem | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // HR/Admin Create/Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formUserId, setFormUserId] = useState<string>('');
  const [formMonth, setFormMonth] = useState<string>(() => new Date().toISOString().slice(0, 7));
  const [formBasic, setFormBasic] = useState('6000');
  const [formHra, setFormHra] = useState('1500');
  const [formAllowances, setFormAllowances] = useState('600');
  const [formBonus, setFormBonus] = useState('0');
  const [formTax, setFormTax] = useState('1100');
  const [formPf, setFormPf] = useState('320');
  const [formOther, setFormOther] = useState('0');
  const [formStatus, setFormStatus] = useState('Processed');
  const [formNotes, setFormNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const fetchData = useCallback(async () => {
    if (!token) return;
    setIsLoading(true);
    setError(null);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const reqs: Promise<Response>[] = [
        fetch(`${API_BASE_URL}/api/payroll/my`, { headers }),
      ];
      if (canManagePayroll) {
        reqs.push(fetch(`${API_BASE_URL}/api/payroll`, { headers }));
        reqs.push(fetch(`${API_BASE_URL}/api/team`, { headers }));
      }
      const resps = await Promise.all(reqs);
      if (resps[0].ok) {
        const mine: PayrollRecordItem[] = await resps[0].json();
        setMyPayslips(mine);
        if (mine.length > 0 && !activePayslip) {
          setActivePayslip(mine[0]);
        }
      }
      if (canManagePayroll && resps[1]?.ok) setOrgPayslips(await resps[1].json());
      if (canManagePayroll && resps[2]?.ok) setTeam(await resps[2].json());
    } catch (err: any) {
      setError(err.message || 'Unable to load payroll records.');
    } finally {
      setIsLoading(false);
    }
  }, [token, canManagePayroll]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const months = useMemo(() => {
    const s = new Set<string>();
    myPayslips.forEach((p) => s.add(p.pay_month));
    return ['All', ...Array.from(s).sort().reverse()];
  }, [myPayslips]);

  const visibleMyPayslips = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    return myPayslips.filter((p) => {
      if (selectedMonth !== 'All' && p.pay_month !== selectedMonth) return false;
      if (!q) return true;
      return (
        p.pay_month.toLowerCase().includes(q) ||
        p.employee_name.toLowerCase().includes(q) ||
        p.status.toLowerCase().includes(q)
      );
    });
  }, [myPayslips, selectedMonth, globalSearch]);

  useEffect(() => {
    registerExport(() => {
      const list = tab === 'manage' && canManagePayroll ? orgPayslips : visibleMyPayslips;
      return {
        filename: tab === 'manage' ? 'smartcorp_org_payroll.csv' : 'smartcorp_my_payslips.csv',
        rows: list.map((p) => ({
          id: p.id,
          employee_name: p.employee_name,
          pay_month: p.pay_month,
          basic_salary: p.basic_salary,
          hra: p.hra,
          allowances: p.allowances,
          bonus: p.bonus,
          gross_salary: p.gross_salary,
          net_salary: p.net_salary,
          status: p.status,
        })),
      };
    });
  }, [registerExport, tab, canManagePayroll, orgPayslips, visibleMyPayslips]);

  const downloadPdf = async (rec: PayrollRecordItem) => {
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/payroll/${rec.id}/pdf`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Failed to generate PDF payslip.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Payslip_${rec.pay_month}_${rec.employee_name.replace(/\s+/g, '_')}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const openCreate = () => {
    setEditingId(null);
    setFormUserId(team[0] ? String(team[0].id) : '');
    setFormMonth(new Date().toISOString().slice(0, 7));
    setFormBasic('6000');
    setFormHra('1500');
    setFormAllowances('600');
    setFormBonus('0');
    setFormTax('1100');
    setFormPf('320');
    setFormOther('0');
    setFormStatus('Processed');
    setFormNotes('');
    setModalOpen(true);
  };

  const openEdit = (rec: PayrollRecordItem) => {
    setEditingId(rec.id);
    setFormUserId(String(rec.user_id));
    setFormMonth(rec.pay_month);
    setFormBasic(String(rec.basic_salary));
    setFormHra(String(rec.hra));
    setFormAllowances(String(rec.allowances));
    setFormBonus(String(rec.bonus));
    setFormTax(String(rec.tax_deduction));
    setFormPf(String(rec.pf_deduction));
    setFormOther(String(rec.other_deductions));
    setFormStatus(rec.status);
    setFormNotes(rec.notes || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setIsSaving(true);
    setError(null);
    try {
      const body = {
        user_id: Number(formUserId),
        pay_month: formMonth.trim(),
        basic_salary: Number(formBasic) || 0,
        hra: Number(formHra) || 0,
        allowances: Number(formAllowances) || 0,
        bonus: Number(formBonus) || 0,
        tax_deduction: Number(formTax) || 0,
        pf_deduction: Number(formPf) || 0,
        other_deductions: Number(formOther) || 0,
        status: formStatus,
        is_demo: false,
        notes: formNotes.trim() || null,
      };
      const url = editingId ? `${API_BASE_URL}/api/payroll/${editingId}` : `${API_BASE_URL}/api/payroll`;
      const method = editingId ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Failed to save payroll record.');
      }
      setModalOpen(false);
      pushToast({ tone: 'success', title: editingId ? 'Payslip Updated' : 'Payslip Created' });
      fetchData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsSaving(false);
    }
  };

  const previewNet =
    (Number(formBasic) || 0) +
    (Number(formHra) || 0) +
    (Number(formAllowances) || 0) +
    (Number(formBonus) || 0) -
    ((Number(formTax) || 0) + (Number(formPf) || 0) + (Number(formOther) || 0));

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-canvas">
      <PageHeader
        title="Payroll & Payslips"
        subtitle="Role-restricted compensation breakdown, PDF payslips, and HR payroll management"
        icon={Wallet}
        badge={<Badge tone="emerald">Strict Privacy</Badge>}
        actions={
          canManagePayroll && (
            <Button variant="primary" size="sm" onClick={openCreate}>
              <Plus size={14} /> Create Payslip
            </Button>
          )
        }
      />

      <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        {/* Tab Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
          <div className="inline-flex gap-1 bg-surface p-1 rounded-lg border border-border">
            <button
              type="button"
              onClick={() => setTab('mine')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                tab === 'mine' ? 'bg-teal-600 text-white' : 'text-text-muted hover:text-text-primary'
              }`}
            >
              My Payslips ({myPayslips.length})
            </button>
            {canManagePayroll && (
              <button
                type="button"
                onClick={() => setTab('manage')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                  tab === 'manage' ? 'bg-teal-600 text-white' : 'text-text-muted hover:text-text-primary'
                }`}
              >
                HR Payroll Console ({orgPayslips.length})
              </button>
            )}
          </div>

          {tab === 'mine' && (
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="bg-surface border border-border rounded-lg px-3 py-1.5 text-xs font-mono"
            >
              {months.map((m) => (
                <option key={m} value={m}>
                  {m === 'All' ? 'All Months' : m}
                </option>
              ))}
            </select>
          )}
        </div>

        {isLoading ? (
          <LoadingState label="Loading encrypted payroll records..." />
        ) : tab === 'mine' ? (
          visibleMyPayslips.length === 0 ? (
            <EmptyState
              icon={Wallet}
              title="No Payslips Available"
              description="Your processed payslips will appear here once generated by HR."
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* History List */}
              <div className="lg:col-span-4 space-y-2.5">
                {visibleMyPayslips.map((ps) => {
                  const selected = activePayslip?.id === ps.id;
                  return (
                    <Card
                      key={ps.id}
                      onClick={() => setActivePayslip(ps)}
                      className={`p-4 space-y-2 ${selected ? 'border-teal-600 ring-1 ring-teal-600/20' : ''}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold font-mono text-text-primary">{ps.pay_month}</span>
                        <div className="flex items-center gap-1.5">
                          {ps.is_demo && <Badge tone="amber">Demo Data</Badge>}
                          <Badge tone={ps.status === 'Paid' ? 'emerald' : 'teal'}>{ps.status}</Badge>
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-text-muted">Net Pay</span>
                        <span className="font-mono font-bold text-text-primary">
                          {ps.currency} {ps.net_salary.toLocaleString()}
                        </span>
                      </div>
                    </Card>
                  );
                })}
              </div>

              {/* Payslip Breakdown */}
              <div className="lg:col-span-8">
                {activePayslip && (
                  <Card className="p-6 space-y-5">
                    {activePayslip.is_demo && (
                      <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300 text-xs flex items-center gap-2">
                        <Info size={14} className="shrink-0" />
                        <span>
                          <strong>Sample / Demo Payroll Record:</strong> Initialized for demonstration until HR enters live company payroll figures.
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-border">
                      <div>
                        <h3 className="text-base font-semibold text-text-primary">
                          Payslip — {activePayslip.pay_month}
                        </h3>
                        <p className="text-xs text-text-muted font-mono mt-0.5">
                          {activePayslip.employee_name} • {activePayslip.department} • {activePayslip.designation}
                        </p>
                      </div>
                      <Button variant="primary" size="sm" onClick={() => downloadPdf(activePayslip)}>
                        <Download size={13} /> Download PDF
                      </Button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
                      <div className="p-4 rounded-xl bg-canvas border border-border space-y-2.5">
                        <div className="text-[10px] font-mono uppercase text-text-muted font-semibold">Earnings</div>
                        <div className="flex justify-between"><span>Basic Salary</span><span className="font-mono">{activePayslip.basic_salary.toLocaleString()}</span></div>
                        <div className="flex justify-between"><span>House Rent Allowance (HRA)</span><span className="font-mono">{activePayslip.hra.toLocaleString()}</span></div>
                        <div className="flex justify-between"><span>Allowances</span><span className="font-mono">{activePayslip.allowances.toLocaleString()}</span></div>
                        <div className="flex justify-between"><span>Bonus</span><span className="font-mono">{activePayslip.bonus.toLocaleString()}</span></div>
                        <div className="pt-2 border-t border-border flex justify-between font-semibold text-text-primary">
                          <span>Gross Earnings</span>
                          <span className="font-mono">{activePayslip.currency} {activePayslip.gross_salary.toLocaleString()}</span>
                        </div>
                      </div>

                      <div className="p-4 rounded-xl bg-canvas border border-border space-y-2.5">
                        <div className="text-[10px] font-mono uppercase text-text-muted font-semibold">Deductions</div>
                        <div className="flex justify-between"><span>Income Tax (TDS)</span><span className="font-mono">{activePayslip.tax_deduction.toLocaleString()}</span></div>
                        <div className="flex justify-between"><span>Provident Fund (PF)</span><span className="font-mono">{activePayslip.pf_deduction.toLocaleString()}</span></div>
                        <div className="flex justify-between"><span>Other Deductions</span><span className="font-mono">{activePayslip.other_deductions.toLocaleString()}</span></div>
                        <div className="pt-2 border-t border-border flex justify-between font-semibold text-rose-600">
                          <span>Total Deductions</span>
                          <span className="font-mono">-{activePayslip.currency} {activePayslip.total_deductions.toLocaleString()}</span>
                        </div>
                      </div>
                    </div>

                    <div className="p-4 rounded-xl bg-teal-600/10 border border-teal-600/25 flex items-center justify-between">
                      <div>
                        <div className="text-xs font-medium text-text-primary">Net Payable Salary</div>
                        <div className="text-[11px] text-text-muted">Status: {activePayslip.status}</div>
                      </div>
                      <div className="text-2xl font-bold font-mono text-teal-700 dark:text-teal-300">
                        {activePayslip.currency} {activePayslip.net_salary.toLocaleString()}
                      </div>
                    </div>
                  </Card>
                )}
              </div>
            </div>
          )
        ) : (
          <Card className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-subtle/60 text-[10px] font-mono uppercase text-text-muted">
                  <th className="py-3 px-4">Employee</th>
                  <th className="py-3 px-4">Month</th>
                  <th className="py-3 px-4">Gross</th>
                  <th className="py-3 px-4">Deductions</th>
                  <th className="py-3 px-4">Net Pay</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {orgPayslips.map((rec) => (
                  <tr key={rec.id} className="hover:bg-subtle/40">
                    <td className="py-3 px-4">
                      <div className="font-medium text-text-primary">{rec.employee_name}</div>
                      <div className="text-[10px] font-mono text-text-muted">{rec.department}</div>
                    </td>
                    <td className="py-3 px-4 font-mono">{rec.pay_month}</td>
                    <td className="py-3 px-4 font-mono">{rec.currency} {rec.gross_salary.toLocaleString()}</td>
                    <td className="py-3 px-4 font-mono text-rose-600">-{rec.total_deductions.toLocaleString()}</td>
                    <td className="py-3 px-4 font-mono font-semibold">{rec.currency} {rec.net_salary.toLocaleString()}</td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-1.5">
                        <Badge tone={rec.status === 'Paid' ? 'emerald' : 'teal'}>{rec.status}</Badge>
                        {rec.is_demo && <Badge tone="amber">Demo</Badge>}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex gap-1.5">
                        <Button variant="secondary" size="sm" onClick={() => openEdit(rec)}>
                          <Edit3 size={12} /> Edit
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => downloadPdf(rec)}>
                          <Download size={12} /> PDF
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}

        <div className="flex items-center gap-2 text-[11px] font-mono text-text-muted">
          <ShieldAlert size={13} className="text-teal-600" />
          <span>Employees can only view and download their own payslips; cross-employee access is blocked at the API layer.</span>
        </div>
      </div>

      {/* HR/Admin Payroll Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Edit Payroll Record' : 'Create Employee Payslip'}
        subtitle="Deterministic gross-to-net calculation"
        icon={Wallet}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSave} className="space-y-3.5 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Employee</label>
              <select
                disabled={!!editingId}
                value={formUserId}
                onChange={(e) => setFormUserId(e.target.value)}
                className="w-full bg-canvas border border-border rounded-lg px-2.5 py-2 text-xs"
              >
                {team.map((m) => (
                  <option key={m.id} value={m.id}>{m.name} ({m.department})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">Pay Month (YYYY-MM)</label>
              <input
                type="month"
                disabled={!!editingId}
                required
                value={formMonth}
                onChange={(e) => setFormMonth(e.target.value)}
                className="w-full bg-canvas border border-border rounded-lg px-2.5 py-2 text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Basic</label>
              <input type="number" min="0" value={formBasic} onChange={(e) => setFormBasic(e.target.value)} className="w-full bg-canvas border border-border rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">HRA</label>
              <input type="number" min="0" value={formHra} onChange={(e) => setFormHra(e.target.value)} className="w-full bg-canvas border border-border rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Allowances</label>
              <input type="number" min="0" value={formAllowances} onChange={(e) => setFormAllowances(e.target.value)} className="w-full bg-canvas border border-border rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Bonus</label>
              <input type="number" min="0" value={formBonus} onChange={(e) => setFormBonus(e.target.value)} className="w-full bg-canvas border border-border rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium mb-1">Tax (TDS)</label>
              <input type="number" min="0" value={formTax} onChange={(e) => setFormTax(e.target.value)} className="w-full bg-canvas border border-border rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Provident Fund</label>
              <input type="number" min="0" value={formPf} onChange={(e) => setFormPf(e.target.value)} className="w-full bg-canvas border border-border rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Other Ded.</label>
              <input type="number" min="0" value={formOther} onChange={(e) => setFormOther(e.target.value)} className="w-full bg-canvas border border-border rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 items-center">
            <div>
              <label className="block font-medium mb-1">Status</label>
              <select value={formStatus} onChange={(e) => setFormStatus(e.target.value)} className="w-full bg-canvas border border-border rounded-lg px-2.5 py-2">
                <option value="Draft">Draft</option>
                <option value="Processed">Processed</option>
                <option value="Paid">Paid</option>
              </select>
            </div>
            <div className="p-2.5 rounded-lg bg-subtle border border-border text-right">
              <div className="text-[10px] font-mono text-text-muted">Computed Net Pay</div>
              <div className="text-base font-bold font-mono text-teal-600">USD {Math.max(0, previewNet).toLocaleString()}</div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" isLoading={isSaving}>Save Payslip</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
