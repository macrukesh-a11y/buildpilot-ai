import React, { useState } from 'react';
import { useNavigate, useLocation, Navigate } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { useToast } from '../components/ui.jsx';
import { ROLE_LABELS } from '../lib/format.jsx';

const DEMO = [
  { email: 'admin@buildpilot.ai', password: 'Admin123!', label: 'Company Administrator' },
  { email: 'pm@buildpilot.ai', password: 'PM123!', label: 'Project Manager' },
  { email: 'supervisor@buildpilot.ai', password: 'Supervisor123!', label: 'Supervisor' },
  { email: 'management@buildpilot.ai', password: 'Management123!', label: 'Management' },
  { email: 'worker@buildpilot.ai', password: 'Worker123!', label: 'Worker' },
  { email: 'super@buildpilot.ai', password: 'Super123!', label: 'Super Administrator' },
];

export default function Login() {
  const { user, login, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  if (!loading && user) return <Navigate to={(location.state && location.state.from && location.state.from.pathname) || '/dashboard'} replace />;

  const submit = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!email.trim()) errs.email = 'Email is required.';
    if (!password) errs.password = 'Password is required.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      const u = await login(email.trim(), password);
      toast.success(`Welcome back, ${u.name}`);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setErrors({ form: err.message });
    } finally {
      setBusy(false);
    }
  };

  const fill = (d) => { setEmail(d.email); setPassword(d.password); setErrors({}); };

  return (
    <div className="login-page">
      <div className="login-hero">
        <div className="logo">
          <img src="/icon.png" alt="" />
          <div>
            <div style={{ fontWeight: 800, fontSize: 18, color: '#fff' }}>BuildPilot AI</div>
            <div style={{ fontSize: 11.5, color: '#8fa3c0', textTransform: 'uppercase', letterSpacing: '.1em' }}>Construction Management</div>
          </div>
        </div>
        <div>
          <h1>Run every site<br />from one cockpit.</h1>
          <div className="feat">
            <div><IconCheck /> Projects, progress, workforce & inventory in real time</div>
            <div><IconCheck /> Interactive 2D & 3D building monitoring</div>
            <div><IconCheck /> AI assistant grounded in your authorised records</div>
            <div><IconCheck /> Role-based access with full audit history</div>
          </div>
        </div>
        <div style={{ fontSize: 12, color: '#66799a' }}>Internal platform · Fictional demo data until real project data is approved</div>
      </div>

      <div className="login-form-side">
        <div className="login-card">
          <div className="card">
            <h2>Sign in</h2>
            <p className="muted small" style={{ marginTop: 4, marginBottom: 16 }}>
              Use your company account to continue.
            </p>
            <form onSubmit={submit} className="col" style={{ gap: 13 }} noValidate>
              {errors.form && (
                <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: '10px 12px', borderRadius: 9, fontSize: 13, fontWeight: 600 }}>
                  {errors.form}
                </div>
              )}
              <div className="field">
                <label>Email</label>
                <input
                  className={`input ${errors.email ? 'invalid' : ''}`} type="email" autoComplete="username"
                  placeholder="you@company.com" value={email}
                  onChange={(e) => setEmail(e.target.value)} aria-invalid={Boolean(errors.email)}
                />
                {errors.email && <span className="err">{errors.email}</span>}
              </div>
              <div className="field">
                <label>Password</label>
                <input
                  className={`input ${errors.password ? 'invalid' : ''}`} type="password" autoComplete="current-password"
                  placeholder="••••••••" value={password}
                  onChange={(e) => setPassword(e.target.value)} aria-invalid={Boolean(errors.password)}
                />
                {errors.password && <span className="err">{errors.password}</span>}
              </div>
              <button className="btn primary block" disabled={busy} type="submit">
                {busy ? 'Signing in…' : 'Sign in'}
              </button>
            </form>

            <div className="divider" />
            <div className="small bold muted" style={{ marginBottom: 8 }}>DEMO ACCOUNTS — click to fill</div>
            <div className="demo-accounts">
              {DEMO.map((d) => (
                <button key={d.email} type="button" className="demo-chip" onClick={() => fill(d)}>
                  <span>{d.email}</span>
                  <span className="role">{d.label}</span>
                </button>
              ))}
            </div>
          </div>
          <p className="center small muted" style={{ marginTop: 14 }}>
            Secure sessions expire after 12 hours of inactivity.
          </p>
        </div>
      </div>
    </div>
  );
}

function IconCheck() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}
