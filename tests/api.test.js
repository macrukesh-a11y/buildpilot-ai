// API integration tests — boots the real server against an isolated temporary
// database (seeded with the fictional demo data) and exercises authentication,
// permissions, calculations, multi-company isolation, uploads and the AI engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-api-test-'));
const ENV = {
  ...process.env,
  BP_DATA_DIR: path.join(TMP, 'data'),
  BP_UPLOAD_DIR: path.join(TMP, 'uploads'),
  BP_BACKUP_DIR: path.join(TMP, 'backups'),
  BP_NO_SEED: '1',
  PORT: String(PORT),
};

let server;

async function api(p, { method = 'GET', body, cookie, headers = {}, raw = false } = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie') || '';
  const text = raw ? await res.text() : null;
  let data = null;
  if (!raw) { try { data = await res.json(); } catch { data = null; } }
  return { status: res.status, data, setCookie, text, headers: res.headers };
}

function sessionOf(setCookie) {
  const m = setCookie.match(/bp_session=([^;]+)/);
  return m ? `bp_session=${m[1]}` : null;
}

async function login(email, password) {
  const r = await api('/api/auth/login', { method: 'POST', body: { email, password } });
  assert.equal(r.status, 200, `login failed for ${email}: ${JSON.stringify(r.data)}`);
  return sessionOf(r.setCookie);
}

