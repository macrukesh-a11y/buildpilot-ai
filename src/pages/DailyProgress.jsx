import React, { useEffect, useState, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { get, post, put, del } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PageHead, Modal, Field, Empty, Loading, Search, Confirm, useToast, useForm, Bar } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { num, pct, fmtDate, badge, statusLabel, CATEGORY_LABELS, todayISO } from '../lib/format.jsx';

const CATEGORIES = ['painting', 'waterproofing', 'roof_repair', 'rope_access', 'glass_cleaning', 'glass_facade', 'acp', 'external_wall_repair', 'building_maintenance', 'general_rectification'];
const STATUSES = ['not_started', 'in_progress', 'completed', 'delayed', 'on_hold'];

export default function DailyProgress() {
  const { can, user } = useAuth();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [activities, setActivities] = useState(null);
  const [projects, setProjects] = useState([]);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [catF, setCatF] = useState('');
  const [statusF, setStatusF] = useState('');
  const [activityModal, setActivityModal] = useState(null); // {mode, activity?}
  const [entryFor, setEntryFor] = useState(null);           // activity for progress entry
  const [viewFor, setViewFor] = useState(null);             // activity for entries view
  const [delAct, setDelAct] = useState(null);
  const [busy, setBusy] = useState(false);

  const projectParam = params.get('project') || '';

  const load = () => {
    const qs = new URLSearchParams();
    if (projectParam) qs.set('project_id', projectParam);
    get(`/activities?${qs}`).then((d) => setActivities(d.activities)).catch((e) => setError(e.message));
    if (!projects.length) get('/projects').then((d) => setProjects(d.projects)).catch(() => {});
  };
  useEffect(load, [projectParam]);

  const rows = useMemo(() => (activities || []).filter((a) => {
    const hay = `${a.title} ${a.category} ${a.location_desc} ${a.project_name}`.toLowerCase();
    return (!q || hay.includes(q.toLowerCase())) && (!catF || a.category === catF) && (!statusF || a.status === statusF);
  }), [activities, q, catF, statusF]);

  const totals = useMemo(() => {
    const planned = rows.reduce((s, a) => s + Number(a.planned_qty), 0);
    const completed = rows.reduce((s, a) => s + Number(a.completed_qty), 0);
    return { planned, completed, remaining: Math.max(0, planned - completed), pct: planned > 0 ? (completed / planned) * 100 : 0, behind: rows.filter((a) => a.behind).length };
  }, [rows]);

  const doDelete = async () => {
    setBusy(true);
    try { await del(`/activities/${delAct.id}`); toast.success('Activity deleted'); setDelAct(null); load(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  if (error) return <div className="card empty"><div className="t">Could not load activities</div><div className="d">{error}</div></div>;
  if (!activities) return <Loading label="Loading progress…" />;

  return (
    <>
      <PageHead
        title="Daily Progress"
        sub="Work activities, quantities and daily site records — completion = completed ÷ planned × 100"
        actions={
          can('progress.manage') && (
            <button className="btn primary" onClick={() => setActivityModal({ mode: 'create' })}><Icon name="plus" /> New activity</button>
          )
        }
      />

      <div className="grid c4 mb">
        <div className="stat"><div className="label">Planned quantity</div><div className="value sm">{num(totals.planned)} m²</div></div>
        <div className="stat"><div className="label">Completed</div><div className="value sm">{num(totals.completed)} m²</div><div className="sub">{pct(totals.pct)} overall</div></div>
        <div className="stat"><div className="label">Remaining</div><div className="value sm">{num(totals.remaining)} m²</div></div>
        <div className="stat"><div className="label">Behind schedule</div><div className="value sm" style={{ color: totals.behind ? 'var(--red)' : 'var(--green)' }}>{totals.behind}</div><div className="sub">past planned end with work left</div></div>
      </div>

      <div className="card pad-0">
        <div className="row" style={{ padding: 14, gap: 10 }}>
          <Search value={q} onChange={setQ} placeholder="Search activities…" style={{ flex: 1, minWidth: 200 }} />
          <select className="select" style={{ width: 175 }} value={projectParam} onChange={(e) => { const p = new URLSearchParams(params); if (e.target.value) p.set('project', e.target.value); else p.delete('project'); setParams(p); }}>
            <option value="">All projects</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <select className="select" style={{ width: 175 }} value={catF} onChange={(e) => setCatF(e.target.value)}>
            <option value="">All categories</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </select>
          <select className="select" style={{ width: 155 }} value={statusF} onChange={(e) => setStatusF(e.target.value)}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>
        </div>

        {rows.length === 0 ? (
          <Empty icon="calendar" title="No activities match your filters">
            {can('progress.manage') && 'Create an activity to start recording quantities.'}
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Activity</th><th>Status</th><th style={{ minWidth: 165 }}>Completion</th>
                  <th className="num">Planned</th><th className="num">Done</th><th className="num">Left</th>
                  <th>Dates</th><th className="num">Crew</th><th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <div className="title" style={{ cursor: 'pointer' }} onClick={() => setViewFor(a)}>{a.title}</div>
                      <div className="sub">{CATEGORY_LABELS[a.category]} · {a.location_desc || '—'}{a.project_name ? ` · ${a.project_name}` : ''}</div>
                    </td>
                    <td className="nowrap">
                      {badge(a.status)}
                      {a.behind && <span className="badge red" style={{ marginLeft: 4 }}>Late</span>}
                      {a.authorised_adjustment ? <span className="badge purple" style={{ marginLeft: 4 }} title={a.adjustment_reason}>Adjusted</span> : null}
                    </td>
                    <td>
                      <div className="row tight" style={{ gap: 7 }}>
                        <div style={{ flex: 1 }}><Bar value={a.pct} /></div>
                        <span className="small bold nowrap">{pct(a.pct)}</span>
                      </div>
                    </td>
                    <td className="num">{num(a.planned_qty)}</td>
                    <td className="num bold">{num(a.completed_qty)}</td>
                    <td className="num">{num(a.remaining)}</td>
                    <td className="small nowrap">{fmtDate(a.planned_start)} → {fmtDate(a.planned_end)}</td>
                    <td className="num">{a.workers_allocated || '—'}</td>
                    <td>
                      <div className="row tight" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                        {can('progress.enter') && a.status !== 'completed' && (
                          <button className="btn xs primary" onClick={() => setEntryFor(a)} title="Record today's progress">+ Record</button>
                        )}
                        {can('progress.manage') && (
                          <>
                            <button className="btn xs ghost" onClick={() => setActivityModal({ mode: 'edit', activity: a })} title="Edit"><Icon name="edit" size={13} /></button>
                            <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDelAct(a)} title="Delete"><Icon name="trash" size={13} /></button>
                          </>
                        )}
                        <button className="btn xs ghost" onClick={() => setViewFor(a)} title="View entries"><Icon name="eye" size={13} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {activityModal && (
        <ActivityModal modal={activityModal} projects={projects} defaultProject={projectParam}
          onClose={() => setActivityModal(null)} onSaved={() => { setActivityModal(null); load(); }} />
      )}
      {entryFor && <EntryModal activity={entryFor} onClose={() => setEntryFor(null)} onSaved={() => { setEntryFor(null); load(); }} />}
      {viewFor && <EntriesView activity={viewFor} onChanged={load} onClose={() => setViewFor(null)} />}
      <Confirm open={Boolean(delAct)} danger title="Delete activity?" busy={busy}
        message={`Delete "${delAct?.title}" and all of its progress entries? This cannot be undone.`}
        confirmLabel="Delete" onClose={() => setDelAct(null)} onConfirm={doDelete} />
    </>
  );
}

/* --------- record a daily progress entry --------- */
function EntryModal({ activity: a, onClose, onSaved }) {
  const { can, user } = useAuth();
  const toast = useToast();
  const form = useForm({
    entry_date: todayISO(), qty: '', worker_count: a.workers_allocated || 4, hours: 8,
    equipment: a.equipment || '', notes: '', delay_flag: false,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const remaining = Math.max(0, a.planned_qty - a.completed_qty);

  const submit = async () => {
    setErr(null);
    const ok = form.validate({
      entry_date: { required: true, label: 'Date', custom: (v) => (v > todayISO() ? 'Cannot be in the future.' : '') },
      qty: { required: true, number: true, min: 0.01, label: 'Quantity' },
      worker_count: { required: true, number: true, min: 0, label: 'Workers' },
      hours: { required: true, number: true, min: 0, max: 24, label: 'Hours' },
    });
    if (!ok) return;
    setBusy(true);
    try {
      await post(`/activities/${a.id}/progress`, {
        ...form.values,
        qty: Number(form.values.qty),
        worker_count: Number(form.values.worker_count),
        hours: Number(form.values.hours),
        delay_flag: form.values.delay_flag ? 1 : 0,
      });
      toast.success(`Recorded ${form.values.qty} ${a.unit} on "${a.title}"`);
      onSaved();
    } catch (e) {
      if (e.data && e.data.code === 'QTY_EXCEEDED') setErr(e.message);
      else toast.error(e.message);
    } finally { setBusy(false); }
  };

  return (
    <Modal open title={`Record progress — ${a.title}`} onClose={onClose}
      footer={<>
        <button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Save entry'}</button>
      </>}>
      <div className="row mb" style={{ gap: 22, background: 'var(--card-2)', padding: '10px 14px', borderRadius: 10 }}>
        <div><div className="small muted bold">PLANNED</div><div className="bold">{num(a.planned_qty)} {a.unit}</div></div>
        <div><div className="small muted bold">COMPLETED</div><div className="bold">{num(a.completed_qty)}</div></div>
        <div><div className="small muted bold">REMAINING</div><div className="bold" style={{ color: remaining > 0 ? 'var(--yellow)' : 'var(--green)' }}>{num(remaining)}</div></div>
        <div><div className="small muted bold">THIS ENTRY MAX</div><div className="bold">{num(remaining)} {a.unit}</div></div>
      </div>
      {err && (
        <div style={{ background: 'var(--red-soft)', border: '1px solid #f5b5b5', color: 'var(--red)', padding: '10px 12px', borderRadius: 9, marginBottom: 13, fontSize: 13 }}>
          <strong>Quantity blocked.</strong> {err}
          {can('progress.adjust') && (
            <div className="small" style={{ marginTop: 6 }}>
              As an administrator you can authorise an adjustment from the activity menu (Edit → Authorise adjustment) if this is a genuine re-measurement.
            </div>
          )}
        </div>
      )}
      <div className="form-grid">
        <Field label="Date" required error={form.errors.entry_date}>
          <input className="input" type="date" max={todayISO()} value={form.values.entry_date} onChange={(e) => form.set('entry_date', e.target.value)} />
        </Field>
        <Field label={`Quantity completed (${a.unit})`} required error={form.errors.qty} hint={`Remaining: ${num(remaining)} ${a.unit}`}>
          <input className={`input ${form.errors.qty ? 'invalid' : ''}`} type="number" min="0.01" step="0.01" autoFocus
            value={form.values.qty} onChange={(e) => form.set('qty', e.target.value)} placeholder="e.g. 85.5" />
        </Field>
        <Field label="Workers on task" required error={form.errors.worker_count}>
          <input className="input" type="number" min="0" max="500" value={form.values.worker_count} onChange={(e) => form.set('worker_count', e.target.value)} />
        </Field>
        <Field label="Hours worked" required error={form.errors.hours}>
          <input className="input" type="number" min="0" max="24" step="0.5" value={form.values.hours} onChange={(e) => form.set('hours', e.target.value)} />
        </Field>
        <Field label="Equipment used"><input className="input" value={form.values.equipment} onChange={(e) => form.set('equipment', e.target.value)} placeholder="e.g. sprayer, scaffold" /></Field>
        <Field label="Remarks / delay note">
          <input className="input" value={form.values.notes} onChange={(e) => form.set('notes', e.target.value)} placeholder="Optional" />
        </Field>
        <label className="checkbox full">
          <input type="checkbox" checked={form.values.delay_flag} onChange={(e) => form.set('delay_flag', e.target.checked)} />
          <span>Work was delayed today (weather, access, materials…)</span>
        </label>
      </div>
      <div className="small muted mt">Logged as <strong>{user.name}</strong> — entries are audited and cannot be back-dated beyond today.</div>
    </Modal>
  );
}

/* --------- view entries for an activity --------- */
function EntriesView({ activity: a, onClose, onChanged }) {
  const { can } = useAuth();
  const toast = useToast();
  const [entries, setEntries] = useState(null);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => get(`/activities/${a.id}/progress`).then((d) => setEntries(d.entries)).catch((e) => toast.error(e.message));
  useEffect(() => { load(); }, [a.id]);

  const doDelete = async () => {
    setBusy(true);
    try {
      await del(`/progress/${del.id}`);
      toast.success('Entry removed — activity totals updated');
      setDel(null); load(); onChanged();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  return (
    <Modal open wide title={`Progress history — ${a.title}`} onClose={onClose}
      footer={<button className="btn secondary" onClick={onClose}>Close</button>}>
      <div className="row mb" style={{ gap: 22 }}>
        <div><div className="small muted bold">PROGRESS</div><div className="bold">{num(a.completed_qty)} / {num(a.planned_qty)} {a.unit} · {pct(a.pct)}</div></div>
        <div><div className="small muted bold">STATUS</div>{badge(a.status)}</div>
        {a.authorised_adjustment && <div><div className="small muted bold">ADJUSTMENT</div><span className="badge purple">{a.adjustment_reason || 'authorised'}</span></div>}
      </div>
      {!entries ? <Loading /> : entries.length === 0 ? <Empty title="No progress entries yet" /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Date</th><th className="num">Qty</th><th className="num">Workers</th><th className="num">Hours</th><th>Entered by</th><th>Notes</th><th></th></tr></thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="nowrap">{fmtDate(e.entry_date)}</td>
                  <td className="num bold">{num(e.qty)} {a.unit}</td>
                  <td className="num">{e.worker_count}</td>
                  <td className="num">{e.hours}{e.delay_flag ? ' ⚠' : ''}</td>
                  <td className="small">{e.entered_by || '—'}</td>
                  <td className="small muted">{e.notes || '—'}</td>
                  <td>
                    {can('progress.manage') && (
                      <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(e)}><Icon name="trash" size={12} /></button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Confirm open={Boolean(del)} danger title="Remove entry?" busy={busy}
        message={`Remove the entry of ${del?.qty} ${a.unit} on ${fmtDate(del?.entry_date)}? The activity total will be reduced accordingly.`}
        confirmLabel="Remove" onClose={() => setDel(null)} onConfirm={doDelete} />
    </Modal>
  );
}

/* --------- create / edit activity --------- */
function ActivityModal({ modal, projects, defaultProject, onClose, onSaved }) {
  const { can } = useAuth();
  const toast = useToast();
  const isEdit = modal.mode === 'edit';
  const a = modal.activity || {};
  const form = useForm({
    project_id: a.project_id || defaultProject || (projects[0]?.id ?? ''),
    category: a.category || 'painting',
    title: a.title || '',
    location_desc: a.location_desc || '',
    work_description: a.work_description || '',
    planned_qty: a.planned_qty ?? '',
    unit: a.unit || 'm²',
    planned_start: a.planned_start || '',
    planned_end: a.planned_end || '',
    status: a.status || 'not_started',
    workers_allocated: a.workers_allocated ?? 0,
    equipment: a.equipment || '',
    remarks: a.remarks || '',
    delay_reason: a.delay_reason || '',
    adjustment_reason: '',
    authorise_now: false,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async () => {
    setErr('');
    const ok = form.validate({
      project_id: { required: true, label: 'Project' },
      title: { required: true, label: 'Title' },
      category: { required: true, label: 'Category' },
      planned_qty: { required: true, number: true, min: 0.01, label: 'Planned quantity' },
      planned_start: { required: true, label: 'Planned start' },
      planned_end: {
        required: true, label: 'Planned end',
        custom: (v, all) => (all.planned_start && v && v < all.planned_start ? 'Cannot be before start.' : ''),
      },
      workers_allocated: { number: true, min: 0, label: 'Workers' },
    });
    if (!ok) return;
    setBusy(true);
    try {
      const body = {
        project_id: Number(form.values.project_id),
        category: form.values.category,
        title: form.values.title.trim(),
        location_desc: form.values.location_desc,
        work_description: form.values.work_description,
        planned_qty: Number(form.values.planned_qty),
        unit: form.values.unit,
        planned_start: form.values.planned_start,
        planned_end: form.values.planned_end,
        status: form.values.status,
        workers_allocated: Number(form.values.workers_allocated) || 0,
        equipment: form.values.equipment,
        remarks: form.values.remarks,
        delay_reason: form.values.delay_reason,
      };
      if (isEdit) {
        if (form.values.adjustment_reason) body.adjustment_reason = form.values.adjustment_reason;
        await put(`/activities/${a.id}`, body);
        if (form.values.authorise_now && can('progress.adjust')) {
          await post(`/activities/${a.id}/authorise`, { reason: form.values.adjustment_reason || 'Authorised adjustment recorded on save.' });
        }
        toast.success('Activity updated');
      } else {
        await post('/activities', body);
        toast.success('Activity created');
      }
      onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <Modal open wide title={isEdit ? `Edit — ${a.title}` : 'New work activity'} onClose={onClose}
      footer={<>
        <button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : isEdit ? 'Save changes' : 'Create activity'}</button>
      </>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: '9px 12px', borderRadius: 8, marginBottom: 13, fontSize: 13, fontWeight: 600 }}>{err}</div>}
      <div className="form-grid">
        {!isEdit && (
          <Field label="Project" required error={form.errors.project_id} full>
            <select className="select" value={form.values.project_id} onChange={(e) => form.set('project_id', e.target.value)}>
              <option value="">Select project…</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="Title" required error={form.errors.title} full>
          <input className={`input ${form.errors.title ? 'invalid' : ''}`} value={form.values.title} onChange={(e) => form.set('title', e.target.value)} placeholder="e.g. Interior wall painting — Tower A Levels 5–8" />
        </Field>
        <Field label="Work category" required error={form.errors.category}>
          <select className="select" value={form.values.category} onChange={(e) => form.set('category', e.target.value)}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </select>
        </Field>
        <Field label="Status">
          <select className="select" value={form.values.status} onChange={(e) => form.set('status', e.target.value)}>
            {STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>
        </Field>
        <Field label="Location / work section" hint="e.g. Tower B, Level 4 balconies">
          <input className="input" value={form.values.location_desc} onChange={(e) => form.set('location_desc', e.target.value)} />
        </Field>
        <Field label="Planned quantity" required error={form.errors.planned_qty}>
          <div className="row tight">
            <input className={`input ${form.errors.planned_qty ? 'invalid' : ''}`} type="number" min="0.01" step="0.01" style={{ flex: 1 }}
              value={form.values.planned_qty} onChange={(e) => form.set('planned_qty', e.target.value)} />
            <select className="select" style={{ width: 90 }} value={form.values.unit} onChange={(e) => form.set('unit', e.target.value)}>
              {['m²', 'm', 'lot', 'item', 'kg', 'L', 'unit', 'point'].map((u) => <option key={u}>{u}</option>)}
            </select>
          </div>
        </Field>
        <Field label="Planned start" required error={form.errors.planned_start}>
          <input className="input" type="date" value={form.values.planned_start} onChange={(e) => form.set('planned_start', e.target.value)} />
        </Field>
        <Field label="Planned end" required error={form.errors.planned_end}>
          <input className="input" type="date" value={form.values.planned_end} onChange={(e) => form.set('planned_end', e.target.value)} />
        </Field>
        <Field label="Workers allocated" error={form.errors.workers_allocated}>
          <input className="input" type="number" min="0" value={form.values.workers_allocated} onChange={(e) => form.set('workers_allocated', e.target.value)} />
        </Field>
        <Field label="Equipment"><input className="input" value={form.values.equipment} onChange={(e) => form.set('equipment', e.target.value)} placeholder="e.g. rope rig, sprayer" /></Field>
        <Field label="Work description" full><textarea className="textarea" value={form.values.work_description} onChange={(e) => form.set('work_description', e.target.value)} /></Field>
        <Field label="Remarks"><input className="input" value={form.values.remarks} onChange={(e) => form.set('remarks', e.target.value)} /></Field>
        <Field label="Delay reason" hint="Shown in delay analysis when set">
          <input className="input" value={form.values.delay_reason} onChange={(e) => form.set('delay_reason', e.target.value)} />
        </Field>
        {isEdit && can('progress.adjust') && (
          <>
            <Field label="Authorised adjustment reason" full hint="Required when reducing planned quantity below completed, or to permit completed > planned."
              error={form.errors.adjustment_reason}>
              <input className={`input ${form.errors.adjustment_reason ? 'invalid' : ''}`} value={form.values.adjustment_reason}
                onChange={(e) => form.set('adjustment_reason', e.target.value)} placeholder="e.g. Re-measured by client QS on 5 Dec 2026" />
            </Field>
            <label className="checkbox full">
              <input type="checkbox" checked={form.values.authorise_now} onChange={(e) => form.set('authorise_now', e.target.checked)} />
              <span>Authorise this activity so recorded quantities may exceed the planned quantity (audited)</span>
            </label>
          </>
        )}
      </div>
    </Modal>
  );
}
