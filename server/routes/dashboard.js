// Executive dashboard — role-scoped metrics computed from live records.
import express from 'express';
import { all, get } from '../db.js';
import { requireAuth } from '../auth.js';
import { can } from '../../shared/permissions.js';
import { asyncH } from '../util.js';
import { overallCompletion, isBehindSchedule, closingBalance, isLowStock, round2, completionPct } from '../../shared/calcs.js';

const router = express.Router();
router.use(requireAuth);

router.get('/dashboard', asyncH(async (req, res) => {
  const u = req.user;
  const today = new Date().toISOString().slice(0, 10);
  const isWorker = u.role === 'worker';

  const projects = u.role === 'super_admin'
    ? all('SELECT * FROM projects')
    : all('SELECT * FROM projects WHERE company_id = ?', u.company_id);
  const pids = new Set(projects.map((p) => p.id));
  const pidList = [...pids];
  const inPids = pidList.length ? pidList.map(() => '?').join(',') : null;

  const activities = inPids
    ? all(`SELECT a.*, p.name AS project_name, p.company_id FROM work_activities a JOIN projects p ON p.id = a.project_id WHERE a.project_id IN (${inPids})`, ...pidList)
    : [];

  // ----- worker view -----
  if (isWorker) {
    const myTasks = all(
      `SELECT t.*, p.name AS project_name FROM tasks t JOIN projects p ON p.id = t.project_id
       WHERE t.assignee_id = ? AND t.status IN ('todo','in_progress') ORDER BY t.due_date`, u.id
    );
    const myOverdue = myTasks.filter((t) => t.due_date && t.due_date < today).length;
    const assignedIds = u.worker_profile_id
      ? all('SELECT DISTINCT activity_id FROM assignments WHERE worker_id = ? AND assign_date >= date(\'now\',\'-14 day\')', u.worker_profile_id).map((r) => r.activity_id)
      : [];
    const myActs = activities.filter((a) => assignedIds.includes(a.id)).map((a) => ({
      id: a.id, title: a.title, project_name: a.project_name, category: a.category,
      pct: completionPct(a.completed_qty, a.planned_qty),
      remaining: round2(a.planned_qty - a.completed_qty), unit: a.unit, status: a.status,
    }));
    const att = u.worker_profile_id
      ? get('SELECT * FROM attendance WHERE worker_id = ? AND att_date = ?', u.worker_profile_id, today)
      : null;
    const present = inPids
      ? get(`SELECT COUNT(*) c FROM attendance a JOIN worker_profiles w ON w.id = a.worker_id
             WHERE a.att_date = ? AND a.status IN ('present','half_day') AND w.company_id = ?`, today, u.company_id).c
      : 0;
    return res.json({
      role: u.role,
      worker: {
        my_open_tasks: myTasks.length, my_overdue: myOverdue, my_tasks: myTasks.slice(0, 8),
        my_activities: myActs, attendance_today: att ? att.status : 'not_marked',
        hours_today: att?.hours ?? null, overtime_today: att?.overtime_hours ?? 0,
        team_present_today: present,
      },
      alerts: myOverdue > 0 ? [{ type: 'overdue_task', severity: 'high', title: 'Overdue tasks', body: `You have ${myOverdue} overdue task(s).`, link: '/tasks' }] : [],
    });
  }

  // ----- full view -----
  const active = projects.filter((p) => ['planning', 'in_progress', 'on_hold'].includes(p.status));
  const completed = projects.filter((p) => p.status === 'completed');
  const activeActs = activities.filter((a) => a.status !== 'completed');
  const delayedProjects = projects.filter((p) => {
    if (['completed', 'cancelled'].includes(p.status)) return false;
    const acts = activities.filter((a) => a.project_id === p.id);
    if (acts.some((a) => isBehindSchedule(a, today))) return true;
    return p.expected_end_date && p.expected_end_date < today &&
      acts.reduce((s, a) => s + a.completed_qty, 0) < acts.reduce((s, a) => s + a.planned_qty, 0);
  });

  const completion = overallCompletion(activities);
  const workToday = inPids
    ? round2(get(`SELECT COALESCE(SUM(qty),0) s FROM progress_entries WHERE entry_date = ? AND project_id IN (${inPids})`, today, ...pidList).s)
    : 0;
  const entriesToday = inPids
    ? all(`SELECT pe.*, a.title, a.unit, p.name AS project_name FROM progress_entries pe
           JOIN work_activities a ON a.id = pe.activity_id JOIN projects p ON p.id = pe.project_id
           WHERE pe.entry_date = ? AND pe.project_id IN (${inPids}) ORDER BY pe.id DESC`, today, ...pidList)
    : [];
  const presentToday = get(
    `SELECT COUNT(*) c FROM attendance a JOIN worker_profiles w ON w.id = a.worker_id
     WHERE a.att_date = ? AND a.status IN ('present','half_day') ${u.role === 'super_admin' ? '' : 'AND w.company_id = ?'}`,
    today, ...(u.role === 'super_admin' ? [] : [u.company_id])
  ).c;
  const workforceTotal = get(
    `SELECT COUNT(*) c FROM worker_profiles WHERE status = 'active' ${u.role === 'super_admin' ? '' : 'AND company_id = ?'}`,
    ...(u.role === 'super_admin' ? [] : [u.company_id])
  ).c;

  const pendingTasks = inPids
    ? get(`SELECT COUNT(*) c FROM tasks WHERE status IN ('todo','in_progress') AND project_id IN (${inPids})`, ...pidList).c
    : 0;
  const overdueTasks = inPids
    ? get(`SELECT COUNT(*) c FROM tasks WHERE status IN ('todo','in_progress') AND due_date < ? AND project_id IN (${inPids})`, today, ...pidList).c
    : 0;

  // material alerts
  let materialAlerts = [];
  if (can(u.role, 'inventory.view')) {
    const mats = u.role === 'super_admin' ? all('SELECT * FROM materials') : all('SELECT * FROM materials WHERE company_id = ?', u.company_id);
    const mids = mats.map((m) => m.id);
    const movs = mids.length ? all(`SELECT * FROM stock_movements WHERE material_id IN (${mids.map(() => '?').join(',')})`, ...mids) : [];
    materialAlerts = mats.map((m) => {
      const bal = closingBalance(movs.filter((x) => x.material_id === m.id));
      return { id: m.id, name: m.name, unit: m.unit, closing: bal, threshold: m.low_stock_threshold };
    }).filter((m) => isLowStock(m.closing, m.threshold));
  }

  // upcoming deadlines (14 days)
  const horizon = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  const upcoming = [];
  if (inPids) {
    for (const t of all(
      `SELECT t.id, t.title, t.due_date, t.priority, p.name AS project_name FROM tasks t JOIN projects p ON p.id = t.project_id
       WHERE t.status IN ('todo','in_progress') AND t.due_date BETWEEN ? AND ? AND t.project_id IN (${inPids})
       ORDER BY t.due_date LIMIT 8`, today, horizon, ...pidList
    )) upcoming.push({ kind: 'task', id: t.id, title: t.title, date: t.due_date, project: t.project_name, severity: t.priority === 'urgent' ? 'high' : 'medium' });
    for (const a of all(
      `SELECT a.id, a.title, a.planned_end, p.name AS project_name FROM work_activities a JOIN projects p ON p.id = a.project_id
       WHERE a.status NOT IN ('completed') AND a.planned_end BETWEEN ? AND ? AND a.project_id IN (${inPids})
       ORDER BY a.planned_end LIMIT 8`, today, horizon, ...pidList
    )) upcoming.push({ kind: 'activity', id: a.id, title: a.title, date: a.planned_end, project: a.project_name, severity: 'medium' });
    for (const p of projects.filter((x) => x.expected_end_date && x.expected_end_date >= today && x.expected_end_date <= horizon && x.status !== 'completed')) {
      upcoming.push({ kind: 'project', id: p.id, title: `${p.name} — expected completion`, date: p.expected_end_date, project: p.name, severity: 'high' });
    }
  }
  upcoming.sort((a, b) => a.date.localeCompare(b.date));

  // recent site activity (audit trail)
  let recent = [];
  if (can(u.role, 'audit.view') || u.role === 'super_admin') {
    recent = all('SELECT id, user_name, action, summary, created_at FROM audit_log ORDER BY id DESC LIMIT 12');
  } else {
    const actions = ['progress_entry', 'attendance_mark', 'photo_upload', 'task_update', 'defect_update', 'safety_report', 'incident_report', 'login'];
    recent = all(
      `SELECT id, user_name, action, summary, created_at FROM audit_log
       WHERE action IN (${actions.map(() => '?').join(',')}) ${u.role === 'super_admin' ? '' : 'AND (company_id = ? OR company_id IS NULL)'}
       ORDER BY id DESC LIMIT 12`,
      ...actions, ...(u.role === 'super_admin' ? [] : [u.company_id])
    );
  }

  // management alerts
  const alerts = [];
  if (delayedProjects.length) alerts.push({ type: 'delay', severity: 'high', title: 'Projects behind schedule', body: delayedProjects.map((p) => p.name).join(', '), link: '/projects' });
  if (overdueTasks > 0) alerts.push({ type: 'overdue_task', severity: overdueTasks > 5 ? 'high' : 'medium', title: 'Overdue tasks', body: `${overdueTasks} task(s) past due date.`, link: '/tasks' });
  if (materialAlerts.length) alerts.push({ type: 'low_stock', severity: 'medium', title: 'Low stock materials', body: materialAlerts.map((m) => m.name).join(', '), link: '/inventory' });
  if (can(u.role, 'quality.view') && inPids) {
    const hiDef = get(`SELECT COUNT(*) c FROM defects WHERE status != 'closed' AND severity IN ('high','critical') AND project_id IN (${inPids})`, ...pidList).c;
    if (hiDef) alerts.push({ type: 'defect', severity: 'high', title: 'Open high-severity defects', body: `${hiDef} defect(s) require rectification.`, link: '/quality' });
    const hiSafe = get(`SELECT COUNT(*) c FROM safety_observations WHERE status = 'open' AND risk_level = 'high' AND project_id IN (${inPids})`, ...pidList).c;
    if (hiSafe) alerts.push({ type: 'safety', severity: 'high', title: 'Open high-risk observations', body: `${hiSafe} safety observation(s) unresolved.`, link: '/quality' });
  }
  if (can(u.role, 'quotations.approve') && u.company_id) {
    const pendingQ = get(`SELECT COUNT(*) c FROM quotations WHERE status = 'sent' AND company_id = ?`, u.company_id).c;
    if (pendingQ) alerts.push({ type: 'quotation', severity: 'medium', title: 'Quotations to approve', body: `${pendingQ} quotation(s) awaiting decision.`, link: '/financials' });
  }

  // financials (if permitted)
  let finance = null;
  if (can(u.role, 'costs.view') && inPids) {
    const budget = get(`SELECT COALESCE(SUM(amount),0) s FROM budgets WHERE project_id IN (${inPids})`, ...pidList).s;
    const actual = get(`SELECT COALESCE(SUM(amount),0) s FROM costs WHERE project_id IN (${inPids})`, ...pidList).s;
    const contract = projects.reduce((s, p) => s + (Number(p.contract_value) || 0), 0);
    finance = { budget: round2(budget), actual: round2(actual), contract_value: round2(contract),
      pct_used: budget > 0 ? round2((actual / budget) * 100) : 0 };
  }

  // 14-day progress trend
  const trendFrom = new Date(Date.now() - 13 * 864e5).toISOString().slice(0, 10);
  const trendRows = inPids
    ? all(`SELECT entry_date, ROUND(SUM(qty),2) qty FROM progress_entries
           WHERE entry_date >= ? AND project_id IN (${inPids}) GROUP BY entry_date ORDER BY entry_date`, trendFrom, ...pidList)
    : [];
  const trendMap = Object.fromEntries(trendRows.map((r) => [r.entry_date, r.qty]));
  const trend = [];
  for (let i = 13; i >= 0; i--) {
    const day = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10);
    trend.push({ date: day, qty: trendMap[day] || 0 });
  }

  // completion by category (active work)
  const byCat = {};
  for (const a of activities) {
    byCat[a.category] ||= { category: a.category, planned: 0, completed: 0 };
    byCat[a.category].planned += Number(a.planned_qty) || 0;
    byCat[a.category].completed += Number(a.completed_qty) || 0;
  }
  const categories = Object.values(byCat)
    .map((c) => ({ ...c, planned: round2(c.planned), completed: round2(c.completed), pct: completionPct(c.completed, c.planned) }))
    .sort((a, b) => b.planned - a.planned);

  const projectCards = projects.map((p) => {
    const acts = activities.filter((a) => a.project_id === p.id);
    return { id: p.id, name: p.name, status: p.status, location: p.location,
      completion: overallCompletion(acts), behind: delayedProjects.some((x) => x.id === p.id),
      expected_end_date: p.expected_end_date };
  });

  res.json({
    role: u.role,
    metrics: {
      active_projects: active.length,
      completed_projects: completed.length,
      delayed_projects: delayedProjects.length,
      overall_completion: completion,
      work_completed_today: workToday,
      workers_present_today: presentToday,
      workforce_total: workforceTotal,
      pending_tasks: pendingTasks,
      overdue_tasks: overdueTasks,
      material_alerts: materialAlerts.length,
      upcoming_deadlines: upcoming.length,
    },
    entries_today: entriesToday,
    material_alert_items: materialAlerts,
    upcoming, alerts, finance, trend, categories, projects: projectCards, recent_activity: recent,
  });
}));

export default router;
