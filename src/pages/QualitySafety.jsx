import React, { useEffect, useState } from 'react';
import { get, post, put, del } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PageHead, Modal, Field, Empty, Loading, Confirm, useToast, useForm, Tabs, StatCard, Search } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { fmtDate, badge, statusLabel, todayISO, STATUS_COLORS } from '../lib/format.jsx';

const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const RISKS = ['low', 'medium', 'high'];

export default function QualitySafety() {
  const [tab, setTab] = useState('defects');
  return (
    <>
      <PageHead title="Quality & Safety" sub="Defects, inspections, safety observations and incidents" />
      <Tabs
        active={tab} onChange={setTab}
        tabs={[
          { id: 'defects', label: 'Defects', icon: 'alert' },
          { id: 'inspections', label: 'Inspections', icon: 'check' },
          { id: 'safety', label: 'Safety observations', icon: 'shield' },
          { id: 'incidents', label: 'Incidents', icon: 'hardhat' },
        ]}
      />
      {tab === 'defects' && <DefectsView />}
      {tab === 'inspections' && <InspectionsView />}
      {tab === 'safety' && <SafetyView />}
      {tab === 'incidents' && <IncidentsView />}
    </>
  );
}

function useProject() {
  const [projects, setProjects] = useState(null);
  const [projectId, setProjectId] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    get('/projects').then((d) => {
      const active = d.projects.find((p) => p.status === 'in_progress') || d.projects[0];
      setProjects(d.projects);
      setProjectId(String(active?.id || ''));
    }).catch((e) => setError(e.message));
  }, []);
  return { projects, projectId, setProjectId, error };
}

function ProjectPicker({ projects, projectId, setProjectId }) {
  if (!projects?.length) return null;
  return (
    <div className="row" style={{ padding: '0 14px 10px' }}>
      <select className="select" style={{ width: 300 }} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </div>
  );
}

function severityChip(sev) {
  const map = { low: 'grey', medium: 'yellow', high: 'red', critical: 'red' };
  return <span className={`badge ${map[sev] || 'grey'}`}>{sev || '—'}</span>;
}

