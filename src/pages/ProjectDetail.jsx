import React, { useEffect, useState, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { get, post, put, del, upload, download } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PageHead, StatCard, Modal, Field, Empty, Loading, Tabs, Confirm, useToast, useForm, Bar } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { Donut, LineArea, PctRows } from '../components/charts.jsx';
import { rm, num, pct, fmtDate, badge, statusLabel, CATEGORY_LABELS, timeAgo } from '../lib/format.jsx';

export default function ProjectDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('overview');
  const [editOpen, setEditOpen] = useState(false);
  const [activities, setActivities] = useState([]);

  const load = () => {
    get(`/projects/${id}`).then(setData).catch((e) => setError(e.message));
    get(`/activities?project_id=${id}`).then((d) => setActivities(d.activities)).catch(() => {});
  };
  useEffect(load, [id]);

  if (error) return <div className="card empty"><div className="t">Could not load project</div><div className="d">{error}</div><button className="btn secondary mt" onClick={() => navigate('/projects')}>Back to projects</button></div>;
  if (!data) return <Loading />;

  const { project: p, buildings, stats } = data;

  return (
    <>
      <div className="row between mb" style={{ alignItems: 'flex-start' }}>
        <div>
          <Link to="/projects" className="small">← All projects</Link>
          <div className="row tight" style={{ marginTop: 5 }}>
            <h1 style={{ fontSize: 22 }}>{p.name}</h1>
            {badge(p.status)}
            {stats.behind_count > 0 && <span className="badge red">{stats.behind_count} behind</span>}
          </div>
          <div className="muted small" style={{ marginTop: 4 }}>
            {p.location} · Client: {p.client || '—'} · PM: {p.project_manager || '—'} · Supervisor: {p.supervisor_name || '—'}
          </div>
        </div>
        <div className="row tight">
          <button className="btn secondary" onClick={() => navigate(`/progress?project=${p.id}`)}><Icon name="calendar" size={14} /> Progress</button>
          <button className="btn secondary" onClick={() => navigate(`/building/${p.id}`)}><Icon name="building" size={14} /> Building view</button>
          {can('projects.manage') && <button className="btn primary" onClick={() => setEditOpen(true)}><Icon name="edit" size={14} /> Edit</button>}
        </div>
      </div>

      <Tabs
        active={tab} onChange={setTab}
        tabs={[
          { id: 'overview', label: 'Overview', icon: 'dashboard' },
          { id: 'buildings', label: 'Buildings & Rooms', icon: 'building', count: buildings.length },
          { id: 'activities', label: 'Work Activities', icon: 'wrench', count: stats.activity_count },
          { id: 'photos', label: 'Photographs', icon: 'camera', count: stats.photos },
          { id: 'documents', label: 'Documents', icon: 'doc' },
        ]}
      />

      {tab === 'overview' && <OverviewTab p={p} stats={stats} activities={activities} />}
      {tab === 'buildings' && <BuildingsTab projectId={p.id} buildings={buildings} canEdit={can('projects.manage')} onChanged={load} />}
      {tab === 'activities' && <ActivitiesTab projectId={p.id} activities={activities} onChanged={load} />}
      {tab === 'photos' && <PhotosTab projectId={p.id} />}
      {tab === 'documents' && <DocumentsTab projectId={p.id} canEdit={can('projects.manage')} />}

      {editOpen && (
        <EditModal project={p} onClose={() => setEditOpen(false)} onSaved={() => { setEditOpen(false); load(); }} />
      )}
    </>
  );
}

