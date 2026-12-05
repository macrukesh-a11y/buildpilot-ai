// Projects, buildings, photographs, documents and project statistics.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { all, get, run, UPLOAD_DIR } from '../db.js';
import { requireAuth, requirePerm, audit, badRequest } from '../auth.js';
import { can } from '../../shared/permissions.js';
import { asyncH, need, num, isoDateOr, paginate } from '../util.js';
import { completionPct, remainingQty, overallCompletion, isBehindSchedule, isLowStock, closingBalance, round2 } from '../../shared/calcs.js';
import { photoUpload, docUpload, modelUpload, uploadMW, publicPath } from '../uploads.js';

const router = express.Router();
router.use(requireAuth);

const CATEGORY_LIST = ['painting', 'waterproofing', 'roof_repair', 'rope_access', 'glass_cleaning', 'glass_facade', 'acp', 'external_wall_repair', 'building_maintenance', 'general_rectification'];
const STATUS_LIST = ['planning', 'in_progress', 'on_hold', 'completed', 'cancelled'];

function loadProject(req, res) {
  const p = get('SELECT * FROM projects WHERE id = ?', Number(req.params.id));
  if (!p) { res.status(404).json({ error: 'Project not found.' }); return null; }
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) {
    res.status(403).json({ error: 'This project belongs to another company.' }); return null;
  }
  return p;
}

function projectStats(projectId, todayISO) {
  const acts = all('SELECT * FROM work_activities WHERE project_id = ?', projectId);
  const completion = overallCompletion(acts);
  const behind = acts.filter((a) => isBehindSchedule(a, todayISO));
  const byCategory = {};
  for (const a of acts) {
    const k = a.category;
    byCategory[k] ||= { category: k, planned: 0, completed: 0, activities: 0 };
    byCategory[k].planned += Number(a.planned_qty) || 0;
    byCategory[k].completed += Number(a.completed_qty) || 0;
    byCategory[k].activities += 1;
  }
  const categories = Object.values(byCategory).map((c) => ({ ...c, planned: round2(c.planned), completed: round2(c.completed), pct: completionPct(c.completed, c.planned) }));
  const trend = all(
    `SELECT substr(entry_date, 1, 7) AS month, ROUND(SUM(qty), 2) AS qty
     FROM progress_entries WHERE project_id = ? GROUP BY month ORDER BY month`, projectId
  );
  const tasksOpen = get(`SELECT COUNT(*) c FROM tasks WHERE project_id = ? AND status IN ('todo','in_progress')`, projectId).c;
  const tasksOverdue = get(`SELECT COUNT(*) c FROM tasks WHERE project_id = ? AND status IN ('todo','in_progress') AND due_date < ?`, projectId, todayISO).c;
  const defectsOpen = get(`SELECT COUNT(*) c FROM defects WHERE project_id = ? AND status != 'closed'`, projectId).c;
  const photos = get(`SELECT COUNT(*) c FROM photos WHERE project_id = ?`, projectId).c;
  const costActual = get(`SELECT COALESCE(SUM(amount),0) s FROM costs WHERE project_id = ?`, projectId).s;
  const budgetTotal = get(`SELECT COALESCE(SUM(amount),0) s FROM budgets WHERE project_id = ?`, projectId).s;
  const workers30 = get(
    `SELECT COUNT(DISTINCT worker_id) c FROM assignments WHERE project_id = ? AND assign_date >= date('now','-30 day')`, projectId
  ).c;
  return { completion, behind_count: behind.length, behind, categories, trend, tasks_open: tasksOpen, tasks_overdue: tasksOverdue,
    defects_open: defectsOpen, photos, cost_actual: round2(costActual), budget_total: round2(budgetTotal), workers_30d: workers30, activity_count: acts.length };
}

// ---------- PROJECTS ----------
router.get('/projects', requirePerm('projects.view'), asyncH(async (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const rows = req.user.role === 'super_admin'
    ? all('SELECT * FROM projects ORDER BY status = \'completed\', name')
    : all('SELECT * FROM projects WHERE company_id = ? ORDER BY status = \'completed\', name', req.user.company_id);
  const out = rows.map((p) => {
    const acts = all('SELECT planned_qty, completed_qty, status, planned_end FROM work_activities WHERE project_id = ?', p.id);
    return {
      ...p,
      completion: overallCompletion(acts),
      behind: isBehindSchedule({ planned_end: p.expected_end_date, planned_qty: acts.reduce((s, a) => s + a.planned_qty, 0), completed_qty: acts.reduce((s, a) => s + a.completed_qty, 0), status: p.status }, today) || acts.some((a) => isBehindSchedule(a, today)),
      activities: acts.length,
    };
  });
  res.json({ projects: out });
}));

