// AI Construction Assistant — deterministic analytics engine.
//
// Answers questions ONLY from authorised project records held in the database.
// It never invents data: every quantitative claim is derived from rows in this
// system, and forward-looking figures are explicitly labelled ESTIMATE or
// ASSUMPTION. (A generative LLM can be layered on later without changing the
// data-access layer — but no paid external AI API is used or claimed here.)
import express from 'express';
import { all, get, run } from '../db.js';
import { requireAuth, requirePerm, badRequest } from '../auth.js';
import { can, ROLE_LABELS } from '../../shared/permissions.js';
import { asyncH } from '../util.js';
import { buildDaily, buildWeekly } from './reports.js';
import {
  overallCompletion, completionPct, remainingQty, round2, closingBalance, isLowStock,
  isBehindSchedule, manpowerEstimate, productivityFromEntries, workingDaysBetween,
  budgetSummary, addDaysISO, isoDate,
} from '../../shared/calcs.js';

const router = express.Router();
router.use(requireAuth);
router.use(requirePerm('ai.use'));

// ---------------- scope helpers ----------------
function scopeProjects(user) {
  return user.role === 'super_admin'
    ? all('SELECT * FROM projects')
    : all('SELECT * FROM projects WHERE company_id = ?', user.company_id);
}

function pickProject(user, message) {
  const projects = scopeProjects(user);
  const lower = message.toLowerCase();
  const mentioned = projects.find((p) => lower.includes(p.name.toLowerCase()) ||
    p.name.toLowerCase().split(/[ –-]+/).filter((w) => w.length > 4).some((w) => lower.includes(w)));
  return { projects: mentioned ? [mentioned] : projects, selected: mentioned || null };
}

function srcAdd(src, key, n) {
  if (n > 0) src[key] = (src[key] || 0) + n;
}
function srcLine(src) {
  const parts = Object.entries(src).map(([k, v]) => `${v} ${k}`);
  return parts.length ? `Sources: ${parts.join(', ')} (all actual records).` : '';
}

function mdTable(headers, rows) {
  if (!rows.length) return '_No records._\n';
  const head = `| ${headers.join(' | ')} |`;
  const sep = `| ${headers.map(() => '---').join(' | ')} |`;
  const body = rows.map((r) => `| ${r.join(' | ')} |`).join('\n');
  return `${head}\n${sep}\n${body}\n`;
}

function fmtRM(n) {
  return `RM ${Number(n || 0).toLocaleString('en-MY', { maximumFractionDigits: 0 })}`;
}

// ---------------- intent detection ----------------
const INTENT_KEYS = [
  ['help', ['help', 'what can you do', 'capabilit', 'commands', 'how do you work']],
  ['whatsapp', ['whatsapp', 'whats app', 'client message', 'client update', 'message to client', 'wa update', 'draft a message']],
  ['daily_report', ['daily report', 'today report', "today's report", 'report for today', 'daily progress report']],
  ['weekly_report', ['weekly report', 'week report', 'this week report', 'last 7 days report', 'week summary']],
  ['attendance', ['attendance', 'present today', 'absent', 'who is on site', 'headcount', 'manpower today', 'checked in']],
  ['manpower', ['manpower', 'how many workers do i need', 'estimate workers', 'crew size', 'workers needed', 'staffing', 'resource plan', 'productivity']],
  ['delays', ['delay', 'behind schedule', 'behind plan', 'running late', 'at risk', 'stalled', 'why late', 'not started on time']],
  ['compare', ['planned vs actual', 'compare', 'variance', 'against plan', 'plan vs', 'planned and actual']],
  ['stock', ['stock', 'inventory', 'low stock', 'material left', 'reorder', 'consumption', 'running out']],
  ['costs', ['cost', 'spend', 'budget', 'expense', 'financial', 'profit', 'outstanding', 'payment', 'burn']],
  ['defects', ['defect', 'quality', 'rectification', 'punch list', 'snag']],
  ['safety', ['safety', 'incident', 'hazard', 'observation', 'ppe']],
  ['tasks', ['task', 'todo', 'to-do', 'overdue', 'due today', 'schedule']],
  ['summary', ['summary', 'summarise', 'summarize', 'overview', 'how is the project', 'performance', 'status', 'progress', 'report']],
];

function detectIntent(msg) {
  const lower = msg.toLowerCase();
  for (const [id, keys] of INTENT_KEYS) {
    if (keys.some((k) => lower.includes(k))) return id;
  }
  return 'search';
}

// ---------------- answer builders ----------------
function guard(req, res, permission, capability) {
  if (!can(req.user.role, permission)) {
    res.forced = { reply: `Your role (**${ROLE_LABELS[req.user.role]}**) does not include access to ${capability}. Ask a company administrator if you need this access.` };
    return false;
  }
  return true;
}

