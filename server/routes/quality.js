// Quality & safety: defects, inspections (checklists), safety observations, incidents.
import express from 'express';
import { all, get, run } from '../db.js';
import { requireAuth, requirePerm, audit, badRequest } from '../auth.js';
import { asyncH, need, num, isoDateOr } from '../util.js';

const router = express.Router();
router.use(requireAuth);

function scopedProject(req, res, pid) {
  const p = get('SELECT * FROM projects WHERE id = ?', Number(pid));
  if (!p) { res.status(404).json({ error: 'Project not found.' }); return null; }
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) {
    res.status(403).json({ error: 'Access denied.' }); return null;
  }
  return p;
}

function loadRow(req, res, table) {
  const row = get(`SELECT * FROM ${table} WHERE id = ?`, Number(req.params.id));
  if (!row) { res.status(404).json({ error: 'Record not found.' }); return null; }
  if (!scopedProject(req, res, row.project_id)) return null;
  return row;
}

// ---------- DEFECTS ----------
router.get('/defects', asyncH(async (req, res) => {
  let sql = `SELECT d.*, p.name AS project_name, u.name AS assigned_to_name, cu.name AS created_by_name
    FROM defects d JOIN projects p ON p.id = d.project_id
    LEFT JOIN users u ON u.id = d.assigned_to LEFT JOIN users cu ON cu.id = d.created_by WHERE 1=1`;
  const params = [];
  if (req.user.role !== 'super_admin') { sql += ' AND p.company_id = ?'; params.push(req.user.company_id); }
  if (req.query.project_id) { sql += ' AND d.project_id = ?'; params.push(Number(req.query.project_id)); }
  if (req.query.status) { sql += ' AND d.status = ?'; params.push(req.query.status); }
  sql += ' ORDER BY CASE d.severity WHEN \'critical\' THEN 0 WHEN \'high\' THEN 1 WHEN \'medium\' THEN 2 ELSE 3 END, d.due_date';
  const defects = all(sql, ...params);
  const ids = defects.map((d) => d.id);
  const photos = ids.length ? all(`SELECT * FROM photos WHERE entity_type = 'defect' AND entity_id IN (${ids.map(() => '?').join(',')})`, ...ids) : [];
  res.json({ defects: defects.map((d) => ({ ...d, photos: photos.filter((p) => p.entity_id === d.id) })) });
}));

router.post('/defects', requirePerm('quality.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['project_id', 'title'])) return;
  if (!scopedProject(req, res, b.project_id)) return;
  const due = isoDateOr(res, b.due_date, 'Due date');
  if (due === null) return;
  const severity = ['low', 'medium', 'high', 'critical'].includes(b.severity) ? b.severity : 'medium';
  const id = run(
    `INSERT INTO defects (project_id, title, description, location, severity, status, assigned_to, due_date, created_by)
     VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
    Number(b.project_id), b.title.trim(), b.description || '', b.location || '', severity,
    b.assigned_to ? Number(b.assigned_to) : null, due || null, req.user.id
  ).lastInsertRowid;
  audit(req, 'defect_create', 'defect', id, `Raised defect: ${b.title}`);
  res.status(201).json({ id });
}));

router.put('/defects/:id', asyncH(async (req, res) => {
  const d = loadRow(req, res, 'defects');
  if (!d) return;
  if (!req.user || !['super_admin', 'company_admin', 'project_manager', 'supervisor'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Your role cannot update defect records.' });
  }
  const b = req.body || {};
  if (b.status && !['open', 'in_progress', 'closed'].includes(b.status)) return badRequest(res, 'Invalid status.');
  if (b.severity && !['low', 'medium', 'high', 'critical'].includes(b.severity)) return badRequest(res, 'Invalid severity.');
  const due = b.due_date !== undefined ? isoDateOr(res, b.due_date, 'Due date') : undefined;
  if (due === null) return;
  const closing = b.status === 'closed' && d.status !== 'closed';
  run(
    `UPDATE defects SET title = COALESCE(?, title), description = COALESCE(?, description), location = COALESCE(?, location),
      severity = COALESCE(?, severity), status = COALESCE(?, status), assigned_to = COALESCE(?, assigned_to),
      due_date = COALESCE(?, due_date), closed_at = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    b.title?.trim() ?? null, b.description ?? null, b.location ?? null, b.severity ?? null, b.status ?? null,
    b.assigned_to !== undefined ? (b.assigned_to ? Number(b.assigned_to) : null) : null,
    due ?? null, closing ? new Date().toISOString() : (b.status === 'closed' ? d.closed_at : null), d.id
  );
  audit(req, 'defect_update', 'defect', d.id, `Updated defect ${d.title}${closing ? ' (closed)' : ''}`);
  res.json({ ok: true });
}));

