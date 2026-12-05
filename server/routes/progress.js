// Construction progress: work activities, daily progress entries, tasks.
import express from 'express';
import { all, get, run } from '../db.js';
import { requireAuth, requirePerm, audit, badRequest } from '../auth.js';
import { can } from '../../shared/permissions.js';
import { asyncH, need, num, isoDateOr } from '../util.js';
import {
  completionPct, remainingQty, validateCompletedQty, rawCompletionPct, isBehindSchedule, round2,
} from '../../shared/calcs.js';

const router = express.Router();
router.use(requireAuth);

const CATEGORIES = ['painting', 'waterproofing', 'roof_repair', 'rope_access', 'glass_cleaning', 'glass_facade', 'acp', 'external_wall_repair', 'building_maintenance', 'general_rectification'];
const ACT_STATUSES = ['not_started', 'in_progress', 'completed', 'delayed', 'on_hold'];

function loadActivity(req, res) {
  const a = get('SELECT * FROM work_activities WHERE id = ?', Number(req.params.id));
  if (!a) { res.status(404).json({ error: 'Work activity not found.' }); return null; }
  const p = get('SELECT * FROM projects WHERE id = ?', a.project_id);
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) {
    res.status(403).json({ error: 'This activity belongs to another company.' }); return null;
  }
  return { a, p };
}

function withCalc(a, today) {
  return {
    ...a,
    remaining: remainingQty(a.planned_qty, a.completed_qty),
    pct: completionPct(a.completed_qty, a.planned_qty),
    raw_pct: rawCompletionPct(a.completed_qty, a.planned_qty),
    behind: isBehindSchedule(a, today),
  };
}

// ---------- ACTIVITIES ----------
router.get('/activities', asyncH(async (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const { project_id, category, status } = req.query;
  let sql = `SELECT a.*, p.name AS project_name, p.company_id FROM work_activities a JOIN projects p ON p.id = a.project_id WHERE 1=1`;
  const params = [];
  if (req.user.role !== 'super_admin') { sql += ' AND p.company_id = ?'; params.push(req.user.company_id); }
  if (project_id) { sql += ' AND a.project_id = ?'; params.push(Number(project_id)); }
  if (category) { sql += ' AND a.category = ?'; params.push(category); }
  if (status) { sql += ' AND a.status = ?'; params.push(status); }
  sql += ' ORDER BY a.planned_end IS NULL, a.planned_end, a.id';
  const rows = all(sql, ...params).map((a) => withCalc(a, today));
  res.json({ activities: rows, categories: CATEGORIES });
}));

