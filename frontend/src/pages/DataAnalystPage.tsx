import React, { useState } from 'react';
import {
  BarChart3,
  Upload,
  FileSpreadsheet,
  Send,
  Download,
  Loader2,
  CheckCircle2,
  Table2,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../config';
import { DatasetAnalysis } from '../types';
import { PageHeader, Card, Badge, Button, EmptyState, ErrorBanner } from '../components/ui/Primitives';

export const DataAnalystPage: React.FC = () => {
  const { token } = useAuth();

  const [analysis, setAnalysis] = useState<DatasetAnalysis | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const [qaHistory, setQaHistory] = useState<Array<{ q: string; a: string; mode: string }>>([]);
  const [isAsking, setIsAsking] = useState(false);

  const handleFileUpload = async (file: File) => {
    if (!token) return;
    const low = file.name.toLowerCase();
    if (!low.endsWith('.csv') && !low.endsWith('.xlsx')) {
      setError('Unsupported file format. Please upload a .csv or .xlsx file.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Dataset file must be 5 MB or smaller.');
      return;
    }

    setIsAnalyzing(true);
    setError(null);
    setQaHistory([]);

    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(`${API_BASE_URL}/api/analyst/analyze`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `Analysis failed (${res.status})`);
      }
      setAnalysis(await res.json());
    } catch (err: any) {
      setError(err.message || 'Unable to analyze dataset.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleLoadSampleCsv = async () => {
    const csvContent = [
      'Month,Department,Revenue_USD,Expenses_USD,Tasks_Delivered,Satisfaction_Score',
      '2026-07,Engineering,142000,68000,48,4.6',
      '2026-07,Product,96000,41000,32,4.5',
      '2026-08,Engineering,158000,71000,54,4.7',
      '2026-08,Product,104000,43000,36,4.6',
      '2026-09,Engineering,171000,73000,61,4.8',
      '2026-09,Product,115000,45000,41,4.7',
      '2026-10,Engineering,189000,76000,65,4.8',
      '2026-10,Product,128000,46000,44,4.8',
    ].join('\n');
    const file = new File([csvContent], 'SmartCorp_Operations_Metrics.csv', { type: 'text/csv' });
    await handleFileUpload(file);
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !analysis || !question.trim() || isAsking) return;
    const q = question.trim();
    setIsAsking(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/analyst/ask`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, analysis }),
      });
      if (!res.ok) throw new Error('Question answering failed.');
      const data = await res.json();
      setQaHistory((prev) => [...prev, { q, a: data.answer, mode: data.grounded_in }]);
      setQuestion('');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsAsking(false);
    }
  };

  const handleExportReport = () => {
    if (!analysis) return;
    const lines = [
      `# Data Analysis Report: ${analysis.filename}`,
      `Rows: ${analysis.row_count} | Columns: ${analysis.column_count}`,
      '',
      '## Key Insights',
      ...analysis.insights.map((i) => `- ${i}`),
      '',
      '## Column Statistics',
      ...analysis.column_profiles.map((c) =>
        c.stats
          ? `- **${c.name}** (numeric): mean=${c.stats.mean}, median=${c.stats.median}, min=${c.stats.min}, max=${c.stats.max}, sum=${c.stats.sum}`
          : `- **${c.name}** (${c.type}): unique=${c.unique_count}, missing=${c.missing_count}`
      ),
    ].join('\n');

    const blob = new Blob([lines], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${analysis.filename.replace(/\.[^.]+$/, '')}_analysis.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-canvas">
      <PageHeader
        title="Data Analyst"
        subtitle="Upload CSV or Excel datasets for deterministic Python statistics, charts, and grounded Q&A"
        icon={BarChart3}
        badge={<Badge tone="emerald">Deterministic Python Engine</Badge>}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={handleLoadSampleCsv} disabled={isAnalyzing}>
              <FileSpreadsheet size={13} /> Load Sample Dataset
            </Button>
            {analysis && (
              <Button variant="primary" size="sm" onClick={handleExportReport}>
                <Download size={13} /> Export Report
              </Button>
            )}
          </div>
        }
      />

      <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        {/* Upload Dropzone */}
        <Card className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-600/10 border border-teal-600/20 text-teal-700 dark:text-teal-300 flex items-center justify-center">
              <Upload size={18} />
            </div>
            <div>
              <div className="text-xs font-semibold text-text-primary">
                Upload CSV (.csv) or Excel (.xlsx) Dataset
              </div>
              <div className="text-[11px] text-text-muted">
                All calculations run deterministically in Python — AI never invents numerical metrics.
              </div>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium cursor-pointer">
            {isAnalyzing ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
            <span>{isAnalyzing ? 'Analyzing...' : 'Select Dataset'}</span>
            <input
              type="file"
              accept=".csv,.xlsx"
              className="hidden"
              disabled={isAnalyzing}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFileUpload(f);
              }}
            />
          </label>
        </Card>

        {!analysis ? (
          <EmptyState
            icon={BarChart3}
            title="No Dataset Loaded"
            description="Upload a CSV/XLSX file or click 'Load Sample Dataset' to inspect schemas, compute statistics, generate charts, and ask questions."
          />
        ) : (
          <>
            {/* Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <Card className="p-4">
                <div className="text-[11px] text-text-muted">Filename</div>
                <div className="text-xs font-semibold font-mono truncate mt-1">{analysis.filename}</div>
              </Card>
              <Card className="p-4">
                <div className="text-[11px] text-text-muted">Total Rows</div>
                <div className="text-2xl font-bold font-mono mt-1">{analysis.row_count.toLocaleString()}</div>
              </Card>
              <Card className="p-4">
                <div className="text-[11px] text-text-muted">Columns</div>
                <div className="text-2xl font-bold font-mono mt-1">{analysis.column_count}</div>
              </Card>
              <Card className="p-4">
                <div className="text-[11px] text-text-muted">Numeric Metrics</div>
                <div className="text-2xl font-bold font-mono text-teal-600 mt-1">
                  {analysis.column_profiles.filter((c) => c.type === 'numeric').length}
                </div>
              </Card>
            </div>

            {/* Deterministic Insights + Charts */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <Card className="lg:col-span-5 p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-border pb-2.5">
                  <span className="text-xs font-semibold uppercase tracking-wider">Computed Summary & Patterns</span>
                  <Badge tone="emerald">Verified</Badge>
                </div>
                <ul className="space-y-2 text-xs text-text-primary">
                  {analysis.insights.map((ins, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <CheckCircle2 size={14} className="text-teal-600 shrink-0 mt-0.5" />
                      <span>{ins}</span>
                    </li>
                  ))}
                </ul>

                <div className="pt-3 border-t border-border space-y-2">
                  <div className="text-[10px] font-mono uppercase text-text-muted">Column Types & Stats</div>
                  <div className="space-y-1.5 max-h-52 overflow-y-auto">
                    {analysis.column_profiles.map((col) => (
                      <div key={col.name} className="p-2.5 rounded-lg bg-canvas border border-border text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">{col.name}</span>
                          <Badge tone={col.type === 'numeric' ? 'teal' : 'neutral'}>{col.type}</Badge>
                        </div>
                        {col.stats ? (
                          <div className="text-[10px] font-mono text-text-muted mt-1">
                            mean: {col.stats.mean} • median: {col.stats.median} • min: {col.stats.min} • max: {col.stats.max}
                          </div>
                        ) : (
                          <div className="text-[10px] font-mono text-text-muted mt-1">
                            {col.unique_count} unique • {col.missing_count} missing
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </Card>

              <div className="lg:col-span-7 space-y-5">
                {analysis.charts.map((ch) => (
                  <Card key={ch.id} className="p-5 space-y-3">
                    <div className="text-xs font-semibold uppercase tracking-wider">{ch.title}</div>
                    <div className="h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        {ch.type === 'bar' ? (
                          <BarChart data={ch.data}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                            <XAxis dataKey={ch.x_key} tick={{ fontSize: 10 }} />
                            <YAxis tick={{ fontSize: 10, fontFamily: 'JetBrains Mono' }} />
                            <Tooltip />
                            <Bar dataKey={ch.y_key} fill="#0D9488" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        ) : (
                          <LineChart data={ch.data}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                            <XAxis dataKey={ch.x_key} tick={{ fontSize: 10 }} />
                            <YAxis tick={{ fontSize: 10, fontFamily: 'JetBrains Mono' }} />
                            <Tooltip />
                            <Line type="monotone" dataKey={ch.y_key} stroke="#0D9488" strokeWidth={2} />
                          </LineChart>
                        )}
                      </ResponsiveContainer>
                    </div>
                  </Card>
                ))}
              </div>
            </div>

            {/* Natural Language Q&A */}
            <Card className="p-5 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider">
                  Ask Questions About This Dataset
                </span>
                <Badge tone="teal">Grounded in Computed Stats</Badge>
              </div>

              {qaHistory.length > 0 && (
                <div className="space-y-3 max-h-64 overflow-y-auto">
                  {qaHistory.map((item, i) => (
                    <div key={i} className="p-3.5 rounded-xl bg-canvas border border-border space-y-1.5 text-xs">
                      <div className="font-semibold text-teal-700 dark:text-teal-300">Q: {item.q}</div>
                      <div className="whitespace-pre-wrap text-text-primary leading-relaxed">{item.a}</div>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleAsk} className="flex gap-2">
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="e.g., Which department has the highest average revenue or correlation?"
                  className="flex-1 bg-canvas border border-border rounded-lg px-3.5 py-2 text-xs"
                />
                <Button type="submit" variant="primary" size="sm" isLoading={isAsking}>
                  <Send size={13} /> Ask
                </Button>
              </form>
            </Card>

            {/* Dataset Preview Table */}
            <Card className="overflow-hidden">
              <div className="px-4 py-3 border-b border-border bg-subtle/60 flex items-center gap-2 text-xs font-semibold">
                <Table2 size={14} className="text-teal-600" />
                <span>Dataset Preview (First {analysis.preview_rows.length} Rows)</span>
              </div>
              <div className="overflow-x-auto max-h-72">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-canvas text-[10px] font-mono uppercase text-text-muted">
                      {analysis.columns.map((c) => (
                        <th key={c} className="py-2.5 px-3 whitespace-nowrap">{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {analysis.preview_rows.slice(0, 20).map((row, idx) => (
                      <tr key={idx} className="hover:bg-subtle/40">
                        {analysis.columns.map((c) => (
                          <td key={c} className="py-2 px-3 whitespace-nowrap font-mono text-[11px]">
                            {row[c] ?? '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}
      </div>
    </div>
  );
};
