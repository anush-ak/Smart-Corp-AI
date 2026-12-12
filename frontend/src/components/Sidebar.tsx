import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  LucideIcon,
  LayoutDashboard,
  UserCircle,
  FolderKanban,
  CheckSquare,
  CalendarDays,
  Bot,
  BrainCircuit,
  BarChart3,
  FileAudio,
  Activity,
  Users,
  Building2,
  ClipboardCheck,
  CalendarCheck2,
  Wallet,
  ShieldCheck,
  UserCog,
  Settings,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../context/PermissionsContext';
import { useLayout } from './ui/LayoutContext';
import { Avatar } from './ui/Primitives';
import { SmartCorpLogo } from './SmartCorpLogo';
import { prefetchRoute } from '../utils/routePrefetch';

interface NavItem {
  name: string;
  path: string;
  icon: LucideIcon;
  featureKey?: string;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    title: 'WORKSPACE',
    items: [
      {
        name: 'Overview',
        path: '/',
        icon: LayoutDashboard,
        featureKey: 'overview',
      },
      {
        name: 'My Workspace',
        path: '/workspace',
        icon: UserCircle,
        featureKey: 'my_workspace',
      },
      {
        name: 'Projects',
        path: '/projects',
        icon: FolderKanban,
        featureKey: 'projects',
      },
      {
        name: 'Tasks',
        path: '/tasks',
        icon: CheckSquare,
        featureKey: 'tasks',
      },
      {
        name: 'Calendar',
        path: '/calendar',
        icon: CalendarDays,
        featureKey: 'calendar',
      },
    ],
  },
  {
    title: 'INTELLIGENCE & AI',
    items: [
      {
        name: 'SmartCorp AI Assistant',
        path: '/assistant',
        icon: Bot,
        featureKey: 'ai_assistant',
      },
      {
        name: 'Company Brain',
        path: '/knowledge',
        icon: BrainCircuit,
        featureKey: 'company_brain',
      },
      {
        name: 'Data Analyst',
        path: '/data-analyst',
        icon: BarChart3,
        featureKey: 'data_analyst',
      },
      {
        name: 'Meeting Intelligence',
        path: '/meetings',
        icon: FileAudio,
        featureKey: 'meeting_intelligence',
      },
      {
        name: 'Project Intelligence',
        path: '/project-intelligence',
        icon: Activity,
        featureKey: 'project_intelligence',
      },
    ],
  },
  {
    title: 'PEOPLE & OPERATIONS',
    items: [
      {
        name: 'Team Management',
        path: '/team',
        icon: Users,
        featureKey: 'team_management',
      },
      {
        name: 'Departments',
        path: '/departments',
        icon: Building2,
        featureKey: 'departments',
      },
      {
        name: 'Approvals',
        path: '/approvals',
        icon: ClipboardCheck,
        featureKey: 'approvals',
      },
      {
        name: 'Leave Management',
        path: '/leaves',
        icon: CalendarCheck2,
        featureKey: 'leave_management',
      },
      {
        name: 'Payroll',
        path: '/payroll',
        icon: Wallet,
        featureKey: 'payroll',
      },
    ],
  },
  {
    title: 'GOVERNANCE & ADMIN',
    items: [
      {
        name: 'Audit Trail',
        path: '/audit',
        icon: ShieldCheck,
        featureKey: 'audit_trail',
      },
      {
        name: 'User Management',
        path: '/users',
        icon: UserCog,
        featureKey: 'admin_access_control',
      },
      {
        name: 'Settings',
        path: '/settings',
        icon: Settings,
      },
    ],
  },
];