router.post('/activities', requirePerm('progress.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['project_id', 'category', 'title', 'planned_qty'])) return;
  if (!CATEGORIES.includes(b.category)) return badRequest(res, 'Invalid work category.');
  const p = get('SELECT * FROM projects WHERE id = ?', Number(b.project_id));
  if (!p) return res.status(404).json({ error: 'Project not found.' });
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const planned = num(res, b.planned_qty, 'Planned quantity', { min: 0 });
  if (planned === null) return;
  const ps = isoDateOr(res, b.planned_start, 'Planned start');
  const pe = isoDateOr(res, b.planned_end, 'Planned end');
  if (ps === null || pe === null) return;
  if (ps && pe && pe < ps) return badRequest(res, 'Planned end date cannot be before the planned start date.');
  const id = run(
    `INSERT INTO work_activities (project_id, building_id, floor_no, category, title, location_desc, work_description,
      planned_qty, unit, planned_start, planned_end, status, workers_allocated, equipment, remarks, delay_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    p.id, b.building_id ? Number(b.building_id) : null, b.floor_no ? Number(b.floor_no) : null,
    b.category, b.title.trim(), b.location_desc || '', b.work_description || '',
    planned, b.unit || 'm²', ps || null, pe || null, b.status && ACT_STATUSES.includes(b.status) ? b.status : 'not_started',
    Number(b.workers_allocated) || 0, b.equipment || '', b.remarks || '', b.delay_reason || ''
  ).lastInsertRowid;
  audit(req, 'activity_create', 'activity', id, `Created activity ${b.title}`);
  res.status(201).json({ id });
}));

router.get('/activities/:id', asyncH(async (req, res) => {
  const loaded = loadActivity(req, res);
  if (!loaded) return;
  const { a, p } = loaded;
  const today = new Date().toISOString().slice(0, 10);
  const entries = all('SELECT pe.*, u.name AS entered_by FROM progress_entries pe LEFT JOIN users u ON u.id = pe.created_by WHERE pe.activity_id = ? ORDER BY pe.entry_date DESC, pe.id DESC', a.id);
  const workers = all(
    `SELECT w.id, w.name, w.trade, ass.assign_date, ass.hours FROM assignments ass
     JOIN worker_profiles w ON w.id = ass.worker_id
     WHERE ass.activity_id = ? AND ass.assign_date >= date('now','-14 day') ORDER BY ass.assign_date DESC, w.name`, a.id
  );
  const photos = all('SELECT * FROM photos WHERE entity_type = ? AND entity_id = ? ORDER BY id DESC', ['activity', a.id]);
  res.json({ activity: withCalc(a, today), project: p, entries, workers, photos });
}));

router.put('/activities/:id', requirePerm('progress.manage'), asyncH(async (req, res) => {
  const loaded = loadActivity(req, res);
  if (!loaded) return;
  const { a } = loaded;
  const b = req.body || {};
  if (b.category && !CATEGORIES.includes(b.category)) return badRequest(res, 'Invalid work category.');
  if (b.status && !ACT_STATUSES.includes(b.status)) return badRequest(res, 'Invalid status.');

  let plannedQty = a.planned_qty;
  let authorised = a.authorised_adjustment;
  let adjustmentReason = a.adjustment_reason;
  if (b.planned_qty !== undefined) {
    const pq = num(res, b.planned_qty, 'Planned quantity', { min: 0 });
    if (pq === null) return;
    if (pq < Number(a.completed_qty)) {
      // reducing planned below completed = re-baseline → administrator only, with reason
      if (!can(req.user.role, 'progress.adjust')) {
        return res.status(403).json({ error: 'Reducing planned quantity below completed quantity requires an authorised adjustment by an Administrator.' });
      }
      if (!b.adjustment_reason || String(b.adjustment_reason).trim().length < 5) {
        return badRequest(res, 'An adjustment reason (min 5 characters) is required.');
      }
      authorised = 1;
      adjustmentReason = String(b.adjustment_reason).trim();
    }
    plannedQty = pq;
  }
  const check = validateCompletedQty(a.completed_qty, plannedQty, Boolean(authorised));
  if (!check.ok) return badRequest(res, check.error);

  const ps = b.planned_start !== undefined ? isoDateOr(res, b.planned_start, 'Planned start') : undefined;
  const pe = b.planned_end !== undefined ? isoDateOr(res, b.planned_end, 'Planned end') : undefined;
  if (ps === null || pe === null) return;

  run(
    `UPDATE work_activities SET building_id = COALESCE(?, building_id), floor_no = COALESCE(?, floor_no),
      category = COALESCE(?, category), title = COALESCE(?, title), location_desc = COALESCE(?, location_desc),
      work_description = COALESCE(?, work_description), planned_qty = ?, unit = COALESCE(?, unit),
      planned_start = COALESCE(?, planned_start), planned_end = COALESCE(?, planned_end),
      actual_start = COALESCE(?, actual_start), actual_end = COALESCE(?, actual_end),
      status = COALESCE(?, status), workers_allocated = COALESCE(?, workers_allocated),
      equipment = COALESCE(?, equipment), remarks = COALESCE(?, remarks), delay_reason = COALESCE(?, delay_reason),
      authorised_adjustment = ?, adjustment_reason = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    b.building_id !== undefined ? (b.building_id ? Number(b.building_id) : null) : null,
    b.floor_no !== undefined ? (b.floor_no ? Number(b.floor_no) : null) : null,
    b.category ?? null, b.title?.trim() ?? null, b.location_desc ?? null, b.work_description ?? null,
    plannedQty, b.unit ?? null, ps ?? null, pe ?? null, b.actual_start ?? null, b.actual_end ?? null,
    b.status ?? null, b.workers_allocated ?? null, b.equipment ?? null, b.remarks ?? null, b.delay_reason ?? null,
    authorised, adjustmentReason || '', a.id
  );
  audit(req, 'activity_update', 'activity', a.id, `Updated activity ${a.title}${b.planned_qty !== undefined && Number(b.planned_qty) !== a.planned_qty ? ` (planned qty ${a.planned_qty} → ${plannedQty})` : ''}`,
    b.adjustment_reason ? { adjustment_reason: adjustmentReason } : null);
  const updated = get('SELECT * FROM work_activities WHERE id = ?', a.id);
  res.json({ activity: withCalc(updated, new Date().toISOString().slice(0, 10)) });
}));

