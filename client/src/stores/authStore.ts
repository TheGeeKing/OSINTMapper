import { create } from 'zustand';
import { api } from '../lib/api';
import { errMessage } from '../lib/errors.ts';

/** Compte connecté, tel que renvoyé par `/api/auth/me`. */
export interface AuthUser {
  id: string;
  username: string;
  displayName?: string | null;
  email?: string | null;
  role: string;
}

interface AuthState {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  checkAuth: () => Promise<void>;
  login: (username: string, password: string) => Promise<boolean>;
  register: (username: string, email: string, password: string, displayName: string) => Promise<boolean>;
  logout: () => Promise<void>;
  clearError: () => void;
}

const useAuthStore = create<AuthState>((set) => ({
  user: null,
  loading: true,
  error: null,

  /**
   * La session vit dans un cookie `HttpOnly` : le client ne peut pas la lire,
   * donc il DEMANDE au serveur. L'ancien code court-circuitait cet appel quand
   * `localStorage` était vide - commentaire d'époque : « don't try cookies ».
   * Avec le cookie pour seule source, ce raccourci déconnectait tout le monde.
   */
  checkAuth: async () => {
    try {
      const data = await api<{ user: AuthUser }>('/api/auth/me');
      set({ user: data.user, loading: false });
    } catch {
      set({ user: null, loading: false });
    }
  },

  login: async (username, password) => {
    set({ error: null });
    try {
      const data = await api<{ user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      // Le jeton renvoyé dans le corps n'est volontairement PAS conservé : le
      // cookie posé par la réponse suffit, et rien de lisible en JS ne subsiste.
      set({ user: data.user, error: null });
      return true;
    } catch (e) {
      set({ error: errMessage(e) });
      return false;
    }
  },

  register: async (username, email, password, displayName) => {
    set({ error: null });
    try {
      const data = await api<{ user: AuthUser }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ username, email, password, displayName }),
      });
      set({ user: data.user, error: null });
      return true;
    } catch (e) {
      set({ error: errMessage(e) });
      return false;
    }
  },

  logout: async () => {
    // C'est le serveur qui efface le cookie (mêmes options qu'à la pose,
    // sinon il survit à la déconnexion).
    try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
    set({ user: null });
  },

  clearError: () => set({ error: null }),
}));

export default useAuthStore;