router.post('/projects', requirePerm('projects.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['name'])) return;
  if (b.status && !STATUS_LIST.includes(b.status)) return badRequest(res, 'Invalid project status.');
  const start = isoDateOr(res, b.start_date, 'Start date');
  const end = isoDateOr(res, b.expected_end_date, 'Expected completion date');
  if (start === null || end === null) return;
  const value = num(res, b.contract_value ?? 0, 'Contract value', { min: 0 }) ?? 0;
  const companyId = req.user.role === 'super_admin' ? (b.company_id ?? req.user.company_id) : req.user.company_id;
  if (!companyId) return badRequest(res, 'A company is required.');
  const id = run(
    `INSERT INTO projects (company_id, name, location, client, project_manager, supervisor_name, start_date, expected_end_date, contract_value, status, description)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    companyId, b.name.trim(), b.location || '', b.client || '', b.project_manager || '', b.supervisor_name || '',
    start || null, end || null, value, b.status || 'planning', b.description || ''
  ).lastInsertRowid;
  audit(req, 'project_create', 'project', id, `Created project ${b.name}`);
  res.status(201).json({ id });
}));

router.get('/projects/:id', asyncH(async (req, res) => {
  const p = loadProject(req, res);
  if (!p) return;
  const today = new Date().toISOString().slice(0, 10);
  const buildings = all('SELECT * FROM project_buildings WHERE project_id = ? ORDER BY name', p.id);
  const stats = projectStats(p.id, today);
  res.json({ project: p, buildings, stats });
}));

router.put('/projects/:id', requirePerm('projects.manage'), asyncH(async (req, res) => {
  const p = loadProject(req, res);
  if (!p) return;
  const b = req.body || {};
  if (b.status && !STATUS_LIST.includes(b.status)) return badRequest(res, 'Invalid project status.');
  const start = b.start_date !== undefined ? isoDateOr(res, b.start_date, 'Start date') : undefined;
  const end = b.expected_end_date !== undefined ? isoDateOr(res, b.expected_end_date, 'Expected completion date') : undefined;
  if (start === null || end === null) return;
  run(
    `UPDATE projects SET name = COALESCE(?, name), location = COALESCE(?, location), client = COALESCE(?, client),
      project_manager = COALESCE(?, project_manager), supervisor_name = COALESCE(?, supervisor_name),
      start_date = COALESCE(?, start_date), expected_end_date = COALESCE(?, expected_end_date),
      contract_value = COALESCE(?, contract_value), status = COALESCE(?, status), description = COALESCE(?, description),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    b.name ?? null, b.location ?? null, b.client ?? null, b.project_manager ?? null, b.supervisor_name ?? null,
    start ?? null, end ?? null, b.contract_value ?? null, b.status ?? null, b.description ?? null, p.id
  );
  audit(req, 'project_update', 'project', p.id, `Updated project ${p.name}`);
  res.json({ ok: true });
}));

router.delete('/projects/:id', requirePerm('projects.delete'), asyncH(async (req, res) => {
  const p = loadProject(req, res);
  if (!p) return;
  run('DELETE FROM projects WHERE id = ?', p.id);
  audit(req, 'project_delete', 'project', p.id, `Deleted project ${p.name}`);
  res.json({ ok: true });
}));

router.get('/projects/:id/stats', asyncH(async (req, res) => {
  const p = loadProject(req, res);
  if (!p) return;
  res.json({ stats: projectStats(p.id, new Date().toISOString().slice(0, 10)) });
}));

// ---------- BUILDINGS ----------
router.post('/projects/:id/buildings', requirePerm('projects.manage'), asyncH(async (req, res) => {
  const p = loadProject(req, res);
  if (!p) return;
  const b = req.body || {};
  if (!need(res, b, ['name'])) return;
  const floors = num(res, b.floors_count ?? 1, 'Number of floors', { min: 1, max: 200 });
  if (floors === null) return;
  const id = run('INSERT INTO project_buildings (project_id, name, floors_count) VALUES (?, ?, ?)', p.id, b.name.trim(), floors).lastInsertRowid;
  audit(req, 'building_create', 'building', id, `Added building ${b.name} to ${p.name}`);
  res.status(201).json({ id });
}));

