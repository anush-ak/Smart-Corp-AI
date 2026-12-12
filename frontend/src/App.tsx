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
import { ToastViewport, SkeletonBlock } from './components/ui/Primitives';
import { LoginPage } from './pages/LoginPage';
import { routeLoaders } from './utils/routePrefetch';

const DashboardPage = lazy(routeLoaders['/overview']);
const MyWorkspacePage = lazy(routeLoaders['/workspace']);
const ProjectsPage = lazy(routeLoaders['/projects']);
const TaskBoardPage = lazy(routeLoaders['/tasks']);
const SmartCalendarPage = lazy(routeLoaders['/calendar']);
const AssistantPage = lazy(routeLoaders['/assistant']);
const KnowledgeChatPage = lazy(routeLoaders['/knowledge']);
const DataAnalystPage = lazy(routeLoaders['/data-analyst']);
const MeetingConverterPage = lazy(routeLoaders['/meetings']);
const ProjectIntelligencePage = lazy(routeLoaders['/project-intelligence']);
const EmailWriterPage = lazy(routeLoaders['/email-writer']);
const TeamManagementPage = lazy(routeLoaders['/team']);
const DepartmentsPage = lazy(routeLoaders['/departments']);
const ApprovalsPage = lazy(routeLoaders['/approvals']);
const LeaveManagementPage = lazy(routeLoaders['/leaves']);
const PayrollPage = lazy(routeLoaders['/payroll']);
const AuditTrailPage = lazy(routeLoaders['/audit']);
const UserManagementPage = lazy(routeLoaders['/users']);
const SettingsPage = lazy(routeLoaders['/settings']);

const RouteFallback: React.FC = () => (
  <div className="flex-1 p-6 space-y-5 bg-[#FAF9F6] dark:bg-[#09090B] overflow-hidden">
    <div className="flex items-center justify-between">
      <div className="space-y-2">
        <SkeletonBlock className="h-6 w-48" />
        <SkeletonBlock className="h-3.5 w-72" />
      </div>
      <SkeletonBlock className="h-8 w-28 rounded-lg" />
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <SkeletonBlock className="h-24 rounded-xl" />
      <SkeletonBlock className="h-24 rounded-xl" />
      <SkeletonBlock className="h-24 rounded-xl" />
      <SkeletonBlock className="h-24 rounded-xl" />
    </div>
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <SkeletonBlock className="h-64 rounded-xl" />
      <SkeletonBlock className="h-64 rounded-xl" />
    </div>
  </div>
);

const ProtectedLayout: React.FC = () => {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="h-screen w-screen bg-[#FAF9F6] dark:bg-[#09090B] flex flex-col items-center justify-center space-y-3">
        <Loader2 size={24} className="animate-spin text-teal-600" strokeWidth={1.75} />
        <span className="text-xs text-text-muted font-sans">Loading workspace...</span>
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
