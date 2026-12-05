// Seed database with fictional demonstration records.
// First test project: "Fraser Place – Painting Works" (all data fictional).
// Usage: npm run seed          (skips if already seeded)
//        node server/seed.js --force   (wipes DB and re-seeds)
import fs from 'node:fs';
import path from 'node:path';
import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import { db, run, get, all, transaction, ROOT, UPLOAD_DIR, insertAudit, setSetting, nowISO } from './db.js';
import { hashPassword } from './auth.js';
import { isoDate, addDaysISO, round2, quotationTotals } from '../shared/calcs.js';

const FORCE = process.argv.includes('--force');

if (FORCE) {
  for (const f of fs.readdirSync(path.join(ROOT, 'data'))) {
    if (f.startsWith('buildpilot.db')) fs.rmSync(path.join(ROOT, 'data', f), { force: true });
  }
  console.log('Database wiped (--force). Re-run npm run seed.');
  process.exit(0);
}

const existing = get('SELECT COUNT(*) AS c FROM users');
if (existing.c > 0) {
  console.log('Database already seeded — skipping. Use "node server/seed.js --force" to re-seed.');
  process.exit(0);
}

// ---------- deterministic RNG ----------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20261205);
const rand = (min, max) => min + rng() * (max - min);
const randInt = (min, max) => Math.floor(rand(min, max + 1));
const pick = (arr) => arr[Math.floor(rng() * arr.length)];

const today = isoDate(new Date());
const d = (offset) => addDaysISO(today, offset);

