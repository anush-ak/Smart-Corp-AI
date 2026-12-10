import React, { createContext, useContext, useState, useCallback } from 'react';

export type CreateEntityType = 'user' | 'department' | 'project' | 'task' | 'document' | 'announcement';

export interface ToastItem {
  id: string;
  tone: 'success' | 'error' | 'info';
  title: string;
  message?: string;
}

interface LayoutContextType {
  mobileSidebarOpen: boolean;
  setMobileSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  toggleMobileSidebar: () => void;
  closeMobileSidebar: () => void;
  sidebarCollapsed: boolean;
  toggleSidebarCollapsed: () => void;
  createModalOpen: boolean;
  createEntityDefault: CreateEntityType;
  openCreateModal: (entity?: CreateEntityType) => void;
  closeCreateModal: () => void;
  toasts: ToastItem[];
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
}

const LayoutContext = createContext<LayoutContextType | undefined>(undefined);

export const LayoutProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('smartcorp_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createEntityDefault, setCreateEntityDefault] = useState<CreateEntityType>('task');
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const toggleMobileSidebar = () => setMobileSidebarOpen((prev) => !prev);
  const closeMobileSidebar = () => setMobileSidebarOpen(false);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('smartcorp_sidebar_collapsed', String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const openCreateModal = useCallback((entity: CreateEntityType = 'task') => {
    setCreateEntityDefault(entity);
    setCreateModalOpen(true);
  }, []);

  const closeCreateModal = useCallback(() => {
    setCreateModalOpen(false);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, 'id'>) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev, { ...toast, id }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  return (
    <LayoutContext.Provider
      value={{
        mobileSidebarOpen,
        setMobileSidebarOpen,
        toggleMobileSidebar,
        closeMobileSidebar,
        sidebarCollapsed,
        toggleSidebarCollapsed,
        createModalOpen,
        createEntityDefault,
        openCreateModal,
        closeCreateModal,
        toasts,
        pushToast,
        dismissToast,
      }}
    >
      {children}
    </LayoutContext.Provider>
  );
};

export const useLayout = (): LayoutContextType => {
  const ctx = useContext(LayoutContext);
  if (!ctx) {
    throw new Error('useLayout must be used within a LayoutProvider');
  }
  return ctx;
};
