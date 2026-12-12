export const routeLoaders = {
  '/': () => import('../pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
  '/overview': () => import('../pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
  '/dashboard': () => import('../pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
  '/workspace': () => import('../pages/MyWorkspacePage').then((m) => ({ default: m.MyWorkspacePage })),
  '/projects': () => import('../pages/ProjectsPage').then((m) => ({ default: m.ProjectsPage })),
  '/tasks': () => import('../pages/TaskBoardPage').then((m) => ({ default: m.TaskBoardPage })),
  '/calendar': () => import('../pages/SmartCalendarPage').then((m) => ({ default: m.SmartCalendarPage })),
  '/assistant': () => import('../pages/AssistantPage').then((m) => ({ default: m.AssistantPage })),
  '/knowledge': () => import('../pages/KnowledgeChatPage').then((m) => ({ default: m.KnowledgeChatPage })),
  '/data-analyst': () => import('../pages/DataAnalystPage').then((m) => ({ default: m.DataAnalystPage })),
  '/meetings': () => import('../pages/MeetingConverterPage').then((m) => ({ default: m.MeetingConverterPage })),
  '/project-intelligence': () => import('../pages/ProjectIntelligencePage').then((m) => ({ default: m.ProjectIntelligencePage })),
  '/email-writer': () => import('../pages/EmailWriterPage').then((m) => ({ default: m.EmailWriterPage })),
  '/team': () => import('../pages/TeamManagementPage').then((m) => ({ default: m.TeamManagementPage })),
  '/departments': () => import('../pages/DepartmentsPage').then((m) => ({ default: m.DepartmentsPage })),
  '/approvals': () => import('../pages/ApprovalsPage').then((m) => ({ default: m.ApprovalsPage })),
  '/leaves': () => import('../pages/LeaveManagementPage').then((m) => ({ default: m.LeaveManagementPage })),
  '/payroll': () => import('../pages/PayrollPage').then((m) => ({ default: m.PayrollPage })),
  '/audit': () => import('../pages/AuditTrailPage').then((m) => ({ default: m.AuditTrailPage })),
  '/users': () => import('../pages/UserManagementPage').then((m) => ({ default: m.UserManagementPage })),
  '/settings': () => import('../pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
} as const;

const prefetched = new Set<string>();

export function prefetchRoute(path: string): void {
  const loader = (routeLoaders as Record<string, () => Promise<unknown>>)[path];
  if (!loader || prefetched.has(path)) return;
  prefetched.add(path);
  loader().catch(() => {
    prefetched.delete(path);
  });
}