function ins(table, obj) {
  const keys = Object.keys(obj);
  run(
    `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
    ...keys.map((k) => obj[k])
  );
  return get('SELECT last_insert_rowid() AS id').id;
}

/** Split `total` into n positive parts summing exactly to total (2dp). */
function splitTotal(total, n) {
  const weights = Array.from({ length: n }, () => 0.5 + rng());
  const sumW = weights.reduce((a, b) => a + b, 0);
  const parts = weights.map((w) => round2((total * w) / sumW));
  const diff = round2(total - parts.reduce((a, b) => a + b, 0));
  parts[parts.length - 1] = round2(parts[parts.length - 1] + diff);
  return parts;
}

function datesBetween(fromISO, toISO, n) {
  const out = [];
  const a = new Date(fromISO + 'T00:00:00').getTime();
  const b = new Date(toISO + 'T00:00:00').getTime();
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? b : a + ((b - a) * i) / (n - 1);
    out.push(isoDate(new Date(t)));
  }
  return out;
}

const seed = transaction(() => {
  // ============ 1. COMPANIES ============
  const co1 = ins('companies', {
    name: 'BuildPilot Construction Sdn Bhd',
    registration_no: '202601000123 (fictional)',
    address: 'Level 18, Menara Binaan, Jalan Tun Razak, 50400 Kuala Lumpur',
    phone: '+60 3-1234 5678',
    email: 'info@buildpilot.test',
    status: 'active',
  });
  const co2 = ins('companies', {
    name: 'Zenith Maintenance Sdn Bhd (test tenant)',
    registration_no: '202601000456 (fictional)',
    address: '22, Jalan Perusahaan 3, 81400 Senai, Johor',
    phone: '+60 7-555 0199',
    email: 'hello@zenith.test',
    status: 'active',
  });

  // ============ 2. USERS (6 demo roles) ============
  const demoUsers = [
    { company_id: null, email: 'super@buildpilot.ai', name: 'Super Admin', role: 'super_admin', password: 'Super123!', phone: '+60 12-111 0001' },
    { company_id: co1, email: 'admin@buildpilot.ai', name: 'Aina Farhana', role: 'company_admin', password: 'Admin123!', phone: '+60 12-111 0002' },
    { company_id: co1, email: 'management@buildpilot.ai', name: 'Daniel Wong', role: 'management', password: 'Management123!', phone: '+60 12-111 0003' },
    { company_id: co1, email: 'pm@buildpilot.ai', name: 'Nadia Rahman', role: 'project_manager', password: 'PM123!', phone: '+60 12-111 0004' },
    { company_id: co1, email: 'supervisor@buildpilot.ai', name: 'Ravi Kumar', role: 'supervisor', password: 'Supervisor123!', phone: '+60 12-111 0005' },
    { company_id: co1, email: 'worker@buildpilot.ai', name: 'Azlan bin Hasan', role: 'worker', password: 'Worker123!', phone: '+60 12-111 0006' },
    { company_id: co2, email: 'tenant2@buildpilot.ai', name: 'Zenith Admin', role: 'company_admin', password: 'Tenant123!', phone: '+60 12-222 0001' },
  ];
  const userIds = {};
  for (const u of demoUsers) {
    userIds[u.email] = ins('users', {
      company_id: u.company_id,
      email: u.email,
      name: u.name,
      password_hash: hashPassword(u.password),
      role: u.role,
      phone: u.phone,
      status: 'active',
    });
  }

  // ============ 3. MAIN PROJECT ============
  const proj = ins('projects', {
    company_id: co1,
    name: 'Fraser Place – Painting Works',
    location: 'Fraser Place, Jalan Kia Peng, 50450 Kuala Lumpur',
    client: 'Fraser Place Management (fictional test client)',
    project_manager: 'Nadia Rahman',
    supervisor_name: 'Ravi Kumar',
    start_date: d(-95),
    expected_end_date: d(57),
    contract_value: 486000,
    status: 'in_progress',
    description:
      'FICTIONAL TEST PROJECT. Internal painting, waterproofing and facade maintenance works across Tower A (12 floors) and Tower B (8 floors), including rope access, glass sealant, ACP touch-up and rectification works.',
  });

  // Second tenant project (for multi-company isolation checks)
  const proj2 = ins('projects', {
    company_id: co2,
    name: 'Zenith HQ Office Repainting',
    location: 'Senai, Johor',
    client: 'Zenith HQ (fictional)',
    project_manager: 'Zenith Admin',
    start_date: d(-20),
    expected_end_date: d(25),
    contract_value: 48000,
    status: 'in_progress',
    description: 'FICTIONAL TEST PROJECT for tenant isolation testing.',
  });
  ins('work_activities', {
    project_id: proj2,
    category: 'painting',
    title: 'Office interior repainting',
    location_desc: 'Level 2 offices',
    work_description: 'Two-coat emulsion system.',
    planned_qty: 800,
    completed_qty: 220,
    unit: 'm²',
    planned_start: d(-20),
    planned_end: d(25),
    actual_start: d(-18),
    status: 'in_progress',
    workers_allocated: 3,
  });

  // ============ 4. BUILDINGS / ROOMS / SECTIONS ============
  const bA = ins('project_buildings', { project_id: proj, name: 'Tower A', floors_count: 12 });
  const bB = ins('project_buildings', { project_id: proj, name: 'Tower B', floors_count: 8 });

  const STATUS_LEVEL = { completed: 3, in_progress: 2, not_started: 1, not_updated: 0 };
  function roomStatusFor(buildingKey, floorNo, idx) {
    // handcrafted progression so the 3D/2D view looks realistic
    const lvl =
      buildingKey === 'A'
        ? floorNo <= 5 ? 3 : floorNo <= 8 ? 2 : floorNo <= 10 ? 1 : 0
        : floorNo <= 3 ? 3 : floorNo <= 6 ? 2 : 1;
    const jitter = rand(0, 1);
    if (lvl === 3) return jitter < 0.88 ? 'completed' : 'in_progress';
    if (lvl === 2) return jitter < 0.55 ? 'in_progress' : jitter < 0.8 ? 'not_started' : 'completed';
    if (lvl === 1) return jitter < 0.5 ? 'not_started' : jitter < 0.75 ? 'not_updated' : 'in_progress';
    return jitter < 0.6 ? 'not_updated' : 'not_started';
  }

  const roomIds = [];
  for (const [key, bid, floors, prefix] of [['A', bA, 12, 'A'], ['B', bB, 8, 'B']]) {
    for (let f = 1; f <= floors; f++) {
      for (let u = 1; u <= 6; u++) {
        const status = roomStatusFor(key, f, u);
        const rid = ins('rooms', {
          project_id: proj,
          building_id: bid,
          floor_no: f,
          name: `${prefix}-${String(f).padStart(2, '0')}${String(u).padStart(2, '0')}`,
          status,
        });
        roomIds.push({ id: rid, status, floor: f, building: key });
        const sections =
          f === 1
            ? [['wall', 'Walls'], ['ceiling', 'Ceiling'], ['glass', 'Glass panels']]
            : [['wall', 'Walls'], ['balcony', 'Balcony'], ['ceiling', 'Ceiling']];
        for (const [type, name] of sections) {
          let st = status;
          const j = rand(0, 1);
          if (type === 'balcony' && status === 'completed') st = j < 0.9 ? 'completed' : 'in_progress';
          if (type === 'ceiling' && status === 'in_progress') st = j < 0.5 ? 'in_progress' : 'not_started';
          if (status === 'not_updated') st = 'not_updated';
          ins('room_sections', { room_id: rid, type, name, status: st });
        }
      }
    }
  }

  // ============ 5. WORK ACTIVITIES ============
  const activityDefs = [
    { category: 'painting', title: 'Interior wall painting — Tower A Levels 1–4', building: 'A', floor: null, planned_qty: 4800, completed: 4800, start: -95, end: -40, status: 'completed', workers: 10, loc: 'Tower A, Levels 1–4 units & corridors' },
    { category: 'painting', title: 'Interior wall painting — Tower A Levels 5–8', building: 'A', floor: null, planned_qty: 5200, completed: 3900, start: -60, end: 20, status: 'in_progress', workers: 9, loc: 'Tower A, Levels 5–8 units & corridors' },
    { category: 'painting', title: 'Interior wall painting — Tower A Levels 9–12', building: 'A', floor: null, planned_qty: 4600, completed: 800, start: -20, end: 45, status: 'in_progress', workers: 7, loc: 'Tower A, Levels 9–12 units' },
    { category: 'painting', title: 'Tower B unit & common area painting', building: 'B', floor: null, planned_qty: 6400, completed: 2100, start: -55, end: 35, status: 'in_progress', workers: 8, loc: 'Tower B, all floors' },
    { category: 'painting', title: 'Ceiling & trim painting — podium', building: null, floor: null, planned_qty: 1500, completed: 1500, start: -85, end: -50, status: 'completed', workers: 5, loc: 'Podium level ceilings' },
    { category: 'waterproofing', title: 'Rooftop tank area membrane — Tower A', building: 'A', floor: 12, planned_qty: 860, completed: 540, start: -45, end: 12, status: 'in_progress', workers: 4, loc: 'Tower A rooftop' },
    { category: 'waterproofing', title: 'Balcony waterproofing — Tower B L2–L5', building: 'B', floor: null, planned_qty: 640, completed: 210, start: -40, end: -8, status: 'delayed', workers: 4, loc: 'Tower B balconies L2–L5', delay_reason: 'Adverse weather: 6 consecutive days of heavy rain stopped membrane application.' },
    { category: 'roof_repair', title: 'Podium roof leaking repair', building: null, floor: null, planned_qty: 420, completed: 420, start: -75, end: -55, status: 'completed', workers: 4, loc: 'Podium roof deck' },
    { category: 'rope_access', title: 'Facade cleaning & minor repair — Tower A East', building: 'A', floor: null, planned_qty: 2400, completed: 1600, start: -50, end: 18, status: 'in_progress', workers: 4, loc: 'Tower A east elevation', equipment: 'Rope access rig, bosun chair' },
    { category: 'external_wall_repair', title: 'External wall crack repair — Tower B North', building: 'B', floor: null, planned_qty: 780, completed: 120, start: -35, end: -5, status: 'delayed', workers: 3, loc: 'Tower B north elevation', delay_reason: 'Scaffold permit delayed by management; works paused 9 days.' },
    { category: 'glass_cleaning', title: 'Lobby & showroom glass cleaning', building: null, floor: 1, planned_qty: 980, completed: 980, start: -70, end: -60, status: 'completed', workers: 4, loc: 'Ground floor lobby' },
    { category: 'glass_facade', title: 'Ground floor glazing sealant replacement', building: null, floor: 1, planned_qty: 640, completed: 400, start: -40, end: 9, status: 'in_progress', workers: 3, loc: 'Ground floor shopfront glazing' },
    { category: 'acp', title: 'Canopy ACP panel touch-up & reseal', building: null, floor: 1, planned_qty: 320, completed: 95, start: -30, end: 15, status: 'in_progress', workers: 3, loc: 'Main entrance canopy' },
    { category: 'external_wall_repair', title: 'Spalling concrete patch repair — Tower A L3–L6', building: 'A', floor: null, planned_qty: 540, completed: 260, start: -42, end: 22, status: 'in_progress', workers: 4, loc: 'Tower A external walls L3–L6' },
    { category: 'building_maintenance', title: 'Common area light & fitting maintenance', building: null, floor: null, planned_qty: 180, completed: 120, unit: 'item', start: -60, end: 25, status: 'in_progress', workers: 2, loc: 'All common areas' },
    { category: 'general_rectification', title: 'Defect rectification — paint peeling Level 3', building: 'A', floor: 3, planned_qty: 140, completed: 60, start: -15, end: 5, status: 'in_progress', workers: 3, loc: 'Tower A Level 3' },
    { category: 'painting', title: 'Waterproof paint — lift lobby walls', building: null, floor: null, planned_qty: 620, completed: 620, start: -80, end: -62, status: 'completed', workers: 5, loc: 'Lift lobbies, all towers' },
    { category: 'general_rectification', title: 'Door frame touch-up — Tower B', building: 'B', floor: null, planned_qty: 300, completed: 0, start: 3, end: 30, status: 'not_started', workers: 0, loc: 'Tower B units' },
    { category: 'waterproofing', title: 'Basement seepage treatment', building: null, floor: null, planned_qty: 350, completed: 0, start: 7, end: 40, status: 'not_started', workers: 0, loc: 'Basement B1 ramp wall' },
    { category: 'glass_facade', title: 'Tower A upper facade sealant — L9–L12', building: 'A', floor: null, planned_qty: 520, completed: 0, start: 10, end: 50, status: 'not_started', workers: 0, loc: 'Tower A L9–L12 facade joints', equipment: 'Rope access rig' },
  ];

  const activities = [];
  for (const a of activityDefs) {
    const id = ins('work_activities', {
      project_id: proj,
      building_id: a.building === 'A' ? bA : a.building === 'B' ? bB : null,
      floor_no: a.floor,
      category: a.category,
      title: a.title,
      location_desc: a.loc,
      work_description: a.title,
      planned_qty: a.planned_qty,
      completed_qty: 0,
      unit: a.unit || 'm²',
      planned_start: d(a.start),
      planned_end: d(a.end),
      actual_start: a.completed > 0 ? d(Math.max(a.start, -95)) : null,
      actual_end: null,
      status: a.status,
      workers_allocated: a.workers,
      equipment: a.equipment || '',
      remarks: '',
      delay_reason: a.delay_reason || '',
      authorised_adjustment: 0,
    });
    activities.push({ id, ...a, completedQtyTarget: a.completed });
  }

  // ============ 6. PROGRESS ENTRIES (sum exactly to completed_qty) ============
  for (const act of activities) {
    const target = act.completedQtyTarget;
    if (target <= 0) continue;
    const startISO = d(Math.max(act.start, -95));
    const inProgress = act.status !== 'completed';
    const endISO = inProgress ? today : d(Math.min(act.end, -3));
    const n = Math.max(3, Math.min(16, Math.round(target / rand(180, 420))));
    const dates = datesBetween(startISO, endISO, n);
    const qtys = splitTotal(target, n);
    let workersSum = 0;
    let workerDays = 0;
    for (let i = 0; i < n; i++) {
      const wc = Math.max(2, Math.round(act.workers * rand(0.6, 1)) || 4);
      const hours = rng() < 0.25 ? 9 : 8;
      ins('progress_entries', {
        activity_id: act.id,
        project_id: proj,
        entry_date: dates[i],
        qty: qtys[i],
        worker_count: wc,
        hours,
        equipment: act.equipment || '',
        delay_flag: act.status === 'delayed' && i === n - 1 ? 1 : 0,
        notes: i === n - 1 && inProgress ? 'Progress as at today.' : '',
        created_by: userIds['supervisor@buildpilot.ai'],
      });
      workersSum += wc;
      workerDays += wc * (hours / 8);
    }
    run(
      `UPDATE work_activities SET completed_qty = ?, actual_start = ?, actual_end = ? WHERE id = ?`,
      target,
      startISO,
      target >= act.planned_qty ? endISO : null,
      act.id
    );
    // roomise productivity later from DB
  }

  // ============ 7. TASKS ============
  const taskDefs = [
    { t: 'Apply second coat — Tower A L6 units', due: -1, st: 'in_progress', pr: 'high', who: 'worker@buildpilot.ai', p: 'Apply second coat to all Level 6 units before client walkthrough.' },
    { t: 'Restock primer sealer (low stock)', due: 1, st: 'todo', pr: 'urgent', who: 'supervisor@buildpilot.ai', p: 'Closing balance below minimum. Raise PO with SJ Paints.' },
    { t: 'Client walkthrough preparation — Tower A L5', due: 3, st: 'todo', pr: 'high', who: 'pm@buildpilot.ai', p: 'Clean floors, remove drop sheets, prepare punch list.' },
    { t: 'Submit weekly progress report (W50)', due: 2, st: 'todo', pr: 'medium', who: 'pm@buildpilot.ai', p: '' },
    { t: 'Fix balcony membrane bubble — Tower B L4', due: -2, st: 'in_progress', pr: 'urgent', who: 'supervisor@buildpilot.ai', p: 'Defect raised by client inspection.' },
    { t: 'Rope access safety briefing — new crew', due: 4, st: 'todo', pr: 'high', who: 'supervisor@buildpilot.ai', p: '' },
    { t: 'Order ACP sealant for canopy reseal', due: 5, st: 'todo', pr: 'medium', who: 'supervisor@buildpilot.ai', p: '' },
    { t: 'Close defect: sealant gap ground floor', due: -4, st: 'done', pr: 'medium', who: 'supervisor@buildpilot.ai', p: 'Rectified and photographed.' },
    { t: 'Update material issue records for Week 49', due: 0, st: 'todo', pr: 'medium', who: 'supervisor@buildpilot.ai', p: '' },
    { t: 'Prepare quotation — lobby glass upgrade', due: 7, st: 'todo', pr: 'medium', who: 'pm@buildpilot.ai', p: 'Draft Q-2026-003 pending measurement sheet.' },
    { t: 'Scaffold inspection tag renewal', due: -6, st: 'todo', pr: 'urgent', who: 'supervisor@buildpilot.ai', p: 'Tag expired — works must not continue until renewed.' },
    { t: 'Paint touch-up lift lobby Level 2', due: 6, st: 'todo', pr: 'low', who: 'worker@buildpilot.ai', p: '' },
    { t: 'Attendance submission — December week 1', due: 1, st: 'todo', pr: 'medium', who: 'supervisor@buildpilot.ai', p: '' },
    { t: 'Photograph completed Level 1–4 painting', due: -8, st: 'done', pr: 'low', who: 'worker@buildpilot.ai', p: '' },
    { t: 'Chase client payment — Claim 2', due: 9, st: 'todo', pr: 'high', who: 'pm@buildpilot.ai', p: 'Invoice outstanding 30 days.' },
    { t: 'Brief new helper on drop sheet discipline', due: -3, st: 'done', pr: 'low', who: 'supervisor@buildpilot.ai', p: '' },
  ];
  for (const t of taskDefs) {
    ins('tasks', {
      project_id: proj,
      title: t.t,
      description: t.p,
      assignee_id: userIds[t.who],
      due_date: d(t.due),
      priority: t.pr,
      status: t.st,
      created_by: userIds['pm@buildpilot.ai'],
    });
  }

  // ============ 8. WORKFORCE ============
  const workerDefs = [
    ['Azlan bin Hasan', 'Painter', 'skilled', 140],
    ['Muhammad Irfan', 'Painter', 'skilled', 140],
    ['Siti Aminah', 'Painter', 'skilled', 135],
    ['Wong Wei Jian', 'Painter', 'foreman', 185],
    ['Rajesh Kumar', 'Helper', 'helper', 95],
    ['Amjad Ali', 'Helper', 'helper', 95],
    ['Hakim Omar', 'Painter', 'skilled', 140],
    ['Lim Jun Hao', 'Waterproofing Technician', 'specialist', 190],
    ['Devan Raj', 'Waterproofing Technician', 'skilled', 165],
    ['Nurul Huda', 'Painter', 'skilled', 135],
    ['Tan Chee Meng', 'Rope Access Technician', 'specialist', 230],
    ['Faizal Rahman', 'Rope Access Technician', 'specialist', 230],
    ['Kumaravelu Muniandy', 'Helper', 'helper', 95],
    ['Sarah Lee', 'Glazier', 'skilled', 160],
    ['Mohd Zulkifli', 'Glazier', 'skilled', 160],
    ['Priya Nair', 'ACP Installer', 'specialist', 195],
    ['Ravi Chandran', 'ACP Installer', 'skilled', 170],
    ['Syafiq Idris', 'Painter', 'helper', 100],
    ['Ahmad Zulkifli', 'Painter', 'skilled', 140],
    ['Jason Tan', 'Foreman', 'foreman', 210],
    ['Nadia Sofea', 'Painter', 'skilled', 135],
    ['Hafizuddin Rosli', 'Helper', 'helper', 95],
    ['Ganesh Perumal', 'Painter', 'skilled', 140],
    ['Farid Kamarudin', 'Painter', 'skilled', 140],
  ];
  const workerIds = [];
  workerDefs.forEach(([name, trade, skill, rate], i) => {
    const wid = ins('worker_profiles', {
      company_id: co1,
      user_id: i === 0 ? userIds['worker@buildpilot.ai'] : null,
      name,
      phone: `+60 1${randInt(1, 9)}-${randInt(100, 999)} ${randInt(1000, 9999)}`,
      trade,
      skill_level: skill,
      daily_rate: rate,
      status: 'active',
    });
    workerIds.push(wid);
    if (i === 0) run('UPDATE users SET worker_profile_id = ? WHERE id = ?', wid, userIds['worker@buildpilot.ai']);
  });

  // attendance: last 10 days
  for (let off = -9; off <= 0; off++) {
    const date = d(off);
    workerIds.forEach((wid, i) => {
      let status = 'present';
      let hours = 8;
      let ot = rng() < 0.3 ? randInt(1, 2) : 0;
      if (off === 0) {
        status = i <= 20 ? 'present' : i <= 22 ? 'absent' : 'leave';
        hours = status === 'present' ? 8 : 0;
        ot = status === 'present' && i % 4 === 0 ? 1 : 0;
      } else if (date === d(0)) {
        status = 'present';
      } else {
        const r = rng();
        if (r > 0.94) status = 'absent';
        else if (r > 0.9) status = 'leave';
        else if (r > 0.87) { status = 'half_day'; hours = 4; ot = 0; }
        if (status === 'absent' || status === 'leave') { hours = 0; ot = 0; }
      }
      run(
        `INSERT INTO attendance (worker_id, project_id, att_date, status, hours, overtime_hours, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(worker_id, att_date) DO UPDATE SET status = excluded.status, hours = excluded.hours, overtime_hours = excluded.overtime_hours`,
        wid, proj, date, status, hours, ot, userIds['supervisor@buildpilot.ai']
      );
    });
  }

  // assignments: last 7 days onto in-progress activities
  const activeActs = activities.filter((a) => a.status === 'in_progress' || a.status === 'delayed');
  for (let off = -7; off <= 0; off++) {
    const date = d(off);
    if (new Date(date + 'T00:00:00').getDay() === 0) continue; // no Sunday
    for (const act of activeActs) {
      const crew = randInt(2, Math.min(5, Math.max(2, act.workers)));
      const shuffled = [...workerIds].sort(() => rng() - 0.5).slice(0, crew);
      for (const wid of shuffled) {
        run(
          `INSERT OR IGNORE INTO assignments (worker_id, activity_id, project_id, assign_date, hours, notes, created_by)
           VALUES (?, ?, ?, ?, 8, '', ?)`,
          wid, act.id, proj, date, userIds['supervisor@buildpilot.ai']
        );
      }
    }
  }

  // ============ 9. SUPPLIERS / MATERIALS / STOCK ============
  const sup1 = ins('suppliers', { company_id: co1, name: 'SJ Paints Sdn Bhd (fictional)', contact_person: 'Lee Chong', phone: '+60 3-7788 1200', email: 'sales@sjpaints.test', address: 'Shah Alam, Selangor' });
  const sup2 = ins('suppliers', { company_id: co1, name: 'Metro Building Materials (fictional)', contact_person: 'K. Muthu', phone: '+60 3-5566 7788', email: 'orders@metrobm.test', address: 'Cheras, Kuala Lumpur' });
  const sup3 = ins('suppliers', { company_id: co1, name: 'FacadeTech Supplies (fictional)', contact_person: 'Ong Kai Wen', phone: '+60 3-2233 4455', email: 'enquiry@facadetech.test', address: 'Puchong, Selangor' });

  const materialDefs = [
    ['Emulsion paint (white)', 'L', 'Paint', 200, { open: 900, recv: 2600, used: 2450 }],
    ['Primer sealer', 'L', 'Paint', 150, { open: 500, recv: 900, used: 1310 }],
    ['Paint hardener', 'L', 'Paint', 50, { open: 120, recv: 260, used: 320 }],
    ['Thinner', 'L', 'Solvent', 100, { open: 300, recv: 700, used: 880 }],
    ['Masking tape', 'roll', 'Consumables', 60, { open: 200, recv: 400, used: 520 }],
    ['Sandpaper assorted', 'sheet', 'Consumables', 100, { open: 500, recv: 900, used: 1240 }],
    ['Waterproofing membrane', 'drum', 'Waterproofing', 10, { open: 30, recv: 40, used: 52 }],
    ['Polyurethane sealant', 'tube', 'Sealant', 80, { open: 300, recv: 500, used: 700 }],
    ['ACP sheet 1.5mm', 'm²', 'ACP', 50, { open: 200, recv: 250, used: 355 }],
    ['Wall putty', 'kg', 'Paint', 100, { open: 800, recv: 1500, used: 2080 }],
    ['Glass cleaner', 'L', 'Cleaning', 40, { open: 100, recv: 200, used: 245 }],
    ['Scaffold board', 'piece', 'Equipment', 20, { open: 60, recv: 20, used: 55 }],
  ];
  materialDefs.forEach(([name, unit, cat, threshold, bal], idx) => {
    const mid = ins('materials', { company_id: co1, name, unit, category: cat, low_stock_threshold: threshold });
    // opening
    ins('stock_movements', { material_id: mid, project_id: proj, movement_type: 'opening', qty: bal.open, movement_date: d(-95), reference: 'Opening balance', created_by: userIds['supervisor@buildpilot.ai'] });
    // receives split in 2
    const recvParts = splitTotal(bal.recv, 2);
    ins('stock_movements', { material_id: mid, project_id: proj, movement_type: 'receive', qty: recvParts[0], movement_date: d(-70), reference: `PO-${1000 + idx}`, notes: 'Supplier delivery', created_by: userIds['supervisor@buildpilot.ai'] });
    ins('stock_movements', { material_id: mid, project_id: proj, movement_type: 'receive', qty: recvParts[1], movement_date: d(-30), reference: `PO-${1100 + idx}`, notes: 'Supplier delivery', created_by: userIds['supervisor@buildpilot.ai'] });
    // issues split in 3
    const issueParts = splitTotal(bal.used, 3);
    for (let i = 0; i < 3; i++) {
      ins('stock_movements', {
        material_id: mid, project_id: proj, movement_type: 'issue', qty: issueParts[i],
        movement_date: d(-55 + i * 22), reference: `REQ-${2000 + idx}-${i + 1}`,
        notes: i === 2 ? 'Issued to painting teams' : '', created_by: userIds['supervisor@buildpilot.ai'],
      });
    }
    // matching purchase records
    if (bal.recv > 0 && idx < 8) {
      const supplier = idx < 5 ? sup1 : idx < 8 ? sup2 : sup3;
      const unitPrice = round2(rand(6, 85));
      ins('purchases', {
        company_id: co1, supplier_id: supplier, material_id: mid, project_id: proj,
        qty: bal.recv, unit_price: unitPrice, total: round2(bal.recv * unitPrice),
        purchase_date: d(-68), reference: `PO-${1000 + idx}`, created_by: userIds['supervisor@buildpilot.ai'],
      });
    }
  });

  // ============ 10. COSTS / BUDGETS / PAYMENTS ============
  const budgetDefs = { labour: 175000, material: 135000, equipment: 40000, transport: 18000, subcontractor: 55000, other: 30000 };
  for (const [type, amount] of Object.entries(budgetDefs)) {
    ins('budgets', { project_id: proj, cost_type: type, amount });
  }

  const costPlan = [
    ['labour', 142000, 14, 'Weekly wages — painting crews'],
    ['material', 88500, 9, 'Paint, primer, consumables purchases'],
    ['equipment', 26400, 6, 'Scaffold rental, rope access rig, sprayers'],
    ['transport', 10200, 5, 'Material transport & crew van'],
    ['subcontractor', 34000, 2, 'Rope access subcontractor payments'],
    ['other', 11800, 5, 'Site office, utilities, sundry expenses'],
  ];
  for (const [type, total, count, desc] of costPlan) {
    const parts = splitTotal(total, count);
    const dates = datesBetween(d(-90), d(-2), count);
    parts.forEach((amt, i) => {
      ins('costs', {
        project_id: proj, cost_type: type, amount: amt, cost_date: dates[i],
        description: `${desc} (${i + 1}/${count})`, recorded_by: userIds['pm@buildpilot.ai'],
      });
    });
  }

  ins('payments', { project_id: proj, direction: 'in', amount: 145800, pay_date: d(-55), description: 'Progress claim 1 (30%)', reference: 'INV-2026-001', created_by: userIds['pm@buildpilot.ai'] });
  ins('payments', { project_id: proj, direction: 'in', amount: 145800, pay_date: d(-18), description: 'Progress claim 2 (30%)', reference: 'INV-2026-002', created_by: userIds['pm@buildpilot.ai'] });
  ins('payments', { project_id: proj, direction: 'out', amount: 96500, pay_date: d(-25), description: 'Supplier & subcontractor payments', reference: 'PYMT-BATCH-04', created_by: userIds['admin@buildpilot.ai'] });

  // ============ 11. QUOTATIONS ============
  const q1Items = [
    { desc: 'Interior wall painting (two-coat emulsion system)', qty: 18500, unit: 'm²', price: 14.5 },
    { desc: 'Waterproofing — rooftop & balconies', qty: 1500, unit: 'm²', price: 48 },
    { desc: 'Rope access facade cleaning & minor repair', qty: 2400, unit: 'm²', price: 22 },
    { desc: 'Glass sealant replacement (ground floor)', qty: 640, unit: 'm²', price: 35 },
    { desc: 'ACP canopy touch-up & reseal', qty: 320, unit: 'm²', price: 42 },
    { desc: 'General rectification & defect works (allowance)', qty: 1, unit: 'lot', price: 35000 },
  ];
  const t1 = quotationTotals(q1Items, 8);
  ins('quotations', {
    company_id: co1, project_id: proj, quote_number: 'Q-2026-001',
    title: 'Fraser Place Painting Works — Main Contract', client: 'Fraser Place Management (fictional)',
    items: JSON.stringify(q1Items), subtotal: t1.subtotal, tax_rate: 8, tax_amount: t1.taxAmount, discount: 0, total: t1.total,
    status: 'approved', valid_until: d(60), notes: 'Fictional test quotation. Rates inclusive of labour and materials.',
    created_by: userIds['pm@buildpilot.ai'],
  });
  const q2Items = [
    { desc: 'ACP canopy panel reseal — main entrance', qty: 320, unit: 'm²', price: 65 },
    { desc: 'Replacement of damaged ACP sheet (supply & fix)', qty: 18, unit: 'm²', price: 320 },
    { desc: 'Site clearance & disposal', qty: 1, unit: 'lot', price: 1200 },
  ];
  const t2 = quotationTotals(q2Items, 8);
  ins('quotations', {
    company_id: co1, project_id: proj, quote_number: 'Q-2026-002',
    title: 'Additional ACP Canopy Reseal', client: 'Fraser Place Management (fictional)',
    items: JSON.stringify(q2Items), subtotal: t2.subtotal, tax_rate: 8, tax_amount: t2.taxAmount, discount: 500, total: round2(t2.total - 500),
    status: 'sent', valid_until: d(21), notes: 'Pending client approval.',
    created_by: userIds['pm@buildpilot.ai'],
  });
  const q3Items = [
    { desc: 'Upgraded laminated glass panels (supply & fix)', qty: 46, unit: 'm²', price: 680 },
    { desc: 'Frame modification works', qty: 1, unit: 'lot', price: 4500 },
  ];
  const t3 = quotationTotals(q3Items, 8);
  ins('quotations', {
    company_id: co1, project_id: proj, quote_number: 'Q-2026-003',
    title: 'Lobby Glass Upgrade (optional)', client: 'Fraser Place Management (fictional)',
    items: JSON.stringify(q3Items), subtotal: t3.subtotal, tax_rate: 8, tax_amount: t3.taxAmount, discount: 0, total: t3.total,
    status: 'draft', valid_until: d(45), notes: 'Draft pending final measurement.',
    created_by: userIds['pm@buildpilot.ai'],
  });

  // ============ 12. QUALITY & SAFETY ============
  const def1 = ins('defects', {
    project_id: proj, title: 'Paint peeling near unit A-0305 balcony door',
    description: 'Top coat peeling after 3 days; suspected moisture from balcony.',
    location: 'Tower A, Level 3, unit A-0305', severity: 'high', status: 'open',
    assigned_to: userIds['supervisor@buildpilot.ai'], due_date: d(3), created_by: userIds['pm@buildpilot.ai'],
  });
  ins('defects', {
    project_id: proj, title: 'Uneven coating on lobby columns',
    description: 'Visible roller marks under lobby lighting.', location: 'Ground floor lobby',
    severity: 'medium', status: 'in_progress', assigned_to: userIds['worker@buildpilot.ai'],
    due_date: d(6), created_by: userIds['supervisor@buildpilot.ai'],
  });
  const def3 = ins('defects', {
    project_id: proj, title: 'Sealant gap at ground floor glazing',
    description: '2m sealant line missing at shopfront frame junction.', location: 'Ground floor shopfront',
    severity: 'medium', status: 'closed', assigned_to: userIds['supervisor@buildpilot.ai'],
    due_date: d(-6), created_by: userIds['supervisor@buildpilot.ai'],
  });
  run('UPDATE defects SET closed_at = ?, updated_at = ? WHERE id = ?', d(-4), nowISO(), def3);
  ins('defects', {
    project_id: proj, title: 'Hairline crack on podium wall',
    description: 'Crack ~1.2m long, monitor and fill.', location: 'Podium level, west corridor',
    severity: 'low', status: 'open', assigned_to: userIds['supervisor@buildpilot.ai'],
    due_date: d(10), created_by: userIds['pm@buildpilot.ai'],
  });

  const checklist1 = [
    { item: 'Surface prepared, clean and dry', result: 'pass', note: '' },
    { item: 'Primer coat applied uniformly', result: 'pass', note: '' },
    { item: 'First top coat coverage ≥ 95%', result: 'pass', note: '' },
    { item: 'Second top coat — thickness within spec', result: 'fail', note: 'Level 7 units below spec — re-coat required.' },
    { item: 'Edges, trims and cut-ins neat', result: 'pass', note: '' },
    { item: 'Floor and fittings protected', result: 'pass', note: '' },
  ];
  ins('inspections', {
    project_id: proj, name: 'Weekly Painting Quality Check — Week 49', inspection_date: d(-3),
    inspector_id: userIds['pm@buildpilot.ai'], status: 'completed',
    checklist: JSON.stringify(checklist1), notes: '1 non-conformance raised; rectification task created.',
    created_by: userIds['pm@buildpilot.ai'],
  });
  const checklist2 = [
    { item: 'Scaffold tag valid and visible', result: 'na', note: '' },
    { item: 'All crew wearing helmets and harnesses', result: 'na', note: '' },
    { item: 'Drop sheets in place below work area', result: 'na', note: '' },
    { item: 'Material store ventilated and labelled', result: 'na', note: '' },
  ];
  ins('inspections', {
    project_id: proj, name: 'Scaffold & PPE Safety Audit', inspection_date: d(2),
    inspector_id: userIds['supervisor@buildpilot.ai'], status: 'draft',
    checklist: JSON.stringify(checklist2), notes: '', created_by: userIds['supervisor@buildpilot.ai'],
  });

  ins('safety_observations', {
    project_id: proj, obs_date: d(-5), title: 'Fire exit partially blocked by paint drums',
    description: 'Level 2 storey-height fire exit obstructed by 6 empty drums.', risk_level: 'high',
    action_taken: 'Drums moved to material store same day.', status: 'resolved',
    reported_by: userIds['worker@buildpilot.ai'],
  });
  ins('safety_observations', {
    project_id: proj, obs_date: d(-2), title: 'Wet floor without warning sign at lobby',
    description: 'Cleaning contractor left floor wet; no caution sign displayed.', risk_level: 'medium',
    action_taken: '', status: 'open', reported_by: userIds['worker@buildpilot.ai'],
  });
  ins('safety_observations', {
    project_id: proj, obs_date: d(-8), title: 'PPE compliance check — painting crew',
    description: 'All crew wearing helmets, gloves and masks during spray work.', risk_level: 'low',
    action_taken: 'No action required.', status: 'resolved', reported_by: userIds['supervisor@buildpilot.ai'],
  });
  ins('incidents', {
    project_id: proj, incident_date: d(-12), title: 'Minor cut to finger during glazing work',
    description: 'Worker cut index finger on glass edge; first aid given on site, no hospital treatment.',
    severity: 'low', injured_count: 1, status: 'closed', reported_by: userIds['supervisor@buildpilot.ai'],
  });

  // ============ 13. PHOTOGRAPHS ============
  const seedPhotos = [
    { file: 'painting-works.jpg', caption: 'Interior repainting in progress — Tower A Level 6 (sample site photograph, fictional data)', tag: 'progress' },
    { file: 'rope-access-facade.jpg', caption: 'Rope access facade works — Tower A east elevation (sample site photograph, fictional data)', tag: 'progress' },
  ];
  for (const p of seedPhotos) {
    const abs = path.join(UPLOAD_DIR, 'seed', p.file);
    if (fs.existsSync(abs)) {
      ins('photos', {
        project_id: proj, entity_type: 'project', entity_id: proj, caption: p.caption,
        tag: p.tag, file_path: `/uploads/seed/${p.file}`, uploaded_by: userIds['pm@buildpilot.ai'],
      });
    }
  }

  // ============ 14. DOCUMENTS (real generated files) ============
  const docsDir = path.join(UPLOAD_DIR, 'docs');
  fs.mkdirSync(docsDir, { recursive: true });
  function makePdf(filename, title, lines) {
    const doc = new jsPDF();
    doc.setFontSize(16); doc.text(title, 14, 20);
    doc.setFontSize(11);
    lines.forEach((l, i) => doc.text(l, 14, 34 + i * 7));
    doc.setFontSize(9); doc.text('FICTIONAL SAMPLE DOCUMENT — BuildPilot AI test data', 14, 285);
    const fp = path.join(docsDir, filename);
    doc.save(fp);
    return `/uploads/docs/${filename}`;
  }
  const docDefs = [
    ['Method-Statement-Painting.pdf', 'Method Statement — Painting Works', [
      'Project: Fraser Place – Painting Works (fictional test record)',
      'Scope: Surface preparation, primer, two-coat emulsion system.',
      'PPE: Helmets, gloves, masks, non-slip footwear.',
      'Controls: Drop sheets, ventilation, labelled material store.',
    ]],
    ['Material-Specification.pdf', 'Material Specification — Emulsion System', [
      'Primer: acrylic sealer, 1 coat, dilution per TDS.',
      'Top coat:Vinyl acrylic emulsion, 2 coats, min 95% coverage.',
      'Areas exposed to moisture: waterproof additive per specification.',
    ]],
    ['Site-Safety-Plan.pdf', 'Site Safety Plan', [
      'Daily toolbox talk before works commence.',
      'Rope access works per IRATA practice — certified technicians only.',
      'Fire exit routes kept clear at all times.',
      'Incident reporting within 1 hour to supervisor.',
    ]],
  ];
  for (const [fn, title, lines] of docDefs) {
    const fp = makePdf(fn, title, lines);
    ins('documents', { project_id: proj, name: fn.replaceAll('-', ' '), file_path: fp, doc_type: 'pdf', size: fs.statSync(path.join(docsDir, fn)).size, uploaded_by: userIds['pm@buildpilot.ai'] });
  }
  // BOQ spreadsheet
  const wb = XLSX.utils.book_new();
  const wsData = [['Item', 'Description', 'Unit', 'Qty', 'Rate (RM)', 'Amount (RM)']];
  q1Items.forEach((it, i) => wsData.push([i + 1, it.desc, it.unit, it.qty, it.price, round2(it.qty * it.price)]));
  wsData.push(['', 'Subtotal', '', '', '', t1.subtotal]);
  wsData.push(['', 'SST 8%', '', '', '', t1.taxAmount]);
  wsData.push(['', 'Total', '', '', '', t1.total]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(wsData), 'BOQ');
  const xlsxPath = path.join(docsDir, 'BOQ-Extract.xlsx');
  XLSX.writeFile(wb, xlsxPath);
  ins('documents', { project_id: proj, name: 'BOQ Extract.xlsx', file_path: '/uploads/docs/BOQ-Extract.xlsx', doc_type: 'xlsx', size: fs.statSync(xlsxPath).size, uploaded_by: userIds['pm@buildpilot.ai'] });

  // ============ 15. SETTINGS & AUDIT ============
  setSetting('stock.low_alert', 'on');
  setSetting('tasks.reminders', 'on');
  setSetting('milestones.notify', 'on');
  setSetting('ai.engine', 'local-analytics');
  setSetting('report.footer', 'BuildPilot AI — generated from authorised project records. Estimates are labelled.');

  insertAudit({
    company_id: co1, userId: userIds['admin@buildpilot.ai'], userName: 'System',
    action: 'seed', entity: 'database', entityId: null,
    summary: 'Fictional demonstration data seeded (Fraser Place – Painting Works).',
    details: { note: 'All records are fictional test data until real project data is approved.' },
  });
});

seed();

const counts = {
  users: get('SELECT COUNT(*) c FROM users').c,
  projects: get('SELECT COUNT(*) c FROM projects').c,
  activities: get('SELECT COUNT(*) c FROM work_activities').c,
  progress: get('SELECT COUNT(*) c FROM progress_entries').c,
  rooms: get('SELECT COUNT(*) c FROM rooms').c,
  sections: get('SELECT COUNT(*) c FROM room_sections').c,
  workers: get('SELECT COUNT(*) c FROM worker_profiles').c,
  tasks: get('SELECT COUNT(*) c FROM tasks').c,
  materials: get('SELECT COUNT(*) c FROM materials').c,
  costs: get('SELECT COUNT(*) c FROM costs').c,
  photos: get('SELECT COUNT(*) c FROM photos').c,
  documents: get('SELECT COUNT(*) c FROM documents').c,
};
console.log('Seed complete:', JSON.stringify(counts, null, 2));