// Authorise an adjustment that allows completed > planned (e.g. re-measured
// quantities) — administrator only. May be granted BEFORE the over-recording
// happens (pre-authorisation) or after it is detected; both are audited.
router.post('/activities/:id/authorise', requirePerm('progress.adjust'), asyncH(async (req, res) => {
  const loaded = loadActivity(req, res);
  if (!loaded) return;
  const { a } = loaded;
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 5) return badRequest(res, 'An authorisation reason (min 5 characters) is required.');
  run('UPDATE work_activities SET authorised_adjustment = 1, adjustment_reason = ?, updated_at = strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\') WHERE id = ?', reason, a.id);
  audit(req, 'progress_authorise', 'activity', a.id, `Authorised quantity adjustment for ${a.title}`, { reason });
  res.json({ ok: true });
}));

router.delete('/activities/:id', requirePerm('progress.manage'), asyncH(async (req, res) => {
  const loaded = loadActivity(req, res);
  if (!loaded) return;
  const { a } = loaded;
  run('DELETE FROM work_activities WHERE id = ?', a.id);
  audit(req, 'activity_delete', 'activity', a.id, `Deleted activity ${a.title}`);
  res.json({ ok: true });
}));

// ---------- DAILY PROGRESS ENTRIES ----------
router.get('/activities/:id/progress', asyncH(async (req, res) => {
  const loaded = loadActivity(req, res);
  if (!loaded) return;
  const entries = all(
    'SELECT pe.*, u.name AS entered_by FROM progress_entries pe LEFT JOIN users u ON u.id = pe.created_by WHERE pe.activity_id = ? ORDER BY pe.entry_date DESC, pe.id DESC',
    loaded.a.id
  );
  res.json({ entries });
}));

router.post('/activities/:id/progress', requirePerm('progress.enter'), asyncH(async (req, res) => {
  const loaded = loadActivity(req, res);
  if (!loaded) return;
  const { a } = loaded;
  // Workers may only post entries to activities they are (recently) assigned to.
  if (req.user.role === 'worker') {
    const assigned = get(
      `SELECT 1 x FROM assignments WHERE activity_id = ? AND worker_id = ? AND assign_date >= date('now','-3 day')`,
      a.id, req.user.worker_profile_id || -1
    );
    if (!assigned) return res.status(403).json({ error: 'You are not assigned to this activity.' });
  }
  const b = req.body || {};
  const entryDate = isoDateOr(res, b.entry_date || new Date().toISOString().slice(0, 10), 'Entry date', { required: true });
  if (entryDate === null) return;
  const today = new Date().toISOString().slice(0, 10);
  if (entryDate > today) return badRequest(res, 'Progress entry date cannot be in the future.');
  const qty = num(res, b.qty, 'Completed quantity for this entry', { min: 0.01, max: 1000000 });
  if (qty === null) return;
  const workers = num(res, b.worker_count ?? 0, 'Worker count', { min: 0, max: 500 });
  const hours = num(res, b.hours ?? 8, 'Working hours', { min: 0, max: 24 });
  if (workers === null || hours === null) return;

  const newTotal = round2(Number(a.completed_qty) + qty);
  const check = validateCompletedQty(newTotal, a.planned_qty, Boolean(a.authorised_adjustment));
  if (!check.ok) return res.status(400).json({ error: check.error, code: 'QTY_EXCEEDED' });

  const nowCompleted = newTotal >= Number(a.planned_qty) && Number(a.planned_qty) > 0;
  const tx = run;
  const entryId = tx(
    `INSERT INTO progress_entries (activity_id, project_id, entry_date, qty, worker_count, hours, equipment, delay_flag, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    a.id, a.project_id, entryDate, qty, workers, hours, b.equipment || '', b.delay_flag ? 1 : 0, b.notes || '', req.user.id
  ).lastInsertRowid;

  const newStatus = nowCompleted ? 'completed' : (a.status === 'not_started' ? 'in_progress' : a.status);
  tx(
    `UPDATE work_activities SET completed_qty = ?, status = ?,
      actual_start = COALESCE(actual_start, ?),
      actual_end = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    newTotal, newStatus, entryDate, nowCompleted ? entryDate : null, a.id
  );
  audit(req, 'progress_entry', 'activity', a.id, `+${qty} ${a.unit} recorded on ${a.title} (${entryDate})`);

  const updated = get('SELECT * FROM work_activities WHERE id = ?', a.id);
  res.status(201).json({ entry_id: entryId, activity: withCalc(updated, today) });
}));

