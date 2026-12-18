import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Lock,
  Mail,
  Loader2,
  UserCheck,
  ArrowRight,
  AlertCircle,
  Eye,
  EyeOff,
  Sun,
  Moon,
  ShieldCheck,
  Building2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { SmartCorpLogo } from '../components/SmartCorpLogo';
import { startBackendWarmup, subscribeWarmup, WarmupStatus } from '../utils/apiWarmup';
import { Role } from '../types';

interface DemoAccount {
  org: string;
  name: string;
  role: Role;
  email: string;
  password: string;
  department: string;
}

const DEMO_ACCOUNTS: DemoAccount[] = [
  { org: 'Acme Corp', name: 'Anush', role: 'Admin', email: 'anush@acmecorp.com', password: 'password123', department: 'Executive' },
  { org: 'Acme Corp', name: 'Sidharth', role: 'HR', email: 'sidharth@acmecorp.com', password: 'password123', department: 'People Ops' },
  { org: 'Acme Corp', name: 'Nicholas', role: 'Manager', email: 'nicholas@acmecorp.com', password: 'password123', department: 'Product' },
  { org: 'Acme Corp', name: 'Hitesh', role: 'Employee', email: 'hitesh@acmecorp.com', password: 'password123', department: 'Engineering' },
];

const ROLE_BADGES: Record<Role, string> = {
  Admin: 'bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/30',
  Manager: 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30',
  HR: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30',
  Employee: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const LoginPage: React.FC = () => {
  const { login, isAuthenticated } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const [email, setEmail] = useState('anush@acmecorp.com');
  const [password, setPassword] = useState('password123');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [slowLoginHint, setSlowLoginHint] = useState(false);
  const [warmupStatus, setWarmupStatus] = useState<WarmupStatus>('idle');
  const [showReadyPill, setShowReadyPill] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});

  useEffect(() => {
    startBackendWarmup();
    let wasSlow = false;
    let hideTimer: number | undefined;

    const unsub = subscribeWarmup((next) => {
      setWarmupStatus(next);
      if (next === 'slow') {
        wasSlow = true;
      } else if (next === 'ready' && wasSlow) {
        setShowReadyPill(true);
        hideTimer = window.setTimeout(() => setShowReadyPill(false), 3500);
      }
    });

    return () => {
      unsub();
      if (hideTimer) window.clearTimeout(hideTimer);
    };
  }, []);

  useEffect(() => {
    if (isAuthenticated) {
      navigate('/', { replace: true });
    }
  }, [isAuthenticated, navigate]);

  const validateFields = (em: string, pw: string): boolean => {
    const errs: { email?: string; password?: string } = {};
    const cleanEmail = em.trim();
    if (!cleanEmail) {
      errs.email = 'Work email is required.';
    } else if (!EMAIL_REGEX.test(cleanEmail)) {
      errs.email = 'Please enter a valid email address (e.g., name@company.com).';
    }
    if (!pw) {
      errs.password = 'Password is required.';
    } else if (pw.length < 6) {
      errs.password = 'Password must be at least 6 characters.';
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const executeLogin = async (em: string, pw: string) => {
    if (isSubmitting) return;
    if (!validateFields(em, pw)) return;

    setIsSubmitting(true);
    setSlowLoginHint(false);
    setErrorMessage(null);

    const slowTimer = window.setTimeout(() => {
      setSlowLoginHint(true);
    }, 3000);

    try {
      await login(em, pw);
      navigate('/', { replace: true });
    } catch (err: any) {
      if (err?.status === 401 || err?.code === 'INVALID_CREDENTIALS') {
        setErrorMessage('Invalid email or password. Please verify your credentials.');
      } else if (err?.status === 403) {
        setErrorMessage(err.message || 'Your account is currently deactivated.');
      } else if (err?.code === 'TIMEOUT') {
        setErrorMessage(
          err.message ||
            'Request timed out while reaching the backend server. It may be waking up — please try again.'
        );
      } else if (err?.code === 'NETWORK') {
        setErrorMessage(
          err.message ||
            'Network or CORS error: unable to reach the authentication server. The backend may be offline or redeploying.'
        );
      } else if (err?.code === 'SERVER_ERROR') {
        setErrorMessage(
          err.message || 'Authentication server returned an error. Please try again shortly.'
        );
      } else {
        setErrorMessage(err?.message || 'Unable to connect to the authentication server.');
      }
    } finally {
      window.clearTimeout(slowTimer);
      setSlowLoginHint(false);
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeLogin(email, password);
  };

  const handleQuickSelect = async (account: DemoAccount) => {
    if (isSubmitting) return;
    setEmail(account.email);
    setPassword(account.password);
    setFieldErrors({});
    await executeLogin(account.email, account.password);
  };

  return (
    <div className="min-h-screen w-full bg-canvas text-text-primary flex flex-col lg:flex-row relative transition-colors">
      {/* Theme Switcher (Top-right) */}
      <div className="absolute top-4 right-4 z-10">
        <button
          type="button"
          onClick={toggleTheme}
          className="inline-flex items-center space-x-2 px-3 py-1.5 rounded-lg bg-surface border border-border text-xs font-medium text-text-muted hover:text-text-primary hover:bg-subtle transition-colors cursor-pointer shadow-2xs"
          title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
        >
          {theme === 'dark' ? (
            <>
              <Sun size={14} strokeWidth={1.75} className="text-amber-400" />
              <span>Light</span>
            </>
          ) : (
            <>
              <Moon size={14} strokeWidth={1.75} className="text-teal-700" />
              <span>Dark</span>
            </>
          )}
        </button>
      </div>

      {/* Left Enterprise Brand Panel (Deep Navy/Charcoal) */}
      <div className="hidden lg:flex lg:w-[44%] bg-sidebar text-slate-100 p-10 flex-col justify-center gap-10 border-r border-sidebar-border">
        <div className="flex flex-col items-center text-center mx-auto">
          <SmartCorpLogo variant="icon" size={54} />
          <h1 className="mt-3 text-3xl font-bold tracking-tight leading-none">
            <span className="text-white">SmartCorp </span>
            <span className="text-[#10B981]">AI</span>
          </h1>
          <p className="mt-1 text-sm text-zinc-400 font-medium">
            Enterprise Operations Suite
          </p>
        </div>

        <div className="space-y-6 max-w-md mx-auto">
          <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-teal-500/10 border border-teal-500/25 text-teal-300 text-xs font-medium">
            <ShieldCheck size={14} />
            <span>Multi-Tenant RBAC & Grounded AI</span>
          </div>

          <h2 className="text-3xl font-semibold tracking-tight leading-tight text-white">
            Unified workspace intelligence for modern operations.
          </h2>
          <p className="text-sm text-slate-400 leading-relaxed">
            Manage projects, tasks, approvals, leave workflows, payroll, meeting intelligence, and your grounded Company Brain inside one secure tenant boundary.
          </p>

          <div className="grid grid-cols-2 gap-3 pt-2 text-xs">
            <div className="p-3.5 rounded-xl bg-slate-900/70 border border-sidebar-border">
              <div className="font-semibold text-white">Role-Scoped Access</div>
              <div className="text-slate-400 mt-1">Admin, Manager, HR & Employee isolation</div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-900/70 border border-sidebar-border">
              <div className="font-semibold text-white">Deterministic KPIs</div>
              <div className="text-slate-400 mt-1">Live PostgreSQL metrics & Python analytics</div>
            </div>
          </div>
        </div>
      </div>

      {/* Right Sign-In Card */}
      <div className="flex-1 flex flex-col justify-center items-center p-4 sm:p-8">
        <div className="w-full max-w-[440px] space-y-5">
          {/* Mobile Brand Header */}
          <div className="lg:hidden text-center space-y-2">
            <div className="flex justify-center">
              <SmartCorpLogo variant={theme === 'dark' ? 'dark' : 'light'} size={34} />
            </div>
            <p className="text-xs text-text-muted">Enterprise Operations & Intelligence Platform</p>
          </div>

          <div className="bg-surface border border-border rounded-xl p-6 sm:p-7 space-y-5 shadow-sm">
            <div className="pb-3 border-b border-border flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-text-primary">Sign in to your workspace</h2>
                <p className="text-xs text-text-muted mt-0.5">Enter your organization credentials below</p>
              </div>
              {warmupStatus === 'slow' && (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-[11px] font-sans font-medium text-amber-700 dark:text-amber-300 shrink-0">
                  <Loader2 size={10} className="animate-spin" />
                  <span>Waking cloud workspace...</span>
                </span>
              )}
              {showReadyPill && warmupStatus === 'ready' && (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-[11px] font-sans font-medium text-emerald-700 dark:text-emerald-300 shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  <span>Workspace ready</span>
                </span>
              )}
            </div>

            {errorMessage && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 flex items-start space-x-2 text-rose-700 dark:text-rose-400 text-xs">
                <AlertCircle size={15} className="shrink-0 mt-0.5" strokeWidth={1.75} />
                <span>{errorMessage}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-text-primary">
                  Work Email <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <Mail
                    size={14}
                    strokeWidth={1.75}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none"
                  />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: undefined }));
                    }}
                    placeholder="name@company.com"
                    autoComplete="email"
                    disabled={isSubmitting}
                    className={`w-full pl-9 pr-3 py-2 bg-canvas border rounded-lg text-xs text-text-primary placeholder:text-text-muted/60 focus:outline-none focus:ring-1 transition-colors ${
                      fieldErrors.email
                        ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/30'
                        : 'border-border focus:border-teal-600 focus:ring-teal-600/30'
                    }`}
                  />
                </div>
                {fieldErrors.email && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.email}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-text-primary">
                  Password <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <Lock
                    size={14}
                    strokeWidth={1.75}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none"
                  />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: undefined }));
                    }}
                    placeholder="••••••••••••"
                    autoComplete="current-password"
                    disabled={isSubmitting}
                    className={`w-full pl-9 pr-9 py-2 bg-canvas border rounded-lg text-xs text-text-primary placeholder:text-text-muted/60 focus:outline-none focus:ring-1 transition-colors ${
                      fieldErrors.password
                        ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/30'
                        : 'border-border focus:border-teal-600 focus:ring-teal-600/30'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary p-1 cursor-pointer"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
                {fieldErrors.password && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400">{fieldErrors.password}</p>
                )}
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-2.5 px-4 rounded-lg bg-teal-600 hover:bg-teal-700 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-semibold text-white transition-colors flex items-center justify-center space-x-2 cursor-pointer shadow-xs"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 size={14} className="animate-spin" strokeWidth={1.75} />
                    <span>Authenticating...</span>
                  </>
                ) : (
                  <>
                    <span>Sign In</span>
                    <ArrowRight size={14} strokeWidth={1.75} />
                  </>
                )}
              </button>

              {isSubmitting && slowLoginHint && (
                <p className="text-[11px] font-sans text-amber-700 dark:text-amber-300 text-center">
                  Waking cloud server (~15s on first visit)...
                </p>
              )}
            </form>

            {/* Quick Demo Accounts Selector */}
            <div className="pt-4 border-t border-border space-y-3">
              <div className="flex items-center space-x-1.5 text-xs text-text-primary font-medium">
                <UserCheck size={14} className="text-teal-600" strokeWidth={1.75} />
                <span>Quick Demo Accounts</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {DEMO_ACCOUNTS.map((account) => (
                  <button
                    key={account.email}
                    type="button"
                    onClick={() => handleQuickSelect(account)}
                    disabled={isSubmitting}
                    className="group p-2.5 text-left rounded-lg bg-canvas hover:bg-subtle border border-border hover:border-teal-600/40 transition-colors cursor-pointer flex flex-col justify-between disabled:opacity-50"
                  >
                    <div className="flex items-center justify-between w-full mb-1">
                      <span className="text-xs font-semibold text-text-primary group-hover:text-teal-600 transition-colors">
                        {account.name}
                      </span>
                      <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${ROLE_BADGES[account.role]}`}>
                        {account.role}
                      </span>
                    </div>
                    <div className="text-[11px] font-sans text-text-muted truncate w-full">
                      {account.email}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-center space-x-2 text-[11px] text-text-muted">
            <Building2 size={12} />
            <span>Multi-tenant workspace isolation enforced on every API & WebSocket request.</span>
          </div>
        </div>
      </div>
    </div>
  );
};