function DefectsView() {
  const { can } = useAuth();
  const toast = useToast();
  const { projects, projectId, setProjectId, error } = useProject();
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => get('/quality/defects').then((d) => setRows(d.defects)).catch((e) => toast.error(e.message));
  useEffect(load, []);

  const scoped = (rows || []).filter((r) => String(r.project_id) === String(projectId))
    .filter((r) => !q || `${r.title} ${r.location || ''}`.toLowerCase().includes(q.toLowerCase()));

  const setStatus = async (row, status) => {
    try { await put(`/quality/defects/${row.id}`, { status }); toast.success(`Defect ${statusLabel(status)}`); load(); }
    catch (e) { toast.error(e.message); }
  };
  const doDelete = async () => {
    setBusy(true);
    try { await del(`/quality/defects/${del.id}`); toast.success('Defect deleted'); setDel(null); load(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  if (error) return <div className="card empty"><div className="t">Could not load</div><div className="d">{error}</div></div>;
  if (!rows) return <Loading />;

  const openCount = scoped.filter((r) => r.status !== 'closed').length;
  return (
    <>
      <div className="grid c4 mb">
        <StatCard label="Defects this project" value={scoped.length} icon="alert" tone="blue" />
        <StatCard label="Open" value={openCount} sub="Awaiting rectification" icon="refresh" tone="yellow" />
        <StatCard label="High / critical" value={scoped.filter((r) => r.severity === 'high' || r.severity === 'critical').length} tone="red" />
        <StatCard label="Closed" value={scoped.filter((r) => r.status === 'closed').length} icon="check" tone="green" />
      </div>
      <div className="card pad-0">
        <div className="row between" style={{ padding: 14 }}>
          <Search value={q} onChange={setQ} placeholder="Search defects…" />
          {can('quality.manage') && <button className="btn primary sm" onClick={() => setOpen(true)}><Icon name="plus" size={13} /> Log defect</button>}
        </div>
        <ProjectPicker projects={projects} projectId={projectId} setProjectId={setProjectId} />
        {scoped.length === 0 ? <Empty icon="alert" title="No defects recorded" /> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Defect</th><th>Location</th><th>Severity</th><th>Status</th><th>Due</th><th>Reported</th><th></th></tr></thead>
              <tbody>
                {scoped.map((r) => (
                  <tr key={r.id}>
                    <td className="title">{r.title}<div className="sub">{r.description || ''}</div></td>
                    <td className="small">{r.location || '—'}</td>
                    <td>{severityChip(r.severity)}</td>
                    <td>{badge(r.status)}</td>
                    <td className="small nowrap">{fmtDate(r.due_date)}</td>
                    <td className="small nowrap">{fmtDate(r.created_at)}</td>
                    <td>
                      {can('quality.manage') && (
                        <div className="row tight" style={{ justifyContent: 'flex-end' }}>
                          {r.status === 'open' && <button className="btn xs secondary" onClick={() => setStatus(r, 'in_progress')}>Start</button>}
                          {r.status === 'in_progress' && <button className="btn xs success" onClick={() => setStatus(r, 'closed')}>Close</button>}
                          <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(r)}><Icon name="trash" size={12} /></button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {open && <DefectModal projectId={projectId} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); load(); }} />}
      <Confirm open={Boolean(del)} danger title="Delete defect?" busy={busy} message={`Delete "${del?.title}"?`}
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </>
  );
}

function DefectModal({ projectId, onClose, onSaved }) {
  const toast = useToast();
  const form = useForm({ project_id: projectId, title: '', severity: 'medium', location: '', description: '', due_date: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { form.set('project_id', projectId); }, [projectId]);
  const submit = async () => {
    if (!form.validate({ title: { required: true, label: 'Title' }, project_id: { required: true, label: 'Project' } })) return;
    setBusy(true);
    try {
      await post('/quality/defects', { ...form.values, project_id: Number(form.values.project_id) });
      toast.success('Defect logged'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Log defect" onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Log defect'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Title" required error={form.errors.title} full><input className={`input ${form.errors.title ? 'invalid' : ''}`} value={form.values.title} onChange={(e) => form.set('title', e.target.value)} placeholder="e.g. Paint peeling at balcony soffit" /></Field>
        <Field label="Severity">
          <select className="select" value={form.values.severity} onChange={(e) => form.set('severity', e.target.value)}>
            {SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Due date"><input className="input" type="date" value={form.values.due_date} onChange={(e) => form.set('due_date', e.target.value)} /></Field>
        <Field label="Location"><input className="input" value={form.values.location} onChange={(e) => form.set('location', e.target.value)} placeholder="Floor 8 / Unit B-03" /></Field>
        <Field label="Description"><input className="input" value={form.values.description} onChange={(e) => form.set('description', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

/* ---------------- INSPECTIONS ---------------- */
function InspectionsView() {
  const { can } = useAuth();
  const toast = useToast();
  const { projects, projectId, setProjectId, error } = useProject();
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(null);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => get('/quality/inspections').then((d) => setRows(d.inspections)).catch((e) => toast.error(e.message));
  useEffect(load, []);
  const scoped = (rows || []).filter((r) => String(r.project_id) === String(projectId));

  const complete = async (row) => {
    try { await put(`/quality/inspections/${row.id}`, { status: 'completed' }); toast.success('Inspection marked completed'); load(); }
    catch (e) { toast.error(e.message); }
  };
  const doDelete = async () => {
    setBusy(true);
    try { await del(`/quality/inspections/${del.id}`); toast.success('Inspection deleted'); setDel(null); load(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  if (error) return <div className="card empty"><div className="t">{error}</div></div>;
  if (!rows) return <Loading />;

  return (
    <>
      <div className="grid c4 mb">
        <StatCard label="Inspections" value={scoped.length} icon="check" tone="blue" />
        <StatCard label="Completed" value={scoped.filter((r) => r.status === 'completed').length} tone="green" />
        <StatCard label="Draft" value={scoped.filter((r) => r.status === 'draft').length} tone="yellow" />
        <StatCard label="With failed items" value={scoped.filter((r) => (r.checklist || []).some((c) => c.result === 'fail')).length} tone="red" />
      </div>
      <div className="card pad-0">
        <div className="row between" style={{ padding: 14 }}>
          <strong>Inspections ({scoped.length})</strong>
          {can('quality.manage') && <button className="btn primary sm" onClick={() => setOpen(true)}><Icon name="plus" size={13} /> New inspection</button>}
        </div>
        <ProjectPicker projects={projects} projectId={projectId} setProjectId={setProjectId} />
        {scoped.length === 0 ? <Empty icon="check" title="No inspections yet" /> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Inspection</th><th>Date</th><th>Inspector</th><th>Checklist</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {scoped.map((r) => {
                  const list = r.checklist || [];
                  const fails = list.filter((c) => c.result === 'fail').length;
                  return (
                    <tr key={r.id}>
                      <td className="title" style={{ cursor: 'pointer', color: 'var(--primary)' }} onClick={() => setView(r)}>{r.name}<div className="sub">{r.notes || ''}</div></td>
                      <td className="nowrap">{fmtDate(r.inspection_date)}</td>
                      <td className="small">{r.inspector_name || '—'}</td>
                      <td className="small">{list.length} items{fails ? ` · ${fails} failed` : ''}</td>
                      <td>{badge(r.status)}</td>
                      <td>
                        {can('quality.manage') && (
                          <div className="row tight" style={{ justifyContent: 'flex-end' }}>
                            <button className="btn xs ghost" onClick={() => setView(r)}><Icon name="eye" size={12} /></button>
                            {r.status === 'draft' && <button className="btn xs success" onClick={() => complete(r)}>Complete</button>}
                            <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(r)}><Icon name="trash" size={12} /></button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {open && <InspectionModal projectId={projectId} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); load(); }} />}
      {view && <InspectionView row={view} onClose={() => setView(null)} />}
      <Confirm open={Boolean(del)} danger title="Delete inspection?" busy={busy} message={`Delete "${del?.name}"?`}
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </>
  );
}

function InspectionView({ row, onClose }) {
  const list = row.checklist || [];
  return (
    <Modal open title={row.name} onClose={onClose} footer={<button className="btn secondary" onClick={onClose}>Close</button>}>
      <div className="kv"><span className="k">Date</span><span className="v">{fmtDate(row.inspection_date)}</span></div>
      <div className="kv"><span className="k">Inspector</span><span className="v">{row.inspector_name || '—'}</span></div>
      <div className="kv"><span className="k">Status</span><span className="v">{badge(row.status)}</span></div>
      {row.notes && <div className="kv"><span className="k">Notes</span><span className="v">{row.notes}</span></div>}
      <div className="table-wrap mt">
        <table className="data">
          <thead><tr><th>Checklist item</th><th>Result</th></tr></thead>
          <tbody>
            {list.length === 0 ? <tr><td colSpan={2} className="muted small">No checklist items.</td></tr> :
              list.map((c, i) => (
                <tr key={i}>
                  <td>{c.item}</td>
                  <td>{c.result === 'pass' ? <span className="badge green">Pass</span> : c.result === 'fail' ? <span className="badge red">Fail</span> : <span className="badge grey">N/A</span>}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

function InspectionModal({ projectId, onClose, onSaved }) {
  const toast = useToast();
  const form = useForm({ project_id: projectId, name: '', inspection_date: todayISO(), status: 'draft', notes: '' });
  const [items, setItems] = useState([{ item: '', result: 'pass' }]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { form.set('project_id', projectId); }, [projectId]);

  const submit = async () => {
    setErr('');
    if (!form.validate({ name: { required: true, label: 'Name' }, inspection_date: { required: true, label: 'Date' } })) return;
    const list = items.filter((it) => it.item.trim());
    if (!list.length) { setErr('Add at least one checklist item.'); return; }
    setBusy(true);
    try {
      await post('/quality/inspections', {
        project_id: Number(form.values.project_id),
        name: form.values.name,
        inspection_date: form.values.inspection_date,
        status: form.values.status,
        notes: form.values.notes,
        checklist: list,
      });
      toast.success('Inspection created'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <Modal open wide title="New inspection" onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Create'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Inspection name" required error={form.errors.name} full>
          <input className={`input ${form.errors.name ? 'invalid' : ''}`} value={form.values.name} onChange={(e) => form.set('name', e.target.value)} placeholder="e.g. Painting works — Level 8 quality check" />
        </Field>
        <Field label="Date" required error={form.errors.inspection_date}>
          <input className="input" type="date" max={todayISO()} value={form.values.inspection_date} onChange={(e) => form.set('inspection_date', e.target.value)} />
        </Field>
        <Field label="Status">
          <select className="select" value={form.values.status} onChange={(e) => form.set('status', e.target.value)}>
            <option value="draft">Draft</option>
            <option value="completed">Completed</option>
          </select>
        </Field>
        <Field label="Notes" full><input className="input" value={form.values.notes} onChange={(e) => form.set('notes', e.target.value)} /></Field>
      </div>

      <div className="row between mt" style={{ marginBottom: 8 }}>
        <strong className="small">Checklist</strong>
        <button className="btn xs secondary" onClick={() => setItems((a) => [...a, { item: '', result: 'pass' }])}><Icon name="plus" size={12} /> Add item</button>
      </div>
      <div className="col" style={{ gap: 8 }}>
        {items.map((it, i) => (
          <div key={i} className="row" style={{ gap: 8 }}>
            <input className="input" style={{ flex: 1 }} placeholder="Checklist item" value={it.item}
              onChange={(e) => setItems((a) => a.map((x, idx) => (idx === i ? { ...x, item: e.target.value } : x)))} />
            <select className="select" style={{ width: 110 }} value={it.result}
              onChange={(e) => setItems((a) => a.map((x, idx) => (idx === i ? { ...x, result: e.target.value } : x)))}>
              <option value="pass">Pass</option>
              <option value="fail">Fail</option>
              <option value="na">N/A</option>
            </select>
            <button className="btn xs ghost" style={{ color: 'var(--red)' }} disabled={items.length === 1}
              onClick={() => setItems((a) => a.filter((_, idx) => idx !== i))}>×</button>
          </div>
        ))}
      </div>
    </Modal>
  );
}

/* ---------------- SAFETY OBSERVATIONS ---------------- */
function SafetyView() {
  const { can } = useAuth();
  const toast = useToast();
  const { projects, projectId, setProjectId, error } = useProject();
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(false);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => get('/quality/safety').then((d) => setRows(d.observations)).catch((e) => toast.error(e.message));
  useEffect(load, []);
  const scoped = (rows || []).filter((r) => String(r.project_id) === String(projectId));

  const resolve = async (row) => {
    try { await put(`/quality/safety/${row.id}`, { status: 'resolved' }); toast.success('Observation resolved'); load(); }
    catch (e) { toast.error(e.message); }
  };
  const doDelete = async () => {
    setBusy(true);
    try { await del(`/quality/safety/${del.id}`); toast.success('Observation deleted'); setDel(null); load(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  if (error) return <div className="card empty"><div className="t">{error}</div></div>;
  if (!rows) return <Loading />;

  return (
    <>
      <div className="grid c4 mb">
        <StatCard label="Observations" value={scoped.length} icon="shield" tone="blue" />
        <StatCard label="Open" value={scoped.filter((r) => r.status === 'open').length} tone="yellow" />
        <StatCard label="High risk" value={scoped.filter((r) => r.risk_level === 'high').length} tone="red" />
        <StatCard label="Resolved" value={scoped.filter((r) => r.status === 'resolved').length} icon="check" tone="green" />
      </div>
      <div className="card pad-0">
        <div className="row between" style={{ padding: 14 }}>
          <strong>Safety observations ({scoped.length})</strong>
          {can('quality.report') && <button className="btn primary sm" onClick={() => setOpen(true)}><Icon name="plus" size={13} /> Log observation</button>}
        </div>
        <ProjectPicker projects={projects} projectId={projectId} setProjectId={setProjectId} />
        {scoped.length === 0 ? <Empty icon="shield" title="No safety observations" /> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Observed</th><th>Title</th><th>Risk</th><th>Description</th><th>Action taken</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {scoped.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{fmtDate(r.obs_date)}</td>
                    <td className="title">{r.title}</td>
                    <td>{severityChip(r.risk_level)}</td>
                    <td className="small">{r.description || '—'}</td>
                    <td className="small muted">{r.action_taken || '—'}</td>
                    <td>{badge(r.status)}</td>
                    <td>
                      {can('quality.manage') && (
                        <div className="row tight" style={{ justifyContent: 'flex-end' }}>
                          {r.status === 'open' && <button className="btn xs success" onClick={() => resolve(r)}>Resolve</button>}
                          <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(r)}><Icon name="trash" size={12} /></button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {open && <SafetyModal projectId={projectId} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); load(); }} />}
      <Confirm open={Boolean(del)} danger title="Delete observation?" busy={busy} message={`Delete "${del?.title}"?`}
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </>
  );
}

function SafetyModal({ projectId, onClose, onSaved }) {
  const toast = useToast();
  const form = useForm({ project_id: projectId, title: '', obs_date: todayISO(), risk_level: 'medium', description: '', action_taken: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { form.set('project_id', projectId); }, [projectId]);
  const submit = async () => {
    if (!form.validate({
      title: { required: true, label: 'Title' },
      obs_date: { required: true, label: 'Date' },
      project_id: { required: true, label: 'Project' },
    })) return;
    setBusy(true);
    try {
      await post('/quality/safety', { ...form.values, project_id: Number(form.values.project_id) });
      toast.success('Observation logged'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Log safety observation" onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Log'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Title" required error={form.errors.title} full>
          <input className={`input ${form.errors.title ? 'invalid' : ''}`} value={form.values.title} onChange={(e) => form.set('title', e.target.value)} placeholder="e.g. Unsecured opening at Level 11 balcony" />
        </Field>
        <Field label="Date" required error={form.errors.obs_date}>
          <input className="input" type="date" max={todayISO()} value={form.values.obs_date} onChange={(e) => form.set('obs_date', e.target.value)} />
        </Field>
        <Field label="Risk level">
          <select className="select" value={form.values.risk_level} onChange={(e) => form.set('risk_level', e.target.value)}>
            {RISKS.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Description" full><input className="input" value={form.values.description} onChange={(e) => form.set('description', e.target.value)} /></Field>
        <Field label="Immediate action taken" full><input className="input" value={form.values.action_taken} onChange={(e) => form.set('action_taken', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

/* ---------------- INCIDENTS ---------------- */
function IncidentsView() {
  const { can } = useAuth();
  const toast = useToast();
  const { projects, projectId, setProjectId, error } = useProject();
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(false);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => get('/quality/incidents').then((d) => setRows(d.incidents)).catch((e) => toast.error(e.message));
  useEffect(load, []);
  const scoped = (rows || []).filter((r) => String(r.project_id) === String(projectId));

  const setStatus = async (row, status) => {
    try { await put(`/quality/incidents/${row.id}`, { status }); toast.success(`Incident ${statusLabel(status)}`); load(); }
    catch (e) { toast.error(e.message); }
  };
  const doDelete = async () => {
    setBusy(true);
    try { await del(`/quality/incidents/${del.id}`); toast.success('Incident deleted'); setDel(null); load(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  if (error) return <div className="card empty"><div className="t">{error}</div></div>;
  if (!rows) return <Loading />;

  return (
    <>
      <div className="grid c3 mb">
        <StatCard label="Incidents" value={scoped.length} icon="hardhat" tone="blue" />
        <StatCard label="Open / investigating" value={scoped.filter((r) => r.status !== 'closed').length} tone="red" />
        <StatCard label="Closed" value={scoped.filter((r) => r.status === 'closed').length} icon="check" tone="green" />
      </div>
      <div className="card pad-0">
        <div className="row between" style={{ padding: 14 }}>
          <strong>Incidents ({scoped.length})</strong>
          {can('quality.report') && <button className="btn primary sm" onClick={() => setOpen(true)}><Icon name="plus" size={13} /> Report incident</button>}
        </div>
        <ProjectPicker projects={projects} projectId={projectId} setProjectId={setProjectId} />
        {scoped.length === 0 ? <Empty icon="check" title="No incidents reported" /> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Occurred</th><th>Title</th><th>Description</th><th>Severity</th><th>Injured</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {scoped.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{fmtDate(r.incident_date)}</td>
                    <td className="title">{r.title}</td>
                    <td className="small muted">{r.description || '—'}</td>
                    <td>{severityChip(r.severity)}</td>
                    <td className="num">{r.injured_count}</td>
                    <td>{badge(r.status)}</td>
                    <td>
                      {can('quality.manage') && (
                        <div className="row tight" style={{ justifyContent: 'flex-end' }}>
                          {r.status === 'reported' && <button className="btn xs secondary" onClick={() => setStatus(r, 'investigating')}>Investigate</button>}
                          {r.status === 'investigating' && <button className="btn xs success" onClick={() => setStatus(r, 'closed')}>Close</button>}
                          <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(r)}><Icon name="trash" size={12} /></button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {open && <IncidentModal projectId={projectId} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); load(); }} />}
      <Confirm open={Boolean(del)} danger title="Delete incident?" busy={busy} message={`Delete "${del?.title}"?`}
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </>
  );
}

function IncidentModal({ projectId, onClose, onSaved }) {
  const toast = useToast();
  const form = useForm({ project_id: projectId, title: '', incident_date: todayISO(), severity: 'high', injured_count: 0, description: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { form.set('project_id', projectId); }, [projectId]);
  const submit = async () => {
    if (!form.validate({
      title: { required: true, label: 'Title' },
      incident_date: { required: true, label: 'Date' },
      injured_count: { number: true, min: 0, label: 'Injured' },
    })) return;
    setBusy(true);
    try {
      await post('/quality/incidents', { ...form.values, project_id: Number(form.values.project_id), injured_count: Number(form.values.injured_count) || 0 });
      toast.success('Incident reported'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Report incident" onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Report'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Title" required error={form.errors.title} full>
          <input className={`input ${form.errors.title ? 'invalid' : ''}`} value={form.values.title} onChange={(e) => form.set('title', e.target.value)} placeholder="Brief factual headline" />
        </Field>
        <Field label="Date" required error={form.errors.incident_date}>
          <input className="input" type="date" max={todayISO()} value={form.values.incident_date} onChange={(e) => form.set('incident_date', e.target.value)} />
        </Field>
        <Field label="Severity">
          <select className="select" value={form.values.severity} onChange={(e) => form.set('severity', e.target.value)}>
            {SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="People injured" error={form.errors.injured_count}><input className="input" type="number" min="0" value={form.values.injured_count} onChange={(e) => form.set('injured_count', e.target.value)} /></Field>
        <Field label="Description" full><input className="input" value={form.values.description} onChange={(e) => form.set('description', e.target.value)} placeholder="What happened, where, when" /></Field>
      </div>
      <div className="small muted mt">All incidents are immediately visible to management and create a safety notification.</div>
    </Modal>
  );
}
