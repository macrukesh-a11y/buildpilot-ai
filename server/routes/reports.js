// Reports: daily / weekly / monthly / project-status builders + CSV exports.
// PDF and Excel files are generated in the browser from this JSON (jspdf/xlsx).
import express from 'express';
import { all, get } from '../db.js';
import { requireAuth, requirePerm, badRequest } from '../auth.js';
import { can } from '../../shared/permissions.js';
import { asyncH, toCSV, sendDownload } from '../util.js';
import { overallCompletion, completionPct, remainingQty, round2, closingBalance, isLowStock, isBehindSchedule, budgetSummary } from '../../shared/calcs.js';

const router = express.Router();
router.use(requireAuth);

export function scopeProjects(user, projectId = null) {
  let sql = 'SELECT * FROM projects WHERE 1=1';
  const params = [];
  if (user.role !== 'super_admin') { sql += ' AND company_id = ?'; params.push(user.company_id); }
  if (projectId) { sql += ' AND id = ?'; params.push(Number(projectId)); }
  return all(sql, ...params);
}

function attSummary(companyId, from, to, role, userId, workerId) {
  let sql = `SELECT a.status, a.hours, a.overtime_hours, w.name, w.id AS worker_id FROM attendance a
    JOIN worker_profiles w ON w.id = a.worker_id WHERE a.att_date BETWEEN ? AND ?`;
  const params = [from, to];
  if (role !== 'super_admin') { sql += ' AND w.company_id = ?'; params.push(companyId); }
  if (role === 'worker') { sql += ' AND w.id = ?'; params.push(workerId || -1); }
  void userId;
  const rows = all(sql, ...params);
  const summary = { present: 0, absent: 0, leave: 0, half_day: 0, hours: 0, overtime: 0 };
  for (const r of rows) {
    summary[r.status] = (summary[r.status] || 0) + 1;
    summary.hours += Number(r.hours) || 0;
    summary.overtime += Number(r.overtime_hours) || 0;
  }
  summary.hours = round2(summary.hours);
  summary.overtime = round2(summary.overtime);
  return { summary, rows };
}

// ---------- DAILY ----------
export function buildDaily(user, date, projectId = null) {
  const projects = scopeProjects(user, projectId);
  const pids = projects.map((p) => p.id);
  const out = {
    type: 'daily', date, generated_at: new Date().toISOString(),
    projects: [], totals: { qty: 0, entries: 0, present: 0, tasks_done: 0 },
    note: 'Generated from authorised BuildPilot records. All figures are actual recorded values unless labelled otherwise.',
  };
  if (!pids.length) return out;
  const inP = pids.map(() => '?').join(',');

  const entries = all(
    `SELECT pe.*, a.title, a.unit, a.category, p.name AS project_name FROM progress_entries pe
     JOIN work_activities a ON a.id = pe.activity_id JOIN projects p ON p.id = pe.project_id
     WHERE pe.entry_date = ? AND pe.project_id IN (${inP}) ORDER BY p.name, a.title`, date, ...pids
  );
  const att = attSummary(user.company_id, date, date, user.role, user.id, user.worker_profile_id);
  const tasksDue = all(
    `SELECT t.*, p.name AS project_name, u.name AS assignee FROM tasks t JOIN projects p ON p.id = t.project_id
     LEFT JOIN users u ON u.id = t.assignee_id
     WHERE t.project_id IN (${inP}) AND t.due_date = ? AND t.status IN ('todo','in_progress')`, ...pids, date
  );
  const tasksDone = get(
    `SELECT COUNT(*) c FROM tasks WHERE project_id IN (${inP}) AND status = 'done' AND date(updated_at) = ?`, ...pids, date
  ).c;
  const movements = all(
    `SELECT s.*, m.name AS material_name, m.unit FROM stock_movements s JOIN materials m ON m.id = s.material_id
     JOIN projects p ON p.id = s.project_id WHERE s.movement_date = ? AND s.project_id IN (${inP})`, date, ...pids
  );
  const safety = all(
    `SELECT * FROM safety_observations WHERE obs_date = ? AND project_id IN (${inP})`, date, ...pids
  );
  const incidents = all(
    `SELECT * FROM incidents WHERE incident_date = ? AND project_id IN (${inP})`, date, ...pids
  );

  for (const p of projects) {
    const pe = entries.filter((e) => e.project_id === p.id);
    const acts = all('SELECT * FROM work_activities WHERE project_id = ?', p.id);
    out.projects.push({
      id: p.id, name: p.name, status: p.status,
      completion: overallCompletion(acts),
      behind: acts.filter((a) => isBehindSchedule(a, date)),
      progress_today: pe.map((e) => ({ activity: e.title, category: e.category, qty: e.qty, unit: e.unit, workers: e.worker_count, hours: e.hours, notes: e.notes, entered_by: e.entered_by })),
      qty_today: round2(pe.reduce((s, e) => s + e.qty, 0)),
      tasks_due: tasksDue.filter((t) => t.project_id === p.id),
      stock_movements: movements.filter((m) => m.project_id === p.id),
      safety_today: safety.filter((s) => s.project_id === p.id),
      incidents_today: incidents.filter((i) => i.project_id === p.id),
    });
    out.totals.qty += round2(pe.reduce((s, e) => s + e.qty, 0));
    out.totals.entries += pe.length;
  }
  out.totals.qty = round2(out.totals.qty);
  out.totals.present = att.summary.present + att.summary.half_day;
  out.totals.tasks_done = tasksDone;
  out.attendance = att.summary;
  if (user.role === 'worker') out.totals = { ...out.totals, scope: 'personal' };
  return out;
}

