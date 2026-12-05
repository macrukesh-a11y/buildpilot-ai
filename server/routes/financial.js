// Financial management: costs, budgets, payments, quotations.
import express from 'express';
import { all, get, run } from '../db.js';
import { requireAuth, requirePerm, audit, badRequest } from '../auth.js';
import { can } from '../../shared/permissions.js';
import { asyncH, need, num, isoDateOr } from '../util.js';
import { budgetSummary, quotationTotals, round2 } from '../../shared/calcs.js';

const router = express.Router();
router.use(requireAuth);

const COST_TYPES = ['labour', 'material', 'equipment', 'transport', 'subcontractor', 'other'];
const QUOTE_STATUSES = ['draft', 'sent', 'approved', 'rejected'];

function loadProjectScoped(req, res, table, idField = 'id') {
  const row = get(`SELECT * FROM ${table} WHERE ${idField} = ?`, Number(req.params.id));
  if (!row) { res.status(404).json({ error: 'Record not found.' }); return null; }
  const p = get('SELECT * FROM projects WHERE id = ?', row.project_id);
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) {
    res.status(403).json({ error: 'Access denied.' }); return null;
  }
  return row;
}

// ---------- SUMMARY (budget vs actual, profitability) ----------
router.get('/summary', requirePerm('costs.view'), asyncH(async (req, res) => {
  const pid = Number(req.query.project_id);
  if (!pid) return badRequest(res, 'project_id is required.');
  const p = get('SELECT * FROM projects WHERE id = ?', pid);
  if (!p) return res.status(404).json({ error: 'Project not found.' });
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });

  const budgets = Object.fromEntries(all('SELECT cost_type, amount FROM budgets WHERE project_id = ?', pid).map((r) => [r.cost_type, r.amount]));
  const actuals = Object.fromEntries(
    all('SELECT cost_type, ROUND(SUM(amount),2) s FROM costs WHERE project_id = ? GROUP BY cost_type', pid).map((r) => [r.cost_type, r.s])
  );
  const byType = COST_TYPES.map((t) => ({ cost_type: t, ...budgetSummary(budgets[t] || 0, actuals[t] || 0) }));
  const budgetTotal = round2(byType.reduce((s, r) => s + r.budget, 0));
  const actualTotal = round2(byType.reduce((s, r) => s + r.actual, 0));

  const pays = all('SELECT * FROM payments WHERE project_id = ? ORDER BY pay_date', pid);
  const received = round2(pays.filter((x) => x.direction === 'in').reduce((s, x) => s + x.amount, 0));
  const paidOut = round2(pays.filter((x) => x.direction === 'out').reduce((s, x) => s + x.amount, 0));
  const contract = Number(p.contract_value) || 0;
  const outstanding = round2(contract - received);
  const profitability = round2(contract - actualTotal); // contract value minus recorded actual costs

  const trend = all(
    `SELECT substr(cost_date, 1, 7) AS month, ROUND(SUM(amount),2) AS amount FROM costs
     WHERE project_id = ? GROUP BY month ORDER BY month`, pid
  );
  const monthlyBudgetRunRate = budgetTotal > 0 ? round2(actualTotal / Math.max(1, trend.length)) : 0;

  res.json({
    project: { id: p.id, name: p.name, contract_value: contract, status: p.status },
    by_type: byType,
    totals: { budget: budgetTotal, actual: actualTotal, ...(() => { const s = budgetSummary(budgetTotal, actualTotal); return { variance: s.variance, pct_used: s.pctUsed, over_budget: s.overBudget }; })() },
    payments: { received, paid_out: paidOut, outstanding, count: pays.length },
    profitability: { value: profitability, margin_pct: contract > 0 ? round2((profitability / contract) * 100) : 0, note: 'Contract value − recorded actual costs (not a forecast).' },
    trend, avg_monthly_spend: monthlyBudgetRunRate,
    cost_types: COST_TYPES,
  });
}));

// ---------- COSTS ----------
router.get('/costs', requirePerm('costs.view'), asyncH(async (req, res) => {
  let sql = `SELECT c.*, p.name AS project_name, u.name AS recorded_by_name FROM costs c
    JOIN projects p ON p.id = c.project_id LEFT JOIN users u ON u.id = c.recorded_by WHERE 1=1`;
  const params = [];
  if (req.user.role !== 'super_admin') { sql += ' AND p.company_id = ?'; params.push(req.user.company_id); }
  if (req.query.project_id) { sql += ' AND c.project_id = ?'; params.push(Number(req.query.project_id)); }
  if (req.query.cost_type) { sql += ' AND c.cost_type = ?'; params.push(req.query.cost_type); }
  if (req.query.from) { sql += ' AND c.cost_date >= ?'; params.push(req.query.from); }
  if (req.query.to) { sql += ' AND c.cost_date <= ?'; params.push(req.query.to); }
  sql += ' ORDER BY c.cost_date DESC, c.id DESC LIMIT 500';
  res.json({ costs: all(sql, ...params), cost_types: COST_TYPES });
}));

