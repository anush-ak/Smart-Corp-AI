import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Settings,
  User as UserIcon,
  Shield,
  Sun,
  Moon,
  Building2,
  CheckCircle2,
  Camera,
  Trash2,
  Lock,
  Save,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useLayout } from '../components/ui/LayoutContext';
import { API_BASE_URL } from '../config';
import { PageHeader, Card, Badge, Button, Avatar, ErrorBanner } from '../components/ui/Primitives';
import { RbacMatrixResponse, Role } from '../types';

export const SettingsPage: React.FC = () => {
  const { user, token, logout, updateUserState } = useAuth();
  const { theme, setTheme } = useTheme();
  const { pushToast } = useLayout();

  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [designation, setDesignation] = useState(user?.designation || user?.role || '');
  const [department, setDepartment] = useState(user?.department || 'Operations');
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [isSavingPw, setIsSavingPw] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [rbacData, setRbacData] = useState<RbacMatrixResponse | null>(null);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);

  const fetchRbacMatrix = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/settings/rbac`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setRbacData(await res.json());
      }
    } catch {
      // ignore
    }
  }, [token]);

  useEffect(() => {
    fetchRbacMatrix();
  }, [fetchRbacMatrix]);

  const handleToggleRbac = async (role: Role, permissionKey: string, currentVal: boolean) => {
    if (!token || user?.role !== 'Admin') return;
    const toggleId = `${role}:${permissionKey}`;
    setTogglingKey(toggleId);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/settings/rbac`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role,
          permission_key: permissionKey,
          enabled: !currentVal,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || 'Failed to update RBAC policy.');
      }
      setRbacData(data);
      pushToast({
        tone: 'success',
        title: 'RBAC Policy Updated',
        message: `${role} • ${permissionKey} set to ${!currentVal ? 'Enabled' : 'Restricted'} (Audit Trail logged).`,
      });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setTogglingKey(null);
    }
  };

  if (!user) return null;

  const handleAvatarSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setError(null);

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Please choose a PNG, JPG, or WEBP image.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('Profile image must be 2 MB or smaller.');
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    setAvatarPreview(previewUrl);
    setIsUploadingAvatar(true);

    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(`${API_BASE_URL}/api/profile/avatar`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Failed to upload profile picture.');
      }
      const updatedUser = await res.json();
      updateUserState(updatedUser);
      setAvatarPreview(null);
      pushToast({ tone: 'success', title: 'Profile Picture Updated' });
    } catch (err: any) {
      setError(err.message);
      setAvatarPreview(null);
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!token) return;
    setIsUploadingAvatar(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/profile/avatar`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Failed to remove profile picture.');
      updateUserState(await res.json());
      setAvatarPreview(null);
      pushToast({ tone: 'info', title: 'Profile Picture Removed' });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setIsSavingProfile(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/profile`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim() || null,
          bio: bio.trim() || null,
          designation: designation.trim() || null,
          department: department.trim() || null,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Failed to save profile.');
      }
      updateUserState(await res.json());
      pushToast({ tone: 'success', title: 'Profile Saved' });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    setIsSavingPw(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/profile/password`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Password update failed.');
      }
      setCurrentPassword('');
      setNewPassword('');
      pushToast({ tone: 'success', title: 'Password Updated' });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsSavingPw(false);
    }
  };

  const permissions = [
    { capability: 'Dashboard & Workspace Overview', allowed: true },
    { capability: 'SmartCorp AI Assistant & Company Brain', allowed: true },
    { capability: 'Data Analyst (CSV / Excel)', allowed: true },
    { capability: 'Smart Calendar & Leave Application', allowed: true },
    { capability: 'Personal Payslips & PDF Download', allowed: true },
    { capability: 'Meeting Intelligence & Task Creation', allowed: user.role === 'Admin' || user.role === 'Manager' },
    { capability: 'Company Brain Document Upload', allowed: user.role === 'Admin' || user.role === 'HR' },
    { capability: 'Leave & Task Approvals', allowed: user.role === 'Admin' || user.role === 'Manager' || user.role === 'HR' },
    { capability: 'Payroll Management Console', allowed: user.role === 'Admin' || user.role === 'HR' },
    { capability: 'Tenant Audit Trail Inspection', allowed: user.role === 'Admin' || user.role === 'Manager' },
  ];

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-canvas">
      <PageHeader
        title="Profile & Settings"
        subtitle="Manage your profile picture, personal details, password, appearance, and role scope"
        icon={Settings}
      />

      <div className="flex-1 overflow-y-auto p-5 sm:p-6">
        <div className="max-w-4xl mx-auto space-y-6">
          {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

          {/* Avatar & Profile Form */}
          <Card className="p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center space-x-2">
                <UserIcon size={15} className="text-teal-600" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-text-primary">
                  Profile & Avatar
                </h2>
              </div>
              <Badge tone="teal">{user.role}</Badge>
            </div>

            <div className="flex flex-wrap items-center gap-4 pb-4 border-b border-border">
              {avatarPreview ? (
                <img src={avatarPreview} alt="Preview" className="w-16 h-16 rounded-full object-cover border border-border" />
              ) : (
                <Avatar name={user.name} userId={user.id} avatarUrl={user.avatar_url} size="xl" />
              )}

              <div className="space-y-1.5">
                <div className="text-sm font-semibold text-text-primary">{user.name}</div>
                <div className="text-xs font-mono text-text-muted">
                  {user.email} • <Building2 size={11} className="inline" /> {user.org_name}
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={handleAvatarSelect}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    isLoading={isUploadingAvatar}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Camera size={13} />
                    <span>{user.has_avatar ? 'Change Picture' : 'Upload Picture'}</span>
                  </Button>
                  {user.has_avatar && (
                    <Button variant="danger" size="sm" isLoading={isUploadingAvatar} onClick={handleRemoveAvatar}>
                      <Trash2 size={13} />
                      <span>Remove</span>
                    </Button>
                  )}
                  <span className="text-[10px] font-mono text-text-muted">PNG, JPG, WEBP up to 2MB</span>
                </div>
              </div>
            </div>

            <form onSubmit={handleProfileSave} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Phone</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+1 (555) 010-9922"
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Designation</label>
                  <input
                    type="text"
                    value={designation}
                    disabled={user.role === 'Employee'}
                    onChange={(e) => setDesignation(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Department</label>
                  <input
                    type="text"
                    value={department}
                    disabled={user.role !== 'Admin' && user.role !== 'HR'}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs disabled:opacity-60"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Bio / Working Focus</label>
                <textarea
                  rows={2}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Briefly describe your role or focus areas..."
                  className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs"
                />
              </div>
              <div className="flex justify-end">
                <Button type="submit" variant="primary" size="sm" isLoading={isSavingProfile}>
                  <Save size={13} /> Save Profile
                </Button>
              </div>
            </form>
          </Card>

          {/* Security: Password Change */}
          <Card className="p-6 space-y-4">
            <div className="flex items-center space-x-2 border-b border-border pb-3">
              <Lock size={15} className="text-teal-600" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-text-primary">
                Account Security
              </h2>
            </div>
            <form onSubmit={handlePasswordChange} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
              <div>
                <label className="block font-medium mb-1">Current Password</label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full bg-canvas border border-border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">New Password (min 8 chars)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full bg-canvas border border-border rounded-lg px-3 py-2"
                />
              </div>
              <Button type="submit" variant="secondary" isLoading={isSavingPw}>
                Update Password
              </Button>
            </form>
          </Card>

          {/* Appearance */}
          <Card className="p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-text-primary">
                Interface Appearance
              </h2>
              <Badge tone="neutral">{theme.toUpperCase()}</Badge>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setTheme('light')}
                className={`p-4 rounded-xl border text-left transition-colors cursor-pointer flex items-center justify-between ${
                  theme === 'light' ? 'bg-elevated border-teal-600' : 'bg-canvas border-border hover:bg-subtle'
                }`}
              >
                <div className="flex items-center space-x-3">
                  <Sun size={16} className="text-amber-500" />
                  <div>
                    <div className="text-xs font-semibold text-text-primary">Enterprise Light</div>
                    <div className="text-[11px] text-text-muted">Crisp off-white workspace with deep navy sidebar</div>
                  </div>
                </div>
                {theme === 'light' && <CheckCircle2 size={15} className="text-teal-600" />}
              </button>

              <button
                type="button"
                onClick={() => setTheme('dark')}
                className={`p-4 rounded-xl border text-left transition-colors cursor-pointer flex items-center justify-between ${
                  theme === 'dark' ? 'bg-elevated border-teal-600' : 'bg-canvas border-border hover:bg-subtle'
                }`}
              >
                <div className="flex items-center space-x-3">
                  <Moon size={16} className="text-teal-400" />
                  <div>
                    <div className="text-xs font-semibold text-text-primary">Obsidian Dark</div>
                    <div className="text-[11px] text-text-muted">Low-glare dark workspace</div>
                  </div>
                </div>
                {theme === 'dark' && <CheckCircle2 size={15} className="text-teal-600" />}
              </button>
            </div>
          </Card>

          {/* Interactive RBAC Matrix (Rippling-Style Governance) */}
          <Card className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
              <div className="flex items-center space-x-2">
                <Shield size={15} className="text-emerald-600" />
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-text-primary">
                    Role-Based Access Scope
                  </h2>
                  <p className="text-[11px] text-text-muted mt-0.5">
                    {user.role === 'Admin'
                      ? 'Interactive Rippling-style RBAC matrix — toggles persist in PostgreSQL and record to Audit Trail.'
                      : 'Active capability scope for your role. Contact an Admin to modify organizational permissions.'}
                  </p>
                </div>
              </div>
              <Badge tone={user.role === 'Admin' ? 'teal' : 'neutral'}>
                {user.role === 'Admin' ? 'Admin Editable' : `Scope: ${user.role}`}
              </Badge>
            </div>

            {rbacData ? (
              user.role === 'Admin' ? (
                <div className="overflow-x-auto rounded-xl border border-border">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-border bg-subtle/60 text-[10px] font-mono uppercase text-text-muted">
                        <th className="py-2.5 px-3.5">Capability</th>
                        {rbacData.roles.map((r) => (
                          <th key={r} className="py-2.5 px-3 text-center">
                            {r}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {rbacData.capabilities.map((cap) => (
                        <tr key={cap.key} className="hover:bg-subtle/30">
                          <td className="py-2.5 px-3.5">
                            <div className="font-medium text-text-primary">{cap.label}</div>
                            <div className="text-[10px] font-mono text-text-muted">
                              {cap.category} • {cap.key}
                            </div>
                          </td>
                          {rbacData.roles.map((r) => {
                            const enabled = Boolean(rbacData.matrix[r]?.[cap.key]);
                            const isLocked = r === 'Admin' && cap.key === 'users.manage';
                            const busy = togglingKey === `${r}:${cap.key}`;
                            return (
                              <td key={`${r}-${cap.key}`} className="py-2.5 px-3 text-center">
                                <button
                                  type="button"
                                  disabled={isLocked || busy}
                                  onClick={() => handleToggleRbac(r, cap.key, enabled)}
                                  title={
                                    isLocked
                                      ? 'Admin governance lock'
                                      : `Toggle ${cap.label} for ${r}`
                                  }
                                  className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                    enabled ? 'bg-teal-600' : 'bg-zinc-300 dark:bg-zinc-700'
                                  }`}
                                >
                                  <span
                                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                                      enabled ? 'translate-x-4' : 'translate-x-1'
                                    }`}
                                  />
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  {rbacData.capabilities.map((cap) => {
                    const allowed = Boolean(rbacData.matrix[user.role]?.[cap.key]);
                    return (
                      <div
                        key={cap.key}
                        className="p-3 rounded-lg bg-canvas border border-border flex items-center justify-between gap-2"
                      >
                        <span className="text-text-primary">{cap.label}</span>
                        <Badge tone={allowed ? 'emerald' : 'neutral'}>
                          {allowed ? 'Enabled' : 'Restricted'}
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              )
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                {permissions.map((perm) => (
                  <div
                    key={perm.capability}
                    className="p-3 rounded-lg bg-canvas border border-border flex items-center justify-between gap-2"
                  >
                    <span className="text-text-primary">{perm.capability}</span>
                    <Badge tone={perm.allowed ? 'emerald' : 'neutral'}>
                      {perm.allowed ? 'Enabled' : 'Restricted'}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5 flex items-center justify-end">
            <Button variant="danger" size="sm" onClick={logout}>
              Sign Out
            </Button>
          </Card>
        </div>
      </div>
    </div>
  );
};