// ---------- WEEKLY ----------
export function buildWeekly(user, endDate, projectId = null) {
  const projects = scopeProjects(user, projectId);
  const pids = projects.map((p) => p.id);
  const end = new Date(endDate + 'T00:00:00');
  const startD = new Date(end.getTime() - 6 * 864e5);
  const iso = (dt) => dt.toISOString().slice(0, 10);
  // fix timezone-safe start
  const start = new Date(end.getTime() - 6 * 864e5);
  const from = iso(start), to = iso(end);
  const out = { type: 'weekly', from, to, generated_at: new Date().toISOString(), projects: [], totals: { qty: 0, worker_days: 0, costs: 0, tasks_completed: 0 }, note: 'Generated from authorised BuildPilot records.' };
  if (!pids.length) { void startD; return out; }
  const inP = pids.map(() => '?').join(',');

  const entries = all(
    `SELECT pe.*, a.title, a.category, a.unit, p.name AS project_name FROM progress_entries pe
     JOIN work_activities a ON a.id = pe.activity_id JOIN projects p ON p.id = pe.project_id
     WHERE pe.entry_date BETWEEN ? AND ? AND pe.project_id IN (${inP})`, from, to, ...pids
  );
  const att = attSummary(user.company_id, from, to, user.role, user.id, user.worker_profile_id);
  const costs = can(user.role, 'costs.view')
    ? all(`SELECT cost_type, ROUND(SUM(amount),2) amount FROM costs WHERE cost_date BETWEEN ? AND ? AND project_id IN (${inP}) GROUP BY cost_type`, from, to, ...pids)
    : [];
  const tasksDone = all(
    `SELECT t.title, p.name AS project_name, t.updated_at FROM tasks t JOIN projects p ON p.id = t.project_id
     WHERE t.project_id IN (${inP}) AND t.status = 'done' AND date(t.updated_at) BETWEEN ? AND ?`, ...pids, from, to
  );
  const byDay = {};
  for (let i = 0; i < 7; i++) {
    const day = iso(new Date(start.getTime() + i * 864e5));
    byDay[day] = 0;
  }
  for (const e of entries) byDay[e.entry_date] = round2((byDay[e.entry_date] || 0) + e.qty);

  for (const p of projects) {
    const pe = entries.filter((e) => e.project_id === p.id);
    const byCategory = {};
    for (const e of pe) {
      byCategory[e.category] ||= { category: e.category, qty: 0, entries: 0 };
      byCategory[e.category].qty = round2(byCategory[e.category].qty + e.qty);
      byCategory[e.category].entries++;
    }
    const acts = all('SELECT * FROM work_activities WHERE project_id = ?', p.id);
    out.projects.push({
      id: p.id, name: p.name, completion: overallCompletion(acts),
      qty_week: round2(pe.reduce((s, e) => s + e.qty, 0)), entries_week: pe.length,
      by_category: Object.values(byCategory),
      behind: acts.filter((a) => isBehindSchedule(a, to)),
    });
    out.totals.qty = round2(out.totals.qty + pe.reduce((s, e) => s + e.qty, 0));
  }
  out.totals.worker_days = round2(att.rows.reduce((s, r) => s + (r.status === 'present' || r.status === 'half_day' ? (Number(r.hours) || 0) / 8 : 0), 0));
  out.totals.costs = round2(costs.reduce((s, c) => s + c.amount, 0));
  out.totals.tasks_completed = tasksDone.length;
  out.attendance = att.summary;
  out.costs_by_type = costs;
  out.tasks_completed_list = tasksDone;
  out.daily_series = Object.entries(byDay).map(([date, qty]) => ({ date, qty }));
  return out;
}

