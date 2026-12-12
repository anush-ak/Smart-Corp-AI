import React, { useEffect, useRef } from 'react';
import { Search, Download, X, CalendarRange } from 'lucide-react';
import { useWorkspaceControls, TimeframeOption } from '../context/WorkspaceControlsContext';

const TIMEFRAMES: TimeframeOption[] = ['Today', '7D', '30D', 'Quarter'];

export const GlobalControlsBar: React.FC = () => {
  const { searchQuery, setSearchQuery, timeframe, setTimeframe, exportCsv, canExport } =
    useWorkspaceControls();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      } else if (e.key === '/' && !isTyping) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="no-print sticky top-0 z-20 bg-[#FAF9F6]/90 dark:bg-[#09090B]/90 backdrop-blur border-b border-[#E6E4DD] dark:border-zinc-800 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
      {/* Quick Search Bar */}
      <div className="relative flex-1 min-w-[210px] max-w-md">
        <Search
          size={14}
          strokeWidth={1.75}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none"
        />
        <input
          ref={inputRef}
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Quick filter tasks, audit logs, policies, metrics... ( / or Ctrl+K )"
          aria-label="Workspace quick filter"
          className="w-full pl-8 pr-8 py-1.5 rounded-lg bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:border-teal-600 focus:ring-1 focus:ring-teal-600/20 transition-colors"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
            aria-label="Clear quick filter"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {/* Right: Timeframe Toggles + Export CSV */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div
          className="inline-flex items-center p-0.5 rounded-lg bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800"
          role="group"
          aria-label="Timeframe filter"
        >
          <span className="hidden sm:inline-flex items-center px-2 text-[10px] font-sans uppercase text-zinc-500 gap-1">
            <CalendarRange size={11} />
          </span>
          {TIMEFRAMES.map((tf) => {
            const active = timeframe === tf;
            return (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium font-sans transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#111318] dark:bg-white/15 text-white shadow-2xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                {tf}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={exportCsv}
          disabled={!canExport}
          title={canExport ? 'Export current view data as CSV' : 'No tabular data to export on this view'}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#111318] border border-[#E6E4DD] dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-white/[0.06] text-xs font-medium text-zinc-800 dark:text-zinc-200 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          <Download size={13} strokeWidth={1.75} className="text-teal-600 dark:text-teal-400" />
          <span>Export CSV</span>
        </button>
      </div>
    </div>
  );
};
