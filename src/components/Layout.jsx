import React, { useState, useEffect, useRef } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { get } from '../lib/api.js';
import { Icon } from './icons.jsx';
import { Avatar, useClickOutside } from './ui.jsx';
import { ROLE_LABELS } from '../lib/format.jsx';

const NAV = [
  { section: 'Overview' },
  { to: '/dashboard', label: 'Dashboard', icon: 'dashboard', perm: 'dashboard.view' },
  { to: '/projects', label: 'Projects', icon: 'folder', perm: 'projects.view' },
  { to: '/building', label: 'Building View', icon: 'building', perm: 'building.view' },
  { section: 'Site Operations' },
  { to: '/progress', label: 'Daily Progress', icon: 'calendar', perm: 'progress.view' },
  { to: '/tasks', label: 'Tasks & Schedule', icon: 'check', perm: 'tasks.view' },
  { to: '/workforce', label: 'Workforce', icon: 'users', perm: 'workforce.view' },
  { to: '/inventory', label: 'Materials & Inventory', icon: 'box', perm: 'inventory.view' },
  { section: 'Commercial' },
  { to: '/financials', label: 'Costs & Quotations', icon: 'money', perm: 'costs.view', alt: 'quotations.view' },
  { to: '/quality', label: 'Quality & Safety', icon: 'shield', perm: 'quality.view' },
  { section: 'Intelligence' },
  { to: '/reports', label: 'Reports', icon: 'report', perm: 'reports.view' },
  { to: '/ai', label: 'AI Assistant', icon: 'spark', perm: 'ai.use' },
  { to: '/settings', label: 'Settings', icon: 'gear', perm: 'profile.manage' },
];

const TITLES = [
  ['/building', 'Building View'], ['/projects', 'Projects'], ['/progress', 'Daily Progress'],
  ['/tasks', 'Tasks & Schedule'], ['/workforce', 'Workforce'], ['/inventory', 'Materials & Inventory'],
  ['/financials', 'Costs & Quotations'], ['/quality', 'Quality & Safety'], ['/reports', 'Reports'],
  ['/ai', 'AI Assistant'], ['/settings', 'Settings'], ['/dashboard', 'Dashboard'],
];

export function Layout({ children }) {
  const { user, logout, can } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [drawer, setDrawer] = useState(false);
  const [alerts, setAlerts] = useState([]);
  const [bellOpen, setBellOpen] = useState(false);
  const bellRef = useRef(null);
  useClickOutside(bellRef, () => setBellOpen(false), bellOpen);

  const loadAlerts = async () => {
    try {
      const data = await get('/notifications');
      setAlerts(data.items || []);
    } catch { /* non-critical */ }
  };

  useEffect(() => {
    loadAlerts();
    const t = setInterval(loadAlerts, 60000);
    return () => clearInterval(t);
  }, [location.pathname]);

  useEffect(() => { setDrawer(false); setBellOpen(false); }, [location.pathname]);

  const title = (() => {
    if (location.pathname.startsWith('/projects/')) return 'Project Detail';
    const hit = TITLES.find(([p]) => location.pathname.startsWith(p));
    return hit ? hit[1] : 'Dashboard';
  })();

  const high = alerts.filter((a) => a.severity === 'high').length;

  return (
    <div className="app">
      {drawer && <div className="sidebar-backdrop" onClick={() => setDrawer(false)} />}
      <aside className={`sidebar ${drawer ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <img src="/icon.png" alt="BuildPilot AI" />
          <div>
            <div className="name">BuildPilot AI</div>
            <div className="tag">Construction OS</div>
          </div>
        </div>
        <nav className="sidebar-nav">
          {NAV.map((item, idx) => {
            if (item.section) return <div key={`s${idx}`} className="nav-section">{item.section}</div>;
            const allowed = can(item.perm) || (item.alt && can(item.alt));
            if (!allowed) return null;
            return (
              <NavLink key={item.to} to={item.to} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
                <Icon name={item.icon} />
                <span>{item.label}</span>
                {item.to === '/tasks' && alerts.some((a) => a.type === 'overdue_task') && (
                  <span className="pill">{alerts.filter((a) => a.type === 'overdue_task').length}</span>
                )}
                {item.to === '/inventory' && alerts.some((a) => a.type === 'low_stock') && (
                  <span className="pill">{alerts.filter((a) => a.type === 'low_stock').length}</span>
                )}
              </NavLink>
            );
          })}
        </nav>
        <div className="sidebar-user">
          <Avatar name={user?.name} />
          <div className="who">
            <div className="n">{user?.name}</div>
            <div className="r">{ROLE_LABELS[user?.role] || user?.role}</div>
          </div>
          <button className="icon-btn" title="Sign out" aria-label="Sign out"
            onClick={async () => { await logout(); navigate('/login'); }}>
            <Icon name="logout" size={16} />
          </button>
        </div>
      </aside>

      <div className="content">
        <header className="topbar">
          <button className="hamburger" onClick={() => setDrawer(true)} aria-label="Open menu">
            <Icon name="menu" size={18} />
          </button>
          <div>
            <h1>{title}</h1>
          </div>
          <div className="spacer" />
          <div className="notif-wrap" ref={bellRef}>
            <button className="notif-btn" onClick={() => setBellOpen((v) => !v)}
              aria-label={`Alerts (${alerts.length})`}>
              <Icon name="bell" size={17} />
              {alerts.length > 0 && <span className="dot">{alerts.length > 9 ? '9+' : alerts.length}</span>}
            </button>
            {bellOpen && (
              <div className="notif-panel">
                <div className="row between" style={{ padding: '8px 10px' }}>
                  <strong style={{ fontSize: 13.5 }}>Active alerts</strong>
                  <span className="badge red plain">{high} high</span>
                </div>
                {alerts.length === 0 && <div className="empty" style={{ padding: 22 }}><div className="t">All clear</div><div className="d">No active alerts right now.</div></div>}
                {alerts.map((a, i) => (
                  <div key={i} className="notif-item" onClick={() => { setBellOpen(false); navigate(a.link || '/dashboard'); }}>
                    <span className="sev" style={{ background: a.severity === 'high' ? 'var(--red)' : 'var(--yellow)' }} />
                    <div>
                      <div className="t">{a.title}</div>
                      <div className="b">{a.body}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <Avatar name={user?.name} sm />
        </header>
        <main className="main">{children}</main>
      </div>
    </div>
  );
}