function answerSummary(req, res) {
  const u = req.user;
  const today = new Date().toISOString().slice(0, 10);
  const { projects, selected } = pickProject(u, req.body.message);
  const pids = projects.map((p) => p.id);
  if (!pids.length) return { reply: 'No projects are available to your account yet.' };
  const inP = pids.map(() => '?').join(',');
  const src = {};
  const acts = all(`SELECT a.*, p.name AS project_name FROM work_activities a JOIN projects p ON p.id = a.project_id WHERE a.project_id IN (${inP})`, ...pids);
  srcAdd(src, 'work activities', acts.length);
  const entriesToday = all(`SELECT * FROM progress_entries WHERE entry_date = ? AND project_id IN (${inP})`, today, ...pids);
  srcAdd(src, 'progress entries today', entriesToday.length);
  const tasksOpen = get(`SELECT COUNT(*) c FROM tasks WHERE status IN ('todo','in_progress') AND project_id IN (${inP})`, ...pids).c;
  const tasksOverdue = get(`SELECT COUNT(*) c FROM tasks WHERE status IN ('todo','in_progress') AND due_date < ? AND project_id IN (${inP})`, today, ...pids).c;
  srcAdd(src, 'open tasks', tasksOpen);
  const defectsOpen = get(`SELECT COUNT(*) c FROM defects WHERE status != 'closed' AND project_id IN (${inP})`, ...pids).c;
  const defectsHigh = get(`SELECT COUNT(*) c FROM defects WHERE status != 'closed' AND severity IN ('high','critical') AND project_id IN (${inP})`, ...pids).c;
  srcAdd(src, 'open defects', defectsOpen);
  const present = get(
    `SELECT COUNT(*) c FROM attendance a JOIN worker_profiles w ON w.id = a.worker_id
     WHERE a.att_date = ? AND a.status IN ('present','half_day') ${u.role === 'super_admin' ? '' : 'AND w.company_id = ?'}`,
    today, ...(u.role === 'super_admin' ? [] : [u.company_id])
  ).c;
  const workforce = get(
    `SELECT COUNT(*) c FROM worker_profiles WHERE status = 'active' ${u.role === 'super_admin' ? '' : 'AND company_id = ?'}`,
    ...(u.role === 'super_admin' ? [] : [u.company_id])
  ).c;

  const completion = overallCompletion(acts);
  const behind = acts.filter((a) => isBehindSchedule(a, today));
  const qtyToday = round2(entriesToday.reduce((s, e) => s + e.qty, 0));

  let md = `## Project performance summary — ${today}\n`;
  md += `**Scope:** ${selected ? `**${selected.name}**` : `${projects.length} project(s) in your company`}\n\n`;
  md += `- **Overall completion:** ${completion}% (Σ completed ÷ Σ planned across ${acts.length} activities)\n`;
  md += `- **Work recorded today:** ${qtyToday} m² across ${entriesToday.length} progress entr${entriesToday.length === 1 ? 'y' : 'ies'}\n`;
  md += `- **Workforce present today:** ${present} of ${workforce} active workers\n`;
  md += `- **Open tasks:** ${tasksOpen} (${tasksOverdue} overdue)\n`;
  md += `- **Open defects:** ${defectsOpen}${defectsHigh ? ` — **${defectsHigh} high/critical**` : ''}\n`;
  if (behind.length) {
    md += `\n**⚠ Behind schedule (${behind.length}):**\n`;
    for (const a of behind.slice(0, 5)) {
      md += `- ${a.title} — planned end ${a.planned_end}, ${remainingQty(a.planned_qty, a.completed_qty)} ${a.unit} remaining\n`;
    }
  } else {
    md += `\n✅ No activities are currently behind their planned end date.\n`;
  }
  if (can(u.role, 'inventory.view')) {
    const mats = u.role === 'super_admin' ? all('SELECT * FROM materials') : all('SELECT * FROM materials WHERE company_id = ?', u.company_id);
    const mids = mats.map((m) => m.id);
    const movs = mids.length ? all(`SELECT * FROM stock_movements WHERE material_id IN (${mids.map(() => '?').join(',')})`, ...mids) : [];
    const low = mats.filter((m) => isLowStock(closingBalance(movs.filter((x) => x.material_id === m.id)), m.low_stock_threshold));
    if (low.length) md += `- **Stock alerts:** ${low.length} material(s) below minimum — ${low.map((m) => m.name).join(', ')}\n`;
    srcAdd(src, 'materials', mats.length);
  }
  md += `\nAll figures above are **actual recorded values**. ${srcLine(src)}`;
  return { reply: md };
}

function answerCompare(req, res) {
  const u = req.user;
  const today = new Date().toISOString().slice(0, 10);
  const { projects, selected } = pickProject(u, req.body.message);
  const pids = projects.map((p) => p.id);
  if (!pids.length) return { reply: 'No projects are available to your account yet.' };
  const inP = pids.map(() => '?').join(',');
  const acts = all(
    `SELECT a.*, p.name AS project_name FROM work_activities a JOIN projects p ON p.id = a.project_id
     WHERE a.project_id IN (${inP})`, ...pids
  );
  const src = {};
  srcAdd(src, 'work activities', acts.length);

  const byCat = {};
  for (const a of acts) {
    byCat[a.category] ||= { category: a.category, planned: 0, completed: 0 };
    byCat[a.category].planned += Number(a.planned_qty) || 0;
    byCat[a.category].completed += Number(a.completed_qty) || 0;
  }
  let md = `## Planned vs actual — ${selected ? selected.name : 'all projects'}\n\n`;
  md += mdTable(
    ['Category', 'Planned (m²)', 'Completed (m²)', 'Remaining', 'Actual %'],
    Object.values(byCat).sort((a, b) => b.planned - a.planned)
      .map((c) => [c.category.replace(/_/g, ' '), round2(c.planned), round2(c.completed), remainingQty(c.planned, c.completed), `${completionPct(c.completed, c.planned)}%`])
  );
  md += `**Total:** ${overallCompletion(acts)}% complete.\n\n`;

  // schedule expectation (linear assumption — clearly labelled)
  md += `### Schedule variance (expected-to-date)\n`;
  md += `_Assumption: expected progress is the straight-line schedule from planned start to planned end. This is a calculation, not a recorded fact._\n\n`;
  const rows = [];
  for (const a of acts.filter((x) => x.planned_start && x.planned_end && x.status !== 'completed')) {
    const start = new Date(a.planned_start + 'T00:00:00').getTime();
    const end = new Date(a.planned_end + 'T00:00:00').getTime();
    const now = new Date(today + 'T00:00:00').getTime();
    if (end <= start) continue;
    const elapsed = Math.max(0, Math.min(1, (now - start) / (end - start)));
    const expected = round2(a.planned_qty * elapsed);
    const variance = round2(Number(a.completed_qty) - expected);
    if (Math.abs(variance) < Math.max(5, a.planned_qty * 0.02)) continue;
    rows.push([a.title, expected, round2(a.completed_qty), variance > 0 ? `+${variance}` : variance]);
  }
  md += mdTable(['Activity', 'Expected-to-date (assumption)', 'Actual completed', 'Variance'], rows.length ? rows : [['—', '—', '—', 'All within ±2% of straight-line plan']]);
  md += srcLine(src);
  return { reply: md };
}