function loadBuilding(req, res) {
  const b = get('SELECT * FROM project_buildings WHERE id = ?', Number(req.params.id));
  if (!b) { res.status(404).json({ error: 'Building not found.' }); return null; }
  const p = get('SELECT * FROM projects WHERE id = ?', b.project_id);
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) {
    res.status(403).json({ error: 'This building belongs to another company.' }); return null;
  }
  return b;
}

router.put('/buildings/:id', requirePerm('projects.manage'), asyncH(async (req, res) => {
  const b0 = loadBuilding(req, res);
  if (!b0) return;
  const b = req.body || {};
  const floors = b.floors_count !== undefined ? num(res, b.floors_count, 'Number of floors', { min: 1, max: 200 }) : undefined;
  if (floors === null) return;
  run('UPDATE project_buildings SET name = COALESCE(?, name), floors_count = COALESCE(?, floors_count) WHERE id = ?',
    b.name ?? null, floors ?? null, b0.id);
  audit(req, 'building_update', 'building', b0.id, `Updated building ${b0.name}`);
  res.json({ ok: true });
}));

router.delete('/buildings/:id', requirePerm('projects.manage'), asyncH(async (req, res) => {
  const b0 = loadBuilding(req, res);
  if (!b0) return;
  run('DELETE FROM project_buildings WHERE id = ?', b0.id);
  audit(req, 'building_delete', 'building', b0.id, `Deleted building ${b0.name}`);
  res.json({ ok: true });
}));

