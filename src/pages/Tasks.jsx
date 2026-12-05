import React, { useEffect, useState, useMemo } from 'react';
import { get, post, put, del } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { PageHead, Modal, Field, Empty, Loading, Search, Confirm, useToast, useForm, Tabs } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { fmtDate, badge, todayISO, statusLabel } from '../lib/format.jsx';

const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const STATUSES = ['todo', 'in_progress', 'done', 'cancelled'];

export default function Tasks() {
  const { can, user } = useAuth();
  const toast = useToast();
  const [tasks, setTasks] = useState(null);
  const [projects, setProjects] = useState([]);
  const [activities, setActivities] = useState([]);
  const [assignees, setAssignees] = useState([]);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('open');
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(null);
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    get('/tasks').then((d) => setTasks(d.tasks)).catch((e) => setError(e.message));
    if (can('tasks.manage')) {
      get('/projects').then((d) => setProjects(d.projects)).catch(() => {});
      get('/activities').then((d) => setActivities(d.activities)).catch(() => {});
      if (can('workforce.view')) {
        import('../lib/api.js').then((m) => m.get('/users')).then((d) => setAssignees(d.users)).catch(() => {});
      }
    }
  };
  useEffect(load, []);

  const today = todayISO();
  const open = (tasks || []).filter((t) => ['todo', 'in_progress'].includes(t.status));
  const closed = (tasks || []).filter((t) => ['done', 'cancelled'].includes(t.status));
  const overdue = open.filter((t) => t.due_date && t.due_date < today);
  const dueSoon = open.filter((t) => t.due_date && t.due_date >= today && t.due_date <= addDays(today, 7));

  const filtered = useMemo(() => {
    const base = tab === 'open' ? open : tab === 'overdue' ? overdue : tab === 'week' ? dueSoon : closed;
    return base.filter((t) => `${t.title} ${t.project_name} ${t.assignee_name || ''}`.toLowerCase().includes(q.toLowerCase()));
  }, [tab, tasks, q]);

  const cycleStatus = async (t) => {
    const next = t.status === 'todo' ? 'in_progress' : t.status === 'in_progress' ? 'done' : 'todo';
    try {
      await put(`/tasks/${t.id}`, { status: next });
      toast.success(`"${t.title}" → ${statusLabel(next)}`);
      load();
    } catch (e) { toast.error(e.message); }
  };

  const doDelete = async () => {
    setBusy(true);
    try { await del(`/tasks/${del.id}`); toast.success('Task deleted'); setDel(null); load(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  if (error) return <div className="card empty"><div className="t">Could not load tasks</div><div className="d">{error}</div></div>;
  if (!tasks) return <Loading />;

  return (
    <>
      <PageHead
        title="Tasks & Schedule"
        sub={can('tasks.manage') ? 'Plan, assign and track site tasks' : 'Tasks assigned to you'}
        actions={can('tasks.manage') && (
          <button className="btn primary" onClick={() => setModal({ mode: 'create' })}><Icon name="plus" /> New task</button>
        )}
      />

      <div className="grid c4 mb">
        <div className="stat"><div className="label">Open tasks</div><div className="value">{open.length}</div></div>
        <div className="stat"><div className="label">Overdue</div><div className="value" style={{ color: overdue.length ? 'var(--red)' : 'var(--green)' }}>{overdue.length}</div></div>
        <div className="stat"><div className="label">Due in 7 days</div><div className="value">{dueSoon.length}</div></div>
        <div className="stat"><div className="label">Completed</div><div className="value" style={{ color: 'var(--green)' }}>{closed.filter((t) => t.status === 'done').length}</div></div>
      </div>

      <div className="card pad-0">
        <div className="row between" style={{ padding: '14px 14px 0' }}>
          <Tabs
            active={tab} onChange={setTab}
            tabs={[
              { id: 'open', label: 'Open', count: open.length },
              { id: 'overdue', label: 'Overdue', count: overdue.length },
              { id: 'week', label: 'Next 7 days', count: dueSoon.length },
              { id: 'done', label: 'Completed', count: closed.length },
            ]}
          />
          <div style={{ paddingBottom: 10 }}><Search value={q} onChange={setQ} placeholder="Search tasks…" /></div>
        </div>
        {filtered.length === 0 ? (
          <Empty icon="check" title={q ? 'No matching tasks' : tab === 'overdue' ? 'Nothing overdue — great work' : 'No tasks here'} />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr><th style={{ width: 40 }}></th><th>Task</th><th>Project</th><th>Assignee</th><th>Due</th><th>Priority</th><th>Status</th><th></th></tr>
              </thead>
              <tbody>
                {filtered.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <input type="checkbox" style={{ accentColor: 'var(--primary)', width: 16, height: 16, cursor: 'pointer' }}
                        checked={t.status === 'done'} onChange={() => cycleStatus(t)}
                        disabled={!(can('tasks.manage') || t.assignee_id === user.id)}
                        title={can('tasks.manage') || t.assignee_id === user.id ? 'Toggle done' : 'Only assignee/manager can change'} />
                    </td>
                    <td>
                      <div className="title">{t.title}</div>
                      {t.description && <div className="sub">{t.description}</div>}
                    </td>
                    <td className="small">{t.project_name}</td>
                    <td className="small">{t.assignee_name || <span className="muted">Unassigned</span>}</td>
                    <td className="nowrap">
                      <span className={`small bold ${t.overdue ? 'red-t' : ''}`}>{t.due_date ? fmtDate(t.due_date) : '—'}</span>
                      {t.overdue && <div className="small red-t">overdue</div>}
                    </td>
                    <td>{badge(t.priority)}</td>
                    <td>{badge(t.status)}</td>
                    <td>
                      <div className="row tight" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                        {(can('tasks.manage') || t.assignee_id === user.id) && t.status !== 'done' && (
                          <button className="btn xs secondary" onClick={() => cycleStatus(t)}>
                            {t.status === 'todo' ? 'Start' : 'Complete'}
                          </button>
                        )}
                        {can('tasks.manage') && (
                          <>
                            <button className="btn xs ghost" onClick={() => setModal({ mode: 'edit', task: t })}><Icon name="edit" size={13} /></button>
                            <button className="btn xs ghost" style={{ color: 'var(--red)' }} onClick={() => setDel(t)}><Icon name="trash" size={13} /></button>
                          </>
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
        <TaskModal modal={modal} projects={projects} activities={activities} assignees={assignees}
          onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />
      )}
      <Confirm open={Boolean(del)} danger title="Delete task?" busy={busy} message={`Delete "${del?.title}"?`}
        confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete} />
    </>
  );
}

function TaskModal({ modal, projects, activities, assignees, onClose, onSaved }) {
  const toast = useToast();
  const isEdit = modal.mode === 'edit';
  const t = modal.task || {};
  const form = useForm({
    project_id: t.project_id || projects[0]?.id || '',
    title: t.title || '', description: t.description || '',
    assignee_id: t.assignee_id || '', due_date: t.due_date || '',
    priority: t.priority || 'medium', status: t.status || 'todo',
    activity_id: t.activity_id || '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async () => {
    setErr('');
    const ok = form.validate({
      project_id: { required: true, label: 'Project' },
      title: { required: true, label: 'Title' },
      due_date: { required: true, label: 'Due date' },
    });
    if (!ok) return;
    setBusy(true);
    try {
      const body = { ...form.values, project_id: Number(form.values.project_id) };
      if (form.values.assignee_id) body.assignee_id = Number(form.values.assignee_id); else body.assignee_id = null;
      if (form.values.activity_id) body.activity_id = Number(form.values.activity_id); else body.activity_id = null;
      if (isEdit) await put(`/tasks/${t.id}`, body);
      else await post('/tasks', body);
      toast.success(isEdit ? 'Task updated' : 'Task created');
      onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const projActivities = activities.filter((a) => Number(a.project_id) === Number(form.values.project_id));

  return (
    <Modal open title={isEdit ? 'Edit task' : 'New task'} onClose={onClose}
      footer={<><button className="btn secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : isEdit ? 'Save' : 'Create task'}</button></>}>
      {err && <div style={{ background: 'var(--red-soft)', color: 'var(--red)', padding: 9, borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{err}</div>}
      <div className="form-grid">
        <Field label="Project" required error={form.errors.project_id} full>
          <select className="select" value={form.values.project_id} onChange={(e) => form.set('project_id', e.target.value)}>
            <option value="">Select…</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Title" required error={form.errors.title} full>
          <input className={`input ${form.errors.title ? 'invalid' : ''}`} value={form.values.title} onChange={(e) => form.set('title', e.target.value)} placeholder="What needs doing?" />
        </Field>
        <Field label="Assign to">
          <select className="select" value={form.values.assignee_id} onChange={(e) => form.set('assignee_id', e.target.value)}>
            <option value="">Unassigned</option>
            {assignees.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.role.replace('_', ' ')})</option>)}
          </select>
        </Field>
        <Field label="Due date" required error={form.errors.due_date}>
          <input className="input" type="date" value={form.values.due_date} onChange={(e) => form.set('due_date', e.target.value)} />
        </Field>
        <Field label="Priority">
          <select className="select" value={form.values.priority} onChange={(e) => form.set('priority', e.target.value)}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{statusLabel(p)}</option>)}
          </select>
        </Field>
        {isEdit && (
          <Field label="Status">
            <select className="select" value={form.values.status} onChange={(e) => form.set('status', e.target.value)}>
              {STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
            </select>
          </Field>
        )}
        <Field label="Linked activity (optional)" full>
          <select className="select" value={form.values.activity_id} onChange={(e) => form.set('activity_id', e.target.value)}>
            <option value="">None</option>
            {projActivities.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
          </select>
        </Field>
        <Field label="Description" full><textarea className="textarea" value={form.values.description} onChange={(e) => form.set('description', e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}
