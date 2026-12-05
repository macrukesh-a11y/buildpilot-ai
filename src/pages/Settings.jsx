import React, { useEffect, useState } from 'react';
import { get, post, put, del, download } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PageHead, Modal, Field, Empty, Loading, Confirm, useToast, useForm, Tabs, Search, Avatar } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { rm, num, fmtDate, badge, chip, ROLE_LABELS } from '../lib/format.jsx';

export default function Settings() {
  const { user, can } = useAuth();
  const [tab, setTab] = useState('profile');
  const tabs = [
    { id: 'profile', label: 'My profile', icon: 'user' },
    can('users.manage') && { id: 'users', label: 'Users', icon: 'users' },
    can('companies.manage') && { id: 'companies', label: 'Companies', icon: 'layers' },
    { id: 'settings', label: 'App settings', icon: 'settings' },
    can('audit.view') && { id: 'audit', label: 'Audit history', icon: 'doc' },
    can('backup.manage') && { id: 'backup', label: 'Backup & export', icon: 'download' },
  ].filter(Boolean);

  useEffect(() => {
    if (!tabs.find((t) => t.id === tab)) setTab('profile');
  }, [tab]);

  return (
    <>
      <PageHead title="Settings" sub={`Signed in as ${user.name} · ${ROLE_LABELS[user.role]}${user.company_name ? ` · ${user.company_name}` : ''}`} />
      <Tabs active={tab} onChange={setTab} tabs={tabs} />
      {tab === 'profile' && <ProfileTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'companies' && <CompaniesTab />}
      {tab === 'settings' && <SettingsTab />}
      {tab === 'audit' && <AuditTab />}
      {tab === 'backup' && <BackupTab />}
    </>
  );
}

