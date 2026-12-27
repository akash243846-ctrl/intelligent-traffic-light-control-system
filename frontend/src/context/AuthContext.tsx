import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getStoredToken, setStoredToken } from '../services/api';
import type { User } from '../types';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const ensureLocalSession = useCallback(async () => {
    try {
      const token = getStoredToken();
      if (token) {
        try {
          const me = await api.me();
          setUser(me);
          return;
        } catch {
          setStoredToken(null);
        }
      }
      const autoRes = await api.autoLocalSession();
      setStoredToken(autoRes.access_token);
      setUser(autoRes.user);
    } catch {
      // Fallback UI identity if backend is temporarily offline; API calls will retry when backend comes up
      setUser({
        id: 1,
        username: 'control_room',
        full_name: 'Control Room Operator',
        role: 'admin',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    ensureLocalSession();
    const onUnauthorized = () => {
      setStoredToken(null);
      ensureLocalSession();
    };
    window.addEventListener('smartflow-unauthorized', onUnauthorized);
    return () => window.removeEventListener('smartflow-unauthorized', onUnauthorized);
  }, [ensureLocalSession]);

  const login = async (username: string, password: string) => {
    const res = await api.login(username, password);
    setStoredToken(res.access_token);
    setUser(res.user);
  };

  const logout = () => {
    setStoredToken(null);
    ensureLocalSession();
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
