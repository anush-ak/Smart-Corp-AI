import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { UserCog, Plus, Search, Edit3, Shield } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useWorkspaceControls } from '../context/WorkspaceControlsContext';
import { useLayout } from '../components/ui/LayoutContext';
import { API_BASE_URL } from '../config';
import {
  PageHeader,
  Card,
  Badge,
  Button,
  Modal,
  Avatar,
  ErrorBanner,
  LoadingState,
} from '../components/ui/Primitives';
import { Role, User } from '../types';

const ROLE_TONE: Record<string, 'teal' | 'sky' | 'amber' | 'emerald'> = {
  Admin: 'teal',
  Manager: 'sky',
  HR: 'amber',
  Employee: 'emerald',
};

export const UserManagementPage: React.FC = () => {
  const { user, token } = useAuth();
  const { searchQuery: globalSearch, registerExport } = useWorkspaceControls();
  const { openCreateModal, pushToast } = useLayout();

  const [users, setUsers] = useState<User[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const [editTarget, setEditTarget] = useState<User | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState<Role>('Employee');
  const [editDept, setEditDept] = useState('');
  const [editDesig, setEditDesig] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [editResetPw, setEditResetPw] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const isAdmin = user?.role === 'Admin';

  const fetchUsers = useCallback(async () => {
    if (!token) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/users`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`Failed to fetch users (${res.status})`);
      setUsers(await res.json());
    } catch (err: any) {
      setError(err.message || 'Unable to load users.');
    } finally {
      setIsLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  useEffect(() => {
    const onCreated = () => fetchUsers();
    window.addEventListener('smartcorp:entity-created', onCreated);
    return () => window.removeEventListener('smartcorp:entity-created', onCreated);
  }, [fetchUsers]);

  const openEdit = (u: User) => {
    setEditTarget(u);
    setEditName(u.name);
    setEditRole(u.role);
    setEditDept(u.department || 'Operations');
    setEditDesig(u.designation || u.role);
    setEditActive(u.is_active !== false);
    setEditResetPw('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !editTarget) return;
    setIsSaving(true);
    setError(null);
    try {
      const payload: Record<string, any> = {
        name: editName.trim(),
        department: editDept.trim(),
        designation: editDesig.trim(),
        is_active: editActive,
      };
      if (isAdmin) {
        payload.role = editRole;
        if (editResetPw.trim()) {
          if (editResetPw.trim().length < 8) throw new Error('Reset password must be at least 8 characters.');
          payload.reset_password = editResetPw.trim();
        }
      }
      const res = await fetch(`${API_BASE_URL}/api/users/${editTarget.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Update failed.');
      }
      setEditTarget(null);
      pushToast({ tone: 'success', title: 'User Account Updated' });
      fetchUsers();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsSaving(false);
    }
  };

  const filtered = useMemo(() => {
    const activeSearch = (search || globalSearch).trim().toLowerCase();
    if (!activeSearch) return users;
    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(activeSearch) ||
        u.email.toLowerCase().includes(activeSearch) ||
        u.role.toLowerCase().includes(activeSearch) ||
        (u.department || '').toLowerCase().includes(activeSearch)
    );
  }, [users, search, globalSearch]);

  useEffect(() => {
    registerExport(() => ({
      filename: 'smartcorp_users.csv',
      rows: filtered.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        department: u.department || '',
        designation: u.designation || '',
        active: u.is_active !== false ? 'Active' : 'Inactive',
      })),
    }));
  }, [registerExport, filtered]);

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-canvas">
      <PageHeader
        title="User Management"
        subtitle="Manage organization accounts, role assignments, departments, and account status"
        icon={UserCog}
        badge={<Badge tone="neutral">{users.length} Accounts</Badge>}
        actions={
          <Button variant="primary" size="sm" onClick={() => openCreateModal('user')}>
            <Plus size={14} /> Add User
          </Button>
        }
      />

      <div className="px-5 sm:px-6 py-3 border-b border-border bg-surface flex items-center justify-between gap-3">
        <div className="relative">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search users by name, email, role..."
            className="pl-8 pr-3 py-1.5 bg-canvas border border-border rounded-lg text-xs w-64"
          />
        </div>
        <div className="text-[11px] font-mono text-text-muted flex items-center gap-1.5">
          <Shield size={13} className="text-teal-600" />
          <span>Role changes & creations are logged in Audit Trail</span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-5 sm:p-6">
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        {isLoading ? (
          <LoadingState label="Loading organization users..." />
        ) : (
          <Card className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-subtle/60 text-[10px] font-mono uppercase text-text-muted">
                  <th className="py-3 px-4">User</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Department</th>
                  <th className="py-3 px-4">Designation</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((u) => (
                  <tr key={u.id} className="hover:bg-subtle/40">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5">
                        <Avatar name={u.name} userId={u.id} avatarUrl={u.avatar_url} size="sm" />
                        <div>
                          <div className="font-semibold text-text-primary">{u.name}</div>
                          <div className="text-[11px] font-mono text-text-muted">{u.email}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <Badge tone={ROLE_TONE[u.role] || 'neutral'}>{u.role}</Badge>
                    </td>
                    <td className="py-3 px-4 text-text-muted">{u.department || 'Operations'}</td>
                    <td className="py-3 px-4 text-text-muted">{u.designation || u.role}</td>
                    <td className="py-3 px-4">
                      <Badge tone={u.is_active !== false ? 'emerald' : 'rose'}>
                        {u.is_active !== false ? 'Active' : 'Inactive'}
                      </Badge>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <Button variant="secondary" size="sm" onClick={() => openEdit(u)}>
                        <Edit3 size={12} /> Edit
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </div>

      <Modal
        open={!!editTarget}
        onClose={() => setEditTarget(null)}
        title={`Edit Account — ${editTarget?.name}`}
        subtitle={editTarget?.email}
        icon={UserCog}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSave} className="space-y-3.5 text-xs">
          <div>
            <label className="block font-medium mb-1">Full Name</label>
            <input
              type="text"
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="w-full bg-canvas border border-border rounded-lg px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Department</label>
              <input
                type="text"
                value={editDept}
                onChange={(e) => setEditDept(e.target.value)}
                className="w-full bg-canvas border border-border rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Designation</label>
              <input
                type="text"
                value={editDesig}
                onChange={(e) => setEditDesig(e.target.value)}
                className="w-full bg-canvas border border-border rounded-lg px-3 py-2"
              />
            </div>
          </div>
          {isAdmin && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Role</label>
                  <select
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as Role)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2"
                  >
                    <option value="Employee">Employee</option>
                    <option value="Manager">Manager</option>
                    <option value="HR">HR</option>
                    <option value="Admin">Admin</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Account Status</label>
                  <select
                    value={editActive ? 'active' : 'inactive'}
                    onChange={(e) => setEditActive(e.target.value === 'active')}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Deactivated</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Reset Password (Optional)</label>
                <input
                  type="password"
                  value={editResetPw}
                  onChange={(e) => setEditResetPw(e.target.value)}
                  placeholder="Leave blank to keep existing"
                  className="w-full bg-canvas border border-border rounded-lg px-3 py-2"
                />
              </div>
            </>
          )}
          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button variant="secondary" onClick={() => setEditTarget(null)}>Cancel</Button>
            <Button type="submit" variant="primary" isLoading={isSaving}>Save Changes</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
