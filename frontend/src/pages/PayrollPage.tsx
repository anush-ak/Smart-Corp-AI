import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Wallet,
  Printer,
  Download,
  SlidersHorizontal,
  ShieldCheck,
  Building2,
  UserCheck,
  CalendarDays,
  IndianRupee,
  FileText,
  Layers,
  Calculator,
  Landmark,
  Play,
  CheckCircle2,
  Send,
  FileSpreadsheet,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useWorkspaceControls } from '../context/WorkspaceControlsContext';
import { useLayout } from '../components/ui/LayoutContext';
import { SmartCorpLogo } from '../components/SmartCorpLogo';
import { API_BASE_URL } from '../config';
import { buildCacheScope, getCachedJson, setCachedJson } from '../utils/apiCache';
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
import { PayrollBatchRunItem, PayrollEmployeeProfile, PayrollRecordItem } from '../types';

const METRO_CITIES = ['Bengaluru', 'Chennai', 'Mumbai', 'Delhi'];

function formatINR(value: number, showDecimals = false): string {
  const num = Number(value) || 0;
  return `₹${num.toLocaleString('en-IN', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  })}`;
}

function formatPayPeriod(payMonth: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(payMonth.trim());
  if (!match) return payMonth;
  const dt = new Date(Number(match[1]), Number(match[2]) - 1, 1);
  return dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

interface SimulationInputs {
  annualCtc: number;
  basicPct: number;
  isMetro: boolean;
  ltaMonthly: number;
  variablePayPct: number;
  pfCapped: boolean;
  totalDays: number;
  lopDays: number;
  bonusMonthly: number;
  tdsMonthly: number;
  lwfMonthly: number;
  payMonth: string;
}

function computeClientPreview(inp: SimulationInputs) {
  const ctc = Math.max(0, inp.annualCtc);
  const bPct = Math.min(60, Math.max(35, inp.basicPct));
  const vPct = Math.min(30, Math.max(0, inp.variablePayPct));
  const basicRatio = bPct / 100;
  const hraRatio = inp.isMetro ? 0.5 : 0.4;

  const partCAnnual = Math.round(ctc * (vPct / 100));
  const fixedCtcAnnual = Math.max(0, ctc - partCAnnual);
  const targetInsurance = fixedCtcAnnual >= 300000 ? Math.round(fixedCtcAnnual * 0.024355) : 0;

  const rawMonthlyGross = inp.pfCapped
    ? Math.max(0, fixedCtcAnnual - targetInsurance - 21600) / (12 * (1 + basicRatio * 0.0481))
    : Math.max(0, fixedCtcAnnual - targetInsurance) / (12 * (1 + basicRatio * (0.12 + 0.0481)));

  const fixedMonthlyGross =
    rawMonthlyGross >= 25000 ? Math.round(rawMonthlyGross / 100) * 100 : Math.round(rawMonthlyGross);
  const partAAnnual = Math.round(fixedMonthlyGross * 12);

  const basicFixed = Math.round(fixedMonthlyGross * basicRatio);
  const hraFixed = Math.round(basicFixed * hraRatio);
  const remaining = Math.max(0, fixedMonthlyGross - basicFixed - hraFixed);
  const ltaFixed = Math.min(Math.max(0, Math.round(inp.ltaMonthly)), remaining);
  const specialFixed = Math.max(0, Math.round(fixedMonthlyGross - basicFixed - hraFixed - ltaFixed));

  const employerPfMonthly = inp.pfCapped
    ? Math.min(Math.round(basicFixed * 0.12), 1800)
    : Math.round(basicFixed * 0.12);
  const employerPfAnnual = Math.round(employerPfMonthly * 12);
  const gratuityAnnual = Math.round(basicFixed * 12 * 0.0481);
  const employerEsiMonthly = fixedMonthlyGross > 0 && fixedMonthlyGross <= 21000 ? Math.round(fixedMonthlyGross * 0.0325) : 0;
  const employerEsiAnnual = Math.round(employerEsiMonthly * 12);
  const insuranceAnnual = Math.max(
    0,
    Math.round(fixedCtcAnnual - partAAnnual - employerPfAnnual - gratuityAnnual - employerEsiAnnual)
  );
  const partBAnnual = employerPfAnnual + gratuityAnnual + insuranceAnnual + employerEsiAnnual;

  const totalDays = Math.max(1, Math.round(inp.totalDays));
  const lopDays = Math.min(totalDays, Math.max(0, Math.round(inp.lopDays)));
  const paidDays = Math.max(0, totalDays - lopDays);
  const prorate = paidDays / totalDays;

  const basicEarned = Math.round(basicFixed * prorate);
  const hraEarned = Math.round(hraFixed * prorate);
  const ltaEarned = Math.round(ltaFixed * prorate);
  const specialEarned = Math.round(specialFixed * prorate);
  const bonusEarned = Math.round(Math.max(0, inp.bonusMonthly) * prorate);
  const grossEarnings = basicEarned + hraEarned + ltaEarned + specialEarned + bonusEarned;

  const rawEePf = Math.round(basicEarned * 0.12);
  const employeePf = inp.pfCapped ? Math.min(rawEePf, 1800) : rawEePf;
  const pt = grossEarnings < 25000 ? 0 : inp.payMonth.endsWith('-02') ? 300 : 200;
  const esiApplicable = grossEarnings > 0 && grossEarnings <= 21000;
  const esiEmployee = esiApplicable ? Math.round(grossEarnings * 0.0075) : 0;
  const esiEmployer = esiApplicable ? Math.round(grossEarnings * 0.0325) : 0;
  const tds = Math.max(0, Math.round(inp.tdsMonthly));
  const lwf = grossEarnings > 0 ? Math.max(0, Math.round(inp.lwfMonthly)) : 0;
  const totalDeductions = employeePf + pt + tds + lwf + esiEmployee;
  const netPay = Math.max(0, grossEarnings - totalDeductions);

  return {
    fixedMonthlyGross,
    partAAnnual,
    partBAnnual,
    partCAnnual,
    totalCtc: partAAnnual + partBAnnual + partCAnnual,
    employerPfAnnual,
    gratuityAnnual,
    insuranceAnnual,
    basicEarned,
    hraEarned,
    ltaEarned,
    specialEarned,
    bonusEarned,
    grossEarnings,
    employeePf,
    pt,
    tds,
    lwf,
    esiEmployee,
    esiEmployer,
    esiApplicable,
    totalDeductions,
    netPay,
    paidDays,
    totalDays,
    lopDays,
  };
}

export const PayrollPage: React.FC = () => {
  const { user, token } = useAuth();
  const { searchQuery: globalSearch, registerExport } = useWorkspaceControls();
  const { pushToast } = useLayout();
  const canManagePayroll = user?.role === 'Admin' || user?.role === 'HR';
  const cacheScope = useMemo(() => buildCacheScope(user), [user]);

  const [activeTab, setActiveTab] = useState<'payslip' | 'ctc' | 'tax' | 'bank'>('payslip');
  const [myPayslips, setMyPayslips] = useState<PayrollRecordItem[]>(
    () => getCachedJson<PayrollRecordItem[]>('payroll_my', buildCacheScope(user)) || []
  );
  const [orgPayslips, setOrgPayslips] = useState<PayrollRecordItem[]>(
    () => getCachedJson<PayrollRecordItem[]>('payroll_org', buildCacheScope(user)) || []
  );
  const [employees, setEmployees] = useState<PayrollEmployeeProfile[]>(
    () => getCachedJson<PayrollEmployeeProfile[]>('payroll_employees', buildCacheScope(user)) || []
  );
  const [batches, setBatches] = useState<PayrollBatchRunItem[]>(
    () => getCachedJson<PayrollBatchRunItem[]>('payroll_batches', buildCacheScope(user)) || []
  );

  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string>('');

  const [isLoading, setIsLoading] = useState(
    () => !getCachedJson<PayrollRecordItem[]>('payroll_my', buildCacheScope(user))
  );
  const [isBatchBusy, setIsBatchBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Tax Regime Simulator State
  const [taxRegimeChoice, setTaxRegimeChoice] = useState<'new' | 'old'>('new');
  const [sec80c, setSec80c] = useState('150000');
  const [sec80d, setSec80d] = useState('25000');
  const [hraExemption, setHraExemption] = useState('120000');
  const [taxSimResult, setTaxSimResult] = useState<any | null>(null);
  const [isSimulatingTax, setIsSimulatingTax] = useState(false);

  // Simulate / Edit CTC & LOP Modal State
  const [simOpen, setSimOpen] = useState(false);
  const [simEmployeeId, setSimEmployeeId] = useState<number>(0);
  const [simMonth, setSimMonth] = useState<string>('2026-12');
  const [simLocation, setSimLocation] = useState<string>('Bengaluru');
  const [simIsMetro, setSimIsMetro] = useState<boolean>(true);
  const [simCtc, setSimCtc] = useState<string>('1200000');
  const [simBasicPct, setSimBasicPct] = useState<string>('50');
  const [simLta, setSimLta] = useState<string>('2500');
  const [simVarPct, setSimVarPct] = useState<string>('0');
  const [simPfCapped, setSimPfCapped] = useState<boolean>(false);
  const [simTotalDays, setSimTotalDays] = useState<string>('30');
  const [simLopDays, setSimLopDays] = useState<string>('0');
  const [simBonus, setSimBonus] = useState<string>('0');
  const [simTds, setSimTds] = useState<string>('6500');
  const [simLwf, setSimLwf] = useState<string>('0');
  const [simStatus, setSimStatus] = useState<string>('Processed');
  const [isSaving, setIsSaving] = useState(false);

  const fetchData = useCallback(async () => {
    if (!token) return;
    if (!getCachedJson<PayrollRecordItem[]>('payroll_my', cacheScope)) {
      setIsLoading(true);
    }
    setError(null);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const reqs: Promise<Response>[] = [fetch(`${API_BASE_URL}/api/payroll/my`, { headers })];
      if (canManagePayroll) {
        reqs.push(fetch(`${API_BASE_URL}/api/payroll`, { headers }));
        reqs.push(fetch(`${API_BASE_URL}/api/payroll/employees`, { headers }));
        reqs.push(fetch(`${API_BASE_URL}/api/payroll/batches`, { headers }));
      }
      const resps = await Promise.all(reqs);
      if (!resps[0].ok) {
        throw new Error(`Failed to fetch payslips (${resps[0].status})`);
      }
      const mine: PayrollRecordItem[] = await resps[0].json();
      setMyPayslips(mine);
      setCachedJson('payroll_my', mine, cacheScope);

      if (canManagePayroll && resps[1]?.ok && resps[2]?.ok) {
        const allRecs: PayrollRecordItem[] = await resps[1].json();
        const empList: PayrollEmployeeProfile[] = await resps[2].json();
        const batchList: PayrollBatchRunItem[] = resps[3]?.ok ? await resps[3].json() : [];
        setOrgPayslips(allRecs);
        setEmployees(empList);
        setBatches(batchList);
        setCachedJson('payroll_org', allRecs, cacheScope);
        setCachedJson('payroll_employees', empList, cacheScope);
        setCachedJson('payroll_batches', batchList, cacheScope);

        setSelectedUserId((prev) => {
          if (prev !== null && empList.some((e) => e.user_id === prev)) return prev;
          const hitesh = empList.find((e) => e.email.toLowerCase().includes('hitesh'));
          if (hitesh) return hitesh.user_id;
          return user?.id || empList[0]?.user_id || null;
        });

        setSelectedMonth((prev) => {
          if (prev) return prev;
          return allRecs[0]?.pay_month || mine[0]?.pay_month || '2026-12';
        });
      } else {
        setSelectedUserId(user?.id || null);
        setSelectedMonth((prev) => prev || mine[0]?.pay_month || '2026-12');
      }
    } catch (err: any) {
      if (!getCachedJson<PayrollRecordItem[]>('payroll_my', cacheScope)) {
        setError(err.message || 'Unable to load payroll records.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [token, canManagePayroll, user?.id, cacheScope]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const scopedPayslips = useMemo(() => {
    const base = canManagePayroll && orgPayslips.length > 0 ? orgPayslips : myPayslips;
    const q = globalSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (p) =>
        p.employee_name.toLowerCase().includes(q) ||
        p.employee_code.toLowerCase().includes(q) ||
        p.pay_month.toLowerCase().includes(q) ||
        p.department.toLowerCase().includes(q) ||
        p.designation.toLowerCase().includes(q)
    );
  }, [canManagePayroll, orgPayslips, myPayslips, globalSearch]);

  const payMonths = useMemo(() => {
    const s = new Set<string>();
    scopedPayslips.forEach((p) => s.add(p.pay_month));
    if (s.size === 0) s.add('2026-12');
    return Array.from(s).sort().reverse();
  }, [scopedPayslips]);

  const monthBatchPayslips = useMemo(() => {
    return scopedPayslips.filter((p) => !selectedMonth || p.pay_month === selectedMonth);
  }, [scopedPayslips, selectedMonth]);

  const activeBatch = useMemo(() => {
    return batches.find((b) => b.pay_month === selectedMonth) || null;
  }, [batches, selectedMonth]);

  const activePayslip = useMemo(() => {
    const byUser =
      canManagePayroll && selectedUserId
        ? scopedPayslips.filter((p) => p.user_id === selectedUserId)
        : scopedPayslips;
    if (byUser.length === 0) return scopedPayslips[0] || null;
    const exact = byUser.find((p) => p.pay_month === selectedMonth);
    return exact || byUser[0];
  }, [scopedPayslips, canManagePayroll, selectedUserId, selectedMonth]);

  useEffect(() => {
    if (activePayslip) {
      setTaxRegimeChoice(activePayslip.tax_regime === 'old' ? 'old' : 'new');
      setSec80c(String(activePayslip.sec_80c || 150000));
      setSec80d(String(activePayslip.sec_80d || 25000));
      setHraExemption(String(activePayslip.hra_exemption || 120000));
      setTaxSimResult(activePayslip.tax_comparison || null);
    }
  }, [activePayslip?.id]);

  useEffect(() => {
    registerExport(() => {
      const list = canManagePayroll ? monthBatchPayslips : myPayslips;
      return {
        filename: `smartcorp_indian_payroll_${selectedMonth || 'all'}.csv`,
        rows: list.map((p) => ({
          Employee_ID: p.employee_code,
          Name: p.employee_name,
          Designation: p.designation,
          Department: p.department,
          Pay_Period: p.pay_month,
          Location: p.work_location,
          Annual_CTC_INR: p.annual_ctc,
          Basic_INR: p.basic_salary,
          HRA_INR: p.hra,
          LTA_INR: p.lta,
          Special_Allowance_INR: p.special_allowance,
          Bonus_INR: p.bonus,
          Gross_Earnings_INR: p.gross_salary,
          Employee_EPF_INR: p.pf_deduction,
          Professional_Tax_INR: p.pt_deduction,
          TDS_INR: p.tax_deduction,
          ESI_Employee_INR: p.esi_employee,
          LWF_INR: p.lwf_deduction,
          Total_Deductions_INR: p.total_deductions,
          Net_Take_Home_INR: p.net_salary,
          Paid_Days: p.paid_days,
          LOP_Days: p.lop_days,
          Status: p.status,
        })),
      };
    });
    return () => registerExport(null);
  }, [registerExport, canManagePayroll, monthBatchPayslips, myPayslips, selectedMonth]);

  const downloadBlobEndpoint = async (url: string, fallbackName: string) => {
    if (!token) return;
    try {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(`Export failed (${res.status}).`);
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = fallbackName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRunBatch = async () => {
    if (!token || !selectedMonth) return;
    setIsBatchBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/payroll/batches/run`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pay_month: selectedMonth, sync_lop_from_leaves: true }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Batch run failed.');
      }
      pushToast({
        tone: 'success',
        title: `Draft Batch Generated (${formatPayPeriod(selectedMonth)})`,
        message: 'Synced approved LOP days from Leave Management & computed EPF/PT/ESI/TDS.',
      });
      await fetchData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsBatchBusy(false);
    }
  };

  const handleBatchTransition = async (action: 'approve' | 'disburse') => {
    if (!token || !activeBatch) return;
    setIsBatchBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/payroll/batches/${activeBatch.id}/${action}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `Failed to ${action} batch.`);
      }
      pushToast({
        tone: 'success',
        title: action === 'approve' ? 'Payroll Batch Approved' : 'Salary Batch Disbursed',
        message: `${formatPayPeriod(activeBatch.pay_month)} batch moved to ${action === 'approve' ? 'Approved' : 'Disbursed'}.`,
      });
      await fetchData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsBatchBusy(false);
    }
  };

  const handleTaxSimulate = async (saveDeclaration: boolean) => {
    if (!token || !activePayslip) return;
    setIsSimulatingTax(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/payroll/tax-regime/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: activePayslip.user_id,
          pay_month: activePayslip.pay_month,
          tax_regime: taxRegimeChoice,
          sec_80c: Number(sec80c) || 0,
          sec_80d: Number(sec80d) || 0,
          hra_exemption: Number(hraExemption) || 0,
          save_declaration: saveDeclaration,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Tax simulation failed.');
      setTaxSimResult(data.tax_comparison);
      if (saveDeclaration) {
        pushToast({
          tone: 'success',
          title: 'Tax Declaration Saved',
          message: `Applied ${taxRegimeChoice.toUpperCase()} Regime (${formatINR(data.monthly_tds)}/mo TDS).`,
        });
        await fetchData();
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsSimulatingTax(false);
    }
  };

  const openSimulator = () => {
    const targetEmp =
      employees.find((e) => e.user_id === (activePayslip?.user_id || selectedUserId)) || employees[0];
    if (!targetEmp) return;

    setSimEmployeeId(targetEmp.user_id);
    setSimMonth(activePayslip?.pay_month || selectedMonth || '2026-12');
    setSimLocation(activePayslip?.work_location || targetEmp.work_location || 'Bengaluru');
    setSimIsMetro(activePayslip ? activePayslip.is_metro : targetEmp.is_metro);
    setSimCtc(String(Math.round(activePayslip?.annual_ctc || targetEmp.annual_ctc || 1200000)));
    setSimBasicPct(String(activePayslip?.basic_pct || targetEmp.basic_pct || 50));
    setSimLta(String(Math.round(activePayslip?.ctc_breakup?.lta_fixed_monthly ?? targetEmp.lta_monthly ?? 2500)));
    setSimVarPct(String(activePayslip?.variable_pay_pct ?? targetEmp.variable_pay_pct ?? 0));
    setSimPfCapped(activePayslip ? activePayslip.pf_capped : targetEmp.pf_capped);
    setSimTotalDays(String(activePayslip?.total_days || 30));
    setSimLopDays(String(activePayslip?.lop_days || 0));
    setSimBonus(String(Math.round(activePayslip?.bonus || 0)));
    setSimTds(String(Math.round(activePayslip?.tax_deduction ?? targetEmp.monthly_tds ?? 6500)));
    setSimLwf(String(Math.round(activePayslip?.lwf_deduction ?? targetEmp.lwf_monthly ?? 0)));
    setSimStatus(activePayslip?.status || 'Processed');
    setSimOpen(true);
  };

  const handleSimEmployeeSwitch = (uid: number) => {
    setSimEmployeeId(uid);
    const emp = employees.find((e) => e.user_id === uid);
    const rec = orgPayslips.find((r) => r.user_id === uid && r.pay_month === simMonth);
    if (emp) {
      setSimLocation(rec?.work_location || emp.work_location);
      setSimIsMetro(rec ? rec.is_metro : emp.is_metro);
      setSimCtc(String(Math.round(rec?.annual_ctc || emp.annual_ctc)));
      setSimBasicPct(String(rec?.basic_pct || emp.basic_pct));
      setSimLta(String(Math.round(rec?.ctc_breakup?.lta_fixed_monthly ?? emp.lta_monthly)));
      setSimVarPct(String(rec?.variable_pay_pct ?? emp.variable_pay_pct));
      setSimPfCapped(rec ? rec.pf_capped : emp.pf_capped);
      setSimTotalDays(String(rec?.total_days || 30));
      setSimLopDays(String(rec?.lop_days || 0));
      setSimBonus(String(Math.round(rec?.bonus || 0)));
      setSimTds(String(Math.round(rec?.tax_deduction ?? emp.monthly_tds)));
      setSimLwf(String(Math.round(rec?.lwf_deduction ?? emp.lwf_monthly)));
      setSimStatus(rec?.status || 'Processed');
    }
  };

  const simPreview = useMemo(() => {
    return computeClientPreview({
      annualCtc: Number(simCtc) || 0,
      basicPct: Number(simBasicPct) || 50,
      isMetro: simIsMetro,
      ltaMonthly: Number(simLta) || 0,
      variablePayPct: Number(simVarPct) || 0,
      pfCapped: simPfCapped,
      totalDays: Number(simTotalDays) || 30,
      lopDays: Number(simLopDays) || 0,
      bonusMonthly: Number(simBonus) || 0,
      tdsMonthly: Number(simTds) || 0,
      lwfMonthly: Number(simLwf) || 0,
      payMonth: simMonth,
    });
  }, [simCtc, simBasicPct, simIsMetro, simLta, simVarPct, simPfCapped, simTotalDays, simLopDays, simBonus, simTds, simLwf, simMonth]);

  const handleSaveSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !simEmployeeId) return;
    setIsSaving(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/payroll/profile/${simEmployeeId}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          work_location: simLocation.trim() || 'Bengaluru',
          is_metro: simIsMetro,
          annual_ctc: Number(simCtc) || 0,
          basic_pct: Number(simBasicPct) || 50,
          lta_monthly: Number(simLta) || 0,
          variable_pay_pct: Number(simVarPct) || 0,
          pf_capped: simPfCapped,
          monthly_tds: Number(simTds) || 0,
          lwf_monthly: Number(simLwf) || 0,
          pay_month: simMonth,
          total_days: Number(simTotalDays) || 30,
          lop_days: Number(simLopDays) || 0,
          bonus: Number(simBonus) || 0,
          status: simStatus,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Failed to recalculate and update payroll.');
      }
      setSelectedUserId(simEmployeeId);
      setSelectedMonth(simMonth);
      setSimOpen(false);
      pushToast({
        tone: 'success',
        title: 'CTC & Payslip Recalculated',
        message: `Updated statutory India IT payroll for ${formatPayPeriod(simMonth)}.`,
      });
      await fetchData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsSaving(false);
    }
  };

  const bankSummaryTotals = useMemo(() => {
    return monthBatchPayslips.reduce(
      (acc, p) => {
        acc.gross += p.gross_salary;
        acc.eePf += p.pf_deduction;
        acc.erPf += p.ctc_breakup.employer_pf_monthly;
        acc.pt += p.pt_deduction;
        acc.tds += p.tax_deduction;
        acc.esi += p.esi_employee + p.esi_employer;
        acc.net += p.net_salary;
        return acc;
      },
      { gross: 0, eePf: 0, erPf: 0, pt: 0, tds: 0, esi: 0, net: 0 }
    );
  }, [monthBatchPayslips]);

  return (
    <div className="print-container flex-1 flex flex-col overflow-hidden bg-canvas">
      <div className="no-print">
        <PageHeader
          title="Payroll & Statutory CTC"
          subtitle="Indian IT batch payroll runs, LOP sync, EPF/PT/ESI/TDS engine & Old vs New tax declarations"
          icon={IndianRupee}
          badge={<Badge tone="emerald">India IT Compliance</Badge>}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {canManagePayroll && (
                <Button variant="secondary" size="sm" onClick={openSimulator}>
                  <SlidersHorizontal size={14} strokeWidth={1.75} />
                  <span>Simulate / Edit CTC & LOP</span>
                </Button>
              )}
              {activePayslip && (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      downloadBlobEndpoint(
                        `${API_BASE_URL}/api/payroll/${activePayslip.id}/pdf`,
                        `Payslip_${activePayslip.pay_month}_${activePayslip.employee_code}.pdf`
                      )
                    }
                  >
                    <Download size={14} strokeWidth={1.75} />
                    <span>PDF</span>
                  </Button>
                  <Button variant="primary" size="sm" onClick={() => window.print()}>
                    <Printer size={14} strokeWidth={1.75} />
                    <span>Download / Print PDF</span>
                  </Button>
                </>
              )}
            </div>
          }
        />
      </div>

      <div className="print-container flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        {/* Batch Run Status Bar (Admin / HR) */}
        {canManagePayroll && (
          <div className="no-print bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider text-text-muted">
                  Batch Payroll Cycle • {formatPayPeriod(selectedMonth || '2026-12')}
                </div>
                <div className="flex items-center gap-2 mt-1">
                  {(['Draft', 'Approved', 'Disbursed'] as const).map((step, idx) => {
                    const currentStatus = activeBatch?.status || 'Draft';
                    const order = { Draft: 0, Approved: 1, Disbursed: 2 }[currentStatus as 'Draft' | 'Approved' | 'Disbursed'] ?? 0;
                    const reached = idx <= order;
                    return (
                      <React.Fragment key={step}>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono border ${
                            reached
                              ? step === 'Disbursed'
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                : 'bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/30'
                              : 'bg-canvas text-text-muted border-[#E6E4DD] dark:border-zinc-800'
                          }`}
                        >
                          {reached && <CheckCircle2 size={10} />}
                          <span>{step}</span>
                        </span>
                        {idx < 2 && <span className="text-text-muted text-xs">→</span>}
                      </React.Fragment>
                    );
                  })}
                  {activeBatch && (
                    <span className="text-xs font-mono text-text-muted ml-2 tabular-nums">
                      {activeBatch.total_employees} employees • Net Payout {formatINR(activeBatch.total_net_pay)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" isLoading={isBatchBusy} onClick={handleRunBatch}>
                <Play size={12} />
                <span>Run New Batch</span>
              </Button>
              {activeBatch?.status === 'Draft' && (
                <Button variant="primary" size="sm" isLoading={isBatchBusy} onClick={() => handleBatchTransition('approve')}>
                  <CheckCircle2 size={12} />
                  <span>Approve Run</span>
                </Button>
              )}
              {activeBatch?.status === 'Approved' && (
                <Button variant="primary" size="sm" isLoading={isBatchBusy} onClick={() => handleBatchTransition('disburse')}>
                  <Send size={12} />
                  <span>Disburse Run</span>
                </Button>
              )}
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  downloadBlobEndpoint(
                    `${API_BASE_URL}/api/payroll/batches/export-neft?pay_month=${encodeURIComponent(selectedMonth)}`,
                    `Acme_NEFT_Bank_Advice_${selectedMonth}.csv`
                  )
                }
              >
                <FileSpreadsheet size={12} className="text-teal-600" />
                <span>Export Bank NEFT CSV</span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  downloadBlobEndpoint(
                    `${API_BASE_URL}/api/payroll/batches/export-ecr?pay_month=${encodeURIComponent(selectedMonth)}`,
                    `Acme_Statutory_ECR_${selectedMonth}.csv`
                  )
                }
              >
                <FileSpreadsheet size={12} className="text-amber-600" />
                <span>Export Statutory ECR Summary</span>
              </Button>
            </div>
          </div>
        )}

        {/* 4 Tabs + Employee & Pay Period Selectors */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 rounded-xl px-4 py-3">
          <div className="inline-flex flex-wrap gap-1 bg-canvas p-1 rounded-lg border border-[#E6E4DD] dark:border-zinc-800">
            <button
              type="button"
              onClick={() => setActiveTab('payslip')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'payslip'
                  ? 'bg-[#111318] dark:bg-teal-600 text-white'
                  : 'text-text-muted hover:text-text-primary'
              }`}
            >
              <FileText size={13} strokeWidth={1.75} />
              <span>Monthly Payslips (Salary Slips)</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('ctc')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'ctc'
                  ? 'bg-[#111318] dark:bg-teal-600 text-white'
                  : 'text-text-muted hover:text-text-primary'
              }`}
            >
              <Layers size={13} strokeWidth={1.75} />
              <span>Annual CTC Breakup</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('tax')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'tax'
                  ? 'bg-[#111318] dark:bg-teal-600 text-white'
                  : 'text-text-muted hover:text-text-primary'
              }`}
            >
              <Calculator size={13} strokeWidth={1.75} />
              <span>Tax Regime Declarations (Old vs New)</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('bank')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'bank'
                  ? 'bg-[#111318] dark:bg-teal-600 text-white'
                  : 'text-text-muted hover:text-text-primary'
              }`}
            >
              <Landmark size={13} strokeWidth={1.75} />
              <span>Bank NEFT & Statutory Summary</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {canManagePayroll && employees.length > 0 ? (
              <div className="flex items-center gap-1.5">
                <UserCheck size={14} className="text-teal-600 shrink-0" strokeWidth={1.75} />
                <select
                  value={selectedUserId ?? ''}
                  onChange={(e) => setSelectedUserId(Number(e.target.value))}
                  aria-label="Select Employee"
                  className="bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs font-medium text-text-primary focus:outline-none focus:border-teal-600"
                >
                  {employees.map((emp) => (
                    <option key={emp.user_id} value={emp.user_id}>
                      {emp.employee_code} • {emp.name} ({emp.designation})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              activePayslip && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-canvas border border-[#E6E4DD] dark:border-zinc-800 text-xs font-mono text-text-primary">
                  <UserCheck size={13} className="text-teal-600" />
                  <span>
                    {activePayslip.employee_code} • {activePayslip.employee_name}
                  </span>
                </div>
              )
            )}

            <div className="flex items-center gap-1.5">
              <CalendarDays size={14} className="text-text-muted shrink-0" strokeWidth={1.75} />
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                aria-label="Select Pay Period"
                className="bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs font-mono text-text-primary focus:outline-none focus:border-teal-600"
              >
                {payMonths.map((m) => (
                  <option key={m} value={m}>
                    {formatPayPeriod(m)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {isLoading ? (
          <LoadingState label="Loading statutory payroll & CTC records..." />
        ) : !activePayslip ? (
          <EmptyState
            icon={Wallet}
            title="No Payslips Found"
            description="No statutory payroll records match the current filter."
          />
        ) : activeTab === 'payslip' ? (
          <div className="max-w-5xl mx-auto space-y-5">
            {/* Admin/HR All-Employee Batch Payslips Table */}
            {canManagePayroll && monthBatchPayslips.length > 0 && (
              <Card className="no-print bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 rounded-xl overflow-hidden">
                <div className="px-5 py-3 border-b border-[#E6E4DD] dark:border-zinc-800 flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-text-primary">
                    Batch Register — {formatPayPeriod(selectedMonth)} ({monthBatchPayslips.length} Employees)
                  </span>
                  <span className="text-[11px] font-mono text-text-muted">
                    Click any row to inspect & print salary slip
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E6E4DD] dark:border-zinc-800 bg-subtle/60 text-[10px] font-mono uppercase text-text-muted">
                        <th className="py-2.5 px-4">Employee</th>
                        <th className="py-2.5 px-4">Annual CTC</th>
                        <th className="py-2.5 px-4">Paid / LOP</th>
                        <th className="py-2.5 px-4 text-right">Gross (A)</th>
                        <th className="py-2.5 px-4 text-right">Deductions (B)</th>
                        <th className="py-2.5 px-4 text-right">Net Pay</th>
                        <th className="py-2.5 px-4">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6E4DD] dark:divide-zinc-800">
                      {monthBatchPayslips.map((rec) => {
                        const isSel = rec.id === activePayslip.id;
                        return (
                          <tr
                            key={rec.id}
                            onClick={() => setSelectedUserId(rec.user_id)}
                            className={`cursor-pointer transition-colors ${
                              isSel ? 'bg-teal-500/[0.06]' : 'hover:bg-subtle/40'
                            }`}
                          >
                            <td className="py-2.5 px-4">
                              <div className="font-medium text-text-primary">
                                {rec.employee_code} • {rec.employee_name}
                              </div>
                              <div className="text-[10px] font-mono text-text-muted">
                                {rec.designation} • {rec.department}
                              </div>
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums">{formatINR(rec.annual_ctc)}</td>
                            <td className="py-2.5 px-4 font-mono tabular-nums">
                              {rec.paid_days}/{rec.total_days}d {rec.lop_days > 0 && <span className="text-rose-600">({rec.lop_days} LOP)</span>}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums">{formatINR(rec.gross_salary)}</td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-600">-{formatINR(rec.total_deductions)}</td>
                            <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                              {formatINR(rec.net_salary)}
                            </td>
                            <td className="py-2.5 px-4">
                              <Badge tone={rec.status === 'Paid' ? 'emerald' : rec.status === 'Processed' ? 'teal' : 'amber'}>
                                {rec.status}
                              </Badge>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}

            {/* Official Printable Monthly Salary Slip */}
            <Card className="print-sheet bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 rounded-xl overflow-hidden">
              <div className="p-5 sm:p-6 border-b border-[#E6E4DD] dark:border-zinc-800 flex flex-col md:flex-row md:items-start justify-between gap-4 bg-subtle/40 dark:bg-white/[0.02]">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="inline-flex items-center px-2 py-1 rounded-lg dark:bg-white/95 print:p-0 print:bg-transparent">
                      <SmartCorpLogo variant="light" size={28} />
                    </div>
                    <div className="border-l border-[#E6E4DD] dark:border-zinc-700 pl-3">
                      <h2 className="text-base font-semibold tracking-tight text-text-primary">
                        {activePayslip.company_statutory.company_name}
                      </h2>
                      <p className="text-xs text-text-muted">
                        {activePayslip.company_statutory.company_address}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-[11px] font-mono text-text-muted tabular-nums">
                    <span>PAN: <strong className="text-text-primary">{activePayslip.company_statutory.company_pan}</strong></span>
                    <span>TAN: <strong className="text-text-primary">{activePayslip.company_statutory.company_tan}</strong></span>
                    <span>PF Code: <strong className="text-text-primary">{activePayslip.company_statutory.pf_code}</strong></span>
                    <span>ESIC: <strong className="text-text-primary">{activePayslip.company_statutory.esic_code}</strong></span>
                  </div>
                </div>

                <div className="md:text-right space-y-1 shrink-0">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-text-muted">
                    Payslip / Salary Slip
                  </div>
                  <div className="text-lg font-semibold text-text-primary">
                    {formatPayPeriod(activePayslip.pay_month)}
                  </div>
                  <div className="flex md:justify-end items-center gap-2">
                    <Badge tone={activePayslip.status === 'Paid' ? 'emerald' : 'teal'}>
                      {activePayslip.status}
                    </Badge>
                    <span className="text-[11px] font-mono text-text-muted">
                      {activePayslip.payment_mode}
                    </span>
                  </div>
                </div>
              </div>

              <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-3 gap-4 border-b border-[#E6E4DD] dark:border-zinc-800 text-xs">
                <div className="p-4 rounded-xl bg-canvas border border-[#E6E4DD] dark:border-zinc-800 space-y-2">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-text-muted font-semibold flex items-center gap-1.5">
                    <Building2 size={12} className="text-teal-600" /> Employee Details
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex justify-between gap-2"><span className="text-text-muted">Employee ID</span><span className="font-mono font-semibold">{activePayslip.employee_code}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-text-muted">Name</span><span className="font-semibold">{activePayslip.employee_name}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-text-muted">Designation</span><span>{activePayslip.designation}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-text-muted">Department</span><span>{activePayslip.department}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-text-muted">Date of Joining</span><span className="font-mono">{activePayslip.date_of_joining || '2024-02-05'}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-text-muted">Work Location</span><span>{activePayslip.work_location} ({activePayslip.is_metro ? 'Metro' : 'Non-Metro'})</span></div>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-canvas border border-[#E6E4DD] dark:border-zinc-800 space-y-2">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-text-muted font-semibold flex items-center gap-1.5">
                    <ShieldCheck size={12} className="text-emerald-600" /> Statutory IDs & Bank
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex justify-between gap-2"><span className="text-text-muted">PAN Number</span><span className="font-mono font-semibold">{activePayslip.pan_number || '—'}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-text-muted">UAN (12-digit)</span><span className="font-mono">{activePayslip.uan_number || '—'}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-text-muted">ESIC IP Number</span><span className="font-mono">{activePayslip.esi_applicable ? activePayslip.esic_number : 'N/A (Gross > ₹21k)'}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-text-muted">Bank Name</span><span>{activePayslip.bank_name || 'HDFC Bank'}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-text-muted">Account No.</span><span className="font-mono">{activePayslip.bank_account_masked || '—'}</span></div>
                    <div className="flex justify-between gap-2"><span className="text-text-muted">IFSC Code</span><span className="font-mono">{activePayslip.ifsc_code || '—'}</span></div>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-canvas border border-[#E6E4DD] dark:border-zinc-800 space-y-2 flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-text-muted font-semibold flex items-center gap-1.5">
                      <CalendarDays size={12} className="text-sky-600" /> Attendance Summary
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex justify-between gap-2"><span className="text-text-muted">Pay Period</span><span className="font-mono font-semibold">{formatPayPeriod(activePayslip.pay_month)}</span></div>
                      <div className="flex justify-between gap-2"><span className="text-text-muted">Total Calendar Days</span><span className="font-mono tabular-nums">{activePayslip.total_days}</span></div>
                      <div className="flex justify-between gap-2"><span className="text-text-muted">Effective Paid Days</span><span className="font-mono tabular-nums font-semibold text-emerald-600">{activePayslip.paid_days}</span></div>
                      <div className="flex justify-between gap-2"><span className="text-text-muted">Loss of Pay (LOP) Days</span><span className={`font-mono tabular-nums font-semibold ${activePayslip.lop_days > 0 ? 'text-rose-600' : ''}`}>{activePayslip.lop_days}</span></div>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-[#E6E4DD] dark:border-zinc-800 flex items-center justify-between text-[11px]">
                    <span className="text-text-muted">Annual CTC</span>
                    <span className="font-mono font-semibold tabular-nums">{formatINR(activePayslip.annual_ctc)}</span>
                  </div>
                </div>
              </div>

              <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="rounded-xl border border-[#E6E4DD] dark:border-zinc-800 overflow-hidden flex flex-col justify-between bg-canvas">
                  <div>
                    <div className="px-4 py-2.5 bg-subtle/70 dark:bg-white/[0.03] border-b border-[#E6E4DD] dark:border-zinc-800 flex items-center justify-between">
                      <span className="text-[11px] font-mono uppercase tracking-wider font-semibold">Earnings (Monthly)</span>
                      <span className="text-[10px] font-mono text-text-muted">
                        {activePayslip.lop_days > 0 ? `Prorated (${activePayslip.paid_days}/${activePayslip.total_days}d)` : 'Full Month'}
                      </span>
                    </div>
                    <div className="divide-y divide-[#E6E4DD] dark:divide-zinc-800 text-xs">
                      <div className="px-4 py-2.5 flex items-center justify-between">
                        <div>
                          <div className="font-medium">Basic Salary</div>
                          <div className="text-[10px] font-mono text-text-muted">{activePayslip.basic_pct}% of Fixed Gross</div>
                        </div>
                        <span className="font-mono font-semibold tabular-nums">{formatINR(activePayslip.basic_salary)}</span>
                      </div>
                      <div className="px-4 py-2.5 flex items-center justify-between">
                        <div>
                          <div className="font-medium">House Rent Allowance (HRA)</div>
                          <div className="text-[10px] font-mono text-text-muted">{activePayslip.hra_pct}% of Basic ({activePayslip.is_metro ? 'Metro' : 'Non-Metro'})</div>
                        </div>
                        <span className="font-mono font-semibold tabular-nums">{formatINR(activePayslip.hra)}</span>
                      </div>
                      <div className="px-4 py-2.5 flex items-center justify-between">
                        <div>
                          <div className="font-medium">Leave Travel Allowance (LTA)</div>
                          <div className="text-[10px] font-mono text-text-muted">Tax-exempt travel component</div>
                        </div>
                        <span className="font-mono font-semibold tabular-nums">{formatINR(activePayslip.lta)}</span>
                      </div>
                      <div className="px-4 py-2.5 flex items-center justify-between">
                        <div>
                          <div className="font-medium">Special / FBP Allowance</div>
                          <div className="text-[10px] font-mono text-text-muted">Fixed balancing allowance</div>
                        </div>
                        <span className="font-mono font-semibold tabular-nums">{formatINR(activePayslip.special_allowance)}</span>
                      </div>
                      <div className="px-4 py-2.5 flex items-center justify-between">
                        <div>
                          <div className="font-medium">Bonus / Overtime</div>
                          <div className="text-[10px] font-mono text-text-muted">Variable / ad-hoc payout</div>
                        </div>
                        <span className="font-mono font-semibold tabular-nums">{formatINR(activePayslip.bonus)}</span>
                      </div>
                    </div>
                  </div>
                  <div className="px-4 py-3 bg-emerald-500/[0.06] border-t border-[#E6E4DD] dark:border-zinc-800 flex items-center justify-between text-xs font-semibold">
                    <span>Gross Earnings (A)</span>
                    <span className="font-mono text-sm tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatINR(activePayslip.gross_salary)}
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-[#E6E4DD] dark:border-zinc-800 overflow-hidden flex flex-col justify-between bg-canvas">
                  <div>
                    <div className="px-4 py-2.5 bg-subtle/70 dark:bg-white/[0.03] border-b border-[#E6E4DD] dark:border-zinc-800 flex items-center justify-between">
                      <span className="text-[11px] font-mono uppercase tracking-wider font-semibold">Deductions (Monthly)</span>
                      <span className="text-[10px] font-mono text-text-muted">Statutory & Tax</span>
                    </div>
                    <div className="divide-y divide-[#E6E4DD] dark:divide-zinc-800 text-xs">
                      <div className="px-4 py-2.5 flex items-center justify-between">
                        <div>
                          <div className="font-medium">Employee EPF</div>
                          <div className="text-[10px] font-mono text-text-muted">
                            {activePayslip.pf_capped ? '12% of Basic (₹1,800 statutory cap)' : '12% of Basic'}
                          </div>
                        </div>
                        <span className="font-mono font-semibold tabular-nums">{formatINR(activePayslip.pf_deduction)}</span>
                      </div>
                      <div className="px-4 py-2.5 flex items-center justify-between">
                        <div>
                          <div className="font-medium">Professional Tax (PT)</div>
                          <div className="text-[10px] font-mono text-text-muted">
                            Karnataka slab (₹0 if &lt; ₹25k; ₹200 / ₹300 Feb)
                          </div>
                        </div>
                        <span className="font-mono font-semibold tabular-nums">{formatINR(activePayslip.pt_deduction)}</span>
                      </div>
                      <div className="px-4 py-2.5 flex items-center justify-between">
                        <div>
                          <div className="font-medium">Income Tax / TDS</div>
                          <div className="text-[10px] font-mono text-text-muted">
                            {(activePayslip.tax_regime || 'new').toUpperCase()} Regime withholding
                          </div>
                        </div>
                        <span className="font-mono font-semibold tabular-nums">{formatINR(activePayslip.tax_deduction)}</span>
                      </div>
                      <div className="px-4 py-2.5 flex items-center justify-between">
                        <div>
                          <div className="font-medium">Labour Welfare Fund (LWF)</div>
                          <div className="text-[10px] font-mono text-text-muted">State statutory contribution</div>
                        </div>
                        <span className="font-mono font-semibold tabular-nums">{formatINR(activePayslip.lwf_deduction)}</span>
                      </div>
                      <div className="px-4 py-2.5 flex items-center justify-between">
                        <div>
                          <div className="font-medium">Employee State Insurance (ESI)</div>
                          <div className="text-[10px] font-mono text-text-muted">
                            {activePayslip.esi_applicable ? '0.75% of Gross (Gross ≤ ₹21,000)' : 'Not Applicable (Gross > ₹21,000)'}
                          </div>
                        </div>
                        <span className="font-mono font-semibold tabular-nums">
                          {activePayslip.esi_applicable ? formatINR(activePayslip.esi_employee) : '₹0'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="px-4 py-3 bg-rose-500/[0.06] border-t border-[#E6E4DD] dark:border-zinc-800 flex items-center justify-between text-xs font-semibold">
                    <span>Total Deductions (B)</span>
                    <span className="font-mono text-sm tabular-nums text-rose-600 dark:text-rose-400">
                      {formatINR(activePayslip.total_deductions)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="mx-5 sm:mx-6 mb-5 sm:mb-6 p-4 sm:p-5 rounded-xl bg-[#111318] dark:bg-white/[0.04] text-white border border-[#111318] dark:border-zinc-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-teal-400">
                    Net Take-Home Pay (A − B)
                  </div>
                  <div className="text-xs text-zinc-300">{activePayslip.net_pay_words}</div>
                  <div className="text-[11px] font-mono text-zinc-400">
                    Transferred via {activePayslip.payment_mode} • {activePayslip.bank_account_masked}
                  </div>
                </div>
                <div className="text-3xl font-bold font-mono tabular-nums text-emerald-400 shrink-0">
                  {formatINR(activePayslip.net_salary)}
                </div>
              </div>
            </Card>
          </div>
        ) : activeTab === 'ctc' ? (
          /* TAB 2 — ANNUAL CTC BREAKUP */
          <div className="max-w-5xl mx-auto space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Card className="p-4 bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 space-y-1">
                <div className="text-[11px] font-mono uppercase text-text-muted">Total Annual CTC</div>
                <div className="text-2xl font-bold font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.annual_ctc)}</div>
                <div className="text-[11px] text-text-muted">Part A + Part B + Part C</div>
              </Card>
              <Card className="p-4 bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 space-y-1">
                <div className="text-[11px] font-mono uppercase text-text-muted">Part A • Fixed Gross</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-teal-600 dark:text-teal-400">
                  {formatINR(activePayslip.ctc_breakup.part_a_annual)}
                </div>
                <div className="text-[11px] font-mono text-text-muted">{formatINR(activePayslip.ctc_breakup.part_a_monthly)} / mo</div>
              </Card>
              <Card className="p-4 bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 space-y-1">
                <div className="text-[11px] font-mono uppercase text-text-muted">Part B • Retirals & Insurance</div>
                <div className="text-2xl font-bold font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.part_b_annual)}</div>
                <div className="text-[11px] font-mono text-text-muted">{formatINR(activePayslip.ctc_breakup.part_b_monthly)} / mo</div>
              </Card>
              <Card className="p-4 bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 space-y-1">
                <div className="text-[11px] font-mono uppercase text-text-muted">Part C • Variable Pay</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                  {formatINR(activePayslip.ctc_breakup.part_c_annual)}
                </div>
                <div className="text-[11px] font-mono text-text-muted">{activePayslip.ctc_breakup.variable_pay_pct}% of Total CTC</div>
              </Card>
            </div>

            <Card className="print-sheet bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 rounded-xl overflow-hidden">
              <div className="p-5 sm:p-6 border-b border-[#E6E4DD] dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="inline-flex items-center px-2 py-1 rounded-lg dark:bg-white/95 print:p-0 print:bg-transparent">
                    <SmartCorpLogo variant="light" size={26} />
                  </div>
                  <div className="border-l border-[#E6E4DD] dark:border-zinc-700 pl-3">
                    <h2 className="text-base font-semibold text-text-primary">
                      Annual CTC Compensation Structure — {activePayslip.employee_name} ({activePayslip.employee_code})
                    </h2>
                    <p className="text-xs text-text-muted mt-0.5">
                      {activePayslip.designation} • {activePayslip.department} • {activePayslip.work_location} (
                      {activePayslip.is_metro ? '50% Metro HRA' : '40% Non-Metro HRA'})
                    </p>
                  </div>
                </div>
                <Badge tone="teal">
                  {activePayslip.pf_capped ? 'EPF Capped ₹1,800/mo' : 'EPF 12% Full Basic'}
                </Badge>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E6E4DD] dark:border-zinc-800 bg-subtle/60 dark:bg-white/[0.03] text-[10px] font-mono uppercase text-text-muted">
                      <th className="py-3 px-5">Compensation Component</th>
                      <th className="py-3 px-5">Statutory Formula / Basis</th>
                      <th className="py-3 px-5 text-right">Monthly (₹)</th>
                      <th className="py-3 px-5 text-right">Annual (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6E4DD] dark:divide-zinc-800">
                    <tr className="bg-subtle/30 dark:bg-white/[0.02]">
                      <td colSpan={4} className="py-2 px-5 text-[10px] font-mono font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                        Part A — Fixed Gross Compensation
                      </td>
                    </tr>
                    <tr><td className="py-2.5 px-5 font-medium">Basic Salary</td><td className="py-2.5 px-5 font-mono text-text-muted">{activePayslip.basic_pct}% of Fixed Gross</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.basic_fixed_monthly)}</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.basic_fixed_annual)}</td></tr>
                    <tr><td className="py-2.5 px-5 font-medium">House Rent Allowance (HRA)</td><td className="py-2.5 px-5 font-mono text-text-muted">{activePayslip.hra_pct}% of Basic ({activePayslip.is_metro ? 'Metro' : 'Non-Metro'})</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.hra_fixed_monthly)}</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.hra_fixed_annual)}</td></tr>
                    <tr><td className="py-2.5 px-5 font-medium">Leave Travel Allowance (LTA)</td><td className="py-2.5 px-5 font-mono text-text-muted">Exempt under Sec 10(5)</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.lta_fixed_monthly)}</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.lta_fixed_annual)}</td></tr>
                    <tr><td className="py-2.5 px-5 font-medium">Special / FBP Allowance</td><td className="py-2.5 px-5 font-mono text-text-muted">Fixed Gross balancing figure</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.special_fixed_monthly)}</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.special_fixed_annual)}</td></tr>
                    <tr className="bg-emerald-500/[0.04] font-semibold"><td className="py-2.5 px-5">Subtotal Part A (Fixed Gross)</td><td className="py-2.5 px-5 font-mono text-text-muted">100% Fixed Monthly Cash</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.part_a_monthly)}</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.part_a_annual)}</td></tr>

                    <tr className="bg-subtle/30 dark:bg-white/[0.02]">
                      <td colSpan={4} className="py-2 px-5 text-[10px] font-mono font-semibold uppercase tracking-wider text-sky-700 dark:text-sky-400">
                        Part B — Employer Retirals & Insurance Benefits
                      </td>
                    </tr>
                    <tr><td className="py-2.5 px-5 font-medium">Employer EPF Contribution</td><td className="py-2.5 px-5 font-mono text-text-muted">{activePayslip.pf_capped ? 'Capped at ₹1,800/mo' : '12% of Basic Salary'}</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.employer_pf_monthly)}</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.employer_pf_annual)}</td></tr>
                    <tr><td className="py-2.5 px-5 font-medium">Gratuity Provision</td><td className="py-2.5 px-5 font-mono text-text-muted">4.81% of Basic (15/26 × Basic)</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.gratuity_monthly)}</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.gratuity_annual)}</td></tr>
                    <tr><td className="py-2.5 px-5 font-medium">Group Medical & Term Insurance</td><td className="py-2.5 px-5 font-mono text-text-muted">Employer-funded GMC + GTL cover</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.insurance_monthly)}</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.insurance_annual)}</td></tr>
                    <tr className="bg-sky-500/[0.04] font-semibold"><td className="py-2.5 px-5">Subtotal Part B (Retirals & Benefits)</td><td className="py-2.5 px-5 font-mono text-text-muted">Statutory & Insurance</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.part_b_monthly)}</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.part_b_annual)}</td></tr>

                    <tr className="bg-subtle/30 dark:bg-white/[0.02]">
                      <td colSpan={4} className="py-2 px-5 text-[10px] font-mono font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                        Part C — Variable Pay / Performance Bonus
                      </td>
                    </tr>
                    <tr><td className="py-2.5 px-5 font-medium">Performance Linked Variable Pay</td><td className="py-2.5 px-5 font-mono text-text-muted">{activePayslip.ctc_breakup.variable_pay_pct}% of Total CTC</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.part_c_monthly)}</td><td className="py-2.5 px-5 text-right font-mono tabular-nums">{formatINR(activePayslip.ctc_breakup.part_c_annual)}</td></tr>

                    <tr className="bg-[#111318] dark:bg-white/[0.06] text-white font-bold">
                      <td className="py-3.5 px-5 text-sm">Total Cost to Company (Part A + B + C)</td>
                      <td className="py-3.5 px-5 font-mono text-[11px] text-zinc-300">Annualized Offer CTC</td>
                      <td className="py-3.5 px-5 text-right font-mono text-sm tabular-nums text-zinc-200">{formatINR(activePayslip.ctc_breakup.annual_ctc / 12)}</td>
                      <td className="py-3.5 px-5 text-right font-mono text-base tabular-nums text-emerald-400">{formatINR(activePayslip.ctc_breakup.annual_ctc)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        ) : activeTab === 'tax' ? (
          /* TAB 3 — TAX REGIME DECLARATIONS (OLD VS NEW) */
          <div className="max-w-5xl mx-auto space-y-5">
            <Card className="p-6 bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 rounded-xl space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6E4DD] dark:border-zinc-800 pb-4">
                <div>
                  <h2 className="text-base font-semibold text-text-primary">
                    Income Tax Regime Simulator & Investment Declaration — {activePayslip.employee_name}
                  </h2>
                  <p className="text-xs text-text-muted mt-0.5">
                    Compare FY 2025-26 New Regime (₹75k Std. Ded.) vs Old Regime with Section 80C, 80D & HRA exemptions.
                  </p>
                </div>
                {taxSimResult && (
                  <Badge tone="emerald">
                    Recommended: {taxSimResult.recommended_regime.toUpperCase()} Regime (Saves {formatINR(taxSimResult.annual_savings)}/yr)
                  </Badge>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
                <div>
                  <label className="block font-medium mb-1">Active Regime Selection</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['new', 'old'] as const).map((rg) => (
                      <button
                        key={rg}
                        type="button"
                        onClick={() => setTaxRegimeChoice(rg)}
                        className={`py-2 px-3 rounded-lg border font-mono text-xs uppercase cursor-pointer ${
                          taxRegimeChoice === rg
                            ? 'bg-teal-600 text-white border-teal-600'
                            : 'bg-canvas text-text-muted border-[#E6E4DD] dark:border-zinc-800'
                        }`}
                      >
                        {rg} Regime
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block font-medium mb-1">Section 80C (PPF/ELSS/LIC, ₹)</label>
                  <input
                    type="number"
                    min="0"
                    max="150000"
                    value={sec80c}
                    onChange={(e) => setSec80c(e.target.value)}
                    className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Section 80D (Medical Ins., ₹)</label>
                  <input
                    type="number"
                    min="0"
                    max="100000"
                    value={sec80d}
                    onChange={(e) => setSec80d(e.target.value)}
                    className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Annual HRA Exemption (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={hraExemption}
                    onChange={(e) => setHraExemption(e.target.value)}
                    className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-3 py-2 font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <Button variant="secondary" size="sm" isLoading={isSimulatingTax} onClick={() => handleTaxSimulate(false)}>
                  <Calculator size={13} />
                  <span>Simulate Old vs New TDS</span>
                </Button>
                <Button variant="primary" size="sm" isLoading={isSimulatingTax} onClick={() => handleTaxSimulate(true)}>
                  <CheckCircle2 size={13} />
                  <span>Save Regime Declaration & Update Monthly TDS</span>
                </Button>
              </div>

              {taxSimResult && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 text-xs">
                  <div className={`p-5 rounded-xl border space-y-2.5 ${taxRegimeChoice === 'new' ? 'border-teal-600 bg-teal-500/[0.04]' : 'border-[#E6E4DD] dark:border-zinc-800 bg-canvas'}`}>
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm">New Tax Regime (FY 2025-26)</span>
                      {taxSimResult.recommended_regime === 'new' && <Badge tone="emerald">Lowest Tax</Badge>}
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex justify-between"><span className="text-text-muted">Annual Gross Income</span><span className="font-mono tabular-nums">{formatINR(taxSimResult.annual_gross)}</span></div>
                      <div className="flex justify-between"><span className="text-text-muted">Standard Deduction</span><span className="font-mono tabular-nums">-{formatINR(taxSimResult.new_regime.standard_deduction)}</span></div>
                      <div className="flex justify-between"><span className="text-text-muted">Taxable Income</span><span className="font-mono font-semibold tabular-nums">{formatINR(taxSimResult.new_regime.taxable_income)}</span></div>
                      <div className="flex justify-between pt-2 border-t border-[#E6E4DD] dark:border-zinc-800"><span className="font-semibold">Annual Tax + 4% Cess</span><span className="font-mono font-bold tabular-nums">{formatINR(taxSimResult.new_regime.annual_tax)}</span></div>
                      <div className="flex justify-between"><span className="font-semibold text-teal-600">Monthly TDS Outgo</span><span className="font-mono font-bold text-teal-600 tabular-nums">{formatINR(taxSimResult.new_regime.monthly_tds)} / mo</span></div>
                    </div>
                  </div>

                  <div className={`p-5 rounded-xl border space-y-2.5 ${taxRegimeChoice === 'old' ? 'border-teal-600 bg-teal-500/[0.04]' : 'border-[#E6E4DD] dark:border-zinc-800 bg-canvas'}`}>
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm">Old Tax Regime (With Deductions)</span>
                      {taxSimResult.recommended_regime === 'old' && <Badge tone="emerald">Lowest Tax</Badge>}
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex justify-between"><span className="text-text-muted">Annual Gross Income</span><span className="font-mono tabular-nums">{formatINR(taxSimResult.annual_gross)}</span></div>
                      <div className="flex justify-between"><span className="text-text-muted">Std Ded + PT + 80C + 80D + HRA</span><span className="font-mono tabular-nums">-{formatINR(taxSimResult.old_regime.total_deductions)}</span></div>
                      <div className="flex justify-between"><span className="text-text-muted">Taxable Income</span><span className="font-mono font-semibold tabular-nums">{formatINR(taxSimResult.old_regime.taxable_income)}</span></div>
                      <div className="flex justify-between pt-2 border-t border-[#E6E4DD] dark:border-zinc-800"><span className="font-semibold">Annual Tax + 4% Cess</span><span className="font-mono font-bold tabular-nums">{formatINR(taxSimResult.old_regime.annual_tax)}</span></div>
                      <div className="flex justify-between"><span className="font-semibold text-teal-600">Monthly TDS Outgo</span><span className="font-mono font-bold text-teal-600 tabular-nums">{formatINR(taxSimResult.old_regime.monthly_tds)} / mo</span></div>
                    </div>
                  </div>
                </div>
              )}
            </Card>
          </div>
        ) : (
          /* TAB 4 — BANK NEFT & STATUTORY SUMMARY */
          <div className="max-w-5xl mx-auto space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Card className="p-4 bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 space-y-1">
                <div className="text-[11px] font-mono uppercase text-text-muted">Total Bank NEFT Payout</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatINR(bankSummaryTotals.net)}
                </div>
                <div className="text-[11px] font-mono text-text-muted">{monthBatchPayslips.length} employee transfers</div>
              </Card>
              <Card className="p-4 bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 space-y-1">
                <div className="text-[11px] font-mono uppercase text-text-muted">EPF Remittance (EE + ER)</div>
                <div className="text-2xl font-bold font-mono tabular-nums">{formatINR(bankSummaryTotals.eePf + bankSummaryTotals.erPf)}</div>
                <div className="text-[11px] font-mono text-text-muted">EE {formatINR(bankSummaryTotals.eePf)} + ER {formatINR(bankSummaryTotals.erPf)}</div>
              </Card>
              <Card className="p-4 bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 space-y-1">
                <div className="text-[11px] font-mono uppercase text-text-muted">Income Tax (TDS Ch. 24Q)</div>
                <div className="text-2xl font-bold font-mono tabular-nums">{formatINR(bankSummaryTotals.tds)}</div>
                <div className="text-[11px] font-mono text-text-muted">TAN: {activePayslip.company_statutory.company_tan}</div>
              </Card>
              <Card className="p-4 bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 space-y-1">
                <div className="text-[11px] font-mono uppercase text-text-muted">Karnataka PT + ESI</div>
                <div className="text-2xl font-bold font-mono tabular-nums">{formatINR(bankSummaryTotals.pt + bankSummaryTotals.esi)}</div>
                <div className="text-[11px] font-mono text-text-muted">PT {formatINR(bankSummaryTotals.pt)} • ESI {formatINR(bankSummaryTotals.esi)}</div>
              </Card>
            </div>

            <Card className="bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 rounded-xl overflow-hidden">
              <div className="p-4 sm:p-5 border-b border-[#E6E4DD] dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-text-primary">
                    NEFT / IMPS Bank Advice & Statutory Challan Register — {formatPayPeriod(selectedMonth)}
                  </h2>
                  <p className="text-xs text-text-muted">
                    PF Est: {activePayslip.company_statutory.pf_code} • ESIC: {activePayslip.company_statutory.esic_code}
                  </p>
                </div>
                {canManagePayroll && (
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        downloadBlobEndpoint(
                          `${API_BASE_URL}/api/payroll/batches/export-neft?pay_month=${encodeURIComponent(selectedMonth)}`,
                          `Acme_NEFT_Bank_Advice_${selectedMonth}.csv`
                        )
                      }
                    >
                      <Download size={12} /> NEFT Advice CSV
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        downloadBlobEndpoint(
                          `${API_BASE_URL}/api/payroll/batches/export-ecr?pay_month=${encodeURIComponent(selectedMonth)}`,
                          `Acme_Statutory_ECR_${selectedMonth}.csv`
                        )
                      }
                    >
                      <Download size={12} /> ECR Challan CSV
                    </Button>
                  </div>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E6E4DD] dark:border-zinc-800 bg-subtle/60 text-[10px] font-mono uppercase text-text-muted">
                      <th className="py-3 px-4">Employee</th>
                      <th className="py-3 px-4">Bank & Account</th>
                      <th className="py-3 px-4">IFSC / UAN</th>
                      <th className="py-3 px-4 text-right">EPF (EE+ER)</th>
                      <th className="py-3 px-4 text-right">PT / TDS</th>
                      <th className="py-3 px-4 text-right">Net NEFT (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6E4DD] dark:divide-zinc-800">
                    {monthBatchPayslips.map((p) => (
                      <tr key={p.id} className="hover:bg-subtle/30">
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-text-primary">{p.employee_code} • {p.employee_name}</div>
                          <div className="text-[10px] font-mono text-text-muted">PAN: {p.pan_number}</div>
                        </td>
                        <td className="py-2.5 px-4">
                          <div>{p.bank_name}</div>
                          <div className="text-[10px] font-mono text-text-muted">{p.bank_account_masked}</div>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px]">
                          <div>{p.ifsc_code}</div>
                          <div className="text-[10px] text-text-muted">UAN: {p.uan_number}</div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {formatINR(p.pf_deduction + p.ctc_breakup.employer_pf_monthly)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {formatINR(p.pt_deduction)} / {formatINR(p.tax_deduction)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                          {formatINR(p.net_salary)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        )}

        <div className="no-print max-w-5xl mx-auto flex items-center gap-2 text-[11px] font-mono text-text-muted">
          <ShieldCheck size={13} className="text-teal-600 shrink-0" />
          <span>
            RBAC enforced: Admin & HR can run batches, export NEFT/ECR, and recalculate all employee CTC profiles; Managers & Employees view their own records.
          </span>
        </div>
      </div>

      {/* Admin / HR Simulate & Edit CTC / LOP Modal */}
      <Modal
        open={simOpen}
        onClose={() => setSimOpen(false)}
        title="Simulate / Edit Indian IT CTC & Monthly LOP"
        subtitle="100% deterministic statutory recalculation (EPF, HRA Metro, Karnataka PT, ESI ≤ ₹21k, Gratuity 4.81%, LOP proration)"
        icon={SlidersHorizontal}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveSimulation} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium mb-1">Employee</label>
              <select
                value={simEmployeeId}
                onChange={(e) => handleSimEmployeeSwitch(Number(e.target.value))}
                className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-2 text-xs"
              >
                {employees.map((emp) => (
                  <option key={emp.user_id} value={emp.user_id}>
                    {emp.employee_code} • {emp.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">Pay Period (YYYY-MM)</label>
              <input
                type="month"
                required
                value={simMonth}
                onChange={(e) => setSimMonth(e.target.value)}
                className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">City / Metro Rule</label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={simLocation}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSimLocation(val);
                    setSimIsMetro(METRO_CITIES.some((c) => c.toLowerCase() === val.trim().toLowerCase()));
                  }}
                  className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={() => setSimIsMetro((m) => !m)}
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-mono shrink-0 cursor-pointer ${
                    simIsMetro
                      ? 'bg-teal-600 text-white border-teal-600'
                      : 'bg-canvas text-text-muted border-[#E6E4DD] dark:border-zinc-800'
                  }`}
                >
                  {simIsMetro ? 'Metro 50%' : 'Non-Metro 40%'}
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block font-medium mb-1">Annual CTC (₹)</label>
              <input type="number" min="0" step="1000" value={simCtc} onChange={(e) => setSimCtc(e.target.value)} className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Basic % (40–50%)</label>
              <input type="number" min="35" max="60" step="1" value={simBasicPct} onChange={(e) => setSimBasicPct(e.target.value)} className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Variable Pay %</label>
              <input type="number" min="0" max="30" step="1" value={simVarPct} onChange={(e) => setSimVarPct(e.target.value)} className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Monthly LTA (₹)</label>
              <input type="number" min="0" step="100" value={simLta} onChange={(e) => setSimLta(e.target.value)} className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div>
              <label className="block font-medium mb-1">Total Days</label>
              <input type="number" min="1" max="31" value={simTotalDays} onChange={(e) => setSimTotalDays(e.target.value)} className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">LOP Days</label>
              <input type="number" min="0" max="31" value={simLopDays} onChange={(e) => setSimLopDays(e.target.value)} className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Monthly TDS (₹)</label>
              <input type="number" min="0" step="100" value={simTds} onChange={(e) => setSimTds(e.target.value)} className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">Bonus / OT (₹)</label>
              <input type="number" min="0" step="100" value={simBonus} onChange={(e) => setSimBonus(e.target.value)} className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
            <div>
              <label className="block font-medium mb-1">LWF (₹)</label>
              <input type="number" min="0" step="10" value={simLwf} onChange={(e) => setSimLwf(e.target.value)} className="w-full bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1.5 font-mono" />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={simPfCapped}
                onChange={(e) => setSimPfCapped(e.target.checked)}
                className="accent-teal-600 rounded"
              />
              <span className="text-xs text-text-primary">
                Cap EPF at ₹1,800/mo statutory limit (unchecked = 12% of full Basic)
              </span>
            </label>

            <div className="flex items-center gap-2">
              <label className="text-xs font-medium">Status:</label>
              <select
                value={simStatus}
                onChange={(e) => setSimStatus(e.target.value)}
                className="bg-canvas border border-[#E6E4DD] dark:border-zinc-800 rounded-lg px-2.5 py-1 text-xs"
              >
                <option value="Draft">Draft</option>
                <option value="Processed">Processed</option>
                <option value="Paid">Paid</option>
              </select>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-subtle/60 dark:bg-white/[0.03] border border-[#E6E4DD] dark:border-zinc-800 grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <div className="text-[10px] font-mono uppercase text-text-muted">Monthly Gross (A)</div>
              <div className="text-sm font-bold font-mono tabular-nums">{formatINR(simPreview.grossEarnings)}</div>
              <div className="text-[10px] font-mono text-text-muted">{simPreview.paidDays}/{simPreview.totalDays} Paid Days</div>
            </div>
            <div>
              <div className="text-[10px] font-mono uppercase text-text-muted">Deductions (B)</div>
              <div className="text-sm font-bold font-mono tabular-nums text-rose-600">{formatINR(simPreview.totalDeductions)}</div>
              <div className="text-[10px] font-mono text-text-muted">EPF {formatINR(simPreview.employeePf)} • PT {formatINR(simPreview.pt)}</div>
            </div>
            <div>
              <div className="text-[10px] font-mono uppercase text-text-muted">ESI Status</div>
              <div className="text-sm font-bold font-mono tabular-nums">{simPreview.esiApplicable ? formatINR(simPreview.esiEmployee) : 'N/A'}</div>
              <div className="text-[10px] font-mono text-text-muted">{simPreview.esiApplicable ? '0.75% EE / 3.25% ER' : 'Gross > ₹21,000'}</div>
            </div>
            <div>
              <div className="text-[10px] font-mono uppercase text-text-muted">Net Take-Home</div>
              <div className="text-base font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">{formatINR(simPreview.netPay)}</div>
              <div className="text-[10px] font-mono text-text-muted">Part B: {formatINR(simPreview.partBAnnual)}/yr</div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E6E4DD] dark:border-zinc-800">
            <Button variant="secondary" onClick={() => setSimOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" isLoading={isSaving}>Save & Recalculate Payslip</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
