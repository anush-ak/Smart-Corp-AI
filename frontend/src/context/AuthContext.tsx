import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { User, AuthResponse, AuthContextType } from '../types';
import { API_BASE_URL } from '../config';
import { clearApiCache } from '../utils/apiCache';

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(() => {
    const savedUser = localStorage.getItem('smartcorp_user');
    if (savedUser) {
      try {
        return JSON.parse(savedUser);
      } catch {
        return null;
      }
    }
    return null;
  });

  const [token, setToken] = useState<string | null>(() => {
    return localStorage.getItem('smartcorp_token');
  });

  // Hydrate immediately when both token and user profile exist locally; verify silently in background
  const [isLoading, setIsLoading] = useState<boolean>(() => {
    const hasToken = !!localStorage.getItem('smartcorp_token');
    const hasUser = !!localStorage.getItem('smartcorp_user');
    return hasToken && !hasUser;
  });
  const [error, setError] = useState<string | null>(null);

  const clearSession = useCallback(() => {
    setToken(null);
    setUser(null);
    setError(null);
    localStorage.removeItem('smartcorp_token');
    localStorage.removeItem('smartcorp_user');
    localStorage.removeItem('smartcorp_permissions_cache');
    clearApiCache();
  }, []);

  const refreshUser = useCallback(async () => {
    const storedToken = localStorage.getItem('smartcorp_token');
    if (!storedToken) {
      setIsLoading(false);
      return;
    }

    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/me`, {
        headers: {
          Authorization: `Bearer ${storedToken}`,
        },
      });

      if (response.ok) {
        const verifiedUser: User = await response.json();
        setUser(verifiedUser);
        localStorage.setItem('smartcorp_user', JSON.stringify(verifiedUser));
      } else if (response.status === 401 || response.status === 403) {
        clearSession();
      }
    } catch (err) {
      console.error('Failed to verify authentication:', err);
    } finally {
      setIsLoading(false);
    }
  }, [clearSession]);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const login = async (email: string, password: string): Promise<void> => {
    setError(null);

    const response = await fetch(`${API_BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: email.trim(), password }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const message =
        errorData.detail ||
        (response.status === 401
          ? 'Invalid email or password'
          : response.status === 403
          ? 'Your account is deactivated. Contact your administrator.'
          : `Authentication failed (${response.status})`);
      const err = new Error(message);
      (err as any).status = response.status;
      setError(message);
      throw err;
    }

    const data: AuthResponse = await response.json();
    setToken(data.access_token);
    setUser(data.user);

    localStorage.setItem('smartcorp_token', data.access_token);
    localStorage.setItem('smartcorp_user', JSON.stringify(data.user));
  };

  const logout = () => {
    const activeToken = token || localStorage.getItem('smartcorp_token');
    clearSession();
    if (activeToken) {
      fetch(`${API_BASE_URL}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${activeToken}` },
      }).catch(() => {});
    }
  };

  const updateUserState = (updated: User) => {
    setUser(updated);
    localStorage.setItem('smartcorp_user', JSON.stringify(updated));
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        login,
        logout,
        refreshUser,
        updateUserState,
        isAuthenticated: !!token && !!user,
        isLoading,
        error,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