function answerDelays(req, res) {
  const u = req.user;
  const today = new Date().toISOString().slice(0, 10);
  const { projects, selected } = pickProject(u, req.body.message);
  const pids = projects.map((p) => p.id);
  if (!pids.length) return { reply: 'No projects are available to your account yet.' };
  const inP = pids.map(() => '?').join(',');
  const acts = all(`SELECT a.*, p.name AS project_name FROM work_activities a JOIN projects p ON p.id = a.project_id WHERE a.project_id IN (${inP})`, ...pids);
  const src = {};
  srcAdd(src, 'work activities', acts.length);
  const behind = acts.filter((a) => isBehindSchedule(a, today));
  const delayedFlag = acts.filter((a) => a.status === 'delayed');

  let md = `## Delay analysis — ${selected ? selected.name : 'all projects'}\n\n`;
  if (!behind.length && !delayedFlag.length) {
    return { reply: `${md}✅ No recorded delays: every activity is either completed or still within its planned dates.\n\n${srcLine(src)}` };
  }
  const seen = new Set();
  for (const a of [...behind, ...delayedFlag]) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    const overdueDays = a.planned_end && a.planned_end < today
      ? Math.round((new Date(today) - new Date(a.planned_end)) / 864e5) : 0;
    md += `### ${a.title}\n`;
    md += `- Project: ${a.project_name} · Status: **${a.status}**\n`;
    md += `- Planned: ${a.planned_start ?? '?'} → ${a.planned_end ?? '?'}${overdueDays > 0 ? ` — **${overdueDays} day(s) past planned end**` : ''}\n`;
    md += `- Progress: ${round2(a.completed_qty)}/${round2(a.planned_qty)} ${a.unit} (${completionPct(a.completed_qty, a.planned_qty)}%), ${remainingQty(a.planned_qty, a.completed_qty)} ${a.unit} remaining\n`;
    if (a.delay_reason) md += `- Recorded delay reason: **${a.delay_reason}**\n`;
    else md += `- _No delay reason has been recorded for this activity — add one via Daily Progress so reports reflect the true cause._\n`;
    md += '\n';
  }
  md += `**What the records show:** ${behind.length} activit${behind.length === 1 ? 'y is' : 'ies are'} past planned end with work remaining. Reasons above are only those actually recorded by your team.\n\n${srcLine(src)}`;
  return { reply: md };
}

function answerManpower(req, res) {
  const u = req.user;
  if (!can(u.role, 'workforce.view')) return { reply: 'Your role does not include workforce data.' };
  const today = new Date().toISOString().slice(0, 10);
  const horizon = addDaysISO(today, 45);
  const { projects, selected } = pickProject(u, req.body.message);
  const pids = projects.map((p) => p.id);
  if (!pids.length) return { reply: 'No projects are available to your account yet.' };
  const inP = pids.map(() => '?').join(',');
  const acts = all(
    `SELECT a.*, p.name AS project_name FROM work_activities a JOIN projects p ON p.id = a.project_id
     WHERE a.project_id IN (${inP}) AND a.status != 'completed' AND a.planned_end IS NOT NULL AND a.planned_end <= ?`,
    ...pids, horizon
  );
  const since = addDaysISO(today, -30);
  const actIds = acts.map((a) => a.id);
  const entries = actIds.length
    ? all(`SELECT * FROM progress_entries WHERE entry_date >= ? AND activity_id IN (${actIds.map(() => '?').join(',')})`, since, ...actIds)
    : [];
  const src = {};
  srcAdd(src, 'activities in next-45-day window', acts.length);
  srcAdd(src, 'progress entries (last 30 days)', entries.length);

  let md = `## Manpower estimate — ${selected ? selected.name : 'all projects'}\n`;
  md += `> **ESTIMATE** — derived from your recorded productivity (quantity ÷ worker-days). Actual site conditions may differ.\n\n`;
  if (!acts.length) return { reply: `${md}No incomplete activities have a planned end date within the next 45 days, so there is nothing to estimate for.\n\n${srcLine(src)}` };
  const rows = [];
  let totalWorkers = 0;
  for (const a of acts.sort((x, y) => String(x.planned_end).localeCompare(String(y.planned_end)))) {
    const mine = entries.filter((e) => e.activity_id === a.id);
    const prod = productivityFromEntries(mine);
    const daysLeft = workingDaysBetween(today, a.planned_end);
    const remaining = remainingQty(a.planned_qty, a.completed_qty);
    let estimate = '—';
    if (prod && daysLeft > 0 && remaining > 0) {
      const est = manpowerEstimate({ remaining, productivityPerWorkerDay: prod, workingDays: daysLeft });
      estimate = `${est} worker(s)`;
      totalWorkers = Math.max(totalWorkers, 0);
    } else if (remaining <= 0) {
      estimate = 'complete';
    } else {
      estimate = 'insufficient data';
    }
    rows.push([
      a.title,
      remaining,
      prod ?? 'no data',
      daysLeft,
      a.workers_allocated,
      estimate,
    ]);
  }
  md += mdTable(['Activity (ending ≤ 45 days)', 'Remaining (m²)', 'Productivity (m²/worker-day, 30d)', 'Working days left', 'Currently allocated', 'ESTIMATE needed'], rows);
  md += `\n**How to read this:** productivity = recorded quantity ÷ recorded worker-days from the last 30 days. Working days = weekdays between today and planned end. Where data is missing the estimate shows *insufficient data* rather than a guess.\n\n${srcLine(src)}`;
  return { reply: md };
}

