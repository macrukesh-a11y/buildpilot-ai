// Workforce: worker profiles, attendance (with overtime), assignments, productivity.
import express from 'express';
import { all, get, run } from '../db.js';
import { requireAuth, requirePerm, audit, badRequest } from '../auth.js';
import { asyncH, need, num, isoDateOr } from '../util.js';
import { round2, productivityFromEntries } from '../../shared/calcs.js';

const router = express.Router();
router.use(requireAuth);

const ATT_STATUS = ['present', 'absent', 'leave', 'half_day'];
const SKILLS = ['helper', 'skilled', 'foreman', 'specialist'];

function companyWorkers(user) {
  if (user.role === 'super_admin') return all('SELECT * FROM worker_profiles ORDER BY name');
  return all('SELECT * FROM worker_profiles WHERE company_id = ? ORDER BY name', user.company_id);
}

// ---------- WORKERS ----------
router.get('/workforce/workers', asyncH(async (req, res) => {
  if (req.user.role === 'worker') {
    const own = get('SELECT * FROM worker_profiles WHERE id = ?', req.user.worker_profile_id || -1);
    return res.json({ workers: own ? [own] : [], restricted: true });
  }
  const workers = companyWorkers(req.user).map((w) => {
    const att = get('SELECT status FROM attendance WHERE worker_id = ? AND att_date = date(\'now\')', w.id);
    return { ...w, today_status: att?.status || null };
  });
  res.json({ workers });
}));

router.post('/workforce/workers', requirePerm('workforce.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['name'])) return;
  const companyId = req.user.role === 'super_admin' ? (b.company_id ?? req.user.company_id) : req.user.company_id;
  if (!companyId) return badRequest(res, 'A company is required.');
  const rate = num(res, b.daily_rate ?? 0, 'Daily rate', { min: 0 }) ?? 0;
  const skill = SKILLS.includes(b.skill_level) ? b.skill_level : 'skilled';
  const id = run(
    'INSERT INTO worker_profiles (company_id, user_id, name, phone, trade, skill_level, daily_rate, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    companyId, b.user_id ? Number(b.user_id) : null, b.name.trim(), b.phone || '', b.trade || '', skill, rate, 'active'
  ).lastInsertRowid;
  audit(req, 'worker_create', 'worker', id, `Added worker ${b.name}`);
  res.status(201).json({ id });
}));

