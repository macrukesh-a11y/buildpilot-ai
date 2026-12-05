import React, { useEffect, useState } from 'react';
import { get, post, put, del } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PageHead, Modal, Field, Empty, Loading, Confirm, useToast, useForm, Tabs, StatCard, Search } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { Bars, PctRows } from '../components/charts.jsx';
import { rm, num, fmtDate, badge, statusLabel, todayISO } from '../lib/format.jsx';

const SKILLS = ['helper', 'skilled', 'foreman', 'specialist'];
const ATT = ['present', 'absent', 'leave', 'half_day'];

export default function Workforce() {
  const { can, user } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('workers');
  const [workers, setWorkers] = useState(null);
  const [error, setError] = useState('');

  const load = () => get('/workforce/workers').then((d) => setWorkers(d.workers)).catch((e) => setError(e.message));
  useEffect(load, []);

  if (error) return <div className="card empty"><div className="t">Could not load workforce</div><div className="d">{error}</div></div>;
  if (!workers) return <Loading />;

  return (
    <>
      <PageHead title="Workforce" sub={user.role === 'worker' ? 'Your profile and records' : 'Workers, attendance, assignments and productivity'} />
      <Tabs
        active={tab} onChange={setTab}
        tabs={[
          { id: 'workers', label: 'Workers', icon: 'users', count: workers.length },
          { id: 'attendance', label: 'Attendance', icon: 'calendar' },
          { id: 'assignments', label: 'Assignments', icon: 'wrench' },
          { id: 'productivity', label: 'Productivity & Labour', icon: 'trend' },
        ]}
      />
      {tab === 'workers' && <WorkersTab workers={workers} onChanged={load} />}
      {tab === 'attendance' && <AttendanceTab />}
      {tab === 'assignments' && <AssignmentsTab />}
      {tab === 'productivity' && <ProductivityTab />}
    </>
  );
}