// ---------- MONTHLY ----------
export function buildMonthly(user, month, projectId = null) {
  const projects = scopeProjects(user, projectId);
  const pids = projects.map((p) => p.id);
  const from = `${month}-01`;
  const lastDay = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  const to = `${month}-${String(lastDay).padStart(2, '0')}`;
  const out = { type: 'monthly', month, from, to, generated_at: new Date().toISOString(), projects: [], note: 'Generated from authorised BuildPilot records.' };
  if (!pids.length) return out;
  const inP = pids.map(() => '?').join(',');
  const entries = all(
    `SELECT pe.*, a.category, p.name AS project_name FROM progress_entries pe
     JOIN projects p ON p.id = pe.project_id WHERE pe.entry_date BETWEEN ? AND ? AND pe.project_id IN (${inP})`, from, to, ...pids
  );
  const att = attSummary(user.company_id, from, to, user.role, user.id, user.worker_profile_id);
  const costs = can(user.role, 'costs.view')
    ? all(`SELECT cost_type, ROUND(SUM(amount),2) amount FROM costs WHERE cost_date BETWEEN ? AND ? AND project_id IN (${inP}) GROUP BY cost_type`, from, to, ...pids)
    : [];
  for (const p of projects) {
    const pe = entries.filter((e) => e.project_id === p.id);
    const acts = all('SELECT * FROM work_activities WHERE project_id = ?', p.id);
    const budget = all('SELECT cost_type, amount FROM budgets WHERE project_id = ?', p.id);
    const actual = all('SELECT cost_type, ROUND(SUM(amount),2) s FROM costs WHERE project_id = ? AND cost_date BETWEEN ? AND ? GROUP BY cost_type', p.id, from, to);
    out.projects.push({
      id: p.id, name: p.name, completion: overallCompletion(acts),
      qty_month: round2(pe.reduce((s, e) => s + e.qty, 0)),
      costs_month: round2(actual.reduce((s, c) => s + c.s, 0)),
      budget_lines: budget.length ? budget : null,
      behind: acts.filter((a) => isBehindSchedule(a, to)),
    });
  }
  out.totals = {
    qty: round2(entries.reduce((s, e) => s + e.qty, 0)),
    costs: round2(costs.reduce((s, c) => s + c.amount, 0)),
    present_days: att.summary.present + att.summary.half_day,
    hours: att.summary.hours, overtime: att.summary.overtime,
  };
  out.costs_by_type = costs;
  return out;
}

