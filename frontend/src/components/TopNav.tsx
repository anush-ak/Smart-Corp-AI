import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Bell,
  HelpCircle,
  Plus,
  ChevronDown,
  ChevronRight,
  Settings,
  UserCircle,
  LogOut,
  Sun,
  Moon,
  CheckCheck,
  CheckSquare,
  FolderKanban,
  FileText,
  Users,
  FileAudio,
  Loader2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useLayout } from './ui/LayoutContext';
import { useWebSocket } from '../hooks/useWebSocket';
import { Avatar, Badge, Modal, Button } from './ui/Primitives';
import { API_BASE_URL } from '../config';
import { NotificationItem } from '../types';

const ROUTE_BREADCRUMBS: Record<string, { group: string; label: string }> = {
  '/': { group: 'Workspace', label: 'Overview' },
  '/workspace': { group: 'Workspace', label: 'My Workspace' },
  '/projects': { group: 'Workspace', label: 'Projects' },
  '/tasks': { group: 'Workspace', label: 'Tasks' },
  '/calendar': { group: 'Workspace', label: 'Calendar' },
  '/assistant': { group: 'Intelligence', label: 'SmartCorp AI Assistant' },
  '/knowledge': { group: 'Intelligence', label: 'Company Brain' },
  '/data-analyst': { group: 'Intelligence', label: 'Data Analyst' },
  '/meetings': { group: 'Intelligence', label: 'Meeting Intelligence' },
  '/project-intelligence': { group: 'Intelligence', label: 'Project Intelligence' },
  '/email-writer': { group: 'Intelligence', label: 'Email Writer' },
  '/team': { group: 'People & Operations', label: 'Team Management' },
  '/departments': { group: 'People & Operations', label: 'Departments' },
  '/approvals': { group: 'People & Operations', label: 'Approvals' },
  '/leaves': { group: 'People & Operations', label: 'Leave Management' },
  '/payroll': { group: 'People & Operations', label: 'Payroll' },
  '/audit': { group: 'Administration', label: 'Audit Trail' },
  '/users': { group: 'Administration', label: 'User Management' },
  '/settings': { group: 'Administration', label: 'Settings' },
  '/profile': { group: 'Administration', label: 'Profile & Settings' },
};