test.before(async () => {
  // isolated database + uploads
  fs.mkdirSync(ENV.BP_DATA_DIR, { recursive: true });
  // stub frontend build so the server does not trigger a real build during tests
  fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    fs.writeFileSync(path.join(ROOT, 'dist', 'index.html'), '<!doctype html><title>stub</title>');
  }
  const seed = spawnSync('node', ['server/seed.js'], { cwd: ROOT, env: ENV, encoding: 'utf8' });
  assert.match(seed.stdout, /Seed complete/, `seed failed: ${seed.stderr}`);
  server = spawn('node', ['server/index.js'], { cwd: ROOT, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  server.stdout.on('data', (d) => { logs += d; });
  server.stderr.on('data', (d) => { logs += d; });
  // wait for health
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not start:\n' + logs);
});

test.after(() => {
  if (server) server.kill('SIGTERM');
  fs.rmSync(TMP, { recursive: true, force: true });
});

// ---------------- AUTH & PERMISSIONS ----------------
test('health endpoint responds', async () => {
  const r = await api('/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
});

test('wrong password is rejected with a clear error', async () => {
  const r = await api('/api/auth/login', { method: 'POST', body: { email: 'admin@buildpilot.ai', password: 'nope' } });
  assert.equal(r.status, 401);
  assert.match(r.data.error, /incorrect/i);
});

test('unauthenticated API access is rejected', async () => {
  const r = await api('/api/projects');
  assert.equal(r.status, 401);
});

test('admin login returns user with permissions', async () => {
  const r = await api('/api/auth/login', { method: 'POST', body: { email: 'admin@buildpilot.ai', password: 'Admin123!' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.role, 'company_admin');
  assert.equal(r.data.permissions['users.manage'], true);
});

test('worker cannot access inventory, costs or user management', async () => {
  const cookie = await login('worker@buildpilot.ai', 'Worker123!');
  assert.equal((await api('/api/inventory/materials', { cookie })).status, 403);
  assert.equal((await api('/api/financial/costs?project_id=1', { cookie })).status, 403);
  assert.equal((await api('/api/users', { cookie })).status, 403);
  assert.equal((await api('/api/audit', { cookie })).status, 403);
  assert.equal((await api('/api/projects', { cookie })).status, 403, 'worker has no project list access');
  // but worker CAN see their tasks
  const tasks = await api('/api/tasks', { cookie });
  assert.equal(tasks.status, 200);
  assert.ok(tasks.data.tasks.every((t) => t.assignee_name === 'Azlan bin Hasan'), 'worker sees only own tasks');
});

test('management can view costs but cannot manage users or post costs', async () => {
  const cookie = await login('management@buildpilot.ai', 'Management123!');
  assert.equal((await api('/api/financial/costs?project_id=1', { cookie })).status, 200);
  assert.equal((await api('/api/users', { cookie })).status, 403);
  const post = await api('/api/financial/costs', { method: 'POST', cookie, body: { project_id: 1, cost_type: 'other', amount: 10, cost_date: '2026-12-01', description: 'x' } });
  assert.equal(post.status, 403);
});

// ---------------- MULTI-COMPANY ISOLATION ----------------
test('tenant isolation: second company cannot see Fraser Place data', async () => {
  const cookie = await login('tenant2@buildpilot.ai', 'Tenant123!');
  const list = await api('/api/projects', { cookie });
  assert.equal(list.status, 200);
  assert.equal(list.data.projects.length, 1);
  assert.match(list.data.projects[0].name, /Zenith/);
  assert.equal((await api('/api/projects/1', { cookie })).status, 403, 'Fraser project blocked');
  const acts = await api('/api/activities?project_id=1', { cookie });
  assert.equal(acts.status, 200);
  assert.equal(acts.data.activities.length, 0, 'no activities leak across tenants');
  const dash = await api('/api/dashboard', { cookie });
  assert.equal(dash.status, 200);
  assert.equal(dash.data.projects.length, 1);
});

// ---------------- PROGRESS CALCULATIONS ----------------
test('progress entry updates completed qty and completion %', async () => {
  const cookie = await login('supervisor@buildpilot.ai', 'Supervisor123!');
  const list = await api('/api/activities?project_id=1', { cookie });
  const act = list.data.activities.find((a) => a.planned_qty - a.completed_qty > 50 && a.status !== 'completed');
  assert.ok(act, 'found an activity with remaining qty');
  const before = act.completed_qty;
  const r = await api(`/api/activities/${act.id}/progress`, {
    method: 'POST', cookie,
    body: { entry_date: new Date().toISOString().slice(0, 10), qty: 5, worker_count: 3, hours: 8, notes: 'test entry' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.activity.completed_qty, Math.round((before + 5) * 100) / 100);
  assert.equal(r.data.activity.remaining, Math.round((act.planned_qty - before - 5) * 100) / 100);
});

test('completed quantity cannot exceed planned without authorised adjustment', async () => {
  const cookie = await login('supervisor@buildpilot.ai', 'Supervisor123!');
  const list = await api('/api/activities?project_id=1', { cookie });
  const act = list.data.activities.find((a) => a.planned_qty - a.completed_qty > 0 && !a.authorised_adjustment);
  const attempt = await api(`/api/activities/${act.id}/progress`, {
    method: 'POST', cookie,
    body: { entry_date: new Date().toISOString().slice(0, 10), qty: act.planned_qty, worker_count: 3, hours: 8 },
  });
  assert.equal(attempt.status, 400);
  assert.equal(attempt.data.code, 'QTY_EXCEEDED');
  assert.match(attempt.data.error, /exceeds planned/i);

  // supervisor cannot authorise — administrator can
  assert.equal((await api(`/api/activities/${act.id}/authorise`, { method: 'POST', cookie, body: { reason: 're-measured by client' } })).status, 403);
  const admin = await login('admin@buildpilot.ai', 'Admin123!');
  const auth = await api(`/api/activities/${act.id}/authorise`, { method: 'POST', cookie: admin, body: { reason: 'Re-measured quantity confirmed by client QS.' } });
  assert.equal(auth.status, 200, JSON.stringify(auth.data));
  const retry = await api(`/api/activities/${act.id}/progress`, {
    method: 'POST', cookie,
    body: { entry_date: new Date().toISOString().slice(0, 10), qty: act.planned_qty, worker_count: 3, hours: 8 },
  });
  assert.equal(retry.status, 201, JSON.stringify(retry.data));
  assert.ok(retry.data.activity.completed_qty > retry.data.activity.planned_qty, 'now exceeds planned (authorised)');
  assert.ok(retry.data.activity.raw_pct > 100);
  assert.equal(retry.data.activity.pct, 100, 'display pct capped at 100');
});

test('future-dated progress entries are rejected', async () => {
  const cookie = await login('supervisor@buildpilot.ai', 'Supervisor123!');
  const list = await api('/api/activities?project_id=1', { cookie });
  const act = list.data.activities[0];
  const r = await api(`/api/activities/${act.id}/progress`, {
    method: 'POST', cookie,
    body: { entry_date: '2027-01-01', qty: 1, worker_count: 1, hours: 8 },
  });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /future/i);
});

// ---------------- INVENTORY ----------------
test('stock receive updates closing balance; over-issue blocked', async () => {
  const cookie = await login('supervisor@buildpilot.ai', 'Supervisor123!');
  const mats = await api('/api/inventory/materials', { cookie });
  const m = mats.data.materials[0];
  const before = m.closing;
  const recv = await api('/api/inventory/stock', {
    method: 'POST', cookie,
    body: { material_id: m.id, movement_type: 'receive', qty: 25, movement_date: new Date().toISOString().slice(0, 10), reference: 'TEST-PO' },
  });
  assert.equal(recv.status, 201, JSON.stringify(recv.data));
  const after = (await api('/api/inventory/materials', { cookie })).data.materials.find((x) => x.id === m.id);
  assert.equal(after.closing, Math.round((before + 25) * 100) / 100);

  const over = await api('/api/inventory/stock', {
    method: 'POST', cookie,
    body: { material_id: m.id, movement_type: 'issue', qty: after.closing + 100, movement_date: new Date().toISOString().slice(0, 10) },
  });
  assert.equal(over.status, 400);
  assert.equal(over.data.code, 'INSUFFICIENT_STOCK');
});

// ---------------- FINANCIALS & QUOTATIONS ----------------
test('budget vs actual summary computes correctly', async () => {
  const cookie = await login('management@buildpilot.ai', 'Management123!');
  const s = await api('/api/financial/summary?project_id=1', { cookie });
  assert.equal(s.status, 200);
  assert.ok(s.data.totals.budget > 0 && s.data.totals.actual > 0);
  const labour = s.data.by_type.find((x) => x.cost_type === 'labour');
  assert.ok(labour, 'labour budget line exists');
  assert.equal(labour.variance, Math.round((labour.budget - labour.actual) * 100) / 100);
  assert.ok(s.data.payments.outstanding >= 0);
});

test('quotation approval requires approver role', async () => {
  const sup = await login('supervisor@buildpilot.ai', 'Supervisor123!');
  const quotes = await api('/api/financial/quotations', { cookie: sup });
  const sent = quotes.data.quotations.find((q) => q.status === 'sent');
  assert.ok(sent, 'a sent quotation exists');
  const bad = await api(`/api/financial/quotations/${sent.id}`, { method: 'PUT', cookie: sup, body: { status: 'approved' } });
  assert.equal(bad.status, 403);
  const mgmt = await login('management@buildpilot.ai', 'Management123!');
  const ok = await api(`/api/financial/quotations/${sent.id}`, { method: 'PUT', cookie: mgmt, body: { status: 'approved' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const after = await api('/api/financial/quotations', { cookie: mgmt });
  assert.equal(after.data.quotations.find((q) => q.id === sent.id).status, 'approved');
});

// ---------------- TASKS ----------------
test('worker only sees and can only update own tasks', async () => {
  const cookie = await login('worker@buildpilot.ai', 'Worker123!');
  const tasks = await api('/api/tasks', { cookie });
  assert.ok(tasks.data.tasks.length > 0);
  const mine = tasks.data.tasks.find((t) => t.assignee_name === 'Azlan bin Hasan');
  assert.ok(mine, 'worker has assigned tasks');
  const upd = await api(`/api/tasks/${mine.id}`, { method: 'PUT', cookie, body: { status: 'in_progress' } });
  assert.equal(upd.status, 200);
  // find a task assigned to someone else
  const other = await api('/api/tasks', { cookie: await login('pm@buildpilot.ai', 'PM123!') });
  const notMine = other.data.tasks.find((t) => t.assignee_name !== 'Azlan bin Hasan');
  if (notMine) {
    const deny = await api(`/api/tasks/${notMine.id}`, { method: 'PUT', cookie, body: { status: 'done' } });
    assert.equal(deny.status, 403);
  }
});

// ---------------- FILE UPLOADS ----------------
test('photo upload works and files require authentication to read', async () => {
  const cookie = await login('supervisor@buildpilot.ai', 'Supervisor123!');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const fd = new FormData();
  fd.append('project_id', '1');
  fd.append('entity_type', 'activity');
  fd.append('caption', 'test photo');
  fd.append('files', new Blob([png], { type: 'image/png' }), 'pixel.png');
  const res = await fetch(`${BASE}/api/photos`, { method: 'POST', headers: { cookie }, body: fd });
  const text = await res.text();
  assert.equal(res.status, 201, text);
  const created = JSON.parse(text);
  const list = await api('/api/photos?project_id=1&entity_type=activity', { cookie });
  const photo = list.data.photos.find((p) => p.id === created.ids[0]);
  assert.ok(photo, 'photo listed');
  // file itself: requires session
  const noAuth = await fetch(BASE + photo.file_path);
  assert.equal(noAuth.status, 401);
  const withAuth = await fetch(BASE + photo.file_path, { headers: { cookie } });
  assert.equal(withAuth.status, 200);
  // cleanup
  await api(`/api/photos/${photo.id}`, { method: 'DELETE', cookie });
});

test('document upload (PDF field) works and wrong extension rejected', async () => {
  const cookie = await login('supervisor@buildpilot.ai', 'Supervisor123!');
  const fd = new FormData();
  fd.append('project_id', '1');
  fd.append('file', new Blob(['%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'], { type: 'application/pdf' }), 'test-plan.pdf');
  const res = await fetch(`${BASE}/api/documents`, { method: 'POST', headers: { cookie }, body: fd });
  const text = await res.text();
  assert.equal(res.status, 201, text);
  const created = JSON.parse(text);
  const list = await api('/api/documents?project_id=1', { cookie });
  const doc = list.data.documents.find((d) => d.id === created.id);
  assert.ok(doc, 'document listed');
  const dl = await fetch(BASE + doc.file_path, { headers: { cookie } });
  assert.equal(dl.status, 200, 'document downloads with session');
  await api(`/api/documents/${doc.id}`, { method: 'DELETE', cookie });
  const fd2 = new FormData();
  fd2.append('project_id', '1');
  fd2.append('file', new Blob(['MZ'], { type: 'application/x-msdownload' }), 'evil.exe');
  const bad = await fetch(`${BASE}/api/documents`, { method: 'POST', headers: { cookie }, body: fd2 });
  assert.equal(bad.status, 400);
});

test('3D model (GLB) upload and removal work', async () => {
  const cookie = await login('supervisor@buildpilot.ai', 'Supervisor123!');
  const buildings = await api('/api/projects/1', { cookie });
  const buildingId = buildings.data.buildings[0].id;
  const fd = new FormData();
  fd.append('model', new Blob([new Uint8Array([0x67, 0x6c, 0x54, 0x46, 0x20, 0x20, 0x20, 0x20])], { type: 'model/gltf-binary' }), 'tower.glb');
  const up = await fetch(`${BASE}/api/buildings/${buildingId}/model`, { method: 'POST', headers: { cookie }, body: fd });
  assert.equal(up.status, 201, await up.text());
  const detail = await api('/api/projects/1', { cookie });
  assert.equal(detail.data.buildings.find((b) => b.id === buildingId).glb_path.includes('.glb'), true);
  const del = await api(`/api/buildings/${buildingId}/model`, { method: 'DELETE', cookie });
  assert.equal(del.status, 200);
  const after = await api('/api/projects/1', { cookie });
  assert.equal(after.data.buildings.find((b) => b.id === buildingId).glb_path, '');
});

test('unsupported upload types are rejected', async () => {
  const cookie = await login('supervisor@buildpilot.ai', 'Supervisor123!');
  const fd = new FormData();
  fd.append('project_id', '1');
  fd.append('entity_type', 'activity');
  fd.append('files', new Blob(['<script>alert(1)</script>'], { type: 'text/javascript' }), 'evil.js');
  const res = await fetch(`${BASE}/api/photos`, { method: 'POST', headers: { cookie }, body: fd });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.error, /Unsupported/i);
});

// ---------------- REPORTS ----------------
test('daily report returns structured data', async () => {
  const cookie = await login('pm@buildpilot.ai', 'PM123!');
  const r = await api('/api/reports/daily', { cookie });
  assert.equal(r.status, 200);
  assert.equal(r.data.type, 'daily');
  assert.ok(Array.isArray(r.data.projects));
  assert.ok(r.data.attendance);
  assert.ok('qty' in r.data.totals);
});

test('weekly report and CSV export work', async () => {
  const cookie = await login('pm@buildpilot.ai', 'PM123!');
  const w = await api('/api/reports/weekly', { cookie });
  assert.equal(w.status, 200);
  assert.equal(w.data.daily_series.length, 7);
  const csv = await api('/api/reports/export?type=activities', { cookie, raw: true });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /csv/);
  assert.match(csv.text, /project/);
  const denied = await api('/api/reports/export?type=costs', { cookie: await login('worker@buildpilot.ai', 'Worker123!'), raw: true });
  assert.equal(denied.status, 403);
});

// ---------------- AI ASSISTANT ----------------
test('AI summary answers from records with percentages', async () => {
  const cookie = await login('pm@buildpilot.ai', 'PM123!');
  const r = await api('/api/ai/chat', { method: 'POST', cookie, body: { message: 'Summarise project performance' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.engine, 'local-analytics');
  assert.match(r.data.reply, /%/);
  assert.match(r.data.reply, /actual recorded values/i);
});

test('AI respects role restrictions on financial questions', async () => {
  const cookie = await login('worker@buildpilot.ai', 'Worker123!');
  const r = await api('/api/ai/chat', { method: 'POST', cookie, body: { message: 'Show me the cost summary and budget' } });
  assert.equal(r.status, 200);
  assert.match(r.data.reply, /does not include access/i, 'worker gets a permission explanation, no figures');
  assert.doesNotMatch(r.data.reply, /RM\s?\d/, 'no money figures leak to worker');
});

test('AI manpower estimate is labelled as estimate', async () => {
  const cookie = await login('pm@buildpilot.ai', 'PM123!');
  const r = await api('/api/ai/chat', { method: 'POST', cookie, body: { message: 'manpower estimate needed for coming works' } });
  assert.equal(r.status, 200);
  assert.match(r.data.reply, /ESTIMATE/i);
});

test('AI conversation history persists per user', async () => {
  const cookie = await login('pm@buildpilot.ai', 'PM123!');
  const h = await api('/api/ai/history', { cookie });
  assert.equal(h.status, 200);
  assert.ok(h.data.messages.length >= 2, 'messages were stored');
});

// ---------------- DASHBOARD / NOTIFICATIONS ----------------
test('dashboard returns metrics, trend and alerts', async () => {
  const cookie = await login('admin@buildpilot.ai', 'Admin123!');
  const r = await api('/api/dashboard', { cookie });
  assert.equal(r.status, 200);
  const m = r.data.metrics;
  assert.ok(m.active_projects >= 1);
  assert.ok(m.overall_completion > 0 && m.overall_completion <= 100);
  assert.equal(r.data.trend.length, 14);
  assert.ok(Array.isArray(r.data.alerts));
  assert.ok(Array.isArray(r.data.recent_activity));
});

test('notifications endpoint returns computed alerts', async () => {
  const cookie = await login('admin@buildpilot.ai', 'Admin123!');
  const r = await api('/api/notifications', { cookie });
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.data.items));
  assert.ok(r.data.items.some((i) => i.type === 'overdue_task') || r.data.items.some((i) => i.type === 'delay'), 'seeded data produces real alerts');
});

// ---------------- ADMIN: USERS, AUDIT, BACKUP ----------------
test('admin can create, list and delete users', async () => {
  const cookie = await login('admin@buildpilot.ai', 'Admin123!');
  const create = await api('/api/users', {
    method: 'POST', cookie,
    body: { name: 'Test Supervisor', email: 'test.sup@example.test', password: 'TestPass123!', role: 'supervisor' },
  });
  assert.equal(create.status, 201, JSON.stringify(create.data));
  const session = await login('test.sup@example.test', 'TestPass123!');
  assert.ok(session, 'new user can sign in');
  const del = await api(`/api/users/${create.data.id}`, { method: 'DELETE', cookie });
  assert.equal(del.status, 200);
  const gone = await api('/api/auth/login', { method: 'POST', body: { email: 'test.sup@example.test', password: 'TestPass123!' } });
  assert.equal(gone.status, 401);
});

test('audit log records actions and is admin-only', async () => {
  const cookie = await login('admin@buildpilot.ai', 'Admin123!');
  const r = await api('/api/audit?limit=50', { cookie });
  assert.equal(r.status, 200);
  assert.ok(r.data.entries.length > 0);
  assert.ok(r.data.entries.some((e) => e.action === 'login'));
  assert.equal((await api('/api/audit', { cookie: await login('supervisor@buildpilot.ai', 'Supervisor123!') })).status, 403);
});

test('backup download produces a JSON snapshot (admin only)', async () => {
  // company admin → company-scoped export
  const cookie = await login('admin@buildpilot.ai', 'Admin123!');
  const r = await api('/api/backup/download', { cookie, raw: true });
  assert.equal(r.status, 200);
  const dump = JSON.parse(r.text);
  assert.ok(dump.tables.users.length >= 5, `company users: ${dump.tables.users.length}`);
  assert.ok(dump.tables.projects.length >= 1);
  // super admin → full export across companies
  const superCookie = await login('super@buildpilot.ai', 'Super123!');
  const full = JSON.parse((await api('/api/backup/download', { cookie: superCookie, raw: true })).text);
  assert.ok(full.tables.users.length >= 7, `all users: ${full.tables.users.length}`);
  assert.equal((await api('/api/backup/download', { cookie: await login('supervisor@buildpilot.ai', 'Supervisor123!') })).status, 403);
});

// ---------------- BUILDING VIEW ----------------
test('building view returns rooms, sections and legend', async () => {
  const cookie = await login('supervisor@buildpilot.ai', 'Supervisor123!');
  const r = await api('/api/building/1', { cookie });
  assert.equal(r.status, 200);
  assert.equal(r.data.buildings.length, 2);
  const towerA = r.data.buildings.find((b) => b.name === 'Tower A');
  assert.equal(towerA.floors.length, 12);
  assert.equal(towerA.floors[0].rooms.length, 6);
  assert.ok(towerA.floors[0].rooms[0].sections.length >= 3, 'rooms have wall/balcony/ceiling sections');
  assert.equal(r.data.legend.length, 4);
  assert.ok(r.data.disclaimer.includes('not an architectural drawing'));

  // status update + cascade
  const room = towerA.floors[0].rooms[0];
  const upd = await api(`/api/building/rooms/${room.id}`, { method: 'PUT', cookie, body: { status: 'in_progress' } });
  assert.equal(upd.status, 200);
  const bad = await api(`/api/building/rooms/${room.id}`, { method: 'PUT', cookie, body: { status: 'purple' } });
  assert.equal(bad.status, 400);
  // worker cannot update status
  const wc = await login('worker@buildpilot.ai', 'Worker123!');
  assert.equal((await api(`/api/building/rooms/${room.id}`, { method: 'PUT', cookie: wc, body: { status: 'completed' } })).status, 403);
});