function answerDaily(req, res) {
  const u = req.user;
  const dateMatch = req.body.message.match(/\d{4}-\d{2}-\d{2}/);
  const date = dateMatch ? dateMatch[0] : new Date().toISOString().slice(0, 10);
  const { selected } = pickProject(u, req.body.message);
  const pack = buildDaily(u, date, selected ? selected.id : null);
  let md = `## Daily site report — ${date}\n`;
  md += `**Attendance:** ${pack.attendance.present} present · ${pack.attendance.half_day} half-day · ${pack.attendance.absent} absent · ${pack.attendance.leave} on leave (${pack.attendance.hours} h worked, ${pack.attendance.overtime} h OT)\n\n`;
  for (const p of pack.projects) {
    md += `### ${p.name} — ${p.qty_today} recorded today (${p.completion}% overall)\n`;
    if (p.progress_today.length) {
      md += mdTable(['Activity', 'Qty', 'Workers', 'Hours', 'Notes'],
        p.progress_today.map((e) => [e.activity, `${e.qty} ${e.unit}`, e.workers, e.hours, e.notes || '—']));
    } else md += `_No progress entries recorded for this date._\n`;
    if (p.behind.length) md += `⚠ Behind schedule: ${p.behind.map((a) => a.title).join('; ')}\n`;
    if (p.tasks_due.length) md += `Tasks due: ${p.tasks_due.map((t) => `${t.title} (${t.assignee || 'unassigned'})`).join('; ')}\n`;
    if (p.safety_today.length) md += `Safety observations raised: ${p.safety_today.map((s) => s.title).join('; ')}\n`;
    if (p.incidents_today.length) md += `🚨 Incidents: ${p.incidents_today.map((i) => i.title).join('; ')}\n`;
    md += '\n';
  }
  md += `**Day totals:** ${pack.totals.qty} recorded · ${pack.totals.entries} entries · ${pack.totals.tasks_done} task(s) completed.\n\n_${pack.note}_`;
  return { reply: md };
}

function answerWeekly(req, res) {
  const u = req.user;
  const dateMatch = req.body.message.match(/\d{4}-\d{2}-\d{2}/);
  const end = dateMatch ? dateMatch[0] : new Date().toISOString().slice(0, 10);
  const { selected } = pickProject(u, req.body.message);
  const pack = buildWeekly(u, end, selected ? selected.id : null);
  let md = `## Weekly report — ${pack.from} to ${pack.to}\n\n`;
  md += mdTable(['Project', 'Weekly qty', 'Entries', 'Overall %'],
    pack.projects.map((p) => [p.name, `${p.qty_week} m²`, p.entries_week, `${p.completion}%`]));
  md += `\n- **Total completed this week:** ${pack.totals.qty} m²\n`;
  md += `- **Workforce:** ${pack.totals.worker_days} worker-days recorded (${pack.attendance.present} present-days, ${pack.attendance.absent} absences, ${pack.attendance.hours} h worked, ${pack.attendance.overtime} h OT)\n`;
  if (can(u.role, 'costs.view')) {
    md += `- **Costs recorded this week:** ${fmtRM(pack.totals.costs)}`;
    if (pack.costs_by_type.length) md += ` (${pack.costs_by_type.map((c) => `${c.cost_type} ${fmtRM(c.amount)}`).join(', ')})`;
    md += '\n';
  }
  md += `- **Tasks completed:** ${pack.totals.tasks_completed}\n`;
  const behindAll = pack.projects.flatMap((p) => p.behind);
  if (behindAll.length) md += `- ⚠ **Behind schedule:** ${behindAll.map((a) => a.title).join('; ')}\n`;
  md += `\n**Daily trend:** ${pack.daily_series.map((s) => `${s.date.slice(5)}: ${s.qty}`).join(' · ')}\n\n_${pack.note}_`;
  return { reply: md };
}

