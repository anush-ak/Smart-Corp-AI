import React, { useEffect, useState } from 'react';
import { LucideIcon, X, AlertCircle, Loader2, CheckCircle2, Info } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLayout } from './LayoutContext';
import { API_BASE_URL } from '../../config';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  icon?: LucideIcon;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  subtitle,
  icon: Icon,
  badge,
  actions,
}) => {
  return (
    <div className="px-5 sm:px-6 py-4 border-b border-[#E6E4DD] dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3 shrink-0 bg-white dark:bg-[#111318]">
      <div className="flex items-center space-x-3 min-w-0">
        {Icon && (
          <div className="w-9 h-9 rounded-lg bg-teal-600/10 border border-teal-600/20 flex items-center justify-center text-teal-700 dark:text-teal-400 shrink-0">
            <Icon size={17} strokeWidth={1.75} />
          </div>
        )}
        <div className="min-w-0">
          <div className="flex items-center space-x-2">
            <h1 className="text-base font-semibold text-text-primary tracking-tight truncate">
              {title}
            </h1>
            {badge}
          </div>
          {subtitle && (
            <p className="text-xs text-text-muted truncate mt-0.5">{subtitle}</p>
          )}
        </div>
      </div>

      {actions && <div className="flex items-center space-x-2 shrink-0">{actions}</div>}
    </div>
  );
};

interface AvatarProps {
  name?: string | null;
  userId?: number | null;
  avatarUrl?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

export const Avatar: React.FC<AvatarProps> = ({
  name,
  userId,
  avatarUrl,
  size = 'sm',
  className = '',
}) => {
  const { token } = useAuth();
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl, userId]);

  const sizeMap = {
    xs: 'w-6 h-6 text-[10px]',
    sm: 'w-7 h-7 text-[11px]',
    md: 'w-9 h-9 text-xs',
    lg: 'w-12 h-12 text-sm',
    xl: 'w-16 h-16 text-base',
  };

  const initials = (name || 'U')
    .split(' ')
    .filter(Boolean)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const resolvedUrl = (() => {
    if (!avatarUrl || imgError) return null;
    if (avatarUrl.startsWith('data:') || avatarUrl.startsWith('blob:')) {
      return avatarUrl;
    }
    if (avatarUrl.startsWith('http://') || avatarUrl.startsWith('https://')) {
      return avatarUrl;
    }
    if (!token) return null;
    return `${API_BASE_URL}${avatarUrl}?token=${encodeURIComponent(token)}`;
  })();

  if (resolvedUrl) {
    return (
      <img
        src={resolvedUrl}
        alt={name || 'User avatar'}
        onError={() => setImgError(true)}
        className={`${sizeMap[size]} rounded-full object-cover border border-border shrink-0 bg-subtle ${className}`}
      />
    );
  }

  return (
    <div
      className={`${sizeMap[size]} rounded-full bg-teal-600/15 border border-teal-600/25 text-teal-700 dark:text-teal-300 flex items-center justify-center font-mono font-semibold shrink-0 select-none ${className}`}
    >
      {initials}
    </div>
  );
};

interface CardProps {
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
}

export const Card: React.FC<CardProps> = ({ children, className = '', onClick }) => (
  <div
    onClick={onClick}
    className={`rounded-xl bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 shadow-[0_1px_2px_rgba(0,0,0,0.03)] ${
      onClick ? 'cursor-pointer hover:border-teal-600/40 dark:hover:border-teal-500/40 transition-colors' : ''
    } ${className}`}
  >
    {children}
  </div>
);

export const SkeletonBlock: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div className={`animate-pulse rounded bg-elevated ${className}`} />
);

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
  size?: 'sm' | 'md';
  isLoading?: boolean;
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  isLoading = false,
  className = '',
  children,
  disabled,
  type = 'button',
  ...rest
}) => {
  const base =
    'inline-flex items-center justify-center gap-1.5 font-medium rounded-lg transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap';
  const sizes = {
    sm: 'text-xs px-2.5 py-1.5',
    md: 'text-xs px-3.5 py-2',
  };
  const variants = {
    primary: 'bg-teal-600 hover:bg-teal-700 text-white shadow-xs',
    secondary: 'bg-surface hover:bg-subtle text-text-primary border border-border shadow-2xs',
    ghost: 'text-text-muted hover:text-text-primary hover:bg-subtle',
    danger: 'bg-rose-600/10 hover:bg-rose-600/20 text-rose-600 dark:text-rose-400 border border-rose-500/30',
    success: 'bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30',
  };

  return (
    <button
      type={type}
      disabled={disabled || isLoading}
      className={`${base} ${sizes[size]} ${variants[variant]} ${className}`}
      {...rest}
    >
      {isLoading && <Loader2 size={13} className="animate-spin" strokeWidth={1.75} />}
      {children}
    </button>
  );
};