router.delete('/defects/:id', requirePerm('quality.manage'), asyncH(async (req, res) => {
  const d = loadRow(req, res, 'defects');
  if (!d) return;
  run('DELETE FROM defects WHERE id = ?', d.id);
  audit(req, 'defect_delete', 'defect', d.id, `Deleted defect ${d.title}`);
  res.json({ ok: true });
}));

// ---------- INSPECTIONS ----------
router.get('/inspections', asyncH(async (req, res) => {
  let sql = `SELECT i.*, p.name AS project_name, u.name AS inspector_name FROM inspections i
    JOIN projects p ON p.id = i.project_id LEFT JOIN users u ON u.id = i.inspector_id WHERE 1=1`;
  const params = [];
  if (req.user.role !== 'super_admin') { sql += ' AND p.company_id = ?'; params.push(req.user.company_id); }
  if (req.query.project_id) { sql += ' AND i.project_id = ?'; params.push(Number(req.query.project_id)); }
  sql += ' ORDER BY i.inspection_date DESC, i.id DESC';
  const rows = all(sql, ...params).map((i) => ({ ...i, checklist: JSON.parse(i.checklist || '[]') }));
  res.json({ inspections: rows });
}));

function validateChecklist(res, checklist) {
  if (!Array.isArray(checklist) || !checklist.length) { badRequest(res, 'Checklist must be a non-empty array.'); return false; }
  for (const c of checklist) {
    if (!c.item || String(c.item).trim() === '') { badRequest(res, 'Every checklist item needs text.'); return false; }
    if (c.result && !['pass', 'fail', 'na'].includes(c.result)) { badRequest(res, 'Checklist results must be pass, fail or na.'); return false; }
  }
  return true;
}

router.post('/inspections', requirePerm('quality.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['project_id', 'name', 'inspection_date'])) return;
  if (!scopedProject(req, res, b.project_id)) return;
  if (!validateChecklist(res, b.checklist)) return;
  const status = ['draft', 'completed'].includes(b.status) ? b.status : 'draft';
  const id = run(
    `INSERT INTO inspections (project_id, name, inspection_date, inspector_id, status, checklist, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    Number(b.project_id), b.name.trim(), b.inspection_date, b.inspector_id ? Number(b.inspector_id) : req.user.id,
    status, JSON.stringify(b.checklist), b.notes || '', req.user.id
  ).lastInsertRowid;
  audit(req, 'inspection_create', 'inspection', id, `Created inspection ${b.name}`);
  res.status(201).json({ id });
}));

router.put('/inspections/:id', requirePerm('quality.manage'), asyncH(async (req, res) => {
  const i = loadRow(req, res, 'inspections');
  if (!i) return;
  const b = req.body || {};
  if (b.checklist !== undefined && !validateChecklist(res, b.checklist)) return;
  if (b.status && !['draft', 'completed'].includes(b.status)) return badRequest(res, 'Invalid status.');
  run(
    `UPDATE inspections SET name = COALESCE(?, name), inspection_date = COALESCE(?, inspection_date),
      inspector_id = COALESCE(?, inspector_id), status = COALESCE(?, status),
      checklist = COALESCE(?, checklist), notes = COALESCE(?, notes),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    b.name?.trim() ?? null, b.inspection_date ?? null,
    b.inspector_id !== undefined ? (b.inspector_id ? Number(b.inspector_id) : null) : null,
    b.status ?? null, b.checklist ? JSON.stringify(b.checklist) : null, b.notes ?? null, i.id
  );
  audit(req, 'inspection_update', 'inspection', i.id, `Updated inspection ${i.name}`);
  res.json({ ok: true });
}));

router.delete('/inspections/:id', requirePerm('quality.manage'), asyncH(async (req, res) => {
  const i = loadRow(req, res, 'inspections');
  if (!i) return;
  run('DELETE FROM inspections WHERE id = ?', i.id);
  audit(req, 'inspection_delete', 'inspection', i.id, `Deleted inspection ${i.name}`);
  res.json({ ok: true });
}));

// ---------- SAFETY OBSERVATIONS ----------
router.get('/safety', asyncH(async (req, res) => {
  let sql = `SELECT s.*, p.name AS project_name, u.name AS reported_by_name FROM safety_observations s
    JOIN projects p ON p.id = s.project_id LEFT JOIN users u ON u.id = s.reported_by WHERE 1=1`;
  const params = [];
  if (req.user.role !== 'super_admin') { sql += ' AND p.company_id = ?'; params.push(req.user.company_id); }
  if (req.query.project_id) { sql += ' AND s.project_id = ?'; params.push(Number(req.query.project_id)); }
  sql += ' ORDER BY s.obs_date DESC, s.id DESC';
  res.json({ observations: all(sql, ...params) });
}));