router.post('/costs', requirePerm('costs.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['project_id', 'cost_type', 'amount', 'cost_date', 'description'])) return;
  if (!COST_TYPES.includes(b.cost_type)) return badRequest(res, 'Invalid cost type.');
  const p = get('SELECT * FROM projects WHERE id = ?', Number(b.project_id));
  if (!p) return res.status(404).json({ error: 'Project not found.' });
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const amount = num(res, b.amount, 'Amount', { min: 0.01 });
  const date = isoDateOr(res, b.cost_date, 'Cost date', { required: true });
  if (amount === null || date === null) return;
  const id = run(
    'INSERT INTO costs (project_id, cost_type, amount, cost_date, description, recorded_by) VALUES (?, ?, ?, ?, ?, ?)',
    p.id, b.cost_type, amount, date, b.description.trim(), req.user.id
  ).lastInsertRowid;
  audit(req, 'cost_create', 'cost', id, `Recorded ${b.cost_type} cost RM ${amount} for ${p.name}`);
  res.status(201).json({ id });
}));

router.put('/costs/:id', requirePerm('costs.manage'), asyncH(async (req, res) => {
  const c = loadProjectScoped(req, res, 'costs');
  if (!c) return;
  const b = req.body || {};
  if (b.cost_type && !COST_TYPES.includes(b.cost_type)) return badRequest(res, 'Invalid cost type.');
  const amount = b.amount !== undefined ? num(res, b.amount, 'Amount', { min: 0.01 }) : undefined;
  const date = b.cost_date !== undefined ? isoDateOr(res, b.cost_date, 'Cost date', { required: true }) : undefined;
  if (amount === null || date === null) return;
  run(
    `UPDATE costs SET cost_type = COALESCE(?, cost_type), amount = COALESCE(?, amount),
      cost_date = COALESCE(?, cost_date), description = COALESCE(?, description),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    b.cost_type ?? null, amount ?? null, date ?? null, b.description ?? null, c.id
  );
  audit(req, 'cost_update', 'cost', c.id, 'Updated cost record');
  res.json({ ok: true });
}));

router.delete('/costs/:id', requirePerm('costs.manage'), asyncH(async (req, res) => {
  const c = loadProjectScoped(req, res, 'costs');
  if (!c) return;
  run('DELETE FROM costs WHERE id = ?', c.id);
  audit(req, 'cost_delete', 'cost', c.id, `Deleted cost record RM ${c.amount}`);
  res.json({ ok: true });
}));

// ---------- BUDGETS ----------
router.get('/budgets', requirePerm('budgets.view'), asyncH(async (req, res) => {
  const pid = Number(req.query.project_id);
  if (!pid) return badRequest(res, 'project_id is required.');
  const p = get('SELECT * FROM projects WHERE id = ?', pid);
  if (!p) return res.status(404).json({ error: 'Project not found.' });
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const rows = all('SELECT * FROM budgets WHERE project_id = ?', pid);
  res.json({ budgets: rows, cost_types: COST_TYPES });
}));

router.put('/budgets', requirePerm('budgets.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['project_id'])) return;
  const p = get('SELECT * FROM projects WHERE id = ?', Number(b.project_id));
  if (!p) return res.status(404).json({ error: 'Project not found.' });
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const entries = b.entries;
  if (!Array.isArray(entries) || !entries.length) return badRequest(res, 'entries[] is required.');
  for (const e of entries) {
    if (!COST_TYPES.includes(e.cost_type)) return badRequest(res, `Invalid cost type "${e.cost_type}".`);
    const amt = num(res, e.amount, `Budget for ${e.cost_type}`, { min: 0 });
    if (amt === null) return;
  }
  const tx = run;
  for (const e of entries) {
    tx(
      `INSERT INTO budgets (project_id, cost_type, amount) VALUES (?, ?, ?)
       ON CONFLICT(project_id, cost_type) DO UPDATE SET amount = excluded.amount,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
      p.id, e.cost_type, Number(e.amount)
    );
  }
  audit(req, 'budget_update', 'project', p.id, `Updated ${entries.length} budget line(s) for ${p.name}`);
  res.json({ ok: true });
}));