router.delete('/progress/:id', requirePerm('progress.manage'), asyncH(async (req, res) => {
  const e = get('SELECT * FROM progress_entries WHERE id = ?', Number(req.params.id));
  if (!e) return res.status(404).json({ error: 'Progress entry not found.' });
  const a = get('SELECT * FROM work_activities WHERE id = ?', e.activity_id);
  if (!a) return res.status(404).json({ error: 'Parent activity not found.' });
  const p = get('SELECT * FROM projects WHERE id = ?', a.project_id);
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  run('DELETE FROM progress_entries WHERE id = ?', e.id);
  const newTotal = Math.max(0, round2(Number(a.completed_qty) - Number(e.qty)));
  const nowCompleted = Number(a.planned_qty) > 0 && newTotal >= Number(a.planned_qty);
  const status = a.status === 'completed' && !nowCompleted ? 'in_progress' : a.status;
  run(
    `UPDATE work_activities SET completed_qty = ?, status = ?, actual_end = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    newTotal, status, nowCompleted ? a.actual_end : null, a.id
  );
  audit(req, 'progress_delete', 'activity', a.id, `Removed progress entry (${e.qty}) from ${a.title}`);
  res.json({ ok: true, activity: withCalc(get('SELECT * FROM work_activities WHERE id = ?', a.id), new Date().toISOString().slice(0, 10)) });
}));

// ---------- TASKS ----------
router.get('/tasks', asyncH(async (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  let sql = `SELECT t.*, p.name AS project_name, u.name AS assignee_name, a.title AS activity_title
    FROM tasks t JOIN projects p ON p.id = t.project_id
    LEFT JOIN users u ON u.id = t.assignee_id
    LEFT JOIN work_activities a ON a.id = t.activity_id WHERE 1=1`;
  const params = [];
  if (req.user.role !== 'super_admin') { sql += ' AND p.company_id = ?'; params.push(req.user.company_id); }
  if (req.user.role === 'worker') { sql += ' AND t.assignee_id = ?'; params.push(req.user.id); }
  if (req.query.project_id) { sql += ' AND t.project_id = ?'; params.push(Number(req.query.project_id)); }
  if (req.query.mine === '1') { sql += ' AND t.assignee_id = ?'; params.push(req.user.id); }
  if (req.query.status) { sql += ' AND t.status = ?'; params.push(req.query.status); }
  sql += ` ORDER BY CASE t.status WHEN 'done' THEN 1 WHEN 'cancelled' THEN 2 ELSE 0 END,
           t.due_date IS NULL, t.due_date, CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`;
  const rows = all(sql, ...params).map((t) => ({ ...t, overdue: Boolean(t.due_date && t.due_date < today && !['done', 'cancelled'].includes(t.status)) }));
  res.json({ tasks: rows });
}));

router.post('/tasks', requirePerm('tasks.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['project_id', 'title'])) return;
  const p = get('SELECT * FROM projects WHERE id = ?', Number(b.project_id));
  if (!p) return res.status(404).json({ error: 'Project not found.' });
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const due = isoDateOr(res, b.due_date, 'Due date');
  if (due === null) return;
  const priority = ['low', 'medium', 'high', 'urgent'].includes(b.priority) ? b.priority : 'medium';
  const id = run(
    `INSERT INTO tasks (project_id, activity_id, title, description, assignee_id, due_date, priority, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'todo', ?)`,
    p.id, b.activity_id ? Number(b.activity_id) : null, b.title.trim(), b.description || '',
    b.assignee_id ? Number(b.assignee_id) : null, due || null, priority, req.user.id
  ).lastInsertRowid;
  audit(req, 'task_create', 'task', id, `Created task ${b.title}`);
  res.status(201).json({ id });
}));

router.put('/tasks/:id', asyncH(async (req, res) => {
  const t = get('SELECT * FROM tasks WHERE id = ?', Number(req.params.id));
  if (!t) return res.status(404).json({ error: 'Task not found.' });
  const p = get('SELECT * FROM projects WHERE id = ?', t.project_id);
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const isManager = can(req.user.role, 'tasks.manage');
  const isAssignee = t.assignee_id === req.user.id;
  if (!isManager && !isAssignee) return res.status(403).json({ error: 'You can only update tasks assigned to you.' });
  const b = req.body || {};
  if (!isManager) {
    // workers: status only
    if (b.status === undefined) return badRequest(res, 'You can only change the status of your task.');
    if (!['todo', 'in_progress', 'done', 'cancelled'].includes(b.status)) return badRequest(res, 'Invalid status.');
    run('UPDATE tasks SET status = ?, updated_at = strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\') WHERE id = ?', b.status, t.id);
    audit(req, 'task_status', 'task', t.id, `Task "${t.title}" → ${b.status}`);
    return res.json({ ok: true });
  }
  const due = b.due_date !== undefined ? isoDateOr(res, b.due_date, 'Due date') : undefined;
  if (due === null) return;
  if (b.priority && !['low', 'medium', 'high', 'urgent'].includes(b.priority)) return badRequest(res, 'Invalid priority.');
  if (b.status && !['todo', 'in_progress', 'done', 'cancelled'].includes(b.status)) return badRequest(res, 'Invalid status.');
  run(
    `UPDATE tasks SET title = COALESCE(?, title), description = COALESCE(?, description),
      assignee_id = CASE WHEN ? THEN assignee_id ELSE COALESCE(?, assignee_id) END,
      due_date = COALESCE(?, due_date), priority = COALESCE(?, priority), status = COALESCE(?, status),
      activity_id = CASE WHEN ? THEN activity_id ELSE COALESCE(?, activity_id) END,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    b.title?.trim() ?? null, b.description ?? null,
    b.assignee_id !== undefined ? 1 : 0, b.assignee_id ? Number(b.assignee_id) : null,
    due ?? null, b.priority ?? null, b.status ?? null,
    b.activity_id !== undefined ? 1 : 0, b.activity_id ? Number(b.activity_id) : null,
    t.id
  );
  audit(req, 'task_update', 'task', t.id, `Updated task ${t.title}`);
  res.json({ ok: true });
}));

router.delete('/tasks/:id', requirePerm('tasks.manage'), asyncH(async (req, res) => {
  const t = get('SELECT * FROM tasks WHERE id = ?', Number(req.params.id));
  if (!t) return res.status(404).json({ error: 'Task not found.' });
  const p = get('SELECT * FROM projects WHERE id = ?', t.project_id);
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  run('DELETE FROM tasks WHERE id = ?', t.id);
  audit(req, 'task_delete', 'task', t.id, `Deleted task ${t.title}`);
  res.json({ ok: true });
}));

export { withCalc };
export default router;
