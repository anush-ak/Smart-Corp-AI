import React, { useEffect, useState } from 'react';
import {
  PlusCircle,
  CheckSquare,
  FolderKanban,
  UserPlus,
  Building2,
  FileUp,
  Megaphone,
  AlertCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLayout, CreateEntityType } from './ui/LayoutContext';
import { Modal, Button } from './ui/Primitives';
import { API_BASE_URL } from '../config';
import { ProjectItem, TeamMember } from '../types';

export const AdminCreateModal: React.FC = () => {
  const { user, token } = useAuth();
  const { createModalOpen, closeCreateModal, createEntityDefault, pushToast } = useLayout();

  const [entity, setEntity] = useState<CreateEntityType>(createEntityDefault);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reference lists
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [projects, setProjects] = useState<ProjectItem[]>([]);

  // Task fields
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskProjectId, setTaskProjectId] = useState<string>('');
  const [taskAssigneeId, setTaskAssigneeId] = useState<string>('');
  const [taskPriority, setTaskPriority] = useState('Medium');
  const [taskHours, setTaskHours] = useState('4');
  const [taskDueDate, setTaskDueDate] = useState('');

  // Project fields
  const [projName, setProjName] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projDept, setProjDept] = useState('Engineering');
  const [projStatus, setProjStatus] = useState('In Progress');
  const [projDeadline, setProjDeadline] = useState('');

  // User fields
  const [userName, setUserName] = useState('');
  const [userEmail, setUserEmail] = useState('');
  const [userPassword, setUserPassword] = useState('');
  const [userRole, setUserRole] = useState('Employee');
  const [userDept, setUserDept] = useState('Engineering');
  const [userDesig, setUserDesig] = useState('');

  // Department fields
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [deptDesc, setDeptDesc] = useState('');
  const [deptHeadId, setDeptHeadId] = useState('');

  // Document fields
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docTitle, setDocTitle] = useState('');
  const [docCategory, setDocCategory] = useState('HR & People Ops');
  const [docAccess, setDocAccess] = useState('all');

  // Announcement fields
  const [annTitle, setAnnTitle] = useState('');
  const [annContent, setAnnContent] = useState('');
  const [annPriority, setAnnPriority] = useState('Important');

  const allowedEntities: Array<{ id: CreateEntityType; label: string; icon: React.FC<any> }> = [
    ...(user?.role === 'Admin' || user?.role === 'Manager'
      ? [
          { id: 'task' as const, label: 'Task', icon: CheckSquare },
          { id: 'project' as const, label: 'Project', icon: FolderKanban },
        ]
      : []),
    ...(user?.role === 'Admin' || user?.role === 'HR'
      ? [
          { id: 'user' as const, label: 'User', icon: UserPlus },
          { id: 'department' as const, label: 'Department', icon: Building2 },
          { id: 'document' as const, label: 'Document', icon: FileUp },
          { id: 'announcement' as const, label: 'Announcement', icon: Megaphone },
        ]
      : []),
  ];

  useEffect(() => {
    if (!createModalOpen) return;
    setError(null);
    const valid = allowedEntities.some((e) => e.id === createEntityDefault);
    setEntity(valid ? createEntityDefault : allowedEntities[0]?.id || 'task');

    if (token) {
      fetch(`${API_BASE_URL}/api/team`, { headers: { Authorization: `Bearer ${token}` } })
        .then((r) => (r.ok ? r.json() : []))
        .then((d) => setTeam(d))
        .catch(() => {});
      fetch(`${API_BASE_URL}/api/projects`, { headers: { Authorization: `Bearer ${token}` } })
        .then((r) => (r.ok ? r.json() : []))
        .then((d) => setProjects(d))
        .catch(() => {});
    }
  }, [createModalOpen, createEntityDefault, token]);

  if (!user || allowedEntities.length === 0) return null;

  const resetForms = () => {
    setTaskTitle('');
    setTaskDesc('');
    setTaskDueDate('');
    setProjName('');
    setProjDesc('');
    setProjDeadline('');
    setUserName('');
    setUserEmail('');
    setUserPassword('');
    setUserDesig('');
    setDeptName('');
    setDeptCode('');
    setDeptDesc('');
    setDocFile(null);
    setDocTitle('');
    setAnnTitle('');
    setAnnContent('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || isSubmitting) return;
    setError(null);
    setIsSubmitting(true);

    try {
      let endpoint = '';
      let init: RequestInit = { headers: { Authorization: `Bearer ${token}` } };

      if (entity === 'task') {
        if (taskTitle.trim().length < 2) throw new Error('Task title must be at least 2 characters.');
        endpoint = '/api/tasks';
        init = {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: taskTitle.trim(),
            description: taskDesc.trim() || null,
            project_id: taskProjectId ? Number(taskProjectId) : null,
            assignee_id: taskAssigneeId ? Number(taskAssigneeId) : null,
            priority: taskPriority,
            estimated_hours: Math.max(0.5, Number(taskHours) || 4),
            due_date: taskDueDate || null,
          }),
        };
      } else if (entity === 'project') {
        if (projName.trim().length < 2) throw new Error('Project name must be at least 2 characters.');
        endpoint = '/api/projects';
        init = {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: projName.trim(),
            description: projDesc.trim() || null,
            department: projDept.trim() || 'Operations',
            status: projStatus,
            deadline: projDeadline || null,
          }),
        };
      } else if (entity === 'user') {
        if (userName.trim().length < 2) throw new Error('Full name is required.');
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(userEmail.trim())) throw new Error('Enter a valid email address.');
        if (userPassword.length < 8) throw new Error('Password must be at least 8 characters.');
        endpoint = '/api/users';
        init = {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: userName.trim(),
            email: userEmail.trim(),
            password: userPassword,
            role: userRole,
            department: userDept.trim() || 'Operations',
            designation: userDesig.trim() || userRole,
          }),
        };
      } else if (entity === 'department') {
        if (deptName.trim().length < 2) throw new Error('Department name is required.');
        endpoint = '/api/departments';
        init = {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: deptName.trim(),
            code: deptCode.trim() || undefined,
            description: deptDesc.trim() || null,
            head_user_id: deptHeadId ? Number(deptHeadId) : null,
          }),
        };
      } else if (entity === 'document') {
        if (!docFile) throw new Error('Please choose a PDF, TXT, or MD file to upload.');
        const fd = new FormData();
        fd.append('file', docFile);
        if (docTitle.trim()) fd.append('title', docTitle.trim());
        fd.append('category', docCategory);
        fd.append('access_level', docAccess);
        endpoint = '/api/documents/upload';
        init = {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        };
      } else if (entity === 'announcement') {
        if (annTitle.trim().length < 3) throw new Error('Announcement title must be at least 3 characters.');
        if (annContent.trim().length < 5) throw new Error('Announcement message must be at least 5 characters.');
        endpoint = '/api/announcements';
        init = {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: annTitle.trim(),
            content: annContent.trim(),
            priority: annPriority,
          }),
        };
      }

      const res = await fetch(`${API_BASE_URL}${endpoint}`, init);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || `Operation failed (${res.status})`);
      }

      window.dispatchEvent(new CustomEvent('smartcorp:entity-created', { detail: { entity } }));
      pushToast({
        tone: 'success',
        title: `${entity.charAt(0).toUpperCase() + entity.slice(1)} Created`,
        message: 'Saved to PostgreSQL and synced across your organization.',
      });
      resetForms();
      closeCreateModal();
    } catch (err: any) {
      setError(err.message || 'Failed to save record.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      open={createModalOpen}
      onClose={closeCreateModal}
      title="Create New Workspace Record"
      subtitle="Role-authorized creation persisted to the organization database"
      icon={PlusCircle}
      maxWidth="max-w-xl"
    >
      <div className="space-y-4 text-xs">
        {/* Entity Switcher Pills */}
        <div className="flex flex-wrap gap-1.5 pb-3 border-b border-border">
          {allowedEntities.map((item) => {
            const Icon = item.icon;
            const active = entity === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setEntity(item.id);
                  setError(null);
                }}
                className={`inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'bg-teal-600 text-white border-teal-600'
                    : 'bg-subtle text-text-muted hover:text-text-primary border-border'
                }`}
              >
                <Icon size={13} strokeWidth={1.75} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-700 dark:text-rose-400 flex items-start space-x-2">
            <AlertCircle size={15} className="shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {entity === 'task' && (
            <>
              <div>
                <label className="block font-medium text-text-primary mb-1">
                  Task Title <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  placeholder="e.g., Implement OAuth token rotation audit"
                  className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary focus:outline-none focus:border-teal-600"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-text-primary mb-1">Project</label>
                  <select
                    value={taskProjectId}
                    onChange={(e) => setTaskProjectId(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  >
                    <option value="">General / Unlinked</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-text-primary mb-1">Assignee</label>
                  <select
                    value={taskAssigneeId}
                    onChange={(e) => setTaskAssigneeId(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  >
                    <option value="">Unassigned</option>
                    {team.map((m) => (
                      <option key={m.id} value={m.id}>{m.name} ({m.role})</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-text-primary mb-1">Priority</label>
                  <select
                    value={taskPriority}
                    onChange={(e) => setTaskPriority(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  >
                    <option value="Low">Low</option>
                    <option value="Medium">Medium</option>
                    <option value="High">High</option>
                    <option value="Urgent">Urgent</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-text-primary mb-1">Est. Hours</label>
                  <input
                    type="number"
                    min="0.5"
                    step="0.5"
                    value={taskHours}
                    onChange={(e) => setTaskHours(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs font-mono text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-medium text-text-primary mb-1">Due Date</label>
                  <input
                    type="date"
                    value={taskDueDate}
                    onChange={(e) => setTaskDueDate(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs font-mono text-text-primary"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-text-primary mb-1">Description</label>
                <textarea
                  rows={2}
                  value={taskDesc}
                  onChange={(e) => setTaskDesc(e.target.value)}
                  placeholder="Scope and acceptance criteria..."
                  className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                />
              </div>
            </>
          )}

          {entity === 'project' && (
            <>
              <div>
                <label className="block font-medium text-text-primary mb-1">
                  Project Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  placeholder="e.g., Q1 Zero-Trust Infrastructure Upgrade"
                  className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-text-primary mb-1">Department</label>
                  <input
                    type="text"
                    value={projDept}
                    onChange={(e) => setProjDept(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-medium text-text-primary mb-1">Status</label>
                  <select
                    value={projStatus}
                    onChange={(e) => setProjStatus(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  >
                    <option value="Planning">Planning</option>
                    <option value="In Progress">In Progress</option>
                    <option value="On Hold">On Hold</option>
                    <option value="Completed">Completed</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-text-primary mb-1">Target Deadline</label>
                  <input
                    type="date"
                    value={projDeadline}
                    onChange={(e) => setProjDeadline(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs font-mono text-text-primary"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-text-primary mb-1">Description</label>
                <textarea
                  rows={3}
                  value={projDesc}
                  onChange={(e) => setProjDesc(e.target.value)}
                  placeholder="Project objectives and deliverables..."
                  className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                />
              </div>
            </>
          )}

          {entity === 'user' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-text-primary mb-1">
                    Full Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={userName}
                    onChange={(e) => setUserName(e.target.value)}
                    placeholder="Jane Doe"
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-medium text-text-primary mb-1">
                    Work Email <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="email"
                    required
                    value={userEmail}
                    onChange={(e) => setUserEmail(e.target.value)}
                    placeholder="jane@acmecorp.com"
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-text-primary mb-1">
                    Temporary Password <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={userPassword}
                    onChange={(e) => setUserPassword(e.target.value)}
                    placeholder="Min 8 characters"
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-medium text-text-primary mb-1">
                    Role <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={userRole}
                    onChange={(e) => setUserRole(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  >
                    <option value="Employee">Employee</option>
                    <option value="Manager">Manager</option>
                    <option value="HR">HR</option>
                    {user.role === 'Admin' && <option value="Admin">Admin</option>}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-text-primary mb-1">Department</label>
                  <input
                    type="text"
                    value={userDept}
                    onChange={(e) => setUserDept(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-medium text-text-primary mb-1">Designation</label>
                  <input
                    type="text"
                    value={userDesig}
                    onChange={(e) => setUserDesig(e.target.value)}
                    placeholder="e.g., Senior Software Engineer"
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  />
                </div>
              </div>
            </>
          )}

          {entity === 'department' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-text-primary mb-1">
                    Department Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={deptName}
                    onChange={(e) => setDeptName(e.target.value)}
                    placeholder="e.g., Security & Compliance"
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-medium text-text-primary mb-1">Code</label>
                  <input
                    type="text"
                    value={deptCode}
                    onChange={(e) => setDeptCode(e.target.value)}
                    placeholder="SEC"
                    maxLength={10}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs font-mono uppercase text-text-primary"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-text-primary mb-1">Department Head</label>
                <select
                  value={deptHeadId}
                  onChange={(e) => setDeptHeadId(e.target.value)}
                  className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                >
                  <option value="">Unassigned</option>
                  {team.map((m) => (
                    <option key={m.id} value={m.id}>{m.name} ({m.role})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-text-primary mb-1">Description</label>
                <textarea
                  rows={2}
                  value={deptDesc}
                  onChange={(e) => setDeptDesc(e.target.value)}
                  placeholder="Department responsibilities..."
                  className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                />
              </div>
            </>
          )}

          {entity === 'document' && (
            <>
              <div>
                <label className="block font-medium text-text-primary mb-1">
                  Policy File (.pdf, .txt, .md) <span className="text-rose-500">*</span>
                </label>
                <input
                  type="file"
                  accept=".pdf,.txt,.md"
                  required
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setDocFile(f);
                    if (f && !docTitle) {
                      setDocTitle(f.name.replace(/\.[^.]+$/, '').replace(/_/g, ' '));
                    }
                  }}
                  className="w-full text-xs text-text-muted file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-medium file:bg-elevated file:text-text-primary bg-canvas rounded-lg p-2 border border-border"
                />
              </div>
              <div>
                <label className="block font-medium text-text-primary mb-1">Document Title</label>
                <input
                  type="text"
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  placeholder="e.g., 2026 Employee Handbook"
                  className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-text-primary mb-1">Category</label>
                  <select
                    value={docCategory}
                    onChange={(e) => setDocCategory(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  >
                    <option value="HR & People Ops">HR & People Ops</option>
                    <option value="Operations">Operations</option>
                    <option value="IT & Security">IT & Security</option>
                    <option value="Legal & Compliance">Legal & Compliance</option>
                    <option value="General Policy">General Policy</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-text-primary mb-1">Access Scope</label>
                  <select
                    value={docAccess}
                    onChange={(e) => setDocAccess(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  >
                    <option value="all">All Employees</option>
                    <option value="management">Admin & Managers Only</option>
                    <option value="hr_only">Admin & HR Only</option>
                    <option value="admin_only">Admin Only</option>
                  </select>
                </div>
              </div>
            </>
          )}

          {entity === 'announcement' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-text-primary mb-1">
                    Announcement Title <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={annTitle}
                    onChange={(e) => setAnnTitle(e.target.value)}
                    placeholder="e.g., Updated Hybrid Policy Effective Next Month"
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  />
                </div>
                <div>
                  <label className="block font-medium text-text-primary mb-1">Priority</label>
                  <select
                    value={annPriority}
                    onChange={(e) => setAnnPriority(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                  >
                    <option value="Normal">Normal</option>
                    <option value="Important">Important</option>
                    <option value="Urgent">Urgent</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium text-text-primary mb-1">
                  Message <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={4}
                  required
                  value={annContent}
                  onChange={(e) => setAnnContent(e.target.value)}
                  placeholder="Write the company-wide announcement..."
                  className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs text-text-primary"
                />
              </div>
            </>
          )}

          <div className="pt-3 border-t border-border flex items-center justify-end space-x-2">
            <Button variant="secondary" onClick={closeCreateModal} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={isSubmitting}>
              Create {entity.charAt(0).toUpperCase() + entity.slice(1)}
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  );
};