// ---------- PAYMENTS ----------
router.get('/payments', requirePerm('costs.view'), asyncH(async (req, res) => {
  const pid = Number(req.query.project_id);
  if (!pid) return badRequest(res, 'project_id is required.');
  const p = get('SELECT * FROM projects WHERE id = ?', pid);
  if (!p) return res.status(404).json({ error: 'Project not found.' });
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  res.json({ payments: all('SELECT * FROM payments WHERE project_id = ? ORDER BY pay_date DESC, id DESC', pid) });
}));

router.post('/payments', requirePerm('payments.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['project_id', 'direction', 'amount', 'pay_date', 'description'])) return;
  if (!['in', 'out'].includes(b.direction)) return badRequest(res, 'Direction must be "in" or "out".');
  const p = get('SELECT * FROM projects WHERE id = ?', Number(b.project_id));
  if (!p) return res.status(404).json({ error: 'Project not found.' });
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const amount = num(res, b.amount, 'Amount', { min: 0.01 });
  const date = isoDateOr(res, b.pay_date, 'Payment date', { required: true });
  if (amount === null || date === null) return;
  const id = run(
    'INSERT INTO payments (project_id, direction, amount, pay_date, description, reference, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    p.id, b.direction, amount, date, b.description.trim(), b.reference || '', req.user.id
  ).lastInsertRowid;
  audit(req, 'payment_create', 'payment', id, `${b.direction === 'in' ? 'Received' : 'Paid'} RM ${amount} — ${p.name}`);
  res.status(201).json({ id });
}));

router.delete('/payments/:id', requirePerm('payments.manage'), asyncH(async (req, res) => {
  const pay = loadProjectScoped(req, res, 'payments');
  if (!pay) return;
  run('DELETE FROM payments WHERE id = ?', pay.id);
  audit(req, 'payment_delete', 'payment', pay.id, `Deleted payment RM ${pay.amount}`);
  res.json({ ok: true });
}));

// ---------- QUOTATIONS ----------
function quoteScope(req, res) {
  const q = get('SELECT * FROM quotations WHERE id = ?', Number(req.params.id));
  if (!q) { res.status(404).json({ error: 'Quotation not found.' }); return null; }
  if (req.user.role !== 'super_admin' && q.company_id !== req.user.company_id) {
    res.status(403).json({ error: 'Access denied.' }); return null;
  }
  return q;
}

router.get('/quotations', requirePerm('quotations.view'), asyncH(async (req, res) => {
  let sql = `SELECT q.*, p.name AS project_name, u.name AS created_by_name FROM quotations q
    LEFT JOIN projects p ON p.id = q.project_id LEFT JOIN users u ON u.id = q.created_by WHERE 1=1`;
  const params = [];
  if (req.user.role !== 'super_admin') { sql += ' AND q.company_id = ?'; params.push(req.user.company_id); }
  if (req.query.status) { sql += ' AND q.status = ?'; params.push(req.query.status); }
  if (req.query.project_id) { sql += ' AND q.project_id = ?'; params.push(Number(req.query.project_id)); }
  sql += ' ORDER BY q.id DESC';
  const rows = all(sql, ...params).map((q) => ({ ...q, items: JSON.parse(q.items || '[]') }));
  res.json({ quotations: rows, statuses: QUOTE_STATUSES });
}));

function nextQuoteNumber(companyId) {
  const year = new Date().getFullYear();
  const prefix = `Q-${year}-`;
  const rows = all('SELECT quote_number FROM quotations WHERE quote_number LIKE ?', `${prefix}%`);
  let max = 0;
  for (const r of rows) {
    const n = Number(r.quote_number.split('-')[2]);
    if (Number.isFinite(n)) max = Math.max(max, n);
  }
  void companyId;
  return `${prefix}${String(max + 1).padStart(3, '0')}`;
}

