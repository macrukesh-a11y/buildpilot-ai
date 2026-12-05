import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { get, post } from './api.js';

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [permissions, setPermissions] = useState({});
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await get('/auth/me');
      setUser(data.user);
      setPermissions(data.permissions);
    } catch {
      setUser(null);
      setPermissions({});
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const onUnauth = () => { setUser(null); setPermissions({}); };
    window.addEventListener('bp:unauthorized', onUnauth);
    return () => window.removeEventListener('bp:unauthorized', onUnauth);
  }, []);

  const login = async (email, password) => {
    const data = await post('/auth/login', { email, password });
    setUser(data.user);
    setPermissions(data.permissions);
    return data.user;
  };

  const logout = async () => {
    try { await post('/auth/logout', {}); } finally {
      setUser(null);
      setPermissions({});
    }
  };

  const can = (perm) => Boolean(permissions[perm]);

  return (
    <AuthCtx.Provider value={{ user, permissions, loading, login, logout, can, refresh }}>
      {children}
    </AuthCtx.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

export function RequireAuth({ children, perm }) {
  const { user, loading, can } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="splash">
        <div className="spinner" style={{ borderTopColor: '#fff' }} />
        <div className="name">BuildPilot AI</div>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (perm && !can(perm)) {
    return (
      <div className="main">
        <div className="card empty" style={{ marginTop: 40 }}>
          <div className="t">Access restricted</div>
          <div className="d">Your role ({user.role}) does not have permission to view this page.</div>
          <a className="btn primary mt" href="/dashboard">Back to Dashboard</a>
        </div>
      </div>
    );
  }
  return children;
}
