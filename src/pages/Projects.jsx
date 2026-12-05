import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get, post, put, del } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PageHead, StatCard, Modal, Field, Empty, Loading, Search, Confirm, useToast, useForm } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { Bar } from '../components/ui.jsx';
import { rm, fmtDate, statusLabel, badge, todayISO } from '../lib/format.jsx';

const STATUSES = ['planning', 'in_progress', 'on_hold', 'completed', 'cancelled'];

export default function Projects() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [statusF, setStatusF] = useState('');
  const [modal, setModal] = useState(null); // {mode:'create'|'edit', project?}
  const [confirmDel, setConfirmDel] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => get('/projects').then((d) => setProjects(d.projects)).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const filtered = (projects || []).filter((p) => {
    const hay = `${p.name} ${p.location} ${p.client}`.toLowerCase();
    return (!q || hay.includes(q.toLowerCase())) && (!statusF || p.status === statusF);
  });

  const totals = {
    active: (projects || []).filter((p) => ['planning', 'in_progress', 'on_hold'].includes(p.status)).length,
    completed: (projects || []).filter((p) => p.status === 'completed').length,
    behind: (projects || []).filter((p) => p.behind).length,
    value: (projects || []).reduce((s, p) => s + (Number(p.contract_value) || 0), 0),
  };

  const doDelete = async () => {
    setBusy(true);
    try {
      await del(`/projects/${confirmDel.id}`);
      toast.success(`Deleted "${confirmDel.name}"`);
      setConfirmDel(null);
      load();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  if (error) return <div className="card empty"><div className="t">Could not load projects</div><div className="d">{error}</div></div>;
  if (!projects) return <Loading />;

  return (
    <>
      <PageHead
        title="Projects"
        sub={`${projects.length} total · click a project to open it`}
        actions={can('projects.manage') && (
          <button className="btn primary" onClick={() => setModal({ mode: 'create' })}><Icon name="plus" /> New project</button>
        )}
      />

      <div className="grid c4 mb">
        <StatCard label="Active projects" value={totals.active} icon="folder" tone="blue" />
        <StatCard label="Completed" value={totals.completed} icon="check" tone="green" />
        <StatCard label="Behind schedule" value={totals.behind} icon="alert" tone={totals.behind ? 'red' : 'green'} />
        <StatCard label="Total contract value" value={rm(totals.value)} icon="money" tone="purple" />
      </div>

      <div className="card pad-0">
        <div className="row between" style={{ padding: 14 }}>
          <Search value={q} onChange={setQ} placeholder="Search projects, clients, locations…" style={{ flex: 1, maxWidth: 360 }} />
          <select className="select" style={{ width: 190 }} value={statusF} onChange={(e) => setStatusF(e.target.value)}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>
        </div>
        {filtered.length === 0 ? (
          <Empty icon="folder" title={q || statusF ? 'No matching projects' : 'No projects yet'}>
            {can('projects.manage') && !q && !statusF && 'Create your first project to get started.'}
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Project</th><th>Status</th><th style={{ minWidth: 170 }}>Completion</th>
                  <th>Expected end</th><th className="num">Contract</th><th></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/projects/${p.id}`)}>
                    <td>
                      <div className="title">{p.name}</div>
                      <div className="sub">{p.location || 'No location'} · {p.client || 'No client'}</div>
                    </td>
                    <td>{badge(p.status)} {p.behind && <span className="badge red" style={{ marginLeft: 4 }}>Behind</span>}</td>
                    <td>
                      <div className="row tight" style={{ gap: 8 }}>
                        <div style={{ flex: 1 }}><Bar value={p.completion} /></div>
                        <span className="small bold nowrap">{p.completion}%</span>
                      </div>
                      <div className="sub">{p.activities} activities</div>
                    </td>
                    <td className="nowrap">{fmtDate(p.expected_end_date)}</td>
                    <td className="num nowrap">{rm(p.contract_value)}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="row tight" style={{ justifyContent: 'flex-end' }}>
                        {can('projects.manage') && (
                          <button className="btn xs ghost" onClick={() => setModal({ mode: 'edit', project: p })}><Icon name="edit" size={13} /> Edit</button>
                        )}
                        {can('projects.delete') && (
                          <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setConfirmDel(p)}><Icon name="trash" size={13} /></button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modal && (
        <ProjectModal
          modal={modal} onClose={() => setModal(null)}
          onSaved={() => { setModal(null); load(); }}
        />
      )}
      <Confirm
        open={Boolean(confirmDel)} danger title="Delete project?"
        message={`This will permanently delete "${confirmDel?.name}" and all of its activities, progress entries, photos and documents. This cannot be undone.`}
        confirmLabel="Delete project" busy={busy}
        onClose={() => setConfirmDel(null)} onConfirm={doDelete}
      />
    </>
  );
}

function ProjectModal({ modal, onClose, onSaved }) {
  const toast = useToast();
  const isEdit = modal.mode === 'edit';
  const p = modal.project || {};
  const form = useForm({
    name: p.name || '', location: p.location || '', client: p.client || '',
    project_manager: p.project_manager || '', supervisor_name: p.supervisor_name || '',
    start_date: p.start_date || '', expected_end_date: p.expected_end_date || '',
    contract_value: p.contract_value ?? '', status: p.status || 'planning', description: p.description || '',
  });
  const [busy, setBusy] = useState(false);
  const [serverErr, setServerErr] = useState('');

  const submit = async () => {
    setServerErr('');
    const ok = form.validate({
      name: { required: true, label: 'Project name' },
      start_date: { required: true, label: 'Start date' },
      expected_end_date: {
        required: true, label: 'Expected completion',
        custom: (v, all) => (all.start_date && v && v < all.start_date ? 'Cannot be before the start date.' : ''),
      },
      contract_value: { number: true, min: 0, label: 'Contract value' },
      status: { required: true, label: 'Status' },
    });
    if (!ok) return;
    setBusy(true);
    try {
      const body = { ...form.values, contract_value: Number(form.values.contract_value) || 0 };
      if (isEdit) await put(`/projects/${p.id}`, body);
      else await post('/projects', body);
      toast.success(isEdit ? 'Project updated' : 'Project created');
      onSaved();
    } catch (e) {
      setServerErr(e.message);
    } finally { setBusy(false); }
  };

  return (
    <Modal
      open title={isEdit ? `Edit — ${p.name}` : 'New project'} onClose={onClose} wide
      footer={
        <>
          <button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : isEdit ? 'Save changes' : 'Create project'}</button>
        </>
      }
    >
      {serverErr && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: '9px 12px', borderRadius: 8, marginBottom: 13, fontSize: 13, fontWeight: 600 }}>{serverErr}</div>}
      <div className="form-grid">
        <Field label="Project name" required error={form.errors.name} full>
          <input className={`input ${form.errors.name ? 'invalid' : ''}`} value={form.values.name} onChange={(e) => form.set('name', e.target.value)} placeholder="e.g. Fraser Place – Painting Works" />
        </Field>
        <Field label="Location"><input className="input" value={form.values.location} onChange={(e) => form.set('location', e.target.value)} placeholder="Site address" /></Field>
        <Field label="Client"><input className="input" value={form.values.client} onChange={(e) => form.set('client', e.target.value)} placeholder="Client / owner" /></Field>
        <Field label="Project manager"><input className="input" value={form.values.project_manager} onChange={(e) => form.set('project_manager', e.target.value)} /></Field>
        <Field label="Site supervisor"><input className="input" value={form.values.supervisor_name} onChange={(e) => form.set('supervisor_name', e.target.value)} /></Field>
        <Field label="Contract value (RM)" error={form.errors.contract_value}>
          <input className={`input ${form.errors.contract_value ? 'invalid' : ''}`} type="number" min="0" step="0.01" value={form.values.contract_value} onChange={(e) => form.set('contract_value', e.target.value)} placeholder="0.00" />
        </Field>
        <Field label="Start date" required error={form.errors.start_date}>
          <input className={`input ${form.errors.start_date ? 'invalid' : ''}`} type="date" value={form.values.start_date} onChange={(e) => form.set('start_date', e.target.value)} />
        </Field>
        <Field label="Expected completion" required error={form.errors.expected_end_date}>
          <input className={`input ${form.errors.expected_end_date ? 'invalid' : ''}`} type="date" value={form.values.expected_end_date} onChange={(e) => form.set('expected_end_date', e.target.value)} />
        </Field>
        <Field label="Status" required error={form.errors.status}>
          <select className="select" value={form.values.status} onChange={(e) => form.set('status', e.target.value)}>
            {STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>
        </Field>
        <Field label="Description / scope" full>
          <textarea className="textarea" value={form.values.description} onChange={(e) => form.set('description', e.target.value)} placeholder="Scope of works…" />
        </Field>
      </div>
      <div className="small muted mt">Today is {fmtDate(todayISO())}. Dates use YYYY-MM-DD.</div>
    </Modal>
  );
}
