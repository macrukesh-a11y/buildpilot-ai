// Materials & inventory: master data, stock movements, suppliers, purchases.
import express from 'express';
import { all, get, run } from '../db.js';
import { requireAuth, requirePerm, audit, badRequest } from '../auth.js';
import { asyncH, need, num, isoDateOr } from '../util.js';
import { closingBalance, isLowStock, round2, STOCK_SIGN } from '../../shared/calcs.js';

const router = express.Router();
router.use(requireAuth);
router.use(requirePerm('inventory.view'));

const MOVE_TYPES = ['opening', 'receive', 'issue', 'adjust'];

function companyMaterials(user) {
  return user.role === 'super_admin'
    ? all('SELECT * FROM materials ORDER BY name')
    : all('SELECT * FROM materials WHERE company_id = ? ORDER BY name', user.company_id);
}

function withBalances(mats) {
  const ids = mats.map((m) => m.id);
  const movs = ids.length ? all(`SELECT * FROM stock_movements WHERE material_id IN (${ids.map(() => '?').join(',')})`, ...ids) : [];
  return mats.map((m) => {
    const mine = movs.filter((x) => x.material_id === m.id).sort((a, b) => (a.movement_date + String(a.id)).localeCompare(b.movement_date + String(b.id)));
    let running = 0;
    const history = mine.map((mv) => {
      running = round2(running + (STOCK_SIGN[mv.movement_type] ?? 1) * mv.qty);
      return { ...mv, balance_after: running };
    });
    const closing = closingBalance(mine);
    return { ...m, closing, low: isLowStock(closing, m.low_stock_threshold), movements: history.length };
  });
}

// ---------- MATERIALS ----------
router.get('/materials', asyncH(async (req, res) => {
  res.json({ materials: withBalances(companyMaterials(req.user)) });
}));

router.post('/materials', requirePerm('inventory.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['name', 'unit'])) return;
  const threshold = num(res, b.low_stock_threshold ?? 0, 'Low-stock threshold', { min: 0 }) ?? 0;
  const companyId = req.user.role === 'super_admin' ? (b.company_id ?? req.user.company_id) : req.user.company_id;
  const id = run(
    'INSERT INTO materials (company_id, name, unit, category, low_stock_threshold) VALUES (?, ?, ?, ?, ?)',
    companyId, b.name.trim(), b.unit.trim(), b.category || '', threshold
  ).lastInsertRowid;
  audit(req, 'material_create', 'material', id, `Added material ${b.name}`);
  res.status(201).json({ id });
}));