function WorkersTab({ workers, onChanged }) {
  const { can } = useAuth();
  const toast = useToast();
  const [modal, setModal] = useState(null);
  const [del, setDel] = useState(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);

  const rows = workers.filter((w) => `${w.name} ${w.trade} ${w.phone}`.toLowerCase().includes(q.toLowerCase()));
  const present = workers.filter((w) => w.today_status === 'present' || w.today_status === 'half_day').length;

  const doDelete = async () => {
    setBusy(true);
    try { await del(`/workforce/workers/${del.id}`); toast.success('Worker removed'); setDel(null); onChanged(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  return (
    <>
      <div className="grid c4 mb">
        <StatCard label="Total workers" value={workers.length} icon="users" tone="blue" />
        <StatCard label="Present today" value={present} icon="check" tone="green" />
        <StatCard label="Absent today" value={workers.filter((w) => w.today_status === 'absent').length} icon="ban" tone="red" />
        <StatCard label="On leave" value={workers.filter((w) => w.today_status === 'leave').length} icon="clock" tone="purple" />
      </div>
      <div className="card pad-0">
        <div className="row between" style={{ padding: 14 }}>
          <Search value={q} onChange={setQ} placeholder="Search workers…" />
          {can('workforce.manage') && (
            <button className="btn primary" onClick={() => setModal({ mode: 'create' })}><Icon name="plus" /> Add worker</button>
          )}
        </div>
        {rows.length === 0 ? <Empty icon="users" title="No workers match" /> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Worker</th><th>Trade</th><th>Skill</th><th className="num">Daily rate</th><th>Today</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {rows.map((w) => (
                  <tr key={w.id}>
                    <td>
                      <div className="title">{w.name}</div>
                      <div className="sub">{w.phone || '—'}{w.user_id ? ' · linked to login' : ''}</div>
                    </td>
                    <td>{w.trade || '—'}</td>
                    <td>{statusLabel(w.skill_level)}</td>
                    <td className="num">{w.daily_rate ? rm(w.daily_rate) : '—'}</td>
                    <td>{w.today_status ? badge(w.today_status) : <span className="badge grey plain">not marked</span>}</td>
                    <td>{badge(w.status)}</td>
                    <td>
                      {can('workforce.manage') && (
                        <div className="row tight" style={{ justifyContent: 'flex-end' }}>
                          <button className="btn xs ghost" onClick={() => setModal({ mode: 'edit', worker: w })}><Icon name="edit" size={13} /></button>
                          <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(w)}><Icon name="trash" size={13} /></button>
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
      {modal && <WorkerModal modal={modal} onClose={() => setModal(null)} onSaved={() => { setModal(null); onChanged(); }} />}
      <Confirm open={Boolean(del)} danger title="Remove worker?" busy={busy}
        message={`Remove "${del?.name}"? Their attendance and assignment history will also be removed.`}
        confirmLabel="Remove" onClose={() => setDel(null)} onConfirm={doDelete} />
    </>
  );
}

function WorkerModal({ modal, onClose, onSaved }) {
  const toast = useToast();
  const isEdit = modal.mode === 'edit';
  const w = modal.worker || {};
  const form = useForm({
    name: w.name || '', phone: w.phone || '', trade: w.trade || '',
    skill_level: w.skill_level || 'skilled', daily_rate: w.daily_rate ?? '', status: w.status || 'active',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    if (!form.validate({ name: { required: true, label: 'Name' }, daily_rate: { number: true, min: 0, label: 'Rate' } })) return;
    setBusy(true);
    try {
      const body = { ...form.values, daily_rate: Number(form.values.daily_rate) || 0 };
      if (isEdit) await put(`/workforce/workers/${w.id}`, body);
      else await post('/workforce/workers', body);
      toast.success(isEdit ? 'Worker updated' : 'Worker added'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open title={isEdit ? `Edit — ${w.name}` : 'Add worker'} onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Full name" required error={form.errors.name}><input className={`input ${form.errors.name ? 'invalid' : ''}`} value={form.values.name} onChange={(e) => form.set('name', e.target.value)} /></Field>
        <Field label="Phone"><input className="input" value={form.values.phone} onChange={(e) => form.set('phone', e.target.value)} placeholder="+60 1x-xxx xxxx" /></Field>
        <Field label="Trade"><input className="input" value={form.values.trade} onChange={(e) => form.set('trade', e.target.value)} placeholder="e.g. Painter" /></Field>
        <Field label="Skill level">
          <select className="select" value={form.values.skill_level} onChange={(e) => form.set('skill_level', e.target.value)}>
            {SKILLS.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>
        </Field>
        <Field label="Daily rate (RM)" error={form.errors.daily_rate}><input className="input" type="number" min="0" step="0.01" value={form.values.daily_rate} onChange={(e) => form.set('daily_rate', e.target.value)} /></Field>
        {isEdit && (
          <Field label="Status">
            <select className="select" value={form.values.status} onChange={(e) => form.set('status', e.target.value)}>
              <option value="active">Active</option><option value="inactive">Inactive</option>
            </select>
          </Field>
        )}
      </div>
    </Modal>
  );
}

function AttendanceTab() {
  const { can, user } = useAuth();
  const toast = useToast();
  const [date, setDate] = useState(todayISO());
  const [rows, setRows] = useState(null);
  const [workers, setWorkers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState('');
  const [saving, setSaving] = useState(false);

  const load = () => {
    get(`/workforce/attendance?date=${date}`).then((d) => setRows(d.attendance)).catch((e) => toast.error(e.message));
  };
  useEffect(() => { load(); }, [date]);
  useEffect(() => {
    get('/workforce/workers').then((d) => setWorkers(d.workers)).catch(() => {});
    get('/projects').then((d) => { setProjects(d.projects); setProjectId(d.projects[0]?.id || ''); }).catch(() => {});
  }, []);

  // editable grid state: worker_id -> {status, hours, ot}
  const [draft, setDraft] = useState({});
  useEffect(() => {
    if (!rows) return;
    const d = {};
    for (const r of rows) d[r.worker_id] = { status: r.status, hours: r.hours, overtime_hours: r.overtime_hours, id: r.id };
    setDraft(d);
  }, [rows]);

  const markAll = (status) => {
    const d = { ...draft };
    for (const w of workers) {
      d[w.id] = d[w.id] || {};
      d[w.id].status = status;
      d[w.id].hours = status === 'present' ? 8 : status === 'half_day' ? 4 : 0;
      d[w.id].overtime_hours = 0;
    }
    setDraft(d);
  };

  const save = async () => {
    if (!can('attendance.mark')) return;
    setSaving(true);
    try {
      const entries = Object.entries(draft).map(([wid, v]) => ({
        worker_id: Number(wid), status: v.status || 'present',
        hours: Number(v.hours ?? 8), overtime_hours: Number(v.overtime_hours ?? 0),
      }));
      await post('/workforce/attendance', { date, project_id: projectId ? Number(projectId) : null, entries });
      toast.success(`Attendance saved for ${fmtDate(date)}`);
      load();
    } catch (e) { toast.error(e.message); } finally { setSaving(false); }
  };

  const setCell = (wid, key, val) => setDraft((d) => ({ ...d, [wid]: { ...(d[wid] || {}), [key]: val } }));

  if (!rows) return <Loading />;
  const summary = rows.reduce((acc, r) => { acc[r.status] = (acc[r.status] || 0) + 1; return acc; }, {});

  return (
    <div className="card pad-0">
      <div className="row between" style={{ padding: 14, flexWrap: 'wrap' }}>
        <div className="row tight">
          <label className="small bold">Date</label>
          <input className="input" style={{ width: 160 }} type="date" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} />
          {can('attendance.mark') && (
            <>
              <button className="btn xs secondary" onClick={() => markAll('present')}>All present</button>
              <button className="btn xs secondary" onClick={() => markAll('absent')}>All absent</button>
            </>
          )}
        </div>
        <div className="row tight" style={{ gap: 8 }}>
          <span className="badge green">{summary.present || 0} present</span>
          <span className="badge yellow">{summary.half_day || 0} half-day</span>
          <span className="badge red">{summary.absent || 0} absent</span>
          <span className="badge purple">{summary.leave || 0} leave</span>
          {can('attendance.mark') && (
            <button className="btn primary sm" onClick={save} disabled={saving}>
              <Icon name="save" size={14} /> {saving ? 'Saving…' : 'Save attendance'}
            </button>
          )}
        </div>
      </div>
      {projects.length > 0 && can('attendance.mark') && (
        <div className="row tight" style={{ padding: '0 14px 12px' }}>
          <label className="small bold">Project</label>
          <select className="select" style={{ width: 260 }} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      )}
      {rows.length === 0 ? <Empty icon="users" title="No workers to mark" /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Worker</th><th>Trade</th><th>Status</th><th className="num">Hours</th><th className="num">Overtime</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const d = draft[r.worker_id] || {};
                return (
                  <tr key={r.worker_id}>
                    <td className="title">{r.worker_name}</td>
                    <td className="small">{r.trade}</td>
                    <td>
                      <select className="select" style={{ width: 130, padding: '5px 9px', fontSize: 12.5 }} value={d.status || 'present'}
                        onChange={(e) => setCell(r.worker_id, 'status', e.target.value)} disabled={!can('attendance.mark')}>
                        {ATT.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
                      </select>
                    </td>
                    <td className="num">
                      <input className="input" style={{ width: 74, padding: '5px 8px', textAlign: 'right' }} type="number" min="0" max="24" step="0.5"
                        value={d.hours ?? 0} onChange={(e) => setCell(r.worker_id, 'hours', e.target.value)} disabled={!can('attendance.mark')} />
                    </td>
                    <td className="num">
                      <input className="input" style={{ width: 74, padding: '5px 8px', textAlign: 'right' }} type="number" min="0" max="16"
                        value={d.overtime_hours ?? 0} onChange={(e) => setCell(r.worker_id, 'overtime_hours', e.target.value)} disabled={!can('attendance.mark')} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!can('attendance.mark') && <div className="small muted" style={{ padding: 12 }}>Read-only — attendance is marked by supervisors and project managers.</div>}
    </div>
  );
}

function AssignmentsTab() {
  const { can } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [workers, setWorkers] = useState([]);
  const [activities, setActivities] = useState([]);
  const [modal, setModal] = useState(false);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => get('/workforce/assignments?from=' + addDays(todayISO(), -7)).then((d) => setRows(d.assignments)).catch((e) => toast.error(e.message));
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (!can('workforce.manage')) return;
    get('/workforce/workers').then((d) => setWorkers(d.workers)).catch(() => {});
    get('/activities').then((d) => setActivities(d.activities)).catch(() => {});
  }, []);

  const doDelete = async () => {
    setBusy(true);
    try { await del(`/workforce/assignments/${del.id}`); toast.success('Assignment removed'); setDel(null); load(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  if (!rows) return <Loading />;
  return (
    <div className="card pad-0">
      <div className="row between" style={{ padding: 14 }}>
        <strong>Assignments — last 7 days & upcoming ({rows.length})</strong>
        {can('workforce.manage') && <button className="btn primary sm" onClick={() => setModal(true)}><Icon name="plus" size={13} /> Assign worker</button>}
      </div>
      {rows.length === 0 ? <Empty icon="wrench" title="No assignments in this window" /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Date</th><th>Worker</th><th>Activity</th><th>Project</th><th className="num">Hours</th><th></th></tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td className="nowrap">{fmtDate(a.assign_date)}</td>
                  <td className="title">{a.worker_name}<div className="sub">{a.trade}</div></td>
                  <td>{a.activity_title}<div className="sub">{a.category}</div></td>
                  <td className="small">{a.project_name}</td>
                  <td className="num">{a.hours}</td>
                  <td>
                    {can('workforce.manage') && (
                      <div className="row tight" style={{ justifyContent: 'flex-end' }}>
                        <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(a)}><Icon name="trash" size={13} /></button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {modal && <AssignModal workers={workers} activities={activities} onClose={() => setModal(false)} onSaved={() => { setModal(false); load(); }} />}
      <Confirm open={Boolean(del)} danger title="Remove assignment?" busy={busy}
        message={`Remove ${del?.worker_name} from "${del?.activity_title}" on ${fmtDate(del?.assign_date)}?`}
        confirmLabel="Remove" onClose={() => setDel(null)} onConfirm={doDelete} />
    </div>
  );
}

function AssignModal({ workers, activities, onClose, onSaved }) {
  const toast = useToast();
  const form = useForm({ worker_id: '', activity_id: '', assign_date: todayISO(), hours: 8, notes: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    if (!form.validate({ worker_id: { required: true, label: 'Worker' }, activity_id: { required: true, label: 'Activity' }, assign_date: { required: true, label: 'Date' }, hours: { required: true, number: true, min: 0.5, label: 'Hours' } })) return;
    setBusy(true);
    try {
      await post('/workforce/assignments', { ...form.values, worker_id: Number(form.values.worker_id), activity_id: Number(form.values.activity_id), hours: Number(form.values.hours) });
      toast.success('Worker assigned'); onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Assign worker to activity" onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Assigning…' : 'Assign'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Worker" required error={form.errors.worker_id} full>
          <select className="select" value={form.values.worker_id} onChange={(e) => form.set('worker_id', e.target.value)}>
            <option value="">Select…</option>
            {workers.map((w) => <option key={w.id} value={w.id}>{w.name} — {w.trade}</option>)}
          </select>
        </Field>
        <Field label="Activity" required error={form.errors.activity_id} full>
          <select className="select" value={form.values.activity_id} onChange={(e) => form.set('activity_id', e.target.value)}>
            <option value="">Select…</option>
            {activities.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
          </select>
        </Field>
        <Field label="Date" required error={form.errors.assign_date}><input className="input" type="date" value={form.values.assign_date} onChange={(e) => form.set('assign_date', e.target.value)} /></Field>
        <Field label="Hours" required error={form.errors.hours}><input className="input" type="number" min="0.5" max="24" step="0.5" value={form.values.hours} onChange={(e) => form.set('hours', e.target.value)} /></Field>
        <Field label="Notes" full><input className="input" value={form.values.notes} onChange={(e) => form.set('notes', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function ProductivityTab() {
  const toast = useToast();
  const [data, setData] = useState(null);
  useEffect(() => { get('/workforce/productivity').then(setData).catch((e) => toast.error(e.message)); }, []);
  if (!data) return <Loading />;

  const tradeRows = data.by_trade.map((t) => ({ label: t.trade, value: t.productivity ?? 0 }));
  return (
    <>
      <div className="grid c2">
        <div className="card">
          <div className="card-head"><h3>Labour summary</h3><span className="badge blue plain">{fmtDate(data.labour.from)} → {fmtDate(data.labour.to)}</span></div>
          <div className="kv"><span className="k">Present days recorded</span><span className="v">{data.labour.present_days}</span></div>
          <div className="kv"><span className="k">Regular hours</span><span className="v">{num(data.labour.hours)} h</span></div>
          <div className="kv"><span className="k">Overtime hours</span><span className="v">{num(data.labour.overtime_hours)} h</span></div>
          <div className="kv"><span className="k">Regular labour cost</span><span className="v">{rm(data.labour.regular_cost)}</span></div>
          <div className="kv"><span className="k">Overtime cost (1.5×)</span><span className="v">{rm(data.labour.overtime_cost)}</span></div>
          <div className="kv"><span className="k">Total recorded labour</span><span className="v" style={{ color: 'var(--primary)' }}>{rm(data.labour.total_cost)}</span></div>
          <div className="small muted mt">{data.labour.basis}</div>
        </div>
        <div className="card">
          <div className="card-head"><h3>Productivity by trade</h3><span className="badge yellow plain">since {fmtDate(data.since)}</span></div>
          {tradeRows.length === 0 ? <Empty icon="trend" title="Not enough assignment data yet" /> : (
            <Bars data={tradeRows} format={(v) => `${num(v)} m²/worker-day`} height={210} color="#10b981" />
          )}
          <div className="small muted mt">Approximate attribution: each day's recorded quantity shared across the crew assigned that day.</div>
        </div>
      </div>
      <div className="card mt pad-0">
        <div style={{ padding: '14px 14px 0' }}><strong>Activity-level productivity (last {fmtDate(data.since)} onwards)</strong></div>
        {data.per_activity.length === 0 ? <Empty title="No recorded progress in this window" /> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Activity</th><th className="num">Qty recorded</th><th className="num">Worker-days</th><th className="num">Productivity</th></tr></thead>
              <tbody>
                {data.per_activity.map((a) => (
                  <tr key={a.id}>
                    <td className="title">{a.title}<div className="sub">{a.category}</div></td>
                    <td className="num">{num(a.qty)} {a.unit}</td>
                    <td className="num">{num(a.worker_days)}</td>
                    <td className="num bold">{a.productivity ? `${num(a.productivity)} ${a.unit}/worker-day` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}
