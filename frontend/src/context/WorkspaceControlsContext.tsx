import React, { createContext, useContext, useState, useCallback, useRef } from 'react';

export type TimeframeOption = 'Today' | '7D' | '30D' | 'Quarter';

export interface ExportPayload {
  filename: string;
  rows: Array<Record<string, any>>;
}

export type ExportHandler = () => ExportPayload;

interface WorkspaceControlsContextType {
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  timeframe: TimeframeOption;
  setTimeframe: (tf: TimeframeOption) => void;
  registerExport: (handler: ExportHandler | null) => void;
  exportCsv: () => void;
  canExport: boolean;
}

const WorkspaceControlsContext = createContext<WorkspaceControlsContextType | undefined>(undefined);

export function downloadCsvFile(filename: string, rows: Array<Record<string, any>>): boolean {
  if (!rows || rows.length === 0) return false;

  const headerSet = new Set<string>();
  for (const row of rows) {
    Object.keys(row).forEach((k) => headerSet.add(k));
  }
  const headers = Array.from(headerSet);

  const escapeCell = (val: any): string => {
    if (val === null || val === undefined) return '';
    const str = typeof val === 'object' ? JSON.stringify(val) : String(val);
    if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [
    headers.map(escapeCell).join(','),
    ...rows.map((row) => headers.map((h) => escapeCell(row[h])).join(',')),
  ];

  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return true;
}

export function getTimeframeDays(tf: TimeframeOption): number {
  switch (tf) {
    case 'Today':
      return 1;
    case '7D':
      return 7;
    case '30D':
      return 30;
    case 'Quarter':
      return 90;
  }
}

export function isWithinTimeframe(isoDate: string | null | undefined, tf: TimeframeOption): boolean {
  if (!isoDate) return tf === '30D' || tf === 'Quarter';
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return true;
  const now = new Date();
  const days = getTimeframeDays(tf);
  const diffDays = (now.getTime() - parsed.getTime()) / (1000 * 60 * 60 * 24);
  if (tf === 'Today') {
    return parsed.toDateString() === now.toDateString() || Math.abs(diffDays) <= 1;
  }
  // Support both past created timestamps and upcoming due dates within the selected horizon
  return Math.abs(diffDays) <= days;
}

export const WorkspaceControlsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [timeframe, setTimeframe] = useState<TimeframeOption>('30D');
  const exportHandlerRef = useRef<ExportHandler | null>(null);
  const [canExport, setCanExport] = useState<boolean>(false);

  const registerExport = useCallback((handler: ExportHandler | null) => {
    exportHandlerRef.current = handler;
    setCanExport(Boolean(handler));
  }, []);

  const exportCsv = useCallback(() => {
    if (!exportHandlerRef.current) return;
    const payload = exportHandlerRef.current();
    if (payload && payload.rows.length > 0) {
      downloadCsvFile(payload.filename, payload.rows);
    }
  }, []);

  return (
    <WorkspaceControlsContext.Provider
      value={{
        searchQuery,
        setSearchQuery,
        timeframe,
        setTimeframe,
        registerExport,
        exportCsv,
        canExport,
      }}
    >
      {children}
    </WorkspaceControlsContext.Provider>
  );
};

export const useWorkspaceControls = (): WorkspaceControlsContextType => {
  const ctx = useContext(WorkspaceControlsContext);
  if (!ctx) {
    throw new Error('useWorkspaceControls must be used within a WorkspaceControlsProvider');
  }
  return ctx;
};