function answerWhatsApp(req, res) {
  const u = req.user;
  if (!can(u.role, 'projects.view')) return { reply: 'Your role does not include project data for client messages.' };
  const today = new Date().toISOString().slice(0, 10);
  const { projects, selected } = pickProject(u, req.body.message);
  if (!projects.length) return { reply: 'No projects available.' };
  const p = selected || projects[0];
  const acts = all('SELECT * FROM work_activities WHERE project_id = ?', p.id);
  const entriesToday = all('SELECT * FROM progress_entries WHERE entry_date = ? AND project_id = ?', today, p.id);
  const behind = acts.filter((a) => isBehindSchedule(a, today));
  const weekFrom = addDaysISO(today, -6);
  const weekQty = round2(get('SELECT COALESCE(SUM(qty),0) s FROM progress_entries WHERE project_id = ? AND entry_date BETWEEN ? AND ?', p.id, weekFrom, today).s);
  const completion = overallCompletion(acts);
  const planned = round2(acts.reduce((s, a) => s + a.planned_qty, 0));
  const completed = round2(acts.reduce((s, a) => s + a.completed_qty, 0));
  const nextTask = all(
    `SELECT title, due_date FROM tasks WHERE project_id = ? AND status IN ('todo','in_progress') AND due_date >= ? ORDER BY due_date LIMIT 1`,
    p.id, today
  )[0];

  let msg = `*${p.name}* — Site update ${today}\n\n`;
  msg += `Overall progress: *${completion}% complete* (${completed} of ${planned} m²).\n`;
  msg += `This week: *${weekQty} m²* completed`;
  if (entriesToday.length) msg += `, including *${round2(entriesToday.reduce((s, e) => s + e.qty, 0))} m²* today`;
  msg += `.\n`;
  if (behind.length) {
    msg += `Note: ${behind.length} item(s) are behind the original plan${behind[0]?.delay_reason ? ` (${behind[0].delay_reason.split('.')[0]})` : ''} — our team is prioritising these.\n`;
  }
  if (nextTask) msg += `Next up: ${nextTask.title} (by ${nextTask.due_date}).\n`;
  msg += `\nHappy to walk you through the punch list at your convenience.\n— ${u.name}`;
  return {
    reply: `## Draft WhatsApp message (not sent)\n\n\`\`\`\n${msg}\n\`\`\`\n\n_This is a DRAFT built from recorded site data — review before sending. Figures are actual records; any forward-looking statement is flagged in the text._`,
  };
}

function answerStock(req, res) {
  const u = req.user;
  if (!guard(req, res, 'inventory.view', 'inventory data')) return res.forced;
  const today = new Date().toISOString().slice(0, 10);
  const since = addDaysISO(today, -30);
  const mats = u.role === 'super_admin' ? all('SELECT * FROM materials') : all('SELECT * FROM materials WHERE company_id = ?', u.company_id);
  const mids = mats.map((m) => m.id);
  const movs = mids.length ? all(`SELECT * FROM stock_movements WHERE material_id IN (${mids.map(() => '?').join(',')})`, ...mids) : [];
  const src = {};
  srcAdd(src, 'materials', mats.length);
  srcAdd(src, 'stock movements', movs.length);

  let md = `## Materials & stock — ${today}\n\n`;
  const lowRows = [];
  const coverRows = [];
  for (const m of mats) {
    const mine = movs.filter((x) => x.material_id === m.id);
    const closing = closingBalance(mine);
    if (isLowStock(closing, m.low_stock_threshold)) {
      lowRows.push([m.name, `${closing} ${m.unit}`, `${m.low_stock_threshold} ${m.unit}`, 'BELOW MINIMUM']);
    }
    const used30 = mine.filter((x) => x.movement_type === 'issue' && x.movement_date >= since)
      .reduce((s, x) => s + x.qty, 0);
    if (used30 > 0) {
      const daily = used30 / 30;
      const daysCover = daily > 0 ? Math.floor(closing / daily) : null;
      coverRows.push([m.name, round2(used30), round2(closing), daysCover !== null ? `${daysCover} days` : '—']);
    }
  }
  md += `### ⚠ Low stock (${lowRows.length})\n`;
  md += mdTable(['Material', 'Closing', 'Minimum', 'Status'], lowRows);
  md += `### Consumption & cover (last 30 days)\n`;
  md += mdTable(['Material', 'Used (30d)', 'Closing', 'ESTIMATE days of cover'], coverRows);
  md += `\`ESTIMATE days of cover\` = closing balance ÷ average daily usage over the last 30 days (**assumes usage continues at the same rate**).\n\n${srcLine(src)}`;
  return { reply: md };
}

function answerCosts(req, res) {
  const u = req.user;
  if (!guard(req, res, 'costs.view', 'financial data')) return res.forced;
  const { projects, selected } = pickProject(u, req.body.message);
  const p = selected || projects.find((x) => x.status === 'in_progress') || projects[0];
  if (!p) return { reply: 'No projects available.' };
  const budgets = all('SELECT cost_type, amount FROM budgets WHERE project_id = ?', p.id);
  const actuals = Object.fromEntries(all('SELECT cost_type, ROUND(SUM(amount),2) s FROM costs WHERE project_id = ? GROUP BY cost_type', p.id).map((r) => [r.cost_type, r.s]));
  const pays = all('SELECT direction, ROUND(SUM(amount),2) s FROM payments WHERE project_id = ? GROUP BY direction', p.id);
  const received = round2(pays.find((x) => x.direction === 'in')?.s || 0);
  const paidOut = round2(pays.find((x) => x.direction === 'out')?.s || 0);
  const totalActual = round2(Object.values(actuals).reduce((s, x) => s + x, 0));
  const totalBudget = round2(budgets.reduce((s, b) => s + b.amount, 0));
  const src = {};
  srcAdd(src, 'cost records', Object.values(actuals).length);
  srcAdd(src, 'budget lines', budgets.length);

  let md = `## Cost summary — ${p.name}\n\n`;
  md += mdTable(['Type', 'Budget', 'Actual', 'Variance', 'Used %'],
    budgets.map((b) => {
      const s = budgetSummary(b.amount, actuals[b.cost_type] || 0);
      return [b.cost_type, fmtRM(s.budget), fmtRM(s.actual), fmtRM(s.variance), `${s.pctUsed}%${s.overBudget ? ' ⚠ OVER' : ''}`];
    }));
  md += `\n- **Contract value:** ${fmtRM(p.contract_value)}\n`;
  md += `- **Total budgeted:** ${fmtRM(totalBudget)} · **Total actual:** ${fmtRM(totalActual)} (${totalBudget > 0 ? round2((totalActual / totalBudget) * 100) : 0}% used)\n`;
  md += `- **Client payments received:** ${fmtRM(received)} · **Outstanding:** ${fmtRM((Number(p.contract_value) || 0) - received)} · **Paid out:** ${fmtRM(paidOut)}\n`;
  md += `- **Recorded profitability to date:** ${fmtRM((Number(p.contract_value) || 0) - totalActual)} (contract value − actual costs recorded; **not a forecast of final profit**)\n`;
  md += `\n${srcLine(src)}`;
  return { reply: md };
}