function ProfileTab() {
  const { user } = useAuth();
  const toast = useToast();
  const form = useForm({ name: user.name, email: user.email });
  const pw = useForm({ current_password: '', new_password: '' });
  const [busy, setBusy] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const [err, setErr] = useState('');
  const [pwErr, setPwErr] = useState('');

  const saveProfile = async () => {
    if (!form.validate({ name: { required: true, label: 'Name' }, email: { required: true, match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, message: 'Enter a valid email.' } })) return;
    setBusy(true); setErr('');
    try {
      await put('/auth/profile', { name: form.values.name, email: form.values.email });
      toast.success('Profile updated — refresh to see changes elsewhere');
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const changePw = async () => {
    if (!pw.validate({ current_password: { required: true, label: 'Current password' }, new_password: { required: true, min: 8, label: 'New password' } })) return;
    setPwBusy(true); setPwErr('');
    try {
      await post('/auth/password', { current_password: pw.values.current_password, new_password: pw.values.new_password });
      toast.success('Password changed');
      pw.setValues({ current_password: '', new_password: '' });
    } catch (e) { setPwErr(e.message); } finally { setPwBusy(false); }
  };

  return (
    <div className="grid c2">
      <div className="card">
        <div className="card-head"><h3>Profile</h3></div>
        {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
        <div className="row mb" style={{ gap: 14 }}>
          <Avatar name={user.name} size={54} />
          <div>
            <div className="bold">{user.name}</div>
            <div className="small muted">{user.email}</div>
            <div className="row tight mt">{chip(ROLE_LABELS[user.role], 'blue', 'plain')}<span className="small muted">{user.company_name || 'Platform'}</span></div>
          </div>
        </div>
        <div className="form-grid">
          <Field label="Full name" required error={form.errors.name} full><input className={`input ${form.errors.name ? 'invalid' : ''}`} value={form.values.name} onChange={(e) => form.set('name', e.target.value)} /></Field>
          <Field label="Email" required error={form.errors.email} full><input className={`input ${form.errors.email ? 'invalid' : ''}`} value={form.values.email} onChange={(e) => form.set('email', e.target.value)} /></Field>
          <Field label="Role"><input className="input" value={ROLE_LABELS[user.role]} disabled /></Field>
          <Field label="User ID"><input className="input mono" value={user.id} disabled /></Field>
        </div>
        <div className="right mt"><button className="btn primary" onClick={saveProfile} disabled={busy}><Icon name="save" size={14} /> {busy ? 'Saving…' : 'Save profile'}</button></div>
      </div>

      <div className="card">
        <div className="card-head"><h3>Change password</h3></div>
        {pwErr && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{pwErr}</div>}
        <div className="form-grid">
          <Field label="Current password" required error={pw.errors.current_password} full>
            <input className={`input ${pw.errors.current_password ? 'invalid' : ''}`} type="password" autoComplete="current-password" value={pw.values.current_password} onChange={(e) => pw.set('current_password', e.target.value)} />
          </Field>
          <Field label="New password" required error={pw.errors.new_password} hint="Minimum 8 characters" full>
            <input className={`input ${pw.errors.new_password ? 'invalid' : ''}`} type="password" autoComplete="new-password" value={pw.values.new_password} onChange={(e) => pw.set('new_password', e.target.value)} />
          </Field>
        </div>
        <div className="right mt"><button className="btn primary" onClick={changePw} disabled={pwBusy}><Icon name="lock" size={14} /> {pwBusy ? 'Updating…' : 'Change password'}</button></div>
        <div className="small muted mt">Passwords are hashed with scrypt (server-side). Sessions expire after 12 hours.</div>
      </div>
    </div>
  );
}

function UsersTab() {
  const { user: me } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [companies, setCompanies] = useState([]);
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(null);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => get('/users').then((d) => setRows(d.users)).catch((e) => toast.error(e.message));
  useEffect(() => {
    load();
    get('/companies').then((d) => setCompanies(d.companies)).catch(() => {});
  }, []);

  const doDelete = async () => {
    setBusy(true);
    try { await del(`/users/${del.id}`); toast.success('User deactivated'); setDel(null); load(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  if (!rows) return <Loading />;
  const companyName = (id) => companies.find((c) => c.id === id)?.name || 'Platform';
  const scoped = rows.filter((u) => !q || `${u.name} ${u.email} ${u.role}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="card pad-0">
      <div className="row between" style={{ padding: 14 }}>
        <Search value={q} onChange={setQ} placeholder="Search users…" />
        <button className="btn primary sm" onClick={() => setModal({ mode: 'create' })}><Icon name="plus" size={13} /> Add user</button>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th></th><th>User</th><th>Role</th><th>Company</th><th>Status</th><th>Created</th><th></th></tr></thead>
          <tbody>
            {scoped.map((u) => (
              <tr key={u.id}>
                <td><Avatar name={u.name} size={32} /></td>
                <td className="title">{u.name}<div className="sub">{u.email}</div></td>
                <td>{chip(ROLE_LABELS[u.role] || u.role, 'blue', 'plain')}</td>
                <td className="small">{u.company_name || companyName(u.company_id)}</td>
                <td>{u.status === 'active' ? <span className="badge green">Active</span> : <span className="badge grey">Inactive</span>}</td>
                <td className="small nowrap">{fmtDate(u.created_at)}</td>
                <td>
                  <div className="row tight" style={{ justifyContent: 'flex-end' }}>
                    <button className="btn xs secondary" onClick={() => setModal({ mode: 'edit', user: u })}><Icon name="edit" size={12} /> Edit</button>
                    {u.id !== me.id && <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(u)}><Icon name="trash" size={12} /></button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {modal && <UserModal modal={modal} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />}
      <Confirm open={Boolean(del)} danger title="Deactivate user?" busy={busy} message={`Deactivate ${del?.name}? They will no longer be able to sign in.`}
        confirmLabel="Deactivate" onClose={() => setDel(null)} onConfirm={doDelete} />
    </div>
  );
}

function UserModal({ modal, onClose, onSaved }) {
  const toast = useToast();
  const { user: me } = useAuth();
  const isEdit = modal.mode === 'edit';
  const u = modal.user || {};
  const form = useForm({
    name: u.name || '', email: u.email || '', role: u.role || 'worker',
    company_id: u.company_id || '', password: '', active: (u.status ?? 'active') === 'active',
  });
  const [companies, setCompanies] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { get('/companies').then((d) => setCompanies(d.companies)).catch(() => {}); }, []);

  const submit = async () => {
    const rules = {
      name: { required: true, label: 'Name' },
      email: { required: true, match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, message: 'Enter a valid email.' },
    };
    if (!isEdit) rules.password = { required: true, min: 8, label: 'Password' };
    if (!form.validate(rules)) return;
    setBusy(true); setErr('');
    try {
      if (isEdit) {
        await put(`/users/${u.id}`, {
          name: form.values.name, role: form.values.role,
          status: form.values.active ? 'active' : 'inactive',
        });
      } else {
        await post('/users', { name: form.values.name, email: form.values.email, password: form.values.password, role: form.values.role, company_id: form.values.company_id ? Number(form.values.company_id) : null });
      }
      toast.success(isEdit ? 'User updated' : 'User created'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const ROLES = me.role === 'super_admin'
    ? ['super_admin', 'company_admin', 'management', 'project_manager', 'supervisor', 'worker']
    : ['management', 'project_manager', 'supervisor', 'worker'];

  return (
    <Modal open title={isEdit ? `Edit — ${u.name}` : 'Add user'} onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Full name" required error={form.errors.name} full><input className={`input ${form.errors.name ? 'invalid' : ''}`} value={form.values.name} onChange={(e) => form.set('name', e.target.value)} /></Field>
        <Field label="Email" required error={form.errors.email} hint={isEdit ? 'Email changes: use My profile → for your own account' : undefined} full>
          <input className={`input ${form.errors.email ? 'invalid' : ''}`} type="email" disabled={isEdit} value={form.values.email} onChange={(e) => form.set('email', e.target.value)} />
        </Field>
        <Field label="Role" required>
          <select className="select" value={form.values.role} onChange={(e) => form.set('role', e.target.value)}>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </select>
        </Field>
        <Field label="Company">
          <select className="select" value={form.values.company_id} onChange={(e) => form.set('company_id', e.target.value)}>
            <option value="">—</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        {!isEdit && (
          <Field label="Temporary password" required error={form.errors.password} hint="Minimum 6 characters — user should change it after first login" full>
            <input className={`input ${form.errors.password ? 'invalid' : ''}`} type="password" value={form.values.password} onChange={(e) => form.set('password', e.target.value)} />
          </Field>
        )}
        {isEdit && (
          <label className="checkbox full">
            <input type="checkbox" checked={Boolean(form.values.active)} onChange={(e) => form.set('active', e.target.checked)} />
            <span>Active (can sign in)</span>
          </label>
        )}
      </div>
    </Modal>
  );
}

function CompaniesTab() {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [modal, setModal] = useState(null);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => get('/companies').then((d) => setRows(d.companies)).catch((e) => toast.error(e.message));
  useEffect(load, []);

  const doDelete = async () => {
    setBusy(true);
    try { await del(`/companies/${del.id}`); toast.success('Company deleted'); setDel(null); load(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  if (!rows) return <Loading />;
  return (
    <div className="card pad-0">
      <div className="row between" style={{ padding: 14 }}>
        <strong>Companies ({rows.length})</strong>
        <button className="btn primary sm" onClick={() => setModal({ mode: 'create' })}><Icon name="plus" size={13} /> Add company</button>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>Company</th><th>Email</th><th>Phone</th><th>Address</th><th></th></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td className="title">{c.name}</td>
                <td className="small">{c.email || '—'}</td>
                <td className="small">{c.phone || '—'}</td>
                <td className="small muted">{c.address || '—'}</td>
                <td>
                  <div className="row tight" style={{ justifyContent: 'flex-end' }}>
                    <button className="btn xs secondary" onClick={() => setModal({ mode: 'edit', company: c })}><Icon name="edit" size={12} /></button>
                    <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(c)}><Icon name="trash" size={12} /></button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {modal && <CompanyModal modal={modal} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />}
      <Confirm open={Boolean(del)} danger title="Delete company?" busy={busy} message={`Delete "${del?.name}"? Only companies with no linked users/projects can be deleted.`}
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </div>
  );
}

function CompanyModal({ modal, onClose, onSaved }) {
  const toast = useToast();
  const isEdit = modal.mode === 'edit';
  const c = modal.company || {};
  const form = useForm({ name: c.name || '', email: c.email || '', phone: c.phone || '', address: c.address || '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    if (!form.validate({ name: { required: true, label: 'Name' } })) return;
    setBusy(true); setErr('');
    try {
      if (isEdit) await put(`/companies/${c.id}`, form.values);
      else await post('/companies', form.values);
      toast.success(isEdit ? 'Company updated' : 'Company created'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open title={isEdit ? `Edit — ${c.name}` : 'Add company'} onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Company name" required error={form.errors.name} full><input className={`input ${form.errors.name ? 'invalid' : ''}`} value={form.values.name} onChange={(e) => form.set('name', e.target.value)} /></Field>
        <Field label="Email"><input className="input" value={form.values.email} onChange={(e) => form.set('email', e.target.value)} /></Field>
        <Field label="Phone"><input className="input" value={form.values.phone} onChange={(e) => form.set('phone', e.target.value)} /></Field>
        <Field label="Address" full><input className="input" value={form.values.address} onChange={(e) => form.set('address', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function SettingsTab() {
  const { can } = useAuth();
  const toast = useToast();
  const [settings, setSettings] = useState(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => get('/settings').then((d) => {
    const obj = d.settings || {};
    setSettings(obj); setDraft(obj.company_name || '');
  }).catch((e) => toast.error(e.message));
  useEffect(load, []);

  const save = async () => {
    setBusy(true);
    try { await put('/settings', { company_name: draft }); toast.success('Settings saved'); load(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  if (!settings) return <Loading />;

  const entries = Object.entries(settings);
  return (
    <div className="grid c2">
      <div className="card">
        <div className="card-head"><h3>General settings</h3></div>
        <div className="form-grid">
          <Field label="Company / platform name" full hint={can('settings.manage') ? undefined : 'Only administrators can change settings.'}>
            <input className="input" value={draft} disabled={!can('settings.manage')} onChange={(e) => setDraft(e.target.value)} placeholder="BuildPilot" />
          </Field>
        </div>
        <div className="right mt">
          <button className="btn primary" onClick={save} disabled={busy || !can('settings.manage')}>
            <Icon name="save" size={14} /> {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
        <div className="small muted mt">Settings are stored per platform and apply to every company workspace.</div>
      </div>
      <div className="card">
        <div className="card-head"><h3>Current values</h3></div>
        {entries.length === 0 ? <Empty icon="settings" title="No settings stored" /> : entries.map(([k, v]) => (
          <div className="kv" key={k}><span className="k mono">{k}</span><span className="v">{String(v)}</span></div>
        ))}
      </div>
    </div>
  );
}

function AuditTab() {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [entityF, setEntityF] = useState('');
  const load = () => {
    get('/audit?limit=500').then((d) => setRows(d.entries)).catch((e) => toast.error(e.message));
  };
  useEffect(load, []);
  if (!rows) return <Loading />;
  const entities = [...new Set(rows.map((r) => r.entity).filter(Boolean))].sort();
  const scoped = rows.filter((r) => !entityF || r.entity === entityF);
  return (
    <div className="card pad-0">
      <div className="row between" style={{ padding: 14 }}>
        <strong>Audit history ({scoped.length})</strong>
        <select className="select" style={{ width: 200 }} value={entityF} onChange={(e) => setEntityF(e.target.value)}>
          <option value="">All record types</option>
          {entities.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>
      {scoped.length === 0 ? <Empty icon="doc" title="No audit entries" /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>When</th><th>User</th><th>Action</th><th>Record</th><th>Summary</th></tr></thead>
            <tbody>
              {scoped.map((r) => (
                <tr key={r.id}>
                  <td className="small nowrap">{fmtDate(r.created_at)}<div className="sub">{new Date(r.created_at).toLocaleTimeString('en-MY')}</div></td>
                  <td className="small">{r.user_name || '—'}</td>
                  <td><span className="badge blue plain">{r.action}</span></td>
                  <td className="small mono">{r.entity}{r.entity_id ? ` #${r.entity_id}` : ''}</td>
                  <td className="small muted" style={{ maxWidth: 380 }}>{r.summary || r.details || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function BackupTab() {
  const { user } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [runBusy, setRunBusy] = useState(false);
  const [error, setError] = useState('');

  const doBackup = async () => {
    setBusy(true); setError('');
    try {
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      await download('/backup/download', `buildpilot-backup-${stamp}.json`);
      toast.success('Backup downloaded');
    } catch (e) {
      setError(e.message);
    } finally { setBusy(false); }
  };

  const runServerBackup = async () => {
    setRunBusy(true); setError('');
    try {
      const d = await post('/backup/run', {});
      toast.success(d?.file ? `Server backup written: ${d.file}` : 'Server backup written to backups/');
    } catch (e) { setError(e.message); } finally { setRunBusy(false); }
  };

  return (
    <div className="grid c2">
      <div className="card">
        <div className="card-head"><h3>Backup (company snapshot)</h3></div>
        {error && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{error}</div>}
        <p className="small muted">
          Downloads a full JSON snapshot of the records your role is authorised to export (projects, activities, workers,
          inventory, costs, payments, quality &amp; safety, tasks, and users for administrators). Store it somewhere safe —
          it is the recovery file for your company workspace.
        </p>
        <div className="row tight mt">
          <button className="btn primary" onClick={doBackup} disabled={busy}>
            <Icon name="download" size={14} /> {busy ? 'Preparing…' : 'Download backup'}
          </button>
          <button className="btn secondary" onClick={runServerBackup} disabled={runBusy}>
            <Icon name="refresh" size={14} /> {runBusy ? 'Running…' : 'Run server backup'}
          </button>
        </div>
        <div className="small muted mt">
          Access level: <strong>{user.role === 'super_admin' ? 'Platform — full export' : user.role === 'company_admin' ? 'Company admin — includes users' : 'Company data'}</strong>
        </div>
      </div>
      <div className="card">
        <div className="card-head"><h3>Restore & environment</h3></div>
        <div className="kv"><span className="k">Data directory</span><span className="v small mono">server/data/</span></div>
        <div className="kv"><span className="k">Uploads</span><span className="v small mono">server/uploads/</span></div>
        <div className="kv"><span className="k">Server backups</span><span className="v small mono">server/backups/</span></div>
        <p className="small muted mt">
          To restore, place the exported JSON into <code>server/seed-backup.json</code> and run <code>npm run seed</code>,
          or import the file into the SQLite database with the admin tooling. Server-side automatic backups run daily into
          the backups directory and rotate older files.
        </p>
        <p className="small muted">Deployment: <code>npm run build && npm start</code> — the API and the built UI are served from one process on port 3000. No external services or paid APIs are required.</p>
      </div>
    </div>
  );
}