router.put('/materials/:id', requirePerm('inventory.manage'), asyncH(async (req, res) => {
  const m = get('SELECT * FROM materials WHERE id = ?', Number(req.params.id));
  if (!m) return res.status(404).json({ error: 'Material not found.' });
  if (req.user.role !== 'super_admin' && m.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const b = req.body || {};
  const threshold = b.low_stock_threshold !== undefined ? num(res, b.low_stock_threshold, 'Low-stock threshold', { min: 0 }) : undefined;
  if (threshold === null) return;
  run(
    `UPDATE materials SET name = COALESCE(?, name), unit = COALESCE(?, unit), category = COALESCE(?, category),
      low_stock_threshold = COALESCE(?, low_stock_threshold), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    b.name ?? null, b.unit ?? null, b.category ?? null, threshold ?? null, m.id
  );
  audit(req, 'material_update', 'material', m.id, `Updated material ${m.name}`);
  res.json({ ok: true });
}));

router.delete('/materials/:id', requirePerm('inventory.manage'), asyncH(async (req, res) => {
  const m = get('SELECT * FROM materials WHERE id = ?', Number(req.params.id));
  if (!m) return res.status(404).json({ error: 'Material not found.' });
  if (req.user.role !== 'super_admin' && m.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const movs = get('SELECT COUNT(*) c FROM stock_movements WHERE material_id = ?', m.id).c;
  if (movs > 0) return badRequest(res, `Cannot delete: this material has ${movs} stock movement record(s). Set it inactive or remove movements first.`);
  run('DELETE FROM materials WHERE id = ?', m.id);
  audit(req, 'material_delete', 'material', m.id, `Deleted material ${m.name}`);
  res.json({ ok: true });
}));

// ---------- STOCK MOVEMENTS ----------
router.get('/stock', asyncH(async (req, res) => {
  let sql = `SELECT s.*, m.name AS material_name, m.unit, p.name AS project_name, u.name AS entered_by
    FROM stock_movements s JOIN materials m ON m.id = s.material_id
    LEFT JOIN projects p ON p.id = s.project_id
    LEFT JOIN users u ON u.id = s.created_by WHERE 1=1`;
  const params = [];
  if (req.user.role !== 'super_admin') { sql += ' AND m.company_id = ?'; params.push(req.user.company_id); }
  if (req.query.material_id) { sql += ' AND s.material_id = ?'; params.push(Number(req.query.material_id)); }
  if (req.query.type) { sql += ' AND s.movement_type = ?'; params.push(req.query.type); }
  sql += ' ORDER BY s.movement_date DESC, s.id DESC LIMIT 500';
  res.json({ movements: all(sql, ...params) });
}));

router.post('/stock', requirePerm('inventory.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['material_id', 'movement_type', 'qty'])) return;
  if (!MOVE_TYPES.includes(b.movement_type)) return badRequest(res, 'Invalid movement type.');
  const m = get('SELECT * FROM materials WHERE id = ?', Number(b.material_id));
  if (!m) return res.status(404).json({ error: 'Material not found.' });
  if (req.user.role !== 'super_admin' && m.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const min = b.movement_type === 'adjust' ? -1000000 : 0.01;
  const qty = num(res, b.qty, 'Quantity', { min, max: 10000000 });
  if (qty === null) return;
  if (b.movement_type === 'adjust' && qty === 0) return badRequest(res, 'Adjustment quantity cannot be zero.');
  const date = isoDateOr(res, b.movement_date || new Date().toISOString().slice(0, 10), 'Movement date', { required: true });
  if (date === null) return;
  const today = new Date().toISOString().slice(0, 10);
  if (date > today) return badRequest(res, 'Stock movement date cannot be in the future.');
  if (b.movement_type === 'issue') {
    const bal = closingBalance(all('SELECT * FROM stock_movements WHERE material_id = ?', m.id));
    if (qty > bal) return res.status(400).json({ error: `Insufficient stock: only ${bal} ${m.unit} available of ${m.name}.`, code: 'INSUFFICIENT_STOCK' });
  }
  if (b.project_id) {
    const p = get('SELECT * FROM projects WHERE id = ?', Number(b.project_id));
    if (!p) return res.status(404).json({ error: 'Project not found.' });
    if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  }
  const id = run(
    `INSERT INTO stock_movements (material_id, project_id, movement_type, qty, movement_date, reference, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    m.id, b.project_id ? Number(b.project_id) : null, b.movement_type, qty, date, b.reference || '', b.notes || '', req.user.id
  ).lastInsertRowid;
  audit(req, 'stock_' + b.movement_type, 'material', m.id, `${b.movement_type} ${qty} ${m.unit} — ${m.name}`);
  res.status(201).json({ id });
}));

router.delete('/stock/:id', requirePerm('inventory.manage'), asyncH(async (req, res) => {
  const mv = get('SELECT s.*, m.company_id, m.name AS material_name FROM stock_movements s JOIN materials m ON m.id = s.material_id WHERE s.id = ?', Number(req.params.id));
  if (!mv) return res.status(404).json({ error: 'Movement not found.' });
  if (req.user.role !== 'super_admin' && mv.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  run('DELETE FROM stock_movements WHERE id = ?', mv.id);
  audit(req, 'stock_delete', 'material', mv.material_id, `Deleted ${mv.movement_type} movement (${mv.qty}) for ${mv.material_name}`);
  res.json({ ok: true });
}));

// ---------- SUPPLIERS ----------
router.get('/suppliers', asyncH(async (req, res) => {
  const rows = req.user.role === 'super_admin'
    ? all('SELECT * FROM suppliers ORDER BY name')
    : all('SELECT * FROM suppliers WHERE company_id = ? ORDER BY name', req.user.company_id);
  res.json({ suppliers: rows });
}));

router.post('/suppliers', requirePerm('inventory.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['name'])) return;
  const companyId = req.user.role === 'super_admin' ? (b.company_id ?? req.user.company_id) : req.user.company_id;
  const id = run(
    'INSERT INTO suppliers (company_id, name, contact_person, phone, email, address) VALUES (?, ?, ?, ?, ?, ?)',
    companyId, b.name.trim(), b.contact_person || '', b.phone || '', b.email || '', b.address || ''
  ).lastInsertRowid;
  audit(req, 'supplier_create', 'supplier', id, `Added supplier ${b.name}`);
  res.status(201).json({ id });
}));

router.put('/suppliers/:id', requirePerm('inventory.manage'), asyncH(async (req, res) => {
  const s = get('SELECT * FROM suppliers WHERE id = ?', Number(req.params.id));
  if (!s) return res.status(404).json({ error: 'Supplier not found.' });
  if (req.user.role !== 'super_admin' && s.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const b = req.body || {};
  run(
    `UPDATE suppliers SET name = COALESCE(?, name), contact_person = COALESCE(?, contact_person),
      phone = COALESCE(?, phone), email = COALESCE(?, email), address = COALESCE(?, address) WHERE id = ?`,
    b.name ?? null, b.contact_person ?? null, b.phone ?? null, b.email ?? null, b.address ?? null, s.id
  );
  audit(req, 'supplier_update', 'supplier', s.id, `Updated supplier ${s.name}`);
  res.json({ ok: true });
}));

router.delete('/suppliers/:id', requirePerm('inventory.manage'), asyncH(async (req, res) => {
  const s = get('SELECT * FROM suppliers WHERE id = ?', Number(req.params.id));
  if (!s) return res.status(404).json({ error: 'Supplier not found.' });
  if (req.user.role !== 'super_admin' && s.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  run('DELETE FROM suppliers WHERE id = ?', s.id);
  audit(req, 'supplier_delete', 'supplier', s.id, `Deleted supplier ${s.name}`);
  res.json({ ok: true });
}));

// ---------- PURCHASES ----------
router.get('/purchases', asyncH(async (req, res) => {
  let sql = `SELECT pu.*, s.name AS supplier_name, m.name AS material_name, m.unit, p.name AS project_name
    FROM purchases pu
    LEFT JOIN suppliers s ON s.id = pu.supplier_id
    JOIN materials m ON m.id = pu.material_id
    LEFT JOIN projects p ON p.id = pu.project_id WHERE 1=1`;
  const params = [];
  if (req.user.role !== 'super_admin') { sql += ' AND pu.company_id = ?'; params.push(req.user.company_id); }
  if (req.query.project_id) { sql += ' AND pu.project_id = ?'; params.push(Number(req.query.project_id)); }
  sql += ' ORDER BY pu.purchase_date DESC, pu.id DESC LIMIT 500';
  res.json({ purchases: all(sql, ...params) });
}));

router.post('/purchases', requirePerm('inventory.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['material_id', 'qty', 'unit_price', 'purchase_date'])) return;
  const m = get('SELECT * FROM materials WHERE id = ?', Number(b.material_id));
  if (!m) return res.status(404).json({ error: 'Material not found.' });
  if (req.user.role !== 'super_admin' && m.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const qty = num(res, b.qty, 'Quantity', { min: 0.01 });
  const price = num(res, b.unit_price, 'Unit price', { min: 0 });
  const date = isoDateOr(res, b.purchase_date, 'Purchase date', { required: true });
  if (qty === null || price === null || date === null) return;
  if (b.supplier_id) {
    const s = get('SELECT * FROM suppliers WHERE id = ?', Number(b.supplier_id));
    if (!s) return res.status(404).json({ error: 'Supplier not found.' });
  }
  if (b.project_id) {
    const p = get('SELECT * FROM projects WHERE id = ?', Number(b.project_id));
    if (!p) return res.status(404).json({ error: 'Project not found.' });
  }
  const total = round2(qty * price);
  const tx = run;
  const id = tx(
    `INSERT INTO purchases (company_id, supplier_id, material_id, project_id, qty, unit_price, total, purchase_date, reference, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    m.company_id, b.supplier_id ? Number(b.supplier_id) : null, m.id, b.project_id ? Number(b.project_id) : null,
    qty, price, total, date, b.reference || '', req.user.id
  ).lastInsertRowid;
  let movementId = null;
  if (b.also_receive) {
    movementId = tx(
      `INSERT INTO stock_movements (material_id, project_id, movement_type, qty, movement_date, reference, notes, created_by)
       VALUES (?, ?, 'receive', ?, ?, ?, ?, ?)`,
      m.id, b.project_id ? Number(b.project_id) : null, qty, date, b.reference || `Purchase #${id}`, 'Received via purchase record', req.user.id
    ).lastInsertRowid;
  }
  audit(req, 'purchase_create', 'purchase', id, `Purchased ${qty} ${m.unit} of ${m.name} for RM ${total}${b.also_receive ? ' (stock received)' : ''}`);
  res.status(201).json({ id, movement_id: movementId, total });
}));

router.delete('/purchases/:id', requirePerm('inventory.manage'), asyncH(async (req, res) => {
  const pu = get('SELECT pu.*, m.company_id FROM purchases pu JOIN materials m ON m.id = pu.material_id WHERE pu.id = ?', Number(req.params.id));
  if (!pu) return res.status(404).json({ error: 'Purchase not found.' });
  if (req.user.role !== 'super_admin' && pu.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  run('DELETE FROM purchases WHERE id = ?', pu.id);
  audit(req, 'purchase_delete', 'purchase', pu.id, 'Deleted purchase record');
  res.json({ ok: true });
}));

export { withBalances };
export default router;