function answerDefects(req, res) {
  const u = req.user;
  const { projects, selected } = pickProject(u, req.body.message);
  const pids = projects.map((x) => x.id);
  if (!pids.length) return { reply: 'No projects available.' };
  const inP = pids.map(() => '?').join(',');
  const open = all(
    `SELECT d.*, p.name AS project_name, usr.name AS assignee FROM defects d JOIN projects p ON p.id = d.project_id
     LEFT JOIN users usr ON usr.id = d.assigned_to
     WHERE d.status != 'closed' AND d.project_id IN (${inP})
     ORDER BY CASE d.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, d.due_date`,
    ...pids
  );
  const closedWeek = get(
    `SELECT COUNT(*) c FROM defects WHERE status = 'closed' AND closed_at >= ? AND project_id IN (${inP})`,
    addDaysISO(new Date().toISOString().slice(0, 10), -7), ...pids
  ).c;
  const src = {};
  srcAdd(src, 'defect records', open.length + closedWeek);
  let md = `## Defects & rectification\n\n`;
  if (!open.length) md += `✅ No open defects recorded.\n`;
  else {
    md += mdTable(['Defect', 'Project', 'Severity', 'Status', 'Due', 'Assigned'],
      open.map((d) => [d.title, d.project_name, d.severity, d.status, d.due_date || '—', d.assignee || 'unassigned']));
  }
  md += `\nClosed in the last 7 days: **${closedWeek}**.\n\n${srcLine(src)}`;
  return { reply: md };
}

function answerSafety(req, res) {
  const u = req.user;
  const { projects } = pickProject(u, req.body.message);
  const pids = projects.map((x) => x.id);
  if (!pids.length) return { reply: 'No projects available.' };
  const inP = pids.map(() => '?').join(',');
  const open = all(`SELECT s.*, p.name AS project_name FROM safety_observations s JOIN projects p ON p.id = s.project_id WHERE s.status = 'open' AND s.project_id IN (${inP}) ORDER BY s.risk_level DESC`, ...pids);
  const incidents = all(`SELECT i.*, p.name AS project_name FROM incidents i JOIN projects p ON p.id = i.project_id WHERE i.project_id IN (${inP}) ORDER BY i.incident_date DESC LIMIT 10`, ...pids);
  const openIncidents = incidents.filter((i) => i.status !== 'closed');
  const src = {};
  srcAdd(src, 'safety observations', open.length);
  srcAdd(src, 'incident records', incidents.length);
  let md = `## Safety status\n\n`;
  md += `**Open observations:** ${open.length}\n`;
  if (open.length) {
    md += mdTable(['Observation', 'Project', 'Risk', 'Date', 'Action recorded'],
      open.map((s) => [s.title, s.project_name, s.risk_level, s.obs_date, s.action_taken || '—']));
  }
  md += `\n**Incidents:** ${incidents.length} recorded, ${openIncidents.length} still open.\n`;
  if (openIncidents.length) {
    md += mdTable(['Incident', 'Date', 'Severity', 'Injured', 'Status'],
      openIncidents.map((i) => [i.title, i.incident_date, i.severity, i.injured_count, i.status]));
  }
  md += `\n${srcLine(src)}`;
  return { reply: md };
}