// ---------- PROJECT STATUS ----------
export function buildProjectStatus(user, projectId) {
  const projects = scopeProjects(user, projectId);
  if (!projects.length) return null;
  const p = projects[0];
  const today = new Date().toISOString().slice(0, 10);
  const acts = all('SELECT * FROM work_activities WHERE project_id = ? ORDER BY category, title', p.id);
  const byCat = {};
  for (const a of acts) {
    byCat[a.category] ||= { category: a.category, planned: 0, completed: 0, activities: 0 };
    byCat[a.category].planned += Number(a.planned_qty) || 0;
    byCat[a.category].completed += Number(a.completed_qty) || 0;
    byCat[a.category].activities++;
  }
  const categories = Object.values(byCat).map((c) => ({ ...c, planned: round2(c.planned), completed: round2(c.completed), pct: completionPct(c.completed, c.planned), remaining: remainingQty(c.planned, c.completed) }));
  const behind = acts.filter((a) => isBehindSchedule(a, today));
  const budgets = all('SELECT cost_type, amount FROM budgets WHERE project_id = ?', p.id);
  const actuals = Object.fromEntries(all('SELECT cost_type, ROUND(SUM(amount),2) s FROM costs WHERE project_id = ? GROUP BY cost_type', p.id).map((r) => [r.cost_type, r.s]));
  const finance = can(user.role, 'costs.view') ? {
    by_type: budgets.map((b) => ({ cost_type: b.cost_type, ...budgetSummary(b.amount, actuals[b.cost_type] || 0) })),
    contract_value: p.contract_value,
    payments: (() => {
      const pays = all('SELECT direction, ROUND(SUM(amount),2) s FROM payments WHERE project_id = ? GROUP BY direction', p.id);
      const received = pays.find((x) => x.direction === 'in')?.s || 0;
      const paidOut = pays.find((x) => x.direction === 'out')?.s || 0;
      const totalCost = round2(Object.values(actuals).reduce((s, x) => s + x, 0));
      return { received: round2(received), paid_out: round2(paidOut), outstanding: round2((Number(p.contract_value) || 0) - received),
        recorded_costs: totalCost, profitability: round2((Number(p.contract_value) || 0) - totalCost) };
    })(),
  } : null;
  const tasks = all(
    `SELECT status, COUNT(*) c FROM tasks WHERE project_id = ? GROUP BY status`, p.id
  );
  const defects = all('SELECT status, severity, COUNT(*) c FROM defects WHERE project_id = ? GROUP BY status, severity', p.id);
  const recentProgress = all(
    `SELECT pe.entry_date, pe.qty, pe.worker_count, a.title FROM progress_entries pe
     JOIN work_activities a ON a.id = pe.activity_id WHERE pe.project_id = ? ORDER BY pe.entry_date DESC, pe.id DESC LIMIT 14`, p.id
  );
  return {
    project: p, completion: overallCompletion(acts), categories, behind,
    activities: acts.map((a) => ({ ...a, pct: completionPct(a.completed_qty, a.planned_qty), remaining: remainingQty(a.planned_qty, a.completed_qty), behind: isBehindSchedule(a, today) })),
    finance, tasks_by_status: tasks, defects, recent_progress: recentProgress,
    generated_at: new Date().toISOString(),
    note: 'Generated from authorised BuildPilot records.',
  };
}

// ---------- ROUTES ----------
router.get('/daily', asyncH(async (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return badRequest(res, 'date must be YYYY-MM-DD.');
  res.json(buildDaily(req.user, date, req.query.project_id || null));
}));

router.get('/weekly', asyncH(async (req, res) => {
  const end = req.query.end || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) return badRequest(res, 'end must be YYYY-MM-DD.');
  res.json(buildWeekly(req.user, end, req.query.project_id || null));
}));

router.get('/monthly', asyncH(async (req, res) => {
  const month = req.query.month || new Date().toISOString().slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) return badRequest(res, 'month must be YYYY-MM.');
  res.json(buildMonthly(req.user, month, req.query.project_id || null));
}));

router.get('/project/:id', asyncH(async (req, res) => {
  const pack = buildProjectStatus(req.user, Number(req.params.id));
  if (!pack) return res.status(404).json({ error: 'Project not found or access denied.' });
  res.json(pack);
}));

