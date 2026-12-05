import { create } from 'zustand';

const useUiStore = create<any>((set) => ({
  theme: localStorage.getItem('om_theme') || 'dark',
  rightPanelOpen: false,
  chatOpen: false,
  contextMenu: null,
  toasts: [],

  toggleTheme: () => set((s: { theme: string; }) => {
    const next = s.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('om_theme', next);
    return { theme: next };
  }),

  setContextMenu: (menu: any) => set({ contextMenu: menu }),
  setRightPanel: (open: any) => set({ rightPanelOpen: open }),
  setChatOpen: (open: any) => set({ chatOpen: open }),

  showToast: (message: any, type = 'info') => set((s: { toasts: any; }) => ({
    toasts: [...s.toasts, { id: Date.now(), message, type }],
  })),

  removeToast: (id: any) => set((s: { toasts: any[]; }) => ({
    toasts: s.toasts.filter((t) => t.id !== id),
  })),
}));

export default useUiStore;
