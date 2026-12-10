import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bot,
  Send,
  Loader2,
  Trash2,
  ShieldCheck,
  ArrowRight,
  AlertTriangle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../config';
import { ChatMessage, Citation } from '../types';
import { CitationPopover } from '../components/CitationPopover';
import { PageHeader, Card, Badge, Button, Avatar } from '../components/ui/Primitives';

const QUICK_PROMPTS = [
  'What is our annual PTO & leave carryover policy?',
  'Show my assigned tasks and upcoming deadlines',
  'What is my current leave balance?',
  'Summarize our remote work anchor day rules',
  'What is the status of my latest payslip?',
  'Which projects are currently active in our organization?',
];

export const AssistantPage: React.FC = () => {
  const { user, token } = useAuth();
  const navigate = useNavigate();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isLoadingHistory, setIsLoadingHistory] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const fetchHistory = useCallback(async () => {
    if (!token) return;
    setIsLoadingHistory(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/assistant/history`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setMessages(await res.json());
      }
    } finally {
      setIsLoadingHistory(false);
    }
  }, [token]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending]);

  const sendMessage = async (text: string) => {
    const clean = text.trim();
    if (!clean || !token || isSending) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: clean,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setIsSending(true);

    try {
      const res = await fetch(`${API_BASE_URL}/api/assistant/chat`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message: clean }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `Assistant unavailable (${res.status})`);
      }

      const data = await res.json();
      const aiMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: data.answer,
        citations: data.citations || [],
        tool_used: data.tool_used,
        pending_confirmation: data.pending_confirmation || null,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: `AI Assistant could not complete this request: ${err.message}`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const clearHistory = async () => {
    if (!token) return;
    await fetch(`${API_BASE_URL}/api/assistant/history`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    setMessages([]);
  };

  const renderWithCitations = (content: string, citations?: Citation[]) => {
    const regex = /\[([^,\n\]]+?),\s*(?:Page|Pg)\s*([0-9]+)\]/g;
    const parts: React.ReactNode[] = [];
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(content)) !== null) {
      if (m.index > last) parts.push(<span key={`t-${last}`}>{content.slice(last, m.index)}</span>);
      const fn = m[1].trim();
      const pg = parseInt(m[2], 10);
      const match = citations?.find(
        (c) => c.filename.toLowerCase().includes(fn.toLowerCase()) && Number(c.page) === pg
      ) || citations?.find((c) => c.filename.toLowerCase().includes(fn.toLowerCase()));
      parts.push(<CitationPopover key={`c-${fn}-${pg}-${m.index}`} filename={fn} pageNumber={pg} excerpt={match?.excerpt} />);
      last = regex.lastIndex;
    }
    if (last < content.length) parts.push(<span key={`t-${last}`}>{content.slice(last)}</span>);
    return parts;
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-canvas">
      <PageHeader
        title="SmartCorp AI Assistant"
        subtitle="Unified access-aware assistant across policies, tasks, projects, leaves, meetings, and personal payslips"
        icon={Bot}
        badge={
          <Badge tone="emerald">
            <ShieldCheck size={10} /> Role-Scoped ({user?.role})
          </Badge>
        }
        actions={
          messages.length > 0 && (
            <Button variant="secondary" size="sm" onClick={clearHistory}>
              <Trash2 size={13} /> Clear History
            </Button>
          )
        }
      />

      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-3xl mx-auto space-y-5">
          {isLoadingHistory ? (
            <div className="py-12 text-center text-xs font-mono text-text-muted flex items-center justify-center gap-2">
              <Loader2 size={15} className="animate-spin text-teal-600" /> Loading conversation history...
            </div>
          ) : messages.length === 0 ? (
            <Card className="p-6 sm:p-8 text-center space-y-5">
              <div className="w-12 h-12 rounded-xl bg-teal-600/10 border border-teal-600/20 text-teal-700 dark:text-teal-300 flex items-center justify-center mx-auto">
                <Bot size={22} />
              </div>
              <div className="max-w-md mx-auto space-y-2">
                <h2 className="text-base font-semibold text-text-primary">
                  How can I help you today, {user?.name}?
                </h2>
                <p className="text-xs text-text-muted leading-relaxed">
                  Ask one unified assistant about HR policies, your tasks, projects, leave balances, meeting summaries, or your personal payslips. Strict tenant & role access rules apply automatically.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left pt-2">
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => sendMessage(q)}
                    className="p-3 rounded-lg bg-canvas border border-border hover:border-teal-600/40 text-xs font-medium text-text-primary flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span>{q}</span>
                    <ArrowRight size={13} className="text-teal-600 shrink-0" />
                  </button>
                ))}
              </div>
            </Card>
          ) : (
            messages.map((msg) => (
              <div key={msg.id} className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
                <div className="flex items-center gap-2 mb-1 text-[10px] font-mono text-text-muted">
                  {msg.role === 'user' ? (
                    <>
                      <span>{user?.name}</span>
                      <Avatar name={user?.name} userId={user?.id} avatarUrl={user?.avatar_url} size="xs" />
                    </>
                  ) : (
                    <>
                      <span>SmartCorp AI</span>
                      {msg.tool_used && <Badge tone="neutral">{msg.tool_used}</Badge>}
                    </>
                  )}
                  <span>{msg.timestamp}</span>
                </div>

                <Card
                  className={`p-4 max-w-2xl text-xs leading-relaxed ${
                    msg.role === 'user' ? 'bg-teal-600/10 border-teal-600/25' : ''
                  }`}
                >
                  <div className="whitespace-pre-wrap">{renderWithCitations(msg.content, msg.citations)}</div>

                  {msg.citations && msg.citations.length > 0 && (
                    <div className="mt-3 pt-2.5 border-t border-border flex flex-wrap gap-1.5">
                      {msg.citations.map((c) => (
                        <CitationPopover key={c.id} filename={c.filename} pageNumber={c.page} excerpt={c.excerpt} />
                      ))}
                    </div>
                  )}

                  {msg.pending_confirmation && (
                    <div className="mt-3 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 space-y-2">
                      <div className="flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
                        <AlertTriangle size={13} />
                        <span>Confirmation Required: {msg.pending_confirmation.title}</span>
                      </div>
                      <p className="text-[11px] text-text-muted">{msg.pending_confirmation.description}</p>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => navigate(msg.pending_confirmation!.route)}
                      >
                        Proceed to {msg.pending_confirmation.route === '/leaves' ? 'Leave Portal' : 'Task Board'} <ArrowRight size={12} />
                      </Button>
                    </div>
                  )}
                </Card>
              </div>
            ))
          )}

          {isSending && (
            <div className="flex items-center gap-2 text-xs font-mono text-text-muted">
              <Loader2 size={14} className="animate-spin text-teal-600" />
              <span>Consulting authorized workspace tools & Company Brain...</span>
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <div className="p-4 sm:p-5 border-t border-border bg-surface shrink-0">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage(input);
          }}
          className="max-w-3xl mx-auto relative flex items-center"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={isSending}
            placeholder="Ask SmartCorp AI Assistant anything about policies, tasks, leaves, or payslips..."
            className="w-full bg-canvas border border-border focus:border-teal-600 rounded-xl pl-4 pr-12 py-3 text-xs text-text-primary outline-none"
          />
          <button
            type="submit"
            disabled={!input.trim() || isSending}
            className="absolute right-2 p-2 rounded-lg bg-teal-600 hover:bg-teal-700 disabled:opacity-40 text-white cursor-pointer"
          >
            <Send size={14} />
          </button>
        </form>
      </div>
    </div>
  );
};