// CSV exports of raw record sets
router.get('/export', requirePerm('exports.generate'), asyncH(async (req, res) => {
  const type = req.query.type;
  const pid = req.query.project_id ? Number(req.query.project_id) : null;
  const projects = scopeProjects(req.user, pid);
  const pids = projects.map((p) => p.id);
  if (!pids.length) return badRequest(res, 'No projects in scope.');
  const inP = pids.map(() => '?').join(',');
  let rows = [];
  let name = 'export';

  if (type === 'progress') {
    rows = all(
      `SELECT p.name AS project, a.title AS activity, a.category, pe.entry_date, pe.qty, a.unit,
              pe.worker_count, pe.hours, pe.notes, u.name AS entered_by
       FROM progress_entries pe JOIN work_activities a ON a.id = pe.activity_id
       JOIN projects p ON p.id = pe.project_id LEFT JOIN users u ON u.id = pe.created_by
       WHERE pe.project_id IN (${inP}) ORDER BY pe.entry_date DESC`, ...pids
    );
    name = 'progress-entries';
  } else if (type === 'activities') {
    rows = all(
      `SELECT p.name AS project, a.title, a.category, a.status, a.planned_qty, a.completed_qty, a.unit,
              ROUND(CASE WHEN a.planned_qty > 0 THEN a.completed_qty * 100.0 / a.planned_qty ELSE 0 END, 1) AS pct,
              a.planned_start, a.planned_end, a.workers_allocated, a.delay_reason
       FROM work_activities a JOIN projects p ON p.id = a.project_id
       WHERE a.project_id IN (${inP}) ORDER BY p.name, a.title`, ...pids
    );
    name = 'work-activities';
  } else if (type === 'costs') {
    if (!can(req.user.role, 'costs.view')) return res.status(403).json({ error: 'Your role cannot export cost data.' });
    rows = all(
      `SELECT p.name AS project, c.cost_type, c.amount, c.cost_date, c.description, u.name AS recorded_by
       FROM costs c JOIN projects p ON p.id = c.project_id LEFT JOIN users u ON u.id = c.recorded_by
       WHERE c.project_id IN (${inP}) ORDER BY c.cost_date DESC`, ...pids
    );
    name = 'costs';
  } else if (type === 'stock') {
    if (!can(req.user.role, 'inventory.view')) return res.status(403).json({ error: 'Your role cannot export stock data.' });
    rows = all(
      `SELECT m.name AS material, m.unit, s.movement_type, s.qty, s.movement_date, s.reference, s.notes, p.name AS project
       FROM stock_movements s JOIN materials m ON m.id = s.material_id
       LEFT JOIN projects p ON p.id = s.project_id
       WHERE m.company_id = ? ORDER BY s.movement_date DESC`, ...(req.user.role === 'super_admin' ? [projects[0].company_id] : [req.user.company_id])
    );
    name = 'stock-movements';
  } else if (type === 'tasks') {
    rows = all(
      `SELECT p.name AS project, t.title, t.priority, t.status, t.due_date, u.name AS assignee, t.description
       FROM tasks t JOIN projects p ON p.id = t.project_id LEFT JOIN users u ON u.id = t.assignee_id
       WHERE t.project_id IN (${inP}) ORDER BY t.due_date`, ...pids
    );
    name = 'tasks';
  } else if (type === 'attendance') {
    const from = req.query.from || new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    const to = req.query.to || new Date().toISOString().slice(0, 10);
    rows = all(
      `SELECT w.name AS worker, w.trade, a.att_date, a.status, a.hours, a.overtime_hours, p.name AS project
       FROM attendance a JOIN worker_profiles w ON w.id = a.worker_id
       LEFT JOIN projects p ON p.id = a.project_id
       WHERE a.att_date BETWEEN ? AND ? ${req.user.role === 'super_admin' ? '' : 'AND w.company_id = ?'}
       ORDER BY a.att_date DESC, w.name`,
      from, to, ...(req.user.role === 'super_admin' ? [] : [req.user.company_id])
    );
    name = 'attendance';
  } else {
    return badRequest(res, 'Unknown export type. Use: progress, activities, costs, stock, tasks, attendance.');
  }
  sendDownload(res, `${name}-${new Date().toISOString().slice(0, 10)}.csv`, toCSV(rows));
}));

export default router;