function answerAttendance(req, res) {
  const u = req.user;
  const today = new Date().toISOString().slice(0, 10);
  const dateMatch = req.body.message.match(/\d{4}-\d{2}-\d{2}/);
  const date = dateMatch ? dateMatch[0] : today;
  let sql = `SELECT a.*, w.name, w.trade FROM attendance a JOIN worker_profiles w ON w.id = a.worker_id WHERE a.att_date = ?`;
  const params = [date];
  if (u.role !== 'super_admin') { sql += ' AND w.company_id = ?'; params.push(u.company_id); }
  if (u.role === 'worker') { sql += ' AND w.id = ?'; params.push(u.worker_profile_id || -1); }
  const rows = all(sql, ...params);
  const src = {};
  srcAdd(src, 'attendance records', rows.length);
  if (u.role === 'worker') {
    const mine = rows[0];
    return { reply: `## Your attendance — ${date}\n\nStatus: **${mine ? mine.status : 'not marked'}**${mine ? ` · ${mine.hours} h${mine.overtime_hours ? ` + ${mine.overtime_hours} h OT` : ''}` : ''}\n\n${srcLine(src)}` };
  }
  const counts = { present: 0, half_day: 0, absent: 0, leave: 0 };
  let hours = 0, ot = 0;
  for (const r of rows) { counts[r.status] = (counts[r.status] || 0) + 1; hours += Number(r.hours) || 0; ot += Number(r.overtime_hours) || 0; }
  let md = `## Attendance — ${date}\n\n`;
  md += `- **Present:** ${counts.present} · **Half day:** ${counts.half_day} · **Absent:** ${counts.absent} · **Leave:** ${counts.leave}\n`;
  md += `- Hours worked: ${round2(hours)} h · Overtime: ${round2(ot)} h\n`;
  if (counts.absent) md += `- Absent: ${rows.filter((r) => r.status === 'absent').map((r) => r.name).join(', ')}\n`;
  if (counts.leave) md += `- On leave: ${rows.filter((r) => r.status === 'leave').map((r) => r.name).join(', ')}\n`;
  md += `\n${srcLine(src)}`;
  return { reply: md };
}

function answerTasks(req, res) {
  const u = req.user;
  const today = new Date().toISOString().slice(0, 10);
  const { projects, selected } = pickProject(u, req.body.message);
  const pids = projects.map((x) => x.id);
  if (!pids.length) return { reply: 'No projects available.' };
  const inP = pids.map(() => '?').join(',');
  let sql = `SELECT t.*, p.name AS project_name, usr.name AS assignee FROM tasks t JOIN projects p ON p.id = t.project_id
    LEFT JOIN users usr ON usr.id = t.assignee_id WHERE t.project_id IN (${inP}) AND t.status IN ('todo','in_progress')`;
  const params = [...pids];
  if (u.role === 'worker') { sql += ' AND t.assignee_id = ?'; params.push(u.id); }
  const open = all(sql, ...params);
  const overdue = open.filter((t) => t.due_date && t.due_date < today);
  const dueToday = open.filter((t) => t.due_date === today);
  const doneWeek = get(`SELECT COUNT(*) c FROM tasks WHERE status = 'done' AND date(updated_at) >= ? AND project_id IN (${inP})`, addDaysISO(today, -7), ...pids).c;
  const src = {};
  srcAdd(src, 'task records', open.length);
  let md = `## Tasks & schedule\n\n`;
  md += `- **Overdue:** ${overdue.length} · **Due today:** ${dueToday.length} · **Completed last 7 days:** ${doneWeek}\n\n`;
  if (overdue.length) {
    md += `**Overdue:**\n` + mdTable(['Task', 'Project', 'Due', 'Priority', 'Assignee'],
      overdue.slice(0, 10).map((t) => [t.title, t.project_name, t.due_date, t.priority, t.assignee || '—']));
  }
  if (dueToday.length) {
    md += `**Due today:**\n` + mdTable(['Task', 'Project', 'Priority', 'Assignee'],
      dueToday.slice(0, 10).map((t) => [t.title, t.project_name, t.priority, t.assignee || '—']));
  }
  if (!overdue.length && !dueToday.length) md += `✅ Nothing overdue and nothing due today.\n`;
  md += `\n${srcLine(src)}`;
  return { reply: md };
}

function answerHelp(req) {
  return {
    reply: `## What I can do\n\nI answer **only from authorised BuildPilot records** — I never invent data. Try:\n
- **"Summarise the project"** — performance overview from live records
- **"Planned vs actual"** — category variance + schedule comparison
- **"Why is {activity} delayed?"** — delay analysis with recorded reasons
- **"Manpower estimate"** — ESTIMATES from your recorded productivity
- **"Daily report" / "Weekly report"** — generated from entries, attendance, tasks
- **"Draft a WhatsApp update"** — client message draft using real figures
- **"Stock status"** — low stock + consumption cover (ESTIMATE)
- **"Cost summary"** — budget vs actual, payments, profitability *(management roles)*
- **"Defects" / "Safety" / "Attendance" / "Tasks"** — module summaries
- Or search anything: **"spalling"**, **"sealant"**, **"Tower A"**\n\nYour role: **${ROLE_LABELS[req.user.role]}** — answers are filtered to what your role may access.`,
  };
}

