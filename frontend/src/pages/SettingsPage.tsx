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
  RotateCcw,
  Users,
  Sliders,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePermissions } from '../context/PermissionsContext';
import { useTheme } from '../context/ThemeContext';
import { useLayout } from '../components/ui/LayoutContext';
import { API_BASE_URL } from '../config';
import { PageHeader, Card, Badge, Button, Avatar, ErrorBanner } from '../components/ui/Primitives';
import { FeatureCatalogItem, FeaturePermissionsMatrixResponse, Role } from '../types';

type OverrideChoice = 'inherit' | 'show' | 'hide';

async function compressAvatarToDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Could not decode selected image file.'));
      image.src = objectUrl;
    });

    const targetSize = 160;
    const minSide = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const sx = Math.max(0, Math.floor(((img.naturalWidth || img.width) - minSide) / 2));
    const sy = Math.max(0, Math.floor(((img.naturalHeight || img.height) - minSide) / 2));

    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable.');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, targetSize, targetSize);

    let dataUrl = canvas.toDataURL('image/webp', 0.85);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const SettingsPage: React.FC = () => {
  const { user, token, logout, updateUserState } = useAuth();
  const { catalog: myCatalog, hasFeature, refreshPermissions } = usePermissions();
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

  const [matrixData, setMatrixData] = useState<FeaturePermissionsMatrixResponse | null>(null);
  const [draftRoleMatrix, setDraftRoleMatrix] = useState<Record<Role, Record<string, boolean>> | null>(null);
  const [draftUserOverrides, setDraftUserOverrides] = useState<Record<string, Record<string, boolean>>>({});
  const [adminTab, setAdminTab] = useState<'roles' | 'users'>('roles');
  const [selectedOverrideEmail, setSelectedOverrideEmail] = useState<string>('');
  const [isSavingMatrix, setIsSavingMatrix] = useState(false);
  const [isLoadingMatrix, setIsLoadingMatrix] = useState(false);

  const syncMatrixState = useCallback((data: FeaturePermissionsMatrixResponse) => {
    setMatrixData(data);
    setDraftRoleMatrix(JSON.parse(JSON.stringify(data.role_matrix)));
    setDraftUserOverrides(JSON.parse(JSON.stringify(data.user_overrides || {})));
    if (data.users && data.users.length > 0) {
      setSelectedOverrideEmail((prev) => {
        if (prev && data.users.some((u) => u.email.toLowerCase() === prev.toLowerCase())) {
          return prev;
        }
        const nonAdmin = data.users.find((u) => u.role !== 'Admin');
        return (nonAdmin || data.users[0]).email.toLowerCase();
      });
    }
  }, []);

  const fetchPermissionMatrix = useCallback(async () => {
    if (!token || user?.role !== 'Admin') return;
    setIsLoadingMatrix(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/permissions/matrix`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        syncMatrixState(await res.json());
      }
    } catch {
      // ignore
    } finally {
      setIsLoadingMatrix(false);
    }
  }, [token, user?.role, syncMatrixState]);

  useEffect(() => {
    fetchPermissionMatrix();
  }, [fetchPermissionMatrix]);

  const handleToggleRoleFeature = (role: Role, featureKey: string) => {
    if (role === 'Admin' && (featureKey === 'admin_access_control' || featureKey === 'overview')) {
      return;
    }
    setDraftRoleMatrix((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        [role]: {
          ...(prev[role] || {}),
          [featureKey]: !prev[role]?.[featureKey],
        },
      };
    });
  };

  const handleSetUserOverride = (email: string, featureKey: string, choice: OverrideChoice) => {
    const key = email.toLowerCase();
    setDraftUserOverrides((prev) => {
      const next = { ...prev };
      const currentMap = { ...(next[key] || {}) };
      if (choice === 'inherit') {
        delete currentMap[featureKey];
      } else {
        currentMap[featureKey] = choice === 'show';
      }
      if (Object.keys(currentMap).length === 0) {
        delete next[key];
      } else {
        next[key] = currentMap;
      }
      return next;
    });
  };

  const handleSaveMatrix = async (resetDefaults = false) => {
    if (!token || user?.role !== 'Admin') return;
    setIsSavingMatrix(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/permissions/matrix`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(
          resetDefaults
            ? { reset_defaults: true }
            : {
                role_matrix: draftRoleMatrix,
                user_overrides: draftUserOverrides,
              }
        ),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || 'Failed to save feature visibility settings.');
      }
      syncMatrixState(data);
      await refreshPermissions();
      window.dispatchEvent(new CustomEvent('smartcorp:permissions-updated'));
      pushToast({
        tone: 'success',
        title: resetDefaults ? 'Defaults Restored' : 'Feature Visibility Saved',
        message: resetDefaults
          ? 'All role permissions and user overrides restored to default and logged in Audit Trail.'
          : 'Sidebar modules and API access controls updated across the organization.',
      });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsSavingMatrix(false);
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

    setIsUploadingAvatar(true);

    try {
      const compressedDataUrl = await compressAvatarToDataUrl(file);
      setAvatarPreview(compressedDataUrl);

      const res = await fetch(`${API_BASE_URL}/api/users/me`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ avatar_url: compressedDataUrl }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || 'Failed to upload profile picture.');
      }
      const updatedUser = await res.json();
      updateUserState(updatedUser);
      setAvatarPreview(null);
      pushToast({ tone: 'success', title: 'Profile Picture Saved' });
    } catch (err: any) {
      setError(err.message);
      setAvatarPreview(null);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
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

  const hasUnsavedMatrixChanges =
    Boolean(matrixData && draftRoleMatrix) &&
    (JSON.stringify(matrixData?.role_matrix) !== JSON.stringify(draftRoleMatrix) ||
      JSON.stringify(matrixData?.user_overrides || {}) !== JSON.stringify(draftUserOverrides || {}));

  const groupCatalogByCategory = (items: FeatureCatalogItem[]) => {
    const groups: { category: string; items: FeatureCatalogItem[] }[] = [];
    items.forEach((item) => {
      let existing = groups.find((g) => g.category === item.category);
      if (!existing) {
        existing = { category: item.category, items: [] };
        groups.push(existing);
      }
      existing.items.push(item);
    });
    return groups;
  };

  const selectedOverrideUser = matrixData?.users.find(
    (u) => u.email.toLowerCase() === selectedOverrideEmail.toLowerCase()
  );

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
                <div className="text-xs font-sans text-text-muted">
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
                  <span className="text-[11px] font-sans text-text-muted">PNG, JPG, WEBP up to 2MB</span>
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
                    className="w-full bg-canvas border border-border rounded-lg px-3 py-2 text-xs font-sans"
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

          {/* Admin Feature Visibility Matrix / Role Scope */}
          {user.role === 'Admin' ? (
            <Card className="p-6 space-y-5 bg-white dark:bg-[#111318] border-[#E6E4DD] dark:border-zinc-800">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
                <div className="flex items-center space-x-2.5">
                  <Shield size={16} className="text-indigo-500" strokeWidth={1.75} />
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-xs font-semibold uppercase tracking-wider text-text-primary">
                        Admin Feature Visibility Matrix
                      </h2>
                      {hasUnsavedMatrixChanges && (
                        <Badge tone="amber">Unsaved Changes</Badge>
                      )}
                    </div>
                    <p className="text-[11px] text-text-muted mt-0.5">
                      Control sidebar visibility, route access, and API enforcement per role or individual teammate. All updates write to the Audit Trail.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={isSavingMatrix || isLoadingMatrix}
                    onClick={() => handleSaveMatrix(true)}
                  >
                    <RotateCcw size={13} strokeWidth={1.75} />
                    <span>Reset Defaults</span>
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    isLoading={isSavingMatrix}
                    disabled={isLoadingMatrix || !draftRoleMatrix}
                    onClick={() => handleSaveMatrix(false)}
                  >
                    <Save size={13} strokeWidth={1.75} />
                    <span>Save Changes</span>
                  </Button>
                </div>
              </div>

              {/* Tabs */}
              <div className="flex items-center gap-2 border-b border-border pb-3">
                <button
                  type="button"
                  onClick={() => setAdminTab('roles')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    adminTab === 'roles'
                      ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/30'
                      : 'text-text-muted hover:text-text-primary hover:bg-subtle border border-transparent'
                  }`}
                >
                  <Sliders size={14} strokeWidth={1.75} />
                  <span>Role Visibility Matrix</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAdminTab('users')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    adminTab === 'users'
                      ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/30'
                      : 'text-text-muted hover:text-text-primary hover:bg-subtle border border-transparent'
                  }`}
                >
                  <Users size={14} strokeWidth={1.75} />
                  <span>Individual User Overrides</span>
                  {Object.keys(draftUserOverrides).length > 0 && (
                    <Badge tone="teal">{Object.keys(draftUserOverrides).length}</Badge>
                  )}
                </button>
              </div>

              {matrixData && draftRoleMatrix ? (
                adminTab === 'roles' ? (
                  <div className="overflow-x-auto rounded-xl border border-[#E6E4DD] dark:border-zinc-800">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-border bg-subtle/60 text-xs font-sans font-semibold uppercase tracking-wider text-text-muted">
                          <th className="py-2.5 px-3.5">Feature / Module</th>
                          {matrixData.roles.map((r) => (
                            <th key={r} className="py-2.5 px-3 text-center">
                              <div className="inline-flex items-center gap-1">
                                <span>{r}</span>
                                {r === 'Admin' && <Lock size={10} className="text-text-muted" />}
                              </div>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {groupCatalogByCategory(matrixData.catalog).map((group) => (
                          <React.Fragment key={group.category}>
                            <tr className="bg-subtle/40">
                              <td
                                colSpan={matrixData.roles.length + 1}
                                className="py-1.5 px-3.5 text-xs font-sans font-semibold uppercase tracking-wider text-text-muted"
                              >
                                {group.category}
                              </td>
                            </tr>
                            {group.items.map((item) => (
                              <tr key={item.key} className="hover:bg-subtle/30">
                                <td className="py-2.5 px-3.5">
                                  <div className="font-medium text-text-primary">{item.label}</div>
                                  <div className="text-[10px] font-mono text-text-muted">{item.key}</div>
                                </td>
                                {matrixData.roles.map((r) => {
                                  const isAdminLocked = r === 'Admin';
                                  const enabled = isAdminLocked ? true : Boolean(draftRoleMatrix[r]?.[item.key]);
                                  return (
                                    <td key={`${r}-${item.key}`} className="py-2.5 px-3 text-center">
                                      <button
                                        type="button"
                                        disabled={isAdminLocked || isSavingMatrix}
                                        onClick={() => handleToggleRoleFeature(r, item.key)}
                                        title={
                                          isAdminLocked
                                            ? 'Admin features are locked ON'
                                            : `Toggle ${item.label} for ${r}`
                                        }
                                        className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                                          enabled ? 'bg-indigo-500' : 'bg-zinc-300 dark:bg-zinc-700'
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
                          </React.Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-canvas border border-[#E6E4DD] dark:border-zinc-800">
                      <div className="space-y-0.5">
                        <label
                          htmlFor="override-user-select"
                          className="text-xs font-semibold text-text-primary block"
                        >
                          Select Teammate for Per-User Override
                        </label>
                        <p className="text-[11px] text-text-muted">
                          Force Show or Force Hide individual modules for one teammate without changing their role defaults.
                        </p>
                      </div>
                      <select
                        id="override-user-select"
                        value={selectedOverrideEmail}
                        onChange={(e) => setSelectedOverrideEmail(e.target.value)}
                        className="px-3 py-2 text-xs rounded-lg bg-white dark:bg-[#111318] border border-border text-text-primary focus:outline-none focus:border-indigo-500 min-w-[230px]"
                      >
                        {matrixData.users.map((u) => (
                          <option key={u.id} value={u.email.toLowerCase()}>
                            {u.name} ({u.role}) — {u.email}
                          </option>
                        ))}
                      </select>
                    </div>

                    {selectedOverrideUser && (
                      <div className="space-y-4">
                        {groupCatalogByCategory(matrixData.catalog).map((group) => (
                          <div
                            key={group.category}
                            className="rounded-xl border border-[#E6E4DD] dark:border-zinc-800 overflow-hidden"
                          >
                            <div className="px-3.5 py-2 bg-subtle/50 border-b border-border text-xs font-sans font-semibold uppercase tracking-wider text-text-muted">
                              {group.category}
                            </div>
                            <div className="divide-y divide-border">
                              {group.items.map((item) => {
                                const emailKey = selectedOverrideUser.email.toLowerCase();
                                const userMap = draftUserOverrides[emailKey] || {};
                                const hasOverride = Object.prototype.hasOwnProperty.call(userMap, item.key);
                                const choice: OverrideChoice = !hasOverride
                                  ? 'inherit'
                                  : userMap[item.key]
                                  ? 'show'
                                  : 'hide';
                                const roleDefault = Boolean(
                                  draftRoleMatrix[selectedOverrideUser.role]?.[item.key]
                                );
                                const isLockedAdminOverride =
                                  selectedOverrideUser.role === 'Admin' &&
                                  (item.key === 'admin_access_control' || item.key === 'overview');

                                return (
                                  <div
                                    key={item.key}
                                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#111318]"
                                  >
                                    <div>
                                      <div className="flex items-center gap-2">
                                        <span className="text-xs font-medium text-text-primary">
                                          {item.label}
                                        </span>
                                        <Badge tone={roleDefault ? 'emerald' : 'neutral'}>
                                          Role Default: {roleDefault ? 'Show' : 'Hide'}
                                        </Badge>
                                      </div>
                                      <div className="text-[10px] font-mono text-text-muted mt-0.5">
                                        {item.key}
                                      </div>
                                    </div>

                                    <div className="inline-flex rounded-lg border border-border bg-canvas p-0.5 text-[11px]">
                                      {(
                                        [
                                          { id: 'inherit', label: 'Inherit from Role' },
                                          { id: 'show', label: 'Force Show' },
                                          { id: 'hide', label: 'Force Hide' },
                                        ] as { id: OverrideChoice; label: string }[]
                                      ).map((opt) => {
                                        const active = choice === opt.id;
                                        return (
                                          <button
                                            key={opt.id}
                                            type="button"
                                            disabled={isLockedAdminOverride || isSavingMatrix}
                                            onClick={() =>
                                              handleSetUserOverride(
                                                selectedOverrideUser.email,
                                                item.key,
                                                opt.id
                                              )
                                            }
                                            className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                              active
                                                ? opt.id === 'show'
                                                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                                  : opt.id === 'hide'
                                                  ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                                  : 'bg-white dark:bg-[#18181B] text-text-primary shadow-xs'
                                                : 'text-text-muted hover:text-text-primary'
                                            }`}
                                          >
                                            {opt.label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              ) : (
                <div className="text-xs text-text-muted py-6 text-center font-sans">
                  Loading feature visibility matrix...
                </div>
              )}
            </Card>
          ) : (
            <Card className="p-6 space-y-4 bg-white dark:bg-[#111318] border-[#E6E4DD] dark:border-zinc-800">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <div className="flex items-center space-x-2">
                  <Shield size={16} className="text-emerald-600" strokeWidth={1.75} />
                  <div>
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-text-primary">
                      Active Workspace Features
                    </h2>
                    <p className="text-[11px] text-text-muted mt-0.5">
                      Read-only summary of modules enabled for your account. Contact your Workspace Admin to request changes.
                    </p>
                  </div>
                </div>
                <Badge tone="neutral">Role: {user.role}</Badge>
              </div>

              <div className="space-y-4">
                {groupCatalogByCategory(myCatalog).map((group) => (
                  <div key={group.category} className="space-y-2">
                    <div className="text-xs font-sans font-semibold uppercase tracking-wider text-text-muted">
                      {group.category}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      {group.items.map((item) => {
                        const enabled = hasFeature(item.key);
                        return (
                          <div
                            key={item.key}
                            className="p-3 rounded-lg bg-canvas border border-[#E6E4DD] dark:border-zinc-800 flex items-center justify-between gap-2"
                          >
                            <span className="font-medium text-text-primary">{item.label}</span>
                            <Badge tone={enabled ? 'emerald' : 'neutral'}>
                              {enabled ? 'Enabled' : 'Hidden by Admin'}
                            </Badge>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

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