interface BadgeProps {
  tone?: 'neutral' | 'teal' | 'indigo' | 'sky' | 'emerald' | 'amber' | 'rose';
  children: React.ReactNode;
  className?: string;
}

export const Badge: React.FC<BadgeProps> = ({ tone = 'neutral', children, className = '' }) => {
  const tones = {
    neutral: 'bg-subtle text-text-muted border-border',
    teal: 'bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/25',
    indigo: 'bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/25',
    sky: 'bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-500/25',
    emerald: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25',
    amber: 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/25',
    rose: 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/25',
  };

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono font-medium border ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
};

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  icon?: LucideIcon;
  maxWidth?: string;
  children: React.ReactNode;
}

export const Modal: React.FC<ModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  icon: Icon,
  maxWidth = 'max-w-lg',
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={`w-full ${maxWidth} rounded-xl bg-surface border border-border shadow-2xl overflow-hidden flex flex-col max-h-[90vh]`}
      >
        <div className="px-5 py-4 border-b border-border flex items-center justify-between shrink-0 bg-surface">
          <div className="flex items-center space-x-2.5 min-w-0">
            {Icon && (
              <div className="w-7 h-7 rounded-lg bg-teal-600/10 border border-teal-600/20 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
                <Icon size={14} strokeWidth={1.75} />
              </div>
            )}
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-text-primary truncate">{title}</h3>
              {subtitle && <p className="text-[11px] text-text-muted truncate">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-text-muted hover:text-text-primary hover:bg-subtle transition-colors cursor-pointer"
            aria-label="Close dialog"
          >
            <X size={15} strokeWidth={1.75} />
          </button>
        </div>

        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
};

export const EmptyState: React.FC<{
  icon: LucideIcon;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon: Icon, title, description, action }) => (
  <div className="py-12 px-6 text-center rounded-xl border border-dashed border-border bg-surface/80 flex flex-col items-center justify-center space-y-2.5">
    <div className="w-10 h-10 rounded-lg bg-subtle border border-border flex items-center justify-center text-text-muted">
      <Icon size={18} strokeWidth={1.75} />
    </div>
    <div className="space-y-1 max-w-sm">
      <p className="text-xs font-semibold text-text-primary">{title}</p>
      <p className="text-[11px] text-text-muted leading-relaxed">{description}</p>
    </div>
    {action && <div className="pt-1">{action}</div>}
  </div>
);

export const ErrorBanner: React.FC<{
  message: string;
  onRetry?: () => void;
  onDismiss?: () => void;
}> = ({ message, onRetry, onDismiss }) => (
  <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-700 dark:text-rose-400 text-xs flex items-center justify-between gap-3">
    <div className="flex items-center space-x-2 min-w-0">
      <AlertCircle size={15} className="shrink-0" strokeWidth={1.75} />
      <span className="break-words">{message}</span>
    </div>
    <div className="flex items-center space-x-2 shrink-0">
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="font-mono text-[11px] underline hover:opacity-80 cursor-pointer"
        >
          Retry
        </button>
      )}
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="p-0.5 rounded hover:bg-rose-500/15 cursor-pointer"
          aria-label="Dismiss error"
        >
          <X size={13} />
        </button>
      )}
    </div>
  </div>
);

export const LoadingState: React.FC<{ label?: string }> = ({ label = 'Loading workspace data...' }) => (
  <div className="py-16 flex flex-col items-center justify-center space-y-2.5 text-text-muted">
    <Loader2 size={20} className="animate-spin text-teal-600" strokeWidth={1.75} />
    <span className="text-xs font-mono">{label}</span>
  </div>
);

export const ToastViewport: React.FC = () => {
  const { toasts, dismissToast } = useLayout();
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="pointer-events-auto rounded-xl bg-surface border border-border shadow-lg p-3.5 flex items-start gap-2.5 text-xs"
        >
          {t.tone === 'success' ? (
            <CheckCircle2 size={16} className="text-emerald-600 shrink-0 mt-0.5" />
          ) : t.tone === 'error' ? (
            <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
          ) : (
            <Info size={16} className="text-teal-600 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 min-w-0">
            <div className="font-semibold text-text-primary">{t.title}</div>
            {t.message && <div className="text-[11px] text-text-muted mt-0.5">{t.message}</div>}
          </div>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            className="text-text-muted hover:text-text-primary p-0.5 cursor-pointer"
            aria-label="Dismiss notification"
          >
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
};