function answerSearch(req, res) {
  const u = req.user;
  const terms = req.body.message.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  if (!terms.length) return answerHelp(req);
  const { projects } = pickProject(u, req.body.message);
  const pids = projects.map((p) => p.id);
  if (!pids.length) return { reply: 'No projects available to your account.' };
  const inP = pids.map(() => '?').join(',');
  const matches = [];
  const add = (kind, id, title, extra) => matches.push({ kind, id, title, extra });

  const acts = all(`SELECT id, title, location_desc FROM work_activities WHERE project_id IN (${inP})`, ...pids);
  for (const a of acts) {
    const hay = `${a.title} ${a.location_desc}`.toLowerCase();
    if (terms.some((t) => hay.includes(t))) add('activity', a.id, a.title, a.location_desc);
  }
  if (can(u.role, 'inventory.view')) {
    const mats = u.role === 'super_admin' ? all('SELECT id, name, category FROM materials') : all('SELECT id, name, category FROM materials WHERE company_id = ?', u.company_id);
    for (const m of mats) {
      if (terms.some((t) => `${m.name} ${m.category}`.toLowerCase().includes(t))) add('material', m.id, m.name, m.category);
    }
  }
  const defs = all(`SELECT id, title, location FROM defects WHERE project_id IN (${inP})`, ...pids);
  for (const dd of defs) {
    if (terms.some((t) => `${dd.title} ${dd.location}`.toLowerCase().includes(t))) add('defect', dd.id, dd.title, dd.location);
  }
  const tasks = all(`SELECT id, title FROM tasks WHERE project_id IN (${inP})`, ...pids);
  for (const t of tasks) {
    if (terms.some((t2) => t.title.toLowerCase().includes(t2))) add('task', t.id, t.title, '');
  }
  const docs = all(`SELECT id, name FROM documents WHERE project_id IN (${inP})`, ...pids);
  for (const dd of docs) {
    if (terms.some((t) => dd.name.toLowerCase().includes(t))) add('document', dd.id, dd.name, '');
  }

  if (!matches.length) {
    return {
      reply: `I could not find records matching **"${req.body.message.trim()}"**.\n\nI only answer from authorised project data. Try a module question ("summary", "delays", "stock", "costs") or search different keywords (e.g. a material, activity or defect name).`,
    };
  }
  let md = `## Search results for "${req.body.message.trim()}"\n\nFound **${matches.length}** matching record(s):\n\n`;
  for (const m of matches.slice(0, 15)) {
    md += `- **[${m.kind}]** ${m.title}${m.extra ? ` — ${m.extra}` : ''}\n`;
  }
  if (matches.length > 15) md += `- …and ${matches.length - 15} more\n`;
  md += `\nAsk me to *summarise*, *compare planned vs actual*, or *draft a WhatsApp update* for more detail.`;
  return { reply: md };
}

// ---------------- routes ----------------
router.post('/chat', asyncH(async (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (!message) return badRequest(res, 'Message cannot be empty.');
  if (message.length > 2000) return badRequest(res, 'Message too long (max 2000 characters).');

  const intent = detectIntent(message);
  let result;
  try {
    switch (intent) {
      case 'help': result = answerHelp(req); break;
      case 'summary': result = answerSummary(req, res); break;
      case 'compare': result = answerCompare(req, res); break;
      case 'delays': result = answerDelays(req, res); break;
      case 'manpower': result = answerManpower(req, res); break;
      case 'daily_report': result = answerDaily(req, res); break;
      case 'weekly_report': result = answerWeekly(req, res); break;
      case 'whatsapp': result = answerWhatsApp(req, res); break;
      case 'stock': result = answerStock(req, res); break;
      case 'costs': result = answerCosts(req, res); break;
      case 'defects': result = answerDefects(req, res); break;
      case 'safety': result = answerSafety(req, res); break;
      case 'attendance': result = answerAttendance(req, res); break;
      case 'tasks': result = answerTasks(req, res); break;
      default: result = answerSearch(req, res);
    }
  } catch (e) {
    console.error('AI engine error:', e);
    result = { reply: 'I could not analyse that request against the records (internal error). Please try again or rephrase.' };
  }
  if (!result || !result.reply) result = { reply: 'I could not produce an answer from the available records.' };

  // persist conversation (cap per user)
  run('INSERT INTO ai_messages (user_id, sender, content) VALUES (?, ?, ?)', req.user.id, 'user', message);
  run('INSERT INTO ai_messages (user_id, sender, content) VALUES (?, ?, ?)', req.user.id, 'assistant', result.reply);
  const count = get('SELECT COUNT(*) c FROM ai_messages WHERE user_id = ?', req.user.id).c;
  if (count > 200) {
    run('DELETE FROM ai_messages WHERE id IN (SELECT id FROM ai_messages WHERE user_id = ? ORDER BY id ASC LIMIT ?)', req.user.id, count - 200);
  }
  res.json({ reply: result.reply, intent, engine: 'local-analytics', generated_at: new Date().toISOString() });
}));

router.get('/history', asyncH(async (req, res) => {
  const rows = all('SELECT id, sender, content, created_at FROM ai_messages WHERE user_id = ? ORDER BY id DESC LIMIT 100', req.user.id);
  res.json({ messages: rows.reverse() });
}));

router.delete('/history', asyncH(async (req, res) => {
  run('DELETE FROM ai_messages WHERE user_id = ?', req.user.id);
  res.json({ ok: true });
}));

router.get('/suggestions', asyncH(async (req, res) => {
  const u = req.user;
  const today = new Date().toISOString().slice(0, 10);
  const projects = scopeProjects(u);
  const pids = projects.map((p) => p.id);
  const suggestions = ['Summarise project performance', 'Show planned vs actual progress', 'Draft a WhatsApp update for the client'];
  if (pids.length) {
    const inP = pids.map(() => '?').join(',');
    const behind = all(`SELECT title FROM work_activities WHERE project_id IN (${inP}) AND status NOT IN ('completed')`, ...pids)
      .filter((a) => isBehindSchedule({ ...a, planned_end: a.planned_end, planned_qty: a.planned_qty, completed_qty: a.completed_qty, status: a.status }, today));
    if (behind.length) suggestions.unshift(`Why is ${behind[0].title.toLowerCase()} delayed?`);
    suggestions.push('Generate a daily report');
    suggestions.push('Estimate manpower needed');
    if (can(u.role, 'inventory.view')) suggestions.push('Which materials are running low?');
    if (can(u.role, 'costs.view')) suggestions.push('Summarise project costs and budget');
    suggestions.push('Weekly progress report');
    suggestions.push('What tasks are overdue?');
  }
  res.json({ suggestions: suggestions.slice(0, 8) });
}));

export default router;