export const Sidebar: React.FC = () => {
  const { user } = useAuth();
  const { hasFeature } = usePermissions();
  const { mobileSidebarOpen, closeMobileSidebar, sidebarCollapsed } = useLayout();

  if (!user) return null;

  const renderAside = (isMobileDrawer = false) => {
    const collapsed = !isMobileDrawer && sidebarCollapsed;

    return (
      <aside
        className={`${
          collapsed ? 'w-[72px]' : 'w-[240px]'
        } h-full flex flex-col bg-[#111318] text-zinc-300 border-r border-white/10 select-none shrink-0 transition-all duration-200`}
      >
        {/* Brand Header */}
        <div className="h-14 px-3.5 border-b border-white/10 flex items-center justify-between shrink-0">
          <div className={`flex items-center ${collapsed ? 'w-full justify-center' : 'space-x-2.5 min-w-0'}`}>
            <SmartCorpLogo variant="icon" size={30} />
            {!collapsed && (
              <div className="min-w-0">
                <span className="font-semibold text-sm text-white tracking-tight truncate block">
                  SmartCorp AI
                </span>
                <div className="flex items-center space-x-1 text-[11px] text-zinc-400 truncate">
                  <Building2 size={10} className="shrink-0 text-teal-400" strokeWidth={1.75} />
                  <span className="truncate">
                    {user.org_name === 'Acme Corp' ? 'Acme Corp · Bengaluru HQ' : user.org_name}
                  </span>
                </div>
              </div>
            )}
          </div>

          {isMobileDrawer && (
            <button
              type="button"
              onClick={closeMobileSidebar}
              className="lg:hidden p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-white/10 cursor-pointer"
              aria-label="Close navigation menu"
            >
              <X size={16} strokeWidth={1.75} />
            </button>
          )}
        </div>

        {/* Categorized Navigation */}
        <nav className="flex-1 min-h-0 px-2.5 pt-4 overflow-y-auto">
          <div className="space-y-5 pb-4">
          {NAV_SECTIONS.map((section) => {
            const visibleItems = section.items.filter((item) =>
              item.featureKey ? hasFeature(item.featureKey) : true
            );
            if (visibleItems.length === 0) return null;

            return (
              <div key={section.title} className="space-y-1">
                {!collapsed ? (
                  <div className="px-2.5 pb-1 text-xs font-sans font-semibold tracking-wider uppercase text-zinc-500">
                    {section.title}
                  </div>
                ) : (
                  <div className="mx-2 my-1.5 border-t border-white/10" />
                )}

                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.path}
                      to={item.path}
                      end={item.path === '/'}
                      onClick={closeMobileSidebar}
                      onMouseEnter={() => prefetchRoute(item.path)}
                      onFocus={() => prefetchRoute(item.path)}
                      title={collapsed ? item.name : undefined}
                      className={({ isActive }) =>
                        `group relative flex items-center ${
                          collapsed ? 'justify-center px-2 py-2.5' : 'space-x-2.5 px-2.5 py-2'
                        } rounded-lg text-xs font-medium transition-colors ${
                          isActive
                            ? 'bg-white/10 text-white'
                            : 'text-zinc-300 hover:text-white hover:bg-white/[0.06]'
                        }`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && (
                            <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r bg-teal-400" />
                          )}
                          <Icon
                            size={16}
                            strokeWidth={1.75}
                            className={
                              isActive
                                ? 'text-white shrink-0'
                                : 'text-zinc-400 group-hover:text-white shrink-0 transition-colors'
                            }
                          />
                          {!collapsed && <span className="truncate">{item.name}</span>}
                        </>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            );
          })}
          </div>
        </nav>

        {/* Clean Bottom User / Tenant Controls */}
        <div className="p-3 border-t border-white/10 shrink-0">
          {collapsed ? (
            <div
              title={`${user.name} (${user.role}) — ${user.org_name}`}
              className="w-full flex items-center justify-center py-1 relative"
            >
              <Avatar name={user.name} userId={user.id} avatarUrl={user.avatar_url} size="sm" />
              <span className="w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-[#111318] absolute bottom-0.5 right-3.5" />
            </div>
          ) : (
            <div className="px-2.5 py-2 rounded-lg bg-white/[0.04] border border-white/10 flex items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2.5 min-w-0">
                <Avatar name={user.name} userId={user.id} avatarUrl={user.avatar_url} size="sm" />
                <div className="min-w-0">
                  <div className="font-medium text-white truncate">{user.name}</div>
                  <div className="text-[11px] font-sans text-zinc-400 truncate">
                    {user.role} • {user.org_name}
                  </div>
                </div>
              </div>
              <span
                className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
                title="Active Tenant Session"
              />
            </div>
          )}
        </div>
      </aside>
    );
  };

  return (
    <>
      <div className="hidden lg:flex h-full shrink-0">{renderAside(false)}</div>

      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex bg-black/60 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeMobileSidebar();
          }}
        >
          <div className="h-full shadow-2xl">{renderAside(true)}</div>
        </div>
      )}
    </>
  );
};
