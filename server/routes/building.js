// Building visualisation data: structures for the 2D plan and 3D view,
// plus status updates for buildings, floors, rooms, walls/balconies/sections.
import express from 'express';
import { all, get, run } from '../db.js';
import { requireAuth, requirePerm, audit, badRequest } from '../auth.js';
import { asyncH } from '../util.js';
import { completionPct, remainingQty, round2 } from '../../shared/calcs.js';

const router = express.Router();
router.use(requireAuth);

const STATUSES = ['completed', 'in_progress', 'not_started', 'not_updated'];
const SECTION_TYPES = ['wall', 'balcony', 'facade', 'ceiling', 'floor', 'glass', 'work_section'];

function loadProject(req, res) {
  const p = get('SELECT * FROM projects WHERE id = ?', Number(req.params.projectId));
  if (!p) { res.status(404).json({ error: 'Project not found.' }); return null; }
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) {
    res.status(403).json({ error: 'Access denied.' }); return null;
  }
  return p;
}

router.get('/building/:projectId', asyncH(async (req, res) => {
  const p = loadProject(req, res);
  if (!p) return;
  const buildings = all('SELECT * FROM project_buildings WHERE project_id = ? ORDER BY name', p.id);
  const bIds = buildings.map((b) => b.id);
  const rooms = bIds.length
    ? all(`SELECT * FROM rooms WHERE building_id IN (${bIds.map(() => '?').join(',')}) ORDER BY floor_no, name`, ...bIds)
    : [];
  const rIds = rooms.map((r) => r.id);
  const sections = rIds.length
    ? all(`SELECT * FROM room_sections WHERE room_id IN (${rIds.map(() => '?').join(',')}) ORDER BY type`, ...rIds)
    : [];
  const activities = all(
    'SELECT id, title, category, building_id, floor_no, planned_qty, completed_qty, unit, status FROM work_activities WHERE project_id = ?',
    p.id
  ).map((a) => ({ ...a, pct: completionPct(a.completed_qty, a.planned_qty), remaining: remainingQty(a.planned_qty, a.completed_qty) }));

  const out = buildings.map((b) => {
    const bRooms = rooms.filter((r) => r.building_id === b.id);
    const floors = [];
    for (let f = 1; f <= b.floors_count; f++) {
      const fRooms = bRooms.filter((r) => r.floor_no === f).map((r) => ({
        ...r,
        sections: sections.filter((s) => s.room_id === r.id),
      }));
      const counts = { completed: 0, in_progress: 0, not_started: 0, not_updated: 0 };
      for (const r of fRooms) counts[r.status]++;
      floors.push({ floor_no: f, rooms: fRooms, counts, status: floorStatus(counts) });
    }
    return { ...b, floors, room_count: bRooms.length };
  });

  const legend = [
    { status: 'completed', label: 'Completed', color: '#16A34A' },
    { status: 'in_progress', label: 'In Progress', color: '#EAB308' },
    { status: 'not_started', label: 'Not Started', color: '#DC2626' },
    { status: 'not_updated', label: 'Not Updated', color: '#94A3B8' },
  ];
  res.json({
    project: { id: p.id, name: p.name },
    buildings: out,
    activities,
    legend,
    disclaimer: 'Schematic visualisation generated from recorded room/section statuses. This is not an architectural drawing or BIM model unless a real model file has been uploaded for the building.',
  });
}));

function floorStatus(counts) {
  const total = counts.completed + counts.in_progress + counts.not_started + counts.not_updated;
  if (!total) return 'not_updated';
  if (counts.completed === total) return 'completed';
  if (counts.in_progress + counts.completed === 0) return counts.not_updated === total ? 'not_updated' : 'not_started';
  if (counts.completed > 0 || counts.in_progress > 0) return 'in_progress';
  return 'not_started';
}

function updateStatus(req, res, table, label) {
  const id = Number(req.params.id);
  const row = get(`SELECT * FROM ${table} WHERE id = ?`, id);
  if (!row) { res.status(404).json({ error: `${label} not found.` }); return null; }
  // resolve company scope via parent project (rooms carry project_id; sections go through their room)
  const pid = row.project_id ?? get('SELECT project_id FROM rooms WHERE id = ?', row.room_id)?.project_id;
  const p = get('SELECT * FROM projects WHERE id = ?', pid);
  if (!p) { res.status(404).json({ error: 'Project not found.' }); return null; }
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) {
    res.status(403).json({ error: 'Access denied.' }); return null;
  }
  const status = req.body?.status;
  if (!STATUSES.includes(status)) { badRequest(res, `Status must be one of: ${STATUSES.join(', ')}.`); return null; }
  run(`UPDATE ${table} SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`, status, id);
  audit(req, `${table}_status`, table, id, `${label} → ${status}`);
  return { ok: true, status };
}

router.put('/building/rooms/:id', requirePerm('building.manage'), asyncH(async (req, res) => {
  const r = updateStatus(req, res, 'rooms', 'Room');
  if (r) res.json(r);
}));

router.put('/building/sections/:id', requirePerm('building.manage'), asyncH(async (req, res) => {
  const r = updateStatus(req, res, 'room_sections', 'Work section');
  if (r) res.json(r);
}));

// floor-level status update cascades to all rooms on that floor
router.put('/building/floors/:buildingId/:floorNo', requirePerm('building.manage'), asyncH(async (req, res) => {
  const b = get('SELECT * FROM project_buildings WHERE id = ?', Number(req.params.buildingId));
  if (!b) return res.status(404).json({ error: 'Building not found.' });
  const p = get('SELECT * FROM projects WHERE id = ?', b.project_id);
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const status = req.body?.status;
  if (!STATUSES.includes(status)) return badRequest(res, `Status must be one of: ${STATUSES.join(', ')}.`);
  const floorNo = Number(req.params.floorNo);
  const result = run(
    `UPDATE rooms SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE building_id = ? AND floor_no = ?`,
    status, b.id, floorNo
  );
  audit(req, 'floor_status', 'rooms', b.id, `${b.name} Level ${floorNo} → ${status}`);
  res.json({ ok: true, updated: result.changes, status });
}));

// building-level status update cascades to all its rooms
router.put('/building/:buildingId/status', requirePerm('building.manage'), asyncH(async (req, res) => {
  const b = get('SELECT * FROM project_buildings WHERE id = ?', Number(req.params.buildingId));
  if (!b) return res.status(404).json({ error: 'Building not found.' });
  const p = get('SELECT * FROM projects WHERE id = ?', b.project_id);
  if (req.user.role !== 'super_admin' && p.company_id !== req.user.company_id) return res.status(403).json({ error: 'Access denied.' });
  const status = req.body?.status;
  if (!STATUSES.includes(status)) return badRequest(res, `Status must be one of: ${STATUSES.join(', ')}.`);
  const result = run(
    `UPDATE rooms SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE building_id = ?`,
    status, b.id
  );
  audit(req, 'building_status', 'rooms', b.id, `${b.name} → ${status}`);
  res.json({ ok: true, updated: result.changes, status });
}));

export { SECTION_TYPES, STATUSES };
export default router;
