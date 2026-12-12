import React, { useState, useEffect } from 'react';
import { FileText, X, CheckCircle2, Shield, BookOpen } from 'lucide-react';

interface CitationPopoverProps {
  filename: string;
  pageNumber: number | string;
  excerpt?: string;
  accessLevel?: string;
  onInspectDocument?: (filename: string) => void;
  className?: string;
}

const ACL_LABELS: Record<string, { label: string; tone: string }> = {
  all: {
    label: 'All Employees',
    tone: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
  },
  managers: {
    label: 'Managers & Admin',
    tone: 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25',
  },
  management: {
    label: 'Managers & Admin',
    tone: 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25',
  },
  hr_admin: {
    label: 'HR & Admin Only',
    tone: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25',
  },
  hr_only: {
    label: 'HR & Admin Only',
    tone: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25',
  },
  admin_only: {
    label: 'Admin Only',
    tone: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25',
  },
};

export const CitationPopover: React.FC<CitationPopoverProps> = ({
  filename,
  pageNumber,
  excerpt,
  accessLevel = 'all',
  onInspectDocument,
  className = '',
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!drawerOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDrawerOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [drawerOpen]);

  const cleanFilename = filename.trim();
  const pageStr = String(pageNumber).replace(/[^0-9]/g, '') || '1';
  const aclMeta = ACL_LABELS[(accessLevel || 'all').toLowerCase()] || ACL_LABELS.all;

  return (
    <span className={`relative inline-block align-baseline mx-1 ${className}`}>
      {/* Monospace Interactive Citation Pill */}
      <button
        type="button"
        onClick={() => setDrawerOpen(true)}
        title={`Open Source Passage Drawer for ${cleanFilename}, Page ${pageStr}`}
        className={`inline-flex items-center space-x-1 px-1.5 py-0.5 rounded text-[11px] font-mono border transition-all cursor-pointer select-none tabular-nums ${
          drawerOpen
            ? 'bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 border-indigo-500/40 ring-1 ring-indigo-500/30'
            : 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20 hover:bg-indigo-500/15 hover:border-indigo-500/30 hover:text-indigo-700 dark:hover:text-indigo-300'
        }`}
      >
        <FileText size={11} strokeWidth={1.75} className="shrink-0 text-indigo-600 dark:text-indigo-400" />
        <span className="truncate max-w-[150px]">{cleanFilename}</span>
        <span className="text-zinc-400 dark:text-zinc-500">,</span>
        <span className="text-zinc-500 dark:text-zinc-400">Pg {pageStr}</span>
      </button>

      {/* Right Slide-Over Source Passage Drawer */}
      {drawerOpen && (
        <div
          role="dialog"
          aria-label="Source Passage Drawer"
          className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <div className="w-full max-w-md h-full bg-white dark:bg-[#111318] border-l border-[#E6E4DD] dark:border-zinc-800 shadow-2xl flex flex-col overflow-hidden text-left font-sans">
            {/* Drawer Header */}
            <div className="px-5 py-4 border-b border-[#E6E4DD] dark:border-zinc-800 flex items-start justify-between gap-3">
              <div className="flex items-start space-x-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-indigo-500/15 border border-indigo-500/25 flex items-center justify-center shrink-0 text-indigo-600 dark:text-indigo-400 mt-0.5">
                  <FileText size={15} strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-text-muted">
                    Source Passage Drawer
                  </div>
                  <h4 className="text-sm font-semibold text-text-primary truncate" title={cleanFilename}>
                    {cleanFilename}
                  </h4>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-subtle transition-colors cursor-pointer"
                title="Close Drawer"
              >
                <X size={15} strokeWidth={1.75} />
              </button>
            </div>

            {/* Metadata & ACL Badges */}
            <div className="px-5 py-3 border-b border-[#E6E4DD] dark:border-zinc-800 bg-subtle/40 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded text-[11px] font-mono tabular-nums bg-canvas text-text-primary border border-[#E6E4DD] dark:border-zinc-800">
                  Page {pageStr}
                </span>
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono border ${aclMeta.tone}`}>
                  <Shield size={10} />
                  <span>{aclMeta.label}</span>
                </span>
              </div>

              <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                <CheckCircle2 size={12} strokeWidth={2} />
                <span>Verified Chunk</span>
              </span>
            </div>

            {/* Retrieved Source Passage */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="text-[10px] font-mono uppercase tracking-wider text-text-muted">
                Retrieved Verbatim Source Chunk
              </div>
              <div className="p-4 rounded-xl bg-canvas border border-[#E6E4DD] dark:border-zinc-800 text-xs text-text-primary leading-relaxed whitespace-pre-wrap select-text">
                {excerpt ? excerpt.trim() : 'No excerpt text stored for this citation.'}
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 border-t border-[#E6E4DD] dark:border-zinc-800 flex items-center justify-between gap-2 bg-subtle/30">
              {onInspectDocument ? (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onInspectDocument(cleanFilename);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium cursor-pointer"
                >
                  <BookOpen size={13} />
                  <span>Inspect Full Document</span>
                </button>
              ) : (
                <span className="text-[11px] font-mono text-text-muted">Tenant & Role ACL Enforced</span>
              )}
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-canvas border border-[#E6E4DD] dark:border-zinc-800 text-xs font-medium text-text-primary hover:bg-subtle cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </span>
  );
};
