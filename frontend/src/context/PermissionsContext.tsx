import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useAuth } from './AuthContext';
import { API_BASE_URL } from '../config';
import { FeatureCatalogItem, FeaturePermissionsMeResponse } from '../types';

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
  const [allowedFeatures, setAllowedFeatures] = useState<string[]>([]);
  const [catalog, setCatalog] = useState<FeatureCatalogItem[]>([]);
  const [isLoaded, setIsLoaded] = useState<boolean>(false);

  const refreshPermissions = useCallback(async () => {
    if (!token || !isAuthenticated) {
      setAllowedFeatures([]);
      setCatalog([]);
      setIsLoaded(false);
      return;
    }

    try {
      const res = await fetch(`${API_BASE_URL}/api/permissions/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data: FeaturePermissionsMeResponse = await res.json();
        setAllowedFeatures(data.allowed_features || []);
        setCatalog(data.catalog || []);
      }
    } catch {
      // Keep previous permissions on transient network error
    } finally {
      setIsLoaded(true);
    }
  }, [token, isAuthenticated]);

  useEffect(() => {
    if (isAuthenticated && token && user) {
      refreshPermissions();
    } else {
      setAllowedFeatures([]);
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