router.post('/safety', requirePerm('quality.report'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['project_id', 'title', 'obs_date'])) return;
  if (!scopedProject(req, res, b.project_id)) return;
  const risk = ['low', 'medium', 'high'].includes(b.risk_level) ? b.risk_level : 'medium';
  const id = run(
    `INSERT INTO safety_observations (project_id, obs_date, title, description, risk_level, action_taken, status, reported_by)
     VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`,
    Number(b.project_id), b.obs_date, b.title.trim(), b.description || '', risk, b.action_taken || '', req.user.id
  ).lastInsertRowid;
  audit(req, 'safety_report', 'safety', id, `Safety observation: ${b.title}`);
  res.status(201).json({ id });
}));

router.put('/safety/:id', requirePerm('quality.manage'), asyncH(async (req, res) => {
  const s = loadRow(req, res, 'safety_observations');
  if (!s) return;
  const b = req.body || {};
  if (b.status && !['open', 'resolved'].includes(b.status)) return badRequest(res, 'Invalid status.');
  if (b.risk_level && !['low', 'medium', 'high'].includes(b.risk_level)) return badRequest(res, 'Invalid risk level.');
  run(
    `UPDATE safety_observations SET title = COALESCE(?, title), description = COALESCE(?, description),
      risk_level = COALESCE(?, risk_level), action_taken = COALESCE(?, action_taken), status = COALESCE(?, status),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    b.title?.trim() ?? null, b.description ?? null, b.risk_level ?? null, b.action_taken ?? null, b.status ?? null, s.id
  );
  audit(req, 'safety_update', 'safety', s.id, `Updated safety observation ${s.title}`);
  res.json({ ok: true });
}));

router.delete('/safety/:id', requirePerm('quality.manage'), asyncH(async (req, res) => {
  const s = loadRow(req, res, 'safety_observations');
  if (!s) return;
  run('DELETE FROM safety_observations WHERE id = ?', s.id);
  audit(req, 'safety_delete', 'safety', s.id, 'Deleted safety observation');
  res.json({ ok: true });
}));

// ---------- INCIDENTS ----------
router.get('/incidents', asyncH(async (req, res) => {
  let sql = `SELECT inc.*, p.name AS project_name, u.name AS reported_by_name FROM incidents inc
    JOIN projects p ON p.id = inc.project_id LEFT JOIN users u ON u.id = inc.reported_by WHERE 1=1`;
  const params = [];
  if (req.user.role !== 'super_admin') { sql += ' AND p.company_id = ?'; params.push(req.user.company_id); }
  if (req.query.project_id) { sql += ' AND inc.project_id = ?'; params.push(Number(req.query.project_id)); }
  sql += ' ORDER BY inc.incident_date DESC, inc.id DESC';
  res.json({ incidents: all(sql, ...params) });
}));

router.post('/incidents', requirePerm('quality.report'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['project_id', 'title', 'incident_date'])) return;
  if (!scopedProject(req, res, b.project_id)) return;
  const severity = ['low', 'medium', 'high', 'critical'].includes(b.severity) ? b.severity : 'low';
  const injured = num(res, b.injured_count ?? 0, 'Injured count', { min: 0, max: 500 }) ?? 0;
  const id = run(
    `INSERT INTO incidents (project_id, incident_date, title, description, severity, injured_count, status, reported_by)
     VALUES (?, ?, ?, ?, ?, ?, 'reported', ?)`,
    Number(b.project_id), b.incident_date, b.title.trim(), b.description || '', severity, injured, req.user.id
  ).lastInsertRowid;
  audit(req, 'incident_report', 'incident', id, `Incident reported: ${b.title}`);
  res.status(201).json({ id });
}));

router.put('/incidents/:id', requirePerm('quality.manage'), asyncH(async (req, res) => {
  const inc = loadRow(req, res, 'incidents');
  if (!inc) return;
  const b = req.body || {};
  if (b.status && !['reported', 'investigating', 'closed'].includes(b.status)) return badRequest(res, 'Invalid status.');
  if (b.severity && !['low', 'medium', 'high', 'critical'].includes(b.severity)) return badRequest(res, 'Invalid severity.');
  run(
    `UPDATE incidents SET title = COALESCE(?, title), description = COALESCE(?, description),
      severity = COALESCE(?, severity), status = COALESCE(?, status),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    b.title?.trim() ?? null, b.description ?? null, b.severity ?? null, b.status ?? null, inc.id
  );
  audit(req, 'incident_update', 'incident', inc.id, `Updated incident ${inc.title}`);
  res.json({ ok: true });
}));

router.delete('/incidents/:id', requirePerm('quality.manage'), asyncH(async (req, res) => {
  const inc = loadRow(req, res, 'incidents');
  if (!inc) return;
  run('DELETE FROM incidents WHERE id = ?', inc.id);
  audit(req, 'incident_delete', 'incident', inc.id, 'Deleted incident record');
  res.json({ ok: true });
}));

export default router;