router.put('/workforce/workers/:id', requirePerm('workforce.manage'), asyncH(async (req, res) => {
  const w = get('SELECT * FROM worker_profiles WHERE id = ?', Number(req.params.id));
  if (!w) return res.status(404).json({ error: 'Worker not found.' });
  if (req.user.role !== 'super_admin' && w.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const b = req.body || {};
  const rate = b.daily_rate !== undefined ? num(res, b.daily_rate, 'Daily rate', { min: 0 }) : undefined;
  if (rate === null) return;
  if (b.skill_level && !SKILLS.includes(b.skill_level)) return badRequest(res, 'Invalid skill level.');
  if (b.status && !['active', 'inactive'].includes(b.status)) return badRequest(res, 'Invalid status.');
  run(
    `UPDATE worker_profiles SET name = COALESCE(?, name), phone = COALESCE(?, phone), trade = COALESCE(?, trade),
      skill_level = COALESCE(?, skill_level), daily_rate = COALESCE(?, daily_rate), status = COALESCE(?, status),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    b.name ?? null, b.phone ?? null, b.trade ?? null, b.skill_level ?? null, rate ?? null, b.status ?? null, w.id
  );
  audit(req, 'worker_update', 'worker', w.id, `Updated worker ${w.name}`);
  res.json({ ok: true });
}));

router.delete('/workforce/workers/:id', requirePerm('workforce.manage'), asyncH(async (req, res) => {
  const w = get('SELECT * FROM worker_profiles WHERE id = ?', Number(req.params.id));
  if (!w) return res.status(404).json({ error: 'Worker not found.' });
  if (req.user.role !== 'super_admin' && w.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  run('DELETE FROM worker_profiles WHERE id = ?', w.id);
  audit(req, 'worker_delete', 'worker', w.id, `Deleted worker ${w.name}`);
  res.json({ ok: true });
}));

// ---------- ATTENDANCE ----------
router.get('/workforce/attendance', asyncH(async (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  const from = req.query.from;
  const to = req.query.to;
  if (from && to && (from > to)) return badRequest(res, 'From date must be before to date.');
  let sql = `SELECT a.*, w.name AS worker_name, w.trade, w.daily_rate, p.name AS project_name
    FROM attendance a JOIN worker_profiles w ON w.id = a.worker_id
    LEFT JOIN projects p ON p.id = a.project_id WHERE 1=1`;
  const params = [];
  if (req.user.role !== 'super_admin') { sql += ' AND w.company_id = ?'; params.push(req.user.company_id); }
  if (req.user.role === 'worker') { sql += ' AND w.id = ?'; params.push(req.user.worker_profile_id || -1); }
  if (from && to) { sql += ' AND a.att_date BETWEEN ? AND ?'; params.push(from, to); }
  else { sql += ' AND a.att_date = ?'; params.push(date); }
  sql += ' ORDER BY w.name';
  res.json({ attendance: all(sql, ...params), date: from && to ? null : date });
}));

router.post('/workforce/attendance', requirePerm('attendance.mark'), asyncH(async (req, res) => {
  const b = req.body || {};
  const date = isoDateOr(res, b.date || new Date().toISOString().slice(0, 10), 'Date', { required: true });
  if (date === null) return;
  const today = new Date().toISOString().slice(0, 10);
  if (date > today) return badRequest(res, 'Attendance cannot be marked for a future date.');
  const entries = b.entries;
  if (!Array.isArray(entries) || !entries.length) return badRequest(res, 'entries[] is required.');
  let marked = 0;
  for (const e of entries) {
    const w = get('SELECT * FROM worker_profiles WHERE id = ?', Number(e.worker_id));
    if (!w) return res.status(404).json({ error: `Worker ${e.worker_id} not found.` });
    if (req.user.role !== 'super_admin' && w.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
    if (!ATT_STATUS.includes(e.status)) return badRequest(res, `Invalid attendance status "${e.status}".`);
    const hours = num(res, e.hours ?? (e.status === 'present' ? 8 : e.status === 'half_day' ? 4 : 0), 'Hours', { min: 0, max: 24 });
    const ot = num(res, e.overtime_hours ?? 0, 'Overtime hours', { min: 0, max: 16 });
    if (hours === null || ot === null) return;
    run(
      `INSERT INTO attendance (worker_id, project_id, att_date, status, hours, overtime_hours, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(worker_id, att_date) DO UPDATE SET status = excluded.status, hours = excluded.hours,
         overtime_hours = excluded.overtime_hours, project_id = COALESCE(excluded.project_id, attendance.project_id)`,
      w.id, b.project_id ? Number(b.project_id) : null, date, e.status, hours, ot, req.user.id
    );
    marked++;
  }
  audit(req, 'attendance_mark', 'attendance', null, `Marked attendance for ${marked} worker(s) on ${date}`);
  res.json({ ok: true, marked });
}));

// ---------- ASSIGNMENTS ----------
router.get('/workforce/assignments', asyncH(async (req, res) => {
  let sql = `SELECT ass.*, w.name AS worker_name, w.trade, a.title AS activity_title, a.category, p.name AS project_name
    FROM assignments ass
    JOIN worker_profiles w ON w.id = ass.worker_id
    JOIN work_activities a ON a.id = ass.activity_id
    JOIN projects p ON p.id = ass.project_id WHERE 1=1`;
  const params = [];
  if (req.user.role !== 'super_admin') { sql += ' AND p.company_id = ?'; params.push(req.user.company_id); }
  if (req.user.role === 'worker') { sql += ' AND w.id = ?'; params.push(req.user.worker_profile_id || -1); }
  if (req.query.date) { sql += ' AND ass.assign_date = ?'; params.push(req.query.date); }
  if (req.query.from) { sql += ' AND ass.assign_date >= ?'; params.push(req.query.from); }
  if (req.query.to) { sql += ' AND ass.assign_date <= ?'; params.push(req.query.to); }
  if (req.query.activity_id) { sql += ' AND ass.activity_id = ?'; params.push(Number(req.query.activity_id)); }
  sql += ' ORDER BY ass.assign_date DESC, w.name';
  res.json({ assignments: all(sql, ...params) });
}));

router.post('/workforce/assignments', requirePerm('workforce.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['worker_id', 'activity_id', 'assign_date'])) return;
  const date = isoDateOr(res, b.assign_date, 'Assign date', { required: true });
  if (date === null) return;
  const w = get('SELECT * FROM worker_profiles WHERE id = ?', Number(b.worker_id));
  if (!w) return res.status(404).json({ error: 'Worker not found.' });
  const a = get('SELECT * FROM work_activities WHERE id = ?', Number(b.activity_id));
  if (!a) return res.status(404).json({ error: 'Activity not found.' });
  if (req.user.role !== 'super_admin') {
    const p = get('SELECT * FROM projects WHERE id = ?', a.project_id);
    if (p.company_id !== req.user.company_id || w.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  }
  const hours = num(res, b.hours ?? 8, 'Hours', { min: 0.5, max: 24 });
  if (hours === null) return;
  const existing = get('SELECT id FROM assignments WHERE worker_id = ? AND activity_id = ? AND assign_date = ?', w.id, a.id, date);
  if (existing) return res.status(409).json({ error: 'This worker is already assigned to this activity on that date.' });
  const id = run(
    'INSERT INTO assignments (worker_id, activity_id, project_id, assign_date, hours, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    w.id, a.id, a.project_id, date, hours, b.notes || '', req.user.id
  ).lastInsertRowid;
  audit(req, 'assignment_create', 'assignment', id, `Assigned ${w.name} to ${a.title} on ${date}`);
  res.status(201).json({ id });
}));

router.delete('/workforce/assignments/:id', requirePerm('workforce.manage'), asyncH(async (req, res) => {
  const ass = get('SELECT * FROM assignments WHERE id = ?', Number(req.params.id));
  if (!ass) return res.status(404).json({ error: 'Assignment not found.' });
  run('DELETE FROM assignments WHERE id = ?', ass.id);
  audit(req, 'assignment_delete', 'assignment', ass.id, 'Removed worker assignment');
  res.json({ ok: true });
}));

// ---------- PRODUCTIVITY & LABOUR SUMMARY ----------
router.get('/workforce/productivity', asyncH(async (req, res) => {
  const since = req.query.since || new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  let actSql = `SELECT a.id, a.title, a.category, a.unit, a.planned_qty, a.completed_qty, a.project_id, p.company_id
    FROM work_activities a JOIN projects p ON p.id = a.project_id WHERE a.completed_qty > 0`;
  const actParams = [];
  if (req.user.role !== 'super_admin') { actSql += ' AND p.company_id = ?'; actParams.push(req.user.company_id); }
  const acts = all(actSql, ...actParams);
  const actIds = acts.map((a) => a.id);
  const entries = actIds.length
    ? all(`SELECT * FROM progress_entries WHERE entry_date >= ? AND activity_id IN (${actIds.map(() => '?').join(',')})`, since, ...actIds)
    : [];
  const perActivity = acts.map((a) => {
    const es = entries.filter((e) => e.activity_id === a.id);
    const prod = productivityFromEntries(es);
    return { id: a.id, title: a.title, category: a.category, unit: a.unit,
      qty: round2(es.reduce((s, e) => s + e.qty, 0)),
      worker_days: round2(es.reduce((s, e) => s + e.worker_count * (e.hours / 8), 0)),
      productivity: prod };
  }).filter((x) => x.qty > 0);

  // per-trade productivity (assignments × activity entries on same date)
  const trades = {};
  if (req.user.role !== 'worker') {
    let asgSql = `SELECT ass.*, w.trade, w.name FROM assignments ass JOIN worker_profiles w ON w.id = ass.worker_id
      JOIN projects p ON p.id = ass.project_id WHERE ass.assign_date >= ?`;
    const asgParams = [since];
    if (req.user.role !== 'super_admin') { asgSql += ' AND p.company_id = ?'; asgParams.push(req.user.company_id); }
    const asgs = all(asgSql, ...asgParams);
    const dateQty = {};
    for (const e of entries) dateQty[`${e.activity_id}|${e.entry_date}`] = (dateQty[`${e.activity_id}|${e.entry_date}`] || 0) + e.qty;
    for (const s of asgs) {
      const q = dateQty[`${s.activity_id}|${s.assign_date}`] || 0;
      trades[s.trade] ||= { trade: s.trade, worker_days: 0, attributed_qty: 0 };
      trades[s.trade].worker_days += s.hours / 8;
      // attribute that day's qty evenly among crew on that activity/day — approximate share
      const crewCount = asgs.filter((x) => x.activity_id === s.activity_id && x.assign_date === s.assign_date).length || 1;
      trades[s.trade].attributed_qty += q / crewCount;
    }
    for (const t of Object.values(trades)) {
      t.worker_days = round2(t.worker_days);
      t.attributed_qty = round2(t.attributed_qty);
      t.productivity = t.worker_days > 0 ? round2(t.attributed_qty / t.worker_days) : null;
    }
  }

  // labour summary from attendance × rates (computed from recorded data)
  const from = req.query.from || new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const to = req.query.to || new Date().toISOString().slice(0, 10);
  let labSql = `SELECT a.*, w.daily_rate, w.name FROM attendance a JOIN worker_profiles w ON w.id = a.worker_id
    WHERE a.att_date BETWEEN ? AND ?`;
  const labParams = [from, to];
  if (req.user.role !== 'super_admin') { labSql += ' AND w.company_id = ?'; labParams.push(req.user.company_id); }
  if (req.user.role === 'worker') { labSql += ' AND w.id = ?'; labParams.push(req.user.worker_profile_id || -1); }
  const att = all(labSql, ...labParams);
  let regularCost = 0, otCost = 0, presentDays = 0, totalHours = 0, totalOt = 0;
  for (const r of att) {
    const dayRate = Number(r.daily_rate) || 0;
    const hourly = dayRate / 8;
    regularCost += hourly * (Number(r.hours) || 0);
    otCost += hourly * 1.5 * (Number(r.overtime_hours) || 0);
    if (r.status === 'present' || r.status === 'half_day') presentDays++;
    totalHours += Number(r.hours) || 0;
    totalOt += Number(r.overtime_hours) || 0;
  }
  res.json({
    since, per_activity: perActivity, by_trade: Object.values(trades),
    labour: { from, to, present_days: presentDays, hours: round2(totalHours), overtime_hours: round2(totalOt),
      regular_cost: round2(regularCost), overtime_cost: round2(otCost), total_cost: round2(regularCost + otCost),
      basis: 'Computed from recorded attendance hours × worker daily rates (OT at 1.5×).' },
  });
}));

export default router;