function OverviewTab({ p, stats, activities }) {
  const totalCost = stats.cost_actual;
  return (
    <>
      <div className="grid c4 mb">
        <div className="card center">
          <Donut value={stats.completion} label="Complete" />
          <div className="small muted mt">quantity-weighted across {stats.activity_count} activities</div>
        </div>
        <StatCard label="Contract value" value={rm(p.contract_value)} sub={`${fmtDate(p.start_date)} → ${fmtDate(p.expected_end_date)}`} icon="money" tone="purple" />
        <StatCard label="Actual costs to date" value={rm(totalCost)} sub={stats.budget_total ? `Budget ${rm(stats.budget_total)} · ${pct((totalCost / stats.budget_total) * 100)} used` : 'No budget set'} icon="trend" tone="blue" />
        <StatCard label="Open items" value={stats.tasks_open} sub={`${stats.tasks_overdue} tasks overdue · ${stats.defects_open} defects open`} icon="alert" tone={stats.tasks_overdue ? 'red' : 'yellow'} />
      </div>

      <div className="grid c2">
        <div className="card">
          <div className="card-head"><h3>Completion by category</h3></div>
          {stats.categories.length === 0 ? <Empty title="No activities yet" /> : (
            <PctRows rows={stats.categories.map((c) => ({
              label: CATEGORY_LABELS[c.category] || c.category,
              pct: c.pct,
              right: `${num(c.completed, 0)}/${num(c.planned, 0)} m² · ${pct(c.pct)}`,
            }))} />
          )}
        </div>
        <div className="card">
          <div className="card-head"><h3>Monthly recorded progress</h3></div>
          {stats.trend.length === 0 ? <Empty icon="trend" title="No progress entries yet" /> : (
            <LineArea data={stats.trend.map((t) => ({ label: t.month, value: t.qty }))} format={(v) => `${num(v, 0)} m²`} />
          )}
        </div>
      </div>

      <div className="grid c2 mt">
        <div className="card">
          <div className="card-head"><h3>Project information</h3></div>
          <div className="kv"><span className="k">Location</span><span className="v">{p.location || '—'}</span></div>
          <div className="kv"><span className="k">Client</span><span className="v">{p.client || '—'}</span></div>
          <div className="kv"><span className="k">Project manager</span><span className="v">{p.project_manager || '—'}</span></div>
          <div className="kv"><span className="k">Supervisor</span><span className="v">{p.supervisor_name || '—'}</span></div>
          <div className="kv"><span className="k">Start date</span><span className="v">{fmtDate(p.start_date)}</span></div>
          <div className="kv"><span className="k">Expected completion</span><span className="v">{fmtDate(p.expected_end_date)}</span></div>
          <div className="kv"><span className="k">Buildings</span><span className="v">{stats.activity_count} activities · {stats.photos} photos</span></div>
          {p.description && <div className="mt small" style={{ color: 'var(--text-2)', background: 'var(--card-2)', padding: 10, borderRadius: 8 }}>{p.description}</div>}
        </div>
        <div className="card">
          <div className="card-head"><h3>Behind schedule</h3></div>
          {stats.behind.length === 0 ? <Empty icon="check" title="Nothing behind schedule" /> : (
            <div className="col" style={{ gap: 10 }}>
              {stats.behind.map((a) => (
                <div key={a.id} style={{ borderLeft: '3px solid var(--red)', paddingLeft: 10 }}>
                  <div className="bold small">{a.title}</div>
                  <div className="small muted">Planned end {fmtDate(a.planned_end)} · {num(a.planned_qty - a.completed_qty)} {a.unit} remaining</div>
                  {a.delay_reason && <div className="small" style={{ color: 'var(--yellow)' }}>{a.delay_reason}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function BuildingsTab({ projectId, buildings, canEdit, onChanged }) {
  const toast = useToast();
  const [addOpen, setAddOpen] = useState(false);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);

  const doDelete = async () => {
    setBusy(true);
    try { await apiDelete(); toast.success('Building deleted'); setDel(null); onChanged(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  const apiDelete = () => import('../lib/api.js').then((m) => m.del(`/buildings/${del.id}`));

  return (
    <>
      <div className="card-head">
        <h2>Buildings & rooms</h2>
        <button className="btn secondary" onClick={() => (window.location.href = `/building/${projectId}`)}><Icon name="eye" size={14} /> Open visualisation</button>
        {canEdit && <button className="btn primary" onClick={() => setAddOpen(true)}><Icon name="plus" /> Add building</button>}
      </div>
      {buildings.length === 0 ? (
        <Empty icon="building" title="No buildings defined">
          {canEdit && 'Add a building to enable room-level progress tracking and the 2D/3D view.'}
        </Empty>
      ) : (
        <div className="grid auto">
          {buildings.map((b) => (
            <div key={b.id} className="card">
              <div className="row between">
                <div>
                  <h3>{b.name}</h3>
                  <div className="small muted">{b.floors_count} floors{b.glb_path ? ' · BIM/model uploaded' : ''}</div>
                </div>
                {canEdit && (
                  <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(b)}><Icon name="trash" size={13} /></button>
                )}
              </div>
              <div className="divider" />
              <Link to={`/building/${projectId}`} className="btn secondary sm block">View in Building View →</Link>
            </div>
          ))}
        </div>
      )}

      {addOpen && <AddBuildingModal projectId={projectId} onClose={() => setAddOpen(false)} onSaved={() => { setAddOpen(false); onChanged(); }} />}
      <Confirm open={Boolean(del)} danger title="Delete building?" busy={busy}
        message={`Delete "${del?.name}" and all its rooms and sections? This cannot be undone.`}
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </>
  );
}

function AddBuildingModal({ projectId, onClose, onSaved }) {
  const toast = useToast();
  const form = useForm({ name: '', floors_count: 5 });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    if (!form.validate({ name: { required: true, label: 'Name' }, floors_count: { required: true, number: true, min: 1, label: 'Floors' } })) return;
    setBusy(true);
    try {
      await post(`/projects/${projectId}/buildings`, { name: form.values.name, floors_count: Number(form.values.floors_count) });
      toast.success('Building added'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Add building" onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Adding…' : 'Add building'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="col" style={{ gap: 13 }}>
        <Field label="Building name" required error={form.errors.name}>
          <input className={`input ${form.errors.name ? 'invalid' : ''}`} value={form.values.name} onChange={(e) => form.set('name', e.target.value)} placeholder="e.g. Tower C" />
        </Field>
        <Field label="Number of floors" required error={form.errors.floors_count} hint="Rooms will be generated as you update the visualisation.">
          <input className={`input ${form.errors.floors_count ? 'invalid' : ''}`} type="number" min="1" max="200" value={form.values.floors_count} onChange={(e) => form.set('floors_count', e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function ActivitiesTab({ projectId, activities, onChanged }) {
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const rows = activities.filter((a) => `${a.title} ${a.category} ${a.location_desc}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="card pad-0">
      <div className="row between" style={{ padding: 14 }}>
        <strong>Work activities ({activities.length})</strong>
        <div className="row tight">
          <Search value={q} onChange={setQ} placeholder="Filter activities…" />
          <Link to={`/progress?project=${projectId}`} className="btn primary sm"><Icon name="plus" size={13} /> Manage in Daily Progress</Link>
        </div>
      </div>
      {rows.length === 0 ? <Empty icon="wrench" title="No activities match" /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Activity</th><th>Status</th><th style={{ minWidth: 160 }}>Progress</th><th className="num">Planned</th><th className="num">Completed</th><th className="num">Remaining</th><th>End</th></tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td><div className="title">{a.title}</div><div className="sub">{CATEGORY_LABELS[a.category]} · {a.location_desc}</div></td>
                  <td>{badge(a.status)}{a.behind && <span className="badge red" style={{ marginLeft: 4 }}>Late</span>}</td>
                  <td>
                    <div className="row tight" style={{ gap: 7 }}>
                      <div style={{ flex: 1 }}><Bar value={a.pct} /></div>
                      <span className="small bold">{pct(a.pct)}</span>
                    </div>
                  </td>
                  <td className="num">{num(a.planned_qty)} {a.unit}</td>
                  <td className="num">{num(a.completed_qty)}</td>
                  <td className="num">{num(a.remaining)}</td>
                  <td className="nowrap small">{fmtDate(a.planned_end)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!can('progress.manage') && <div className="small muted" style={{ padding: 12 }}>Read-only view — supervisors and project managers manage activities under Daily Progress.</div>}
    </div>
  );
}

function PhotosTab({ projectId }) {
  const { can } = useAuth();
  const toast = useToast();
  const [photos, setPhotos] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [lightbox, setLightbox] = useState(null);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  const load = () => get(`/photos?project_id=${projectId}`).then((d) => setPhotos(d.photos)).catch((e) => toast.error(e.message));
  useEffect(() => { load(); }, [projectId]);

  const onFiles = async (files) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('project_id', projectId);
      fd.append('entity_type', 'project');
      for (const f of files) fd.append('files', f);
      await upload('/photos', fd);
      toast.success(`Uploaded ${files.length} photo(s)`);
      load();
    } catch (e) { toast.error(e.message); } finally { setUploading(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  const doDelete = async () => {
    setBusy(true);
    try { await delApi(); toast.success('Photo deleted'); setDel(null); load(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  const delApi = () => import('../lib/api.js').then((m) => m.del(`/photos/${del.id}`));

  if (!photos) return <Loading />;
  return (
    <>
      <div className="card-head">
        <h2>Project photographs ({photos.length})</h2>
        {can('projects.manage') && (
          <>
            <input ref={fileRef} type="file" accept=".jpg,.jpeg,.png,.webp,.gif" multiple hidden
              onChange={(e) => onFiles([...e.target.files])} />
            <button className="btn primary" disabled={uploading} onClick={() => fileRef.current?.click()}>
              <Icon name={upload} size={14} /> {uploading ? 'Uploading…' : 'Upload photos'}
            </button>
          </>
        )}
      </div>
      {photos.length === 0 ? (
        <Empty icon="camera" title="No photographs yet">
          {can('projects.manage') ? 'Upload site photographs (JPG/PNG/WebP, max 10 MB each).' : 'No photos uploaded for this project.'}
        </Empty>
      ) : (
        <div className="photo-grid">
          {photos.map((ph) => (
            <div key={ph.id} className="photo-cell">
              <img src={ph.file_path} alt={ph.caption || 'Site photo'} loading="lazy" onClick={() => setLightbox(ph)} />
              <div className="cap">{ph.caption || 'Untitled'}</div>
              {can('projects.manage') && (
                <button className="del" onClick={(e) => { e.stopPropagation(); setDel(ph); }} aria-label="Delete photo">×</button>
              )}
            </div>
          ))}
        </div>
      )}
      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <button className="x-btn">×</button>
          <div>
            <img src={lightbox.file_path} alt={lightbox.caption || ''} />
            <div className="cap">{lightbox.caption} · uploaded {timeAgo(lightbox.created_at)}</div>
          </div>
        </div>
      )}
      <Confirm open={Boolean(del)} danger title="Delete photo?" busy={busy} message="Remove this photograph permanently?"
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </>
  );
}

function DocumentsTab({ projectId, canEdit }) {
  const toast = useToast();
  const [docs, setDocs] = useState(null);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(null);
  const fileRef = useRef(null);

  const load = () => get(`/documents?project_id=${projectId}`).then((d) => setDocs(d.documents)).catch((e) => toast.error(e.message));
  useEffect(() => { load(); }, [projectId]);

  const onFile = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('project_id', projectId);
      fd.append('file', file);
      await upload('/documents', fd);
      toast.success('Document uploaded');
      load();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  const doDelete = async () => {
    setBusy(true);
    try { await import('../lib/api.js').then((m) => m.del(`/documents/${del.id}`)); toast.success('Document deleted'); setDel(null); load(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  if (!docs) return <Loading />;
  return (
    <>
      <div className="card-head">
        <h2>Project documents ({docs.length})</h2>
        {canEdit && (
          <>
            <input ref={fileRef} type="file" accept=".pdf,.csv,.txt,.doc,.docx,.xls,.xlsx,.dwg,.dxf,.zip,.ppt,.pptx" hidden
              onChange={(e) => onFile(e.target.files?.[0])} />
            <button className="btn primary" disabled={busy} onClick={() => fileRef.current?.click()}>
              <Icon name="upload" size={14} /> {busy ? 'Uploading…' : 'Upload document'}
            </button>
          </>
        )}
      </div>
      <div className="small muted mb">Allowed: PDF, Office, CSV, DWG/DXF, ZIP · max 25 MB. Uploads are stored outside the web root and served only to signed-in users.</div>
      {docs.length === 0 ? <Empty icon="doc" title="No documents uploaded" /> : (
        <div className="card pad-0">
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Document</th><th>Type</th><th className="num">Size</th><th>Uploaded</th><th></th></tr></thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id}>
                    <td className="title">{d.name}</td>
                    <td><span className="badge blue plain">{(d.doc_type || 'file').toUpperCase()}</span></td>
                    <td className="num">{(d.size / 1024).toFixed(1)} KB</td>
                    <td className="small muted">{fmtDate(d.created_at)}</td>
                    <td>
                      <div className="row tight" style={{ justifyContent: 'flex-end' }}>
                        <button className="btn xs secondary" onClick={() => download(d.file_path, d.name)}><Icon name="download" size={12} /> Download</button>
                        {canEdit && <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(d)}><Icon name="trash" size={12} /></button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <Confirm open={Boolean(del)} danger title="Delete document?" busy={busy} message={`Delete "${del?.name}" permanently?`}
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </>
  );
}

function EditModal({ project: p, onClose, onSaved }) {
  const toast = useToast();
  const form = useForm({
    name: p.name, location: p.location || '', client: p.client || '',
    project_manager: p.project_manager || '', supervisor_name: p.supervisor_name || '',
    start_date: p.start_date || '', expected_end_date: p.expected_end_date || '',
    contract_value: p.contract_value ?? '', status: p.status, description: p.description || '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    const ok = form.validate({
      name: { required: true, label: 'Name' },
      start_date: { required: true, label: 'Start date' },
      expected_end_date: { required: true, label: 'Expected completion', custom: (v, all) => (all.start_date && v && v < all.start_date ? 'Cannot be before start.' : '') },
      contract_value: { number: true, min: 0, label: 'Contract value' },
    });
    if (!ok) return;
    setBusy(true);
    try {
      await put(`/projects/${p.id}`, { ...form.values, contract_value: Number(form.values.contract_value) || 0 });
      toast.success('Project updated'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open title={`Edit — ${p.name}`} onClose={onClose} wide
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Project name" required error={form.errors.name} full><input className={`input ${form.errors.name ? 'invalid' : ''}`} value={form.values.name} onChange={(e) => form.set('name', e.target.value)} /></Field>
        <Field label="Location"><input className="input" value={form.values.location} onChange={(e) => form.set('location', e.target.value)} /></Field>
        <Field label="Client"><input className="input" value={form.values.client} onChange={(e) => form.set('client', e.target.value)} /></Field>
        <Field label="Project manager"><input className="input" value={form.values.project_manager} onChange={(e) => form.set('project_manager', e.target.value)} /></Field>
        <Field label="Supervisor"><input className="input" value={form.values.supervisor_name} onChange={(e) => form.set('supervisor_name', e.target.value)} /></Field>
        <Field label="Contract value (RM)" error={form.errors.contract_value}><input className="input" type="number" step="0.01" min="0" value={form.values.contract_value} onChange={(e) => form.set('contract_value', e.target.value)} /></Field>
        <Field label="Status"><select className="select" value={form.values.status} onChange={(e) => form.set('status', e.target.value)}>{['planning', 'in_progress', 'on_hold', 'completed', 'cancelled'].map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</select></Field>
        <Field label="Start date" required error={form.errors.start_date}><input className="input" type="date" value={form.values.start_date} onChange={(e) => form.set('start_date', e.target.value)} /></Field>
        <Field label="Expected completion" required error={form.errors.expected_end_date}><input className="input" type="date" value={form.values.expected_end_date} onChange={(e) => form.set('expected_end_date', e.target.value)} /></Field>
        <Field label="Description" full><textarea className="textarea" value={form.values.description} onChange={(e) => form.set('description', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
