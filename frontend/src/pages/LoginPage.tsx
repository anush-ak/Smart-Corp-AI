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
  { org: 'Globex Labs', name: 'Marcus Vance', role: 'Admin', email: 'admin@globex.com', password: 'password123', department: 'Executive' },
  { org: 'Globex Labs', name: 'Jessica Lee', role: 'Manager', email: 'manager@globex.com', password: 'password123', department: 'R&D' },
  { org: 'Globex Labs', name: 'Sonia Patel', role: 'HR', email: 'hr@globex.com', password: 'password123', department: 'Operations' },
  { org: 'Globex Labs', name: 'Liam Johnson', role: 'Employee', email: 'employee@globex.com', password: 'password123', department: 'Platform' },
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
  const [selectedOrg, setSelectedOrg] = useState<'Acme Corp' | 'Globex Labs'>('Acme Corp');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});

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
    setErrorMessage(null);

    try {
      await login(em, pw);
      navigate('/', { replace: true });
    } catch (err: any) {
      if (err?.status === 401) {
        setErrorMessage('Invalid email or password. Please verify your credentials.');
      } else if (err?.status === 403) {
        setErrorMessage(err.message || 'Your account is currently deactivated.');
      } else {
        setErrorMessage(err?.message || 'Unable to connect to the authentication server.');
      }
    } finally {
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

  const filteredDemoAccounts = DEMO_ACCOUNTS.filter((acc) => acc.org === selectedOrg);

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
      <div className="hidden lg:flex lg:w-[44%] bg-sidebar text-slate-100 p-10 flex-col justify-between border-r border-sidebar-border">
        <div className="flex items-center space-x-3">
          <div className="w-9 h-9 rounded-lg bg-teal-600 text-white flex items-center justify-center font-semibold text-sm">
            SC
          </div>
          <div>
            <div className="font-semibold text-base tracking-tight text-white">Smart Corp AI</div>
            <div className="text-[11px] font-mono text-slate-400">Enterprise Operations Suite</div>
          </div>
        </div>

        <div className="space-y-6 max-w-md">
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

        <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 border-t border-sidebar-border pt-4">
          <span>HS256 JWT + Scoped WebSockets</span>
          <span>Smart Corp AI v2.0</span>
        </div>
      </div>

      {/* Right Sign-In Card */}
      <div className="flex-1 flex flex-col justify-center items-center p-4 sm:p-8">
        <div className="w-full max-w-[440px] space-y-5">
          {/* Mobile Brand Header */}
          <div className="lg:hidden text-center space-y-2">
            <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-teal-600 text-white font-semibold text-sm">
              SC
            </div>
            <h1 className="text-xl font-semibold tracking-tight text-text-primary">Smart Corp AI</h1>
            <p className="text-xs text-text-muted">Enterprise Operations & Intelligence Platform</p>
          </div>

          <div className="bg-surface border border-border rounded-xl p-6 sm:p-7 space-y-5 shadow-sm">
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <div>
                <h2 className="text-base font-semibold text-text-primary">Sign in to your workspace</h2>
                <p className="text-xs text-text-muted mt-0.5">Enter your organization credentials below</p>
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-subtle text-text-muted border border-border uppercase">
                TLS / JWT
              </span>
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
            </form>

            {/* Quick Demo Accounts Selector */}
            <div className="pt-4 border-t border-border space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-1.5 text-xs text-text-primary font-medium">
                  <UserCheck size={14} className="text-teal-600" strokeWidth={1.75} />
                  <span>Quick Demo Accounts</span>
                </div>
                <div className="inline-flex rounded-lg p-0.5 bg-canvas border border-border">
                  {(['Acme Corp', 'Globex Labs'] as const).map((orgName) => (
                    <button
                      key={orgName}
                      type="button"
                      onClick={() => setSelectedOrg(orgName)}
                      className={`text-[10px] font-medium px-2 py-0.5 rounded-md transition-colors cursor-pointer ${
                        selectedOrg === orgName
                          ? 'bg-surface text-text-primary border border-border shadow-2xs'
                          : 'text-text-muted hover:text-text-primary'
                      }`}
                    >
                      {orgName}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {filteredDemoAccounts.map((account) => (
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
                    <div className="text-[10px] font-mono text-text-muted truncate w-full">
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