router.post('/buildings/:id/model', requirePerm('building.manage'), uploadMW(modelUpload.single('model')), asyncH(async (req, res) => {
  const b0 = loadBuilding(req, res);
  if (!b0) return;
  if (!req.file) return badRequest(res, 'No model file uploaded.');
  const rel = publicPath(req.file.path);
  if (b0.glb_path) {
    const old = path.join(UPLOAD_DIR, b0.glb_path.replace(/^\/uploads\//, ''));
    if (fs.existsSync(old)) fs.rmSync(old, { force: true });
  }
  run('UPDATE project_buildings SET glb_path = ?, glb_original_name = ? WHERE id = ?', rel, req.file.originalname, b0.id);
  audit(req, 'building_model_upload', 'building', b0.id, `Uploaded BIM/model file ${req.file.originalname}`);
  res.status(201).json({ ok: true, glb_path: rel, original_name: req.file.originalname });
}));

router.delete('/buildings/:id/model', requirePerm('building.manage'), asyncH(async (req, res) => {
  const b0 = loadBuilding(req, res);
  if (!b0) return;
  if (b0.glb_path) {
    const old = path.join(UPLOAD_DIR, b0.glb_path.replace(/^\/uploads\//, ''));
    if (fs.existsSync(old)) fs.rmSync(old, { force: true });
  }
  run('UPDATE project_buildings SET glb_path = \'\', glb_original_name = \'\' WHERE id = ?', b0.id);
  audit(req, 'building_model_delete', 'building', b0.id, 'Removed model file');
  res.json({ ok: true });
}));

// ---------- PHOTOGRAPHS ----------
function photoPermFor(entityType) {
  switch (entityType) {
    case 'project': return 'projects.manage';
    case 'activity': return 'progress.enter';
    case 'defect': case 'inspection': case 'incident': return 'quality.report';
    case 'safety': return 'quality.report';
    default: return 'progress.manage';
  }
}

router.get('/photos', asyncH(async (req, res) => {
  const { project_id, entity_type, entity_id } = req.query;
  if (!project_id) return badRequest(res, 'project_id is required.');
  const p = get('SELECT * FROM projects WHERE id = ?', Number(project_id));
  if (!p) return res.status(404).json({ error: 'Project not found.' });
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  let sql = 'SELECT * FROM photos WHERE project_id = ?';
  const params = [p.id];
  if (entity_type) { sql += ' AND entity_type = ?'; params.push(entity_type); }
  if (entity_id) { sql += ' AND entity_id = ?'; params.push(Number(entity_id)); }
  sql += ' ORDER BY id DESC';
  res.json({ photos: all(sql, ...params) });
}));

router.post('/photos', uploadMW(photoUpload.array('files', 12)), asyncH(async (req, res) => {
  const b = req.body || {};
  const entityType = b.entity_type || 'project';
  if (!can(req.user.role, photoPermFor(entityType))) return res.status(403).json({ error: 'Your role cannot upload photos here.' });
  if (!need(res, b, ['project_id'])) return;
  const p = get('SELECT * FROM projects WHERE id = ?', Number(b.project_id));
  if (!p) return res.status(404).json({ error: 'Project not found.' });
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const files = req.files || [];
  if (!files.length) return badRequest(res, 'No image file received.');
  const ids = [];
  for (const f of files) {
    ids.push(run(
      'INSERT INTO photos (project_id, entity_type, entity_id, caption, tag, file_path, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
      p.id, entityType, b.entity_id ? Number(b.entity_id) : null, b.caption || '', b.tag || '', publicPath(f.path), req.user.id
    ).lastInsertRowid);
  }
  audit(req, 'photo_upload', 'photo', ids[0], `Uploaded ${ids.length} photo(s) to ${entityType}`);
  res.status(201).json({ ids });
}));

router.delete('/photos/:id', asyncH(async (req, res) => {
  const ph = get('SELECT * FROM photos WHERE id = ?', Number(req.params.id));
  if (!ph) return res.status(404).json({ error: 'Photo not found.' });
  const p = get('SELECT * FROM projects WHERE id = ?', ph.project_id);
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const isOwner = ph.uploaded_by === req.user.id;
  if (!isOwner && !can(req.user.role, photoPermFor(ph.entity_type))) return res.status(403).json({ error: 'Your role cannot delete this photo.' });
  const abs = path.join(UPLOAD_DIR, ph.file_path.replace(/^\/uploads\//, ''));
  if (fs.existsSync(abs)) fs.rmSync(abs, { force: true });
  run('DELETE FROM photos WHERE id = ?', ph.id);
  audit(req, 'photo_delete', 'photo', ph.id, 'Deleted photo');
  res.json({ ok: true });
}));

// ---------- DOCUMENTS ----------
router.get('/documents', asyncH(async (req, res) => {
  const pid = Number(req.query.project_id);
  if (!pid) return badRequest(res, 'project_id is required.');
  const p = get('SELECT * FROM projects WHERE id = ?', pid);
  if (!p) return res.status(404).json({ error: 'Project not found.' });
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  res.json({ documents: all('SELECT * FROM documents WHERE project_id = ? ORDER BY id DESC', pid) });
}));

router.post('/documents', requirePerm('projects.manage'), uploadMW(docUpload.single('file')), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['project_id'])) return;
  const p = get('SELECT * FROM projects WHERE id = ?', Number(b.project_id));
  if (!p) return res.status(404).json({ error: 'Project not found.' });
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  if (!req.file) return badRequest(res, 'No document file received.');
  const ext = path.extname(req.file.originalname).toLowerCase().replace('.', '');
  const id = run(
    'INSERT INTO documents (project_id, name, file_path, doc_type, size, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)',
    p.id, req.file.originalname, publicPath(req.file.path), ext, req.file.size, req.user.id
  ).lastInsertRowid;
  audit(req, 'document_upload', 'document', id, `Uploaded document ${req.file.originalname}`);
  res.status(201).json({ id });
}));

router.delete('/documents/:id', requirePerm('projects.manage'), asyncH(async (req, res) => {
  const doc = get('SELECT * FROM documents WHERE id = ?', Number(req.params.id));
  if (!doc) return res.status(404).json({ error: 'Document not found.' });
  const p = get('SELECT * FROM projects WHERE id = ?', doc.project_id);
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const abs = path.join(UPLOAD_DIR, doc.file_path.replace(/^\/uploads\//, ''));
  if (fs.existsSync(abs)) fs.rmSync(abs, { force: true });
  run('DELETE FROM documents WHERE id = ?', doc.id);
  audit(req, 'document_delete', 'document', doc.id, `Deleted document ${doc.name}`);
  res.json({ ok: true });
}));

// re-export helpers used elsewhere
export { projectStats, CATEGORY_LIST };
export function stockAlertsForCompany(companyId) {
  const mats = companyId == null ? all('SELECT * FROM materials') : all('SELECT * FROM materials WHERE company_id = ?', companyId);
  const ids = mats.map((m) => m.id);
  const movs = ids.length ? all(`SELECT * FROM stock_movements WHERE material_id IN (${ids.map(() => '?').join(',')})`, ...ids) : [];
  return mats.map((m) => {
    const bal = closingBalance(movs.filter((x) => x.material_id === m.id));
    return { ...m, closing: bal, low: isLowStock(bal, m.low_stock_threshold) };
  }).filter((m) => m.low);
}
void paginate; void remainingQty;
export default router;
