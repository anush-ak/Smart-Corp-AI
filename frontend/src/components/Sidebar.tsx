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
import { useLayout } from './ui/LayoutContext';
import { Role } from '../types';

interface NavItem {
  name: string;
  path: string;
  icon: LucideIcon;
  allowedRoles: Role[];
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
        allowedRoles: ['Admin', 'Manager', 'HR', 'Employee'],
      },
      {
        name: 'My Workspace',
        path: '/workspace',
        icon: UserCircle,
        allowedRoles: ['Admin', 'Manager', 'HR', 'Employee'],
      },
      {
        name: 'Projects',
        path: '/projects',
        icon: FolderKanban,
        allowedRoles: ['Admin', 'Manager', 'HR', 'Employee'],
      },
      {
        name: 'Tasks',
        path: '/tasks',
        icon: CheckSquare,
        allowedRoles: ['Admin', 'Manager', 'HR', 'Employee'],
      },
      {
        name: 'Calendar',
        path: '/calendar',
        icon: CalendarDays,
        allowedRoles: ['Admin', 'Manager', 'HR', 'Employee'],
      },
    ],
  },
  {
    title: 'INTELLIGENCE',
    items: [
      {
        name: 'SmartCorp AI Assistant',
        path: '/assistant',
        icon: Bot,
        allowedRoles: ['Admin', 'Manager', 'HR', 'Employee'],
      },
      {
        name: 'Company Brain',
        path: '/knowledge',
        icon: BrainCircuit,
        allowedRoles: ['Admin', 'Manager', 'HR', 'Employee'],
      },
      {
        name: 'Data Analyst',
        path: '/data-analyst',
        icon: BarChart3,
        allowedRoles: ['Admin', 'Manager', 'HR', 'Employee'],
      },
      {
        name: 'Meeting Intelligence',
        path: '/meetings',
        icon: FileAudio,
        allowedRoles: ['Admin', 'Manager'],
      },
      {
        name: 'Project Intelligence',
        path: '/project-intelligence',
        icon: Activity,
        allowedRoles: ['Admin', 'Manager'],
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
        allowedRoles: ['Admin', 'Manager', 'HR', 'Employee'],
      },
      {
        name: 'Departments',
        path: '/departments',
        icon: Building2,
        allowedRoles: ['Admin', 'Manager', 'HR', 'Employee'],
      },
      {
        name: 'Approvals',
        path: '/approvals',
        icon: ClipboardCheck,
        allowedRoles: ['Admin', 'Manager', 'HR'],
      },
      {
        name: 'Leave Management',
        path: '/leaves',
        icon: CalendarCheck2,
        allowedRoles: ['Admin', 'Manager', 'HR', 'Employee'],
      },
      {
        name: 'Payroll',
        path: '/payroll',
        icon: Wallet,
        allowedRoles: ['Admin', 'Manager', 'HR', 'Employee'],
      },
    ],
  },
  {
    title: 'ADMINISTRATION',
    items: [
      {
        name: 'Audit Trail',
        path: '/audit',
        icon: ShieldCheck,
        allowedRoles: ['Admin', 'Manager'],
      },
      {
        name: 'User Management',
        path: '/users',
        icon: UserCog,
        allowedRoles: ['Admin', 'HR'],
      },
      {
        name: 'Settings',
        path: '/settings',
        icon: Settings,
        allowedRoles: ['Admin', 'Manager', 'HR', 'Employee'],
      },
    ],
  },
];

export const Sidebar: React.FC = () => {
  const { user } = useAuth();
  const { mobileSidebarOpen, closeMobileSidebar, sidebarCollapsed } = useLayout();

  if (!user) return null;

  const renderAside = (isMobileDrawer = false) => {
    const collapsed = !isMobileDrawer && sidebarCollapsed;

    return (
      <aside
        className={`${
          collapsed ? 'w-[72px]' : 'w-[240px]'
        } h-full flex flex-col bg-sidebar text-slate-200 border-r border-sidebar-border select-none shrink-0 transition-all duration-200`}
      >
        {/* Brand Header */}
        <div className="h-14 px-3.5 border-b border-sidebar-border flex items-center justify-between shrink-0">
          <div className="flex items-center space-x-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-teal-600 text-white flex items-center justify-center font-semibold text-xs tracking-tight shrink-0 shadow-xs">
              SC
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <div className="flex items-center space-x-1.5">
                  <span className="font-semibold text-sm text-white tracking-tight truncate">
                    Smart Corp AI
                  </span>
                </div>
                <div className="flex items-center space-x-1 text-[11px] text-slate-400 truncate">
                  <Building2 size={10} className="shrink-0 text-teal-400" strokeWidth={1.75} />
                  <span className="truncate">{user.org_name}</span>
                </div>
              </div>
            )}
          </div>

          {isMobileDrawer && (
            <button
              type="button"
              onClick={closeMobileSidebar}
              className="lg:hidden p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-sidebar-hover cursor-pointer"
              aria-label="Close navigation menu"
            >
              <X size={16} strokeWidth={1.75} />
            </button>
          )}
        </div>

        {/* Categorized Navigation */}
        <nav className="flex-1 px-2.5 py-4 space-y-5 overflow-y-auto">
          {NAV_SECTIONS.map((section) => {
            const visibleItems = section.items.filter((item) =>
              item.allowedRoles.includes(user.role)
            );
            if (visibleItems.length === 0) return null;

            return (
              <div key={section.title} className="space-y-1">
                {!collapsed ? (
                  <div className="px-2.5 pb-1 text-[10px] font-mono font-semibold uppercase tracking-wider text-slate-500">
                    {section.title}
                  </div>
                ) : (
                  <div className="mx-2 my-1.5 border-t border-sidebar-border" />
                )}

                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.path}
                      to={item.path}
                      end={item.path === '/'}
                      onClick={closeMobileSidebar}
                      title={collapsed ? item.name : undefined}
                      className={({ isActive }) =>
                        `group relative flex items-center ${
                          collapsed ? 'justify-center px-2 py-2.5' : 'space-x-2.5 px-2.5 py-2'
                        } rounded-lg text-xs font-medium transition-colors ${
                          isActive
                            ? 'bg-teal-600/15 text-white border border-teal-500/30'
                            : 'text-slate-400 hover:text-slate-100 hover:bg-sidebar-hover border border-transparent'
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
                                ? 'text-teal-400 shrink-0'
                                : 'text-slate-400 group-hover:text-slate-100 shrink-0 transition-colors'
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
        </nav>

        {/* Compact Workspace Tenant Footer (No standalone Sign Out button — Sign Out is in TopNav profile dropdown) */}
        <div className="p-3 border-t border-sidebar-border shrink-0">
          {collapsed ? (
            <div
              title={`${user.name} (${user.role}) — ${user.org_name}`}
              className="w-full flex items-center justify-center py-1"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
            </div>
          ) : (
            <div className="px-2.5 py-2 rounded-lg bg-slate-900/80 border border-sidebar-border flex items-center justify-between text-[11px]">
              <div className="min-w-0">
                <div className="font-medium text-slate-200 truncate">{user.name}</div>
                <div className="text-[10px] font-mono text-slate-400 truncate">
                  {user.role} • {user.department || 'Operations'}
                </div>
              </div>
              <span
                className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
                title="Authenticated Session Active"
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
          className="fixed inset-0 z-50 lg:hidden flex bg-slate-950/60 backdrop-blur-[1px]"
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
