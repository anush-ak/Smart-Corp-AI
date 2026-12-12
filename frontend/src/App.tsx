import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { PermissionsProvider, usePermissions } from './context/PermissionsContext';
import { ThemeProvider } from './context/ThemeContext';
import { WorkspaceControlsProvider } from './context/WorkspaceControlsContext';
import { LayoutProvider, useLayout } from './components/ui/LayoutContext';
import { Sidebar } from './components/Sidebar';
import { TopNav } from './components/TopNav';
import { GlobalControlsBar } from './components/GlobalControlsBar';
import { AdminCreateModal } from './components/AdminCreateModal';
import { ToastViewport } from './components/ui/Primitives';
import { LoginPage } from './pages/LoginPage';

const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const MyWorkspacePage = lazy(() => import('./pages/MyWorkspacePage').then((m) => ({ default: m.MyWorkspacePage })));
const ProjectsPage = lazy(() => import('./pages/ProjectsPage').then((m) => ({ default: m.ProjectsPage })));
const TaskBoardPage = lazy(() => import('./pages/TaskBoardPage').then((m) => ({ default: m.TaskBoardPage })));
const SmartCalendarPage = lazy(() => import('./pages/SmartCalendarPage').then((m) => ({ default: m.SmartCalendarPage })));
const AssistantPage = lazy(() => import('./pages/AssistantPage').then((m) => ({ default: m.AssistantPage })));
const KnowledgeChatPage = lazy(() => import('./pages/KnowledgeChatPage').then((m) => ({ default: m.KnowledgeChatPage })));
const DataAnalystPage = lazy(() => import('./pages/DataAnalystPage').then((m) => ({ default: m.DataAnalystPage })));
const MeetingConverterPage = lazy(() => import('./pages/MeetingConverterPage').then((m) => ({ default: m.MeetingConverterPage })));
const ProjectIntelligencePage = lazy(() => import('./pages/ProjectIntelligencePage').then((m) => ({ default: m.ProjectIntelligencePage })));
const EmailWriterPage = lazy(() => import('./pages/EmailWriterPage').then((m) => ({ default: m.EmailWriterPage })));
const TeamManagementPage = lazy(() => import('./pages/TeamManagementPage').then((m) => ({ default: m.TeamManagementPage })));
const DepartmentsPage = lazy(() => import('./pages/DepartmentsPage').then((m) => ({ default: m.DepartmentsPage })));
const ApprovalsPage = lazy(() => import('./pages/ApprovalsPage').then((m) => ({ default: m.ApprovalsPage })));
const LeaveManagementPage = lazy(() => import('./pages/LeaveManagementPage').then((m) => ({ default: m.LeaveManagementPage })));
const PayrollPage = lazy(() => import('./pages/PayrollPage').then((m) => ({ default: m.PayrollPage })));
const AuditTrailPage = lazy(() => import('./pages/AuditTrailPage').then((m) => ({ default: m.AuditTrailPage })));
const UserManagementPage = lazy(() => import('./pages/UserManagementPage').then((m) => ({ default: m.UserManagementPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));

const RouteFallback: React.FC = () => (
  <div className="flex-1 flex flex-col items-center justify-center bg-[#FAF9F6] dark:bg-[#09090B] space-y-2.5">
    <Loader2 size={20} className="animate-spin text-teal-600" strokeWidth={1.75} />
    <span className="text-xs font-mono text-text-muted">Loading module...</span>
  </div>
);

const ProtectedLayout: React.FC = () => {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="h-screen w-screen bg-[#FAF9F6] dark:bg-[#09090B] flex flex-col items-center justify-center space-y-3">
        <Loader2 size={24} className="animate-spin text-teal-600" strokeWidth={1.75} />
        <span className="text-xs text-text-muted font-mono">Loading workspace...</span>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  return (
    <LayoutProvider>
      <WorkspaceControlsProvider>
        <div className="print-container flex h-screen w-screen overflow-hidden bg-[#FAF9F6] dark:bg-[#09090B] text-text-primary">
          <Sidebar />
          <div className="print-container flex-1 flex flex-col overflow-hidden min-w-0 bg-[#FAF9F6] dark:bg-[#09090B]">
            <TopNav />
            <GlobalControlsBar />
            <div className="print-container flex-1 flex flex-col overflow-hidden min-w-0">
              <Suspense fallback={<RouteFallback />}>
                <Outlet />
              </Suspense>
            </div>
          </div>
          <AdminCreateModal />
          <ToastViewport />
        </div>
      </WorkspaceControlsProvider>
    </LayoutProvider>
  );
};

const ProtectedFeatureRoute: React.FC<{
  featureKey: string;
  children: React.ReactNode;
}> = ({ featureKey, children }) => {
  const { hasFeature, isLoaded } = usePermissions();
  const { pushToast } = useLayout();
  const warnedRef = React.useRef<string | null>(null);

  const allowed = isLoaded ? hasFeature(featureKey) : true;

  React.useEffect(() => {
    if (isLoaded && !allowed && warnedRef.current !== featureKey) {
      warnedRef.current = featureKey;
      pushToast({
        tone: 'error',
        title: 'Module Restricted',
        message: 'This module is disabled for your role by the Workspace Admin',
      });
    } else if (allowed) {
      warnedRef.current = null;
    }
  }, [isLoaded, allowed, featureKey, pushToast]);

  if (!isLoaded) {
    return <RouteFallback />;
  }
  if (!allowed) {
    return <Navigate to="/overview" replace />;
  }
  return <>{children}</>;
};

export const App: React.FC = () => {
  return (
    <ThemeProvider>
      <AuthProvider>
        <PermissionsProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/login" element={<LoginPage />} />

              <Route element={<ProtectedLayout />}>
                {/* Workspace */}
                <Route path="/" element={<DashboardPage />} />
                <Route path="/overview" element={<DashboardPage />} />
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route
                  path="/workspace"
                  element={
                    <ProtectedFeatureRoute featureKey="my_workspace">
                      <MyWorkspacePage />
                    </ProtectedFeatureRoute>
                  }
                />
                <Route
                  path="/projects"
                  element={
                    <ProtectedFeatureRoute featureKey="projects">
                      <ProjectsPage />
                    </ProtectedFeatureRoute>
                  }
                />
                <Route
                  path="/tasks"
                  element={
                    <ProtectedFeatureRoute featureKey="tasks">
                      <TaskBoardPage />
                    </ProtectedFeatureRoute>
                  }
                />
                <Route
                  path="/calendar"
                  element={
                    <ProtectedFeatureRoute featureKey="calendar">
                      <SmartCalendarPage />
                    </ProtectedFeatureRoute>
                  }
                />

                {/* Intelligence */}
                <Route
                  path="/assistant"
                  element={
                    <ProtectedFeatureRoute featureKey="ai_assistant">
                      <AssistantPage />
                    </ProtectedFeatureRoute>
                  }
                />
                <Route
                  path="/knowledge"
                  element={
                    <ProtectedFeatureRoute featureKey="company_brain">
                      <KnowledgeChatPage />
                    </ProtectedFeatureRoute>
                  }
                />
                <Route path="/company-brain" element={<Navigate to="/knowledge" replace />} />
                <Route
                  path="/data-analyst"
                  element={
                    <ProtectedFeatureRoute featureKey="data_analyst">
                      <DataAnalystPage />
                    </ProtectedFeatureRoute>
                  }
                />
                <Route
                  path="/meetings"
                  element={
                    <ProtectedFeatureRoute featureKey="meeting_intelligence">
                      <MeetingConverterPage />
                    </ProtectedFeatureRoute>
                  }
                />
                <Route
                  path="/project-intelligence"
                  element={
                    <ProtectedFeatureRoute featureKey="project_intelligence">
                      <ProjectIntelligencePage />
                    </ProtectedFeatureRoute>
                  }
                />
                <Route
                  path="/email-writer"
                  element={
                    <ProtectedFeatureRoute featureKey="ai_assistant">
                      <EmailWriterPage />
                    </ProtectedFeatureRoute>
                  }
                />

                {/* People & Operations */}
                <Route
                  path="/team"
                  element={
                    <ProtectedFeatureRoute featureKey="team_management">
                      <TeamManagementPage />
                    </ProtectedFeatureRoute>
                  }
                />
                <Route
                  path="/departments"
                  element={
                    <ProtectedFeatureRoute featureKey="departments">
                      <DepartmentsPage />
                    </ProtectedFeatureRoute>
                  }
                />
                <Route
                  path="/approvals"
                  element={
                    <ProtectedFeatureRoute featureKey="approvals">
                      <ApprovalsPage />
                    </ProtectedFeatureRoute>
                  }
                />
                <Route
                  path="/leaves"
                  element={
                    <ProtectedFeatureRoute featureKey="leave_management">
                      <LeaveManagementPage />
                    </ProtectedFeatureRoute>
                  }
                />
                <Route
                  path="/payroll"
                  element={
                    <ProtectedFeatureRoute featureKey="payroll">
                      <PayrollPage />
                    </ProtectedFeatureRoute>
                  }
                />

                {/* Administration */}
                <Route
                  path="/audit"
                  element={
                    <ProtectedFeatureRoute featureKey="audit_trail">
                      <AuditTrailPage />
                    </ProtectedFeatureRoute>
                  }
                />
                <Route
                  path="/users"
                  element={
                    <ProtectedFeatureRoute featureKey="admin_access_control">
                      <UserManagementPage />
                    </ProtectedFeatureRoute>
                  }
                />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/profile" element={<SettingsPage />} />
              </Route>

              <Route path="*" element={<Navigate to="/overview" replace />} />
            </Routes>
          </BrowserRouter>
        </PermissionsProvider>
      </AuthProvider>
    </ThemeProvider>
  );
};

export default App;
