import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useAuth } from './AuthContext';
import { API_BASE_URL } from '../config';
import { FeatureCatalogItem, FeaturePermissionsMeResponse } from '../types';

const PERMS_CACHE_KEY = 'smartcorp_permissions_cache';

interface CachedPermissionsPayload {
  userId: number;
  orgId: number;
  role: string;
  allowedFeatures: string[];
  catalog: FeatureCatalogItem[];
}

function readCachedPermissions(
  user?: { id?: number; org_id?: number; role?: string } | null
): CachedPermissionsPayload | null {
  if (!user?.id || !user?.role) return null;
  try {
    const raw = localStorage.getItem(PERMS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedPermissionsPayload;
    if (
      parsed &&
      parsed.userId === user.id &&
      parsed.orgId === user.org_id &&
      parsed.role === user.role &&
      Array.isArray(parsed.allowedFeatures)
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

interface PermissionsContextType {
  allowedFeatures: string[];
  catalog: FeatureCatalogItem[];
  isLoaded: boolean;
  hasFeature: (key: string) => boolean;
  refreshPermissions: () => Promise<void>;
}

const PermissionsContext = createContext<PermissionsContextType | undefined>(undefined);

export const PermissionsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { token, user, isAuthenticated } = useAuth();
  const initialCached = readCachedPermissions(user);

  const [allowedFeatures, setAllowedFeatures] = useState<string[]>(
    () => initialCached?.allowedFeatures || []
  );
  const [catalog, setCatalog] = useState<FeatureCatalogItem[]>(
    () => initialCached?.catalog || []
  );
  const [isLoaded, setIsLoaded] = useState<boolean>(() => Boolean(initialCached));

  const refreshPermissions = useCallback(async () => {
    if (!token || !isAuthenticated || !user) {
      setAllowedFeatures([]);
      setCatalog([]);
      setIsLoaded(false);
      return;
    }

    // Hydrate from matching cache immediately so UI renders in 0ms while revalidating
    const cached = readCachedPermissions(user);
    if (cached) {
      setAllowedFeatures(cached.allowedFeatures);
      if (cached.catalog?.length) setCatalog(cached.catalog);
      setIsLoaded(true);
    }

    try {
      const res = await fetch(`${API_BASE_URL}/api/permissions/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data: FeaturePermissionsMeResponse = await res.json();
        const nextAllowed = data.allowed_features || [];
        const nextCatalog = data.catalog || [];
        setAllowedFeatures(nextAllowed);
        setCatalog(nextCatalog);
        try {
          const payload: CachedPermissionsPayload = {
            userId: user.id,
            orgId: user.org_id,
            role: user.role,
            allowedFeatures: nextAllowed,
            catalog: nextCatalog,
          };
          localStorage.setItem(PERMS_CACHE_KEY, JSON.stringify(payload));
        } catch {
          // Ignore storage quota errors
        }
      }
    } catch {
      // Keep cached/previous permissions on transient network error
    } finally {
      setIsLoaded(true);
    }
  }, [token, isAuthenticated, user]);

  useEffect(() => {
    if (isAuthenticated && token && user) {
      refreshPermissions();
    } else {
      setAllowedFeatures([]);
      setCatalog([]);
      setIsLoaded(false);
    }
  }, [isAuthenticated, token, user?.id, user?.role, refreshPermissions]);

  useEffect(() => {
    const handler = () => {
      refreshPermissions();
    };
    window.addEventListener('smartcorp:permissions-updated', handler);
    return () => window.removeEventListener('smartcorp:permissions-updated', handler);
  }, [refreshPermissions]);

  const hasFeature = useCallback(
    (key: string): boolean => {
      if (!key) return true;
      if (!isLoaded) return true;
      return allowedFeatures.includes(key);
    },
    [allowedFeatures, isLoaded]
  );

  return (
    <PermissionsContext.Provider
      value={{
        allowedFeatures,
        catalog,
        isLoaded,
        hasFeature,
        refreshPermissions,
      }}
    >
      {children}
    </PermissionsContext.Provider>
  );
};

export const usePermissions = (): PermissionsContextType => {
  const ctx = useContext(PermissionsContext);
  if (!ctx) {
    throw new Error('usePermissions must be used within a PermissionsProvider');
  }
  return ctx;
};