router.post('/quotations', requirePerm('quotations.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['title', 'items'])) return;
  if (!Array.isArray(b.items) || !b.items.length) return badRequest(res, 'At least one line item is required.');
  for (const it of b.items) {
    if (!it.desc || String(it.desc).trim() === '') return badRequest(res, 'Each line item needs a description.');
    const q = Number(it.qty), pr = Number(it.price);
    if (!Number.isFinite(q) || q <= 0) return badRequest(res, `Invalid quantity for "${it.desc}".`);
    if (!Number.isFinite(pr) || pr < 0) return badRequest(res, `Invalid price for "${it.desc}".`);
  }
  const taxRate = num(res, b.tax_rate ?? 8, 'Tax rate', { min: 0, max: 30 }) ?? 0;
  const discount = num(res, b.discount ?? 0, 'Discount', { min: 0 }) ?? 0;
  const valid = isoDateOr(res, b.valid_until, 'Valid until');
  if (valid === null) return;
  let projectId = null;
  if (b.project_id) {
    const p = get('SELECT * FROM projects WHERE id = ?', Number(b.project_id));
    if (!p) return res.status(404).json({ error: 'Project not found.' });
    if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
    projectId = p.id;
  }
  const companyId = req.user.company_id ?? get('SELECT company_id FROM projects WHERE id = ?', projectId)?.company_id;
  if (!companyId) return badRequest(res, 'A company context is required.');
  const totals = quotationTotals(b.items, taxRate);
  const total = round2(totals.total - discount);
  const id = run(
    `INSERT INTO quotations (company_id, project_id, quote_number, title, client, items, subtotal, tax_rate, tax_amount, discount, total, status, valid_until, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
    companyId, projectId, nextQuoteNumber(companyId), b.title.trim(), b.client || '',
    JSON.stringify(b.items.map((it) => ({ desc: String(it.desc).trim(), qty: Number(it.qty), unit: it.unit || 'unit', price: Number(it.price) }))),
    totals.subtotal, taxRate, totals.taxAmount, discount, total, valid || null, b.notes || '', req.user.id
  ).lastInsertRowid;
  audit(req, 'quotation_create', 'quotation', id, `Created quotation ${b.title}`);
  res.status(201).json({ id });
}));

router.put('/quotations/:id', asyncH(async (req, res) => {
  const q = quoteScope(req, res);
  if (!q) return;
  const b = req.body || {};
  const isManager = can(req.user.role, 'quotations.manage');
  const isApprover = can(req.user.role, 'quotations.approve');
  if (!isManager && !isApprover) return res.status(403).json({ error: 'Your role cannot modify quotations.' });

  // status transitions
  if (b.status && b.status !== q.status) {
    const allowed =
      (q.status === 'draft' && ['sent', 'rejected'].includes(b.status)) ||
      (q.status === 'sent' && ['approved', 'rejected', 'draft'].includes(b.status)) ||
      (q.status === 'rejected' && ['draft'].includes(b.status)) ||
      (q.status === 'approved' && []);
    if (!allowed) return badRequest(res, `Cannot change quotation status from ${q.status} to ${b.status}.`);
    if (['approved', 'rejected'].includes(b.status) && !isApprover) {
      return res.status(403).json({ error: 'Only Management or an Administrator can approve/reject quotations.' });
    }
    run('UPDATE quotations SET status = ?, updated_at = strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\') WHERE id = ?', b.status, q.id);
    audit(req, 'quotation_status', 'quotation', q.id, `${q.quote_number} → ${b.status}`);
    return res.json({ ok: true, status: b.status });
  }

  if (!isManager) return badRequest(res, 'No changes requested.');
  const patch = { ...b };
  delete patch.status;
  let items = null;
  if (patch.items !== undefined) {
    if (!Array.isArray(patch.items) || !patch.items.length) return badRequest(res, 'At least one line item is required.');
    items = patch.items;
  }
  const taxRate = patch.tax_rate !== undefined ? Number(patch.tax_rate) : Number(q.tax_rate);
  const discount = patch.discount !== undefined ? Number(patch.discount) : Number(q.discount);
  const totals = quotationTotals(items || JSON.parse(q.items), taxRate);
  const total = round2(totals.total - discount);
  run(
    `UPDATE quotations SET title = COALESCE(?, title), client = COALESCE(?, client), items = COALESCE(?, items),
      subtotal = ?, tax_rate = ?, tax_amount = ?, discount = ?, total = ?, valid_until = COALESCE(?, valid_until),
      notes = COALESCE(?, notes), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    patch.title?.trim() ?? null, patch.client ?? null, items ? JSON.stringify(items) : null,
    totals.subtotal, taxRate, totals.taxAmount, discount, total,
    patch.valid_until ?? null, patch.notes ?? null, q.id
  );
  audit(req, 'quotation_update', 'quotation', q.id, `Updated quotation ${q.quote_number}`);
  res.json({ ok: true });
}));

router.delete('/quotations/:id', requirePerm('quotations.manage'), asyncH(async (req, res) => {
  const q = quoteScope(req, res);
  if (!q) return;
  run('DELETE FROM quotations WHERE id = ?', q.id);
  audit(req, 'quotation_delete', 'quotation', q.id, `Deleted quotation ${q.quote_number}`);
  res.json({ ok: true });
}));

export { COST_TYPES };
export default router;