export const TopNav: React.FC = () => {
  const { user, token, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { toggleMobileSidebar, sidebarCollapsed, toggleSidebarCollapsed, openCreateModal } = useLayout();
  const location = useLocation();
  const navigate = useNavigate();

  // Global search
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<any | null>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Notifications
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const notifRef = useRef<HTMLDivElement>(null);

  // Profile dropdown & Help modal
  const [profileOpen, setProfileOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);

  const canCreate = user?.role === 'Admin' || user?.role === 'Manager' || user?.role === 'HR';
  const crumb = ROUTE_BREADCRUMBS[location.pathname] || { group: 'Workspace', label: 'Page' };

  const fetchNotifications = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/notifications`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setNotifications(data.items || []);
        setUnreadCount(data.unread_count || 0);
      }
    } catch {
      // ignore
    }
  }, [token]);

  useEffect(() => {
    fetchNotifications();
  }, [fetchNotifications]);

  useWebSocket({
    onMessage: (msg) => {
      if (msg.type === 'NOTIFICATION' && msg.payload) {
        setNotifications((prev) => [msg.payload, ...prev.slice(0, 29)]);
        setUnreadCount((c) => c + 1);
      }
    },
  });

  // Keyboard shortcut Ctrl/Cmd + K for Global Search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      }
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Outside click handlers
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) setSearchOpen(false);
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  // Debounced global search
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || !token) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const res = await fetch(`${API_BASE_URL}/api/search?q=${encodeURIComponent(q)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          setSearchResults(await res.json());
        }
      } catch {
        // ignore
      } finally {
        setIsSearching(false);
      }
    }, 240);
    return () => clearTimeout(timer);
  }, [searchQuery, token]);

  const markRead = async (n: NotificationItem) => {
    if (!token) return;
    if (!n.is_read) {
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)));
      setUnreadCount((c) => Math.max(0, c - 1));
      fetch(`${API_BASE_URL}/api/notifications/${n.id}/read`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    setNotifOpen(false);
    if (n.link) navigate(n.link);
  };

  const markAllRead = async () => {
    if (!token) return;
    setNotifications((prev) => prev.map((x) => ({ ...x, is_read: true })));
    setUnreadCount(0);
    await fetch(`${API_BASE_URL}/api/notifications/read-all`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});
  };

  const handleSignOut = () => {
    setProfileOpen(false);
    logout();
    navigate('/login');
  };

  if (!user) return null;

  const totalSearchHits = searchResults
    ? (searchResults.tasks?.length || 0) +
      (searchResults.projects?.length || 0) +
      (searchResults.documents?.length || 0) +
      (searchResults.users?.length || 0) +
      (searchResults.meetings?.length || 0)
    : 0;

  return (
    <>
      <header className="h-14 px-4 sm:px-6 bg-surface border-b border-border flex items-center justify-between gap-3 shrink-0 z-30">
        {/* Left: Sidebar Toggle & Breadcrumbs */}
        <div className="flex items-center space-x-3 min-w-0">
          <button
            type="button"
            onClick={toggleMobileSidebar}
            className="lg:hidden p-1.5 rounded-lg border border-border bg-subtle text-text-muted hover:text-text-primary cursor-pointer"
            aria-label="Open navigation menu"
          >
            <Menu size={16} strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            className="hidden lg:inline-flex p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-subtle transition-colors cursor-pointer"
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen size={16} strokeWidth={1.75} />
            ) : (
              <PanelLeftClose size={16} strokeWidth={1.75} />
            )}
          </button>

          <nav aria-label="Breadcrumb" className="hidden sm:flex items-center space-x-1.5 text-xs min-w-0">
            <span className="text-text-muted truncate">{crumb.group}</span>
            <ChevronRight size={13} className="text-text-muted shrink-0" />
            <span className="font-semibold text-text-primary truncate">{crumb.label}</span>
          </nav>
        </div>

        {/* Center/Right: Global Search, Create New, Notifications, Help, Profile Dropdown */}
        <div className="flex items-center space-x-2 sm:space-x-2.5 flex-1 justify-end max-w-2xl">
          {/* Global Search */}
          <div ref={searchRef} className="relative flex-1 max-w-xs hidden md:block">
            <div className="relative flex items-center">
              <Search size={14} className="absolute left-3 text-text-muted pointer-events-none" strokeWidth={1.75} />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                placeholder="Search tasks, projects, docs... (Ctrl+K)"
                className="w-full pl-8 pr-8 py-1.5 rounded-lg bg-canvas border border-border text-xs text-text-primary placeholder:text-text-muted/70 focus:outline-none focus:border-teal-600 focus:ring-1 focus:ring-teal-600/30 transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResults(null);
                  }}
                  className="absolute right-2.5 text-text-muted hover:text-text-primary cursor-pointer"
                  aria-label="Clear global search"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {searchOpen && searchQuery.trim().length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-1.5 rounded-xl bg-surface border border-border shadow-xl z-50 max-h-96 overflow-y-auto p-2 text-xs">
                {isSearching ? (
                  <div className="py-6 flex items-center justify-center space-x-2 text-text-muted font-mono">
                    <Loader2 size={14} className="animate-spin text-teal-600" />
                    <span>Searching workspace...</span>
                  </div>
                ) : totalSearchHits === 0 ? (
                  <div className="py-6 text-center text-text-muted">
                    No matching results for "{searchQuery}".
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {searchResults.tasks?.length > 0 && (
                      <div>
                        <div className="px-2 py-1 text-[10px] font-mono uppercase text-text-muted">Tasks</div>
                        {searchResults.tasks.map((t: any) => (
                          <button
                            key={`st-${t.id}`}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              navigate(t.link);
                            }}
                            className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-subtle flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <CheckSquare size={13} className="text-teal-600 shrink-0" />
                              <span className="truncate font-medium text-text-primary">{t.title}</span>
                            </span>
                            <Badge tone="neutral">{t.status}</Badge>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.projects?.length > 0 && (
                      <div>
                        <div className="px-2 py-1 text-[10px] font-mono uppercase text-text-muted">Projects</div>
                        {searchResults.projects.map((p: any) => (
                          <button
                            key={`sp-${p.id}`}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              navigate(p.link);
                            }}
                            className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-subtle flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <FolderKanban size={13} className="text-sky-600 shrink-0" />
                              <span className="truncate font-medium text-text-primary">{p.name}</span>
                            </span>
                            <Badge tone="neutral">{p.status}</Badge>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.documents?.length > 0 && (
                      <div>
                        <div className="px-2 py-1 text-[10px] font-mono uppercase text-text-muted">Company Brain</div>
                        {searchResults.documents.map((d: any) => (
                          <button
                            key={`sd-${d.id}`}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              navigate(d.link);
                            }}
                            className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-subtle flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <FileText size={13} className="text-emerald-600 shrink-0" />
                              <span className="truncate font-medium text-text-primary">{d.title}</span>
                            </span>
                            <Badge tone="neutral">{d.category}</Badge>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.users?.length > 0 && (
                      <div>
                        <div className="px-2 py-1 text-[10px] font-mono uppercase text-text-muted">Team</div>
                        {searchResults.users.map((u: any) => (
                          <button
                            key={`su-${u.id}`}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              navigate(u.link);
                            }}
                            className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-subtle flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <Users size={13} className="text-amber-600 shrink-0" />
                              <span className="truncate font-medium text-text-primary">{u.name}</span>
                            </span>
                            <Badge tone="neutral">{u.role}</Badge>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.meetings?.length > 0 && (
                      <div>
                        <div className="px-2 py-1 text-[10px] font-mono uppercase text-text-muted">Meetings</div>
                        {searchResults.meetings.map((m: any) => (
                          <button
                            key={`sm-${m.id}`}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              navigate(m.link);
                            }}
                            className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-subtle flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <FileAudio size={13} className="text-teal-600 shrink-0" />
                              <span className="truncate font-medium text-text-primary">{m.title}</span>
                            </span>
                            <span className="text-[10px] font-mono text-text-muted">{m.meeting_date}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Admin / Manager / HR Create New Action */}
          {canCreate && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => openCreateModal(user.role === 'HR' ? 'user' : 'task')}
              title="Create new user, project, task, department, document, or announcement"
            >
              <Plus size={14} strokeWidth={2} />
              <span className="hidden sm:inline">Create New</span>
            </Button>
          )}

          {/* Notifications Bell */}
          <div ref={notifRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setNotifOpen((o) => !o);
                setProfileOpen(false);
              }}
              className="relative p-2 rounded-lg text-text-muted hover:text-text-primary hover:bg-subtle border border-transparent hover:border-border transition-colors cursor-pointer"
              aria-label="Notifications"
              title="Notifications"
            >
              <Bell size={16} strokeWidth={1.75} />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-mono font-bold flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 top-full mt-2 w-80 sm:w-96 rounded-xl bg-surface border border-border shadow-xl z-50 overflow-hidden">
                <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <span className="text-xs font-semibold text-text-primary">Notifications</span>
                    {unreadCount > 0 && <Badge tone="teal">{unreadCount} unread</Badge>}
                  </div>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={markAllRead}
                      className="inline-flex items-center space-x-1 text-[11px] font-medium text-teal-600 hover:underline cursor-pointer"
                    >
                      <CheckCheck size={12} />
                      <span>Mark all read</span>
                    </button>
                  )}
                </div>

                <div className="max-h-80 overflow-y-auto divide-y divide-border">
                  {notifications.length === 0 ? (
                    <div className="py-8 text-center text-xs text-text-muted">
                      No notifications yet.
                    </div>
                  ) : (
                    notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => markRead(n)}
                        className={`w-full text-left px-4 py-3 hover:bg-subtle transition-colors cursor-pointer space-y-1 ${
                          !n.is_read ? 'bg-teal-500/[0.04]' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-text-primary truncate">
                            {n.title}
                          </span>
                          {!n.is_read && <span className="w-2 h-2 rounded-full bg-teal-600 shrink-0" />}
                        </div>
                        <p className="text-[11px] text-text-muted line-clamp-2">{n.message}</p>
                        <div className="text-[10px] font-mono text-text-muted/80">
                          {n.category} • {n.created_at ? new Date(n.created_at).toLocaleString() : 'Just now'}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Help / Support */}
          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            className="p-2 rounded-lg text-text-muted hover:text-text-primary hover:bg-subtle border border-transparent hover:border-border transition-colors cursor-pointer"
            aria-label="Help and support"
            title="Help & Documentation"
          >
            <HelpCircle size={16} strokeWidth={1.75} />
          </button>

          {/* Profile Dropdown (includes Settings & Sign Out) */}
          <div ref={profileRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setProfileOpen((o) => !o);
                setNotifOpen(false);
              }}
              className="flex items-center space-x-2 pl-1.5 pr-2 py-1 rounded-lg hover:bg-subtle border border-transparent hover:border-border transition-colors cursor-pointer"
              aria-label="Open profile menu"
            >
              <Avatar name={user.name} userId={user.id} avatarUrl={user.avatar_url} size="sm" />
              <div className="hidden sm:block text-left min-w-0">
                <div className="text-xs font-semibold text-text-primary leading-tight truncate max-w-[110px]">
                  {user.name}
                </div>
                <div className="text-[10px] font-mono text-text-muted leading-tight">
                  {user.role}
                </div>
              </div>
              <ChevronDown size={13} className="text-text-muted hidden sm:block" />
            </button>

            {profileOpen && (
              <div className="absolute right-0 top-full mt-2 w-64 rounded-xl bg-surface border border-border shadow-xl z-50 overflow-hidden text-xs">
                <div className="p-3.5 border-b border-border bg-subtle/40 flex items-center space-x-2.5">
                  <Avatar name={user.name} userId={user.id} avatarUrl={user.avatar_url} size="md" />
                  <div className="min-w-0">
                    <div className="font-semibold text-text-primary truncate">{user.name}</div>
                    <div className="text-[11px] font-mono text-text-muted truncate">{user.email}</div>
                    <div className="mt-1 flex items-center gap-1.5">
                      <Badge tone="teal">{user.role}</Badge>
                      <span className="text-[10px] text-text-muted truncate">{user.department || 'Operations'}</span>
                    </div>
                  </div>
                </div>

                <div className="p-1.5 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      navigate('/workspace');
                    }}
                    className="w-full flex items-center space-x-2.5 px-3 py-2 rounded-lg text-text-primary hover:bg-subtle cursor-pointer"
                  >
                    <UserCircle size={14} className="text-text-muted" />
                    <span>My Workspace</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      navigate('/settings');
                    }}
                    className="w-full flex items-center space-x-2.5 px-3 py-2 rounded-lg text-text-primary hover:bg-subtle cursor-pointer"
                  >
                    <Settings size={14} className="text-text-muted" />
                    <span>Settings & Profile</span>
                  </button>

                  <button
                    type="button"
                    onClick={toggleTheme}
                    title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-text-primary hover:bg-subtle cursor-pointer"
                  >
                    <span className="flex items-center space-x-2.5">
                      {theme === 'dark' ? (
                        <Sun size={14} className="text-amber-500" />
                      ) : (
                        <Moon size={14} className="text-teal-600" />
                      )}
                      <span>{theme === 'dark' ? 'Light Workspace' : 'Dark Workspace'}</span>
                    </span>
                    <span className="text-[10px] font-mono text-text-muted uppercase">{theme}</span>
                  </button>
                </div>

                <div className="p-1.5 border-t border-border">
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="w-full flex items-center space-x-2.5 px-3 py-2 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 font-medium cursor-pointer"
                  >
                    <LogOut size={14} />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Help & Support Modal */}
      <Modal
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        title="Smart Corp AI — Help & Quick Guide"
        subtitle="Enterprise shortcuts, role permissions, and support"
        icon={HelpCircle}
        maxWidth="max-w-lg"
      >
        <div className="space-y-4 text-xs">
          <div className="p-3.5 rounded-lg bg-subtle border border-border space-y-1.5">
            <div className="font-semibold text-text-primary">Current Session Scope</div>
            <div className="text-text-muted">
              Signed in as <strong>{user.name}</strong> ({user.role}) in <strong>{user.org_name}</strong>.
              All queries, files, and WebSocket streams are isolated to Org #{user.org_id}.
            </div>
          </div>

          <div className="space-y-2">
            <div className="font-semibold text-text-primary">Keyboard Shortcuts</div>
            <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
              <div className="p-2.5 rounded-lg bg-canvas border border-border flex justify-between">
                <span className="text-text-muted">Global Search</span>
                <span className="font-semibold text-text-primary">Ctrl + K</span>
              </div>
              <div className="p-2.5 rounded-lg bg-canvas border border-border flex justify-between">
                <span className="text-text-muted">Close Modal</span>
                <span className="font-semibold text-text-primary">Esc</span>
              </div>
            </div>
          </div>

          <div className="space-y-1.5 text-text-muted">
            <div className="font-semibold text-text-primary">Module Highlights</div>
            <ul className="list-disc pl-4 space-y-1">
              <li><strong>Overview KPI Cards:</strong> Click any KPI card to drill directly into filtered Tasks or Projects.</li>
              <li><strong>SmartCorp AI Assistant:</strong> Ask unified questions across company policies, tasks, leaves, and personal payslips.</li>
              <li><strong>Data Analyst:</strong> Upload CSV or Excel files for deterministic Python statistics and charts.</li>
            </ul>
          </div>
        </div>
      </Modal>
    </>
  );
};
