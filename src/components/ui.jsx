import React, { createContext, useContext, useState, useCallback, useRef, useEffect } from 'react';
import { Icon } from './icons.jsx';

/* ---------------- toast ---------------- */
const ToastCtx = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((msg, kind = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);
  const toast = {
    success: (m) => push(m, 'success'),
    error: (m) => push(m, 'error'),
    info: (m) => push(m, ''),
  };
  return (
    <ToastCtx.Provider value={toast}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <Icon name={t.kind === 'error' ? 'alert' : t.kind === 'success' ? 'check' : 'bell'} size={16} />
            <span>{t.msg}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastCtx);
  if (!ctx) throw new Error('useToast outside ToastProvider');
  return ctx;
}

/* ---------------- modal ---------------- */
export function Modal({ open, title, onClose, children, footer, wide }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="x-btn" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Confirm({ open, title, message, confirmLabel = 'Confirm', danger, onConfirm, onClose, busy }) {
  return (
    <Modal
      open={open} title={title} onClose={onClose}
      footer={
        <>
          <button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button className={`btn ${danger ? 'danger' : 'primary'}`} onClick={onConfirm} disabled={busy}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      <p style={{ fontSize: 14, color: 'var(--text-2)' }}>{message}</p>
    </Modal>
  );
}

/* ---------------- form field ---------------- */
export function Field({ label, error, hint, required, children, full }) {
  return (
    <div className={`field ${full ? 'full' : ''}`}>
      {label && <label>{label}{required && <span style={{ color: 'var(--red)' }}> *</span>}</label>}
      {children}
      {hint && !error && <span className="hint">{hint}</span>}
      {error && <span className="err">{error}</span>}
    </div>
  );
}

/* ---------------- stat card ---------------- */
const TONES = {
  blue: { bg: 'var(--blue-soft)', fg: 'var(--blue)' },
  green: { bg: 'var(--green-soft)', fg: 'var(--green)' },
  yellow: { bg: 'var(--yellow-soft)', fg: 'var(--yellow)' },
  red: { bg: 'var(--red-soft)', fg: 'var(--red)' },
  purple: { bg: 'var(--purple-soft)', fg: 'var(--purple)' },
  grey: { bg: 'var(--grey-soft)', fg: 'var(--muted)' },
};

export function StatCard({ label, value, sub, icon, tone = 'blue', onClick }) {
  const t = TONES[tone] || TONES.blue;
  const El = onClick ? 'button' : 'div';
  return (
    <El className="stat" onClick={onClick} style={onClick ? { textAlign: 'left', cursor: 'pointer', font: 'inherit' } : undefined}>
      <span className="ic" style={{ background: t.bg, color: t.fg }}><Icon name={icon} /></span>
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </El>
  );
}

/* ---------------- empty ---------------- */
export function Empty({ icon = 'doc', title, action, children }) {
  return (
    <div className="empty">
      <Icon name={icon} size={40} />
      <div className="t">{title}</div>
      {children && <div className="d">{children}</div>}
      {action}
    </div>
  );
}

/* ---------------- tabs ---------------- */
export function Tabs({ tabs, active, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id} role="tab" aria-selected={active === t.id}
          className={`tab ${active === t.id ? 'active' : ''}`}
          onClick={() => onChange(t.id)}
        >
          {t.icon && <Icon name={t.icon} size={15} />}
          {t.label}
          {t.count !== undefined && <span className="count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/* ---------------- progress bar ---------------- */
export function Bar({ value, tone }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  const cls = tone || (v >= 100 ? 'green' : v >= 40 ? '' : 'yellow');
  return <div className="bar"><i className={cls} style={{ width: `${v}%` }} /></div>;
}

/* ---------------- page header ---------------- */
export function PageHead({ title, sub, actions }) {
  return (
    <div className="row between mb" style={{ alignItems: 'flex-end' }}>
      <div>
        <h1 style={{ fontSize: 21 }}>{title}</h1>
        {sub && <div className="muted small" style={{ marginTop: 3 }}>{sub}</div>}
      </div>
      {actions && <div className="row tight">{actions}</div>}
    </div>
  );
}

/* ---------------- async section ---------------- */
export function Loading({ label = 'Loading…' }) {
  return <div className="page-loading"><div className="spinner" /><div className="small">{label}</div></div>;
}

/* ---------------- search input ---------------- */
export function Search({ value, onChange, placeholder = 'Search…', style }) {
  return (
    <div style={{ position: 'relative', minWidth: 200, ...style }}>
      <span style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--muted)', display: 'grid' }}>
        <Icon name="search" size={15} />
      </span>
      <input className="input" style={{ paddingLeft: 33 }} value={value} placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/* ---------------- modal form helper ---------------- */
export function useForm(initial) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const set = (k, v) => setValues((s) => ({ ...s, [k]: v }));
  const validate = (rules) => {
    const errs = {};
    for (const [k, rule] of Object.entries(rules)) {
      const v = values[k];
      if (rule.required && (v === undefined || v === null || String(v).trim() === '')) errs[k] = `${rule.label || k} is required.`;
      else if (rule.number && v !== '' && v !== undefined && v !== null && !Number.isFinite(Number(v))) errs[k] = `${rule.label || k} must be a number.`;
      else if (rule.min !== undefined && Number(v) < rule.min) errs[k] = `${rule.label || k} must be at least ${rule.min}.`;
      else if (rule.match && !rule.match.test(String(v))) errs[k] = rule.message || `${rule.label || k} is invalid.`;
      else if (rule.custom) {
        const msg = rule.custom(v, values);
        if (msg) errs[k] = msg;
      }
    }
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };
  return { values, set, errors, setErrors, validate, setValues };
}

/* click outside helper */
export function useClickOutside(ref, onOut, active = true) {
  useEffect(() => {
    if (!active) return undefined;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) onOut(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [ref, onOut, active]);
}

export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function Avatar({ name, sm, size }) {
  const initialsStr = String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  return (
    <span
      className={`avatar ${sm ? 'sm' : ''}`}
      style={size ? { width: size, height: size, fontSize: Math.round(size * 0.36) } : undefined}
    >
      {initialsStr}
    </span>
  );
}

export const ref = useRef;
