// System routes: authentication, users, companies, settings, audit, backups,
// and the computed notifications/alerts feed.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { all, get, run, insertAudit, getSetting, setSetting, publicUser, DATA_DIR, BACKUP_DIR } from '../db.js';
import {
  hashPassword, verifyPassword, createSessionToken, setSessionCookie, clearSessionCookie,
  requireAuth, requirePerm, audit, badRequest,
} from '../auth.js';
import { can, permissionsFor, ROLES, ROLE_LABELS } from '../../shared/permissions.js';
import { asyncH, need, sendDownload } from '../util.js';
import { isLowStock, closingBalance, isBehindSchedule } from '../../shared/calcs.js';

const router = express.Router();

// simple login brute-force protection (in-memory)
const attempts = new Map();
function tooManyAttempts(key) {
  const rec = attempts.get(key);
  if (!rec) return false;
  if (rec.until > Date.now()) return true;
  if (rec.count >= 5) { attempts.delete(key); return false; }
  return false;
}
function recordAttempt(key) {
  const rec = attempts.get(key) || { count: 0, until: 0 };
  rec.count += 1;
  if (rec.count >= 5) rec.until = Date.now() + 15 * 60 * 1000;
  attempts.set(key, rec);
}
function clearAttempts(key) { attempts.delete(key); }

// ---------------- AUTH ----------------
router.post('/auth/login', asyncH(async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return badRequest(res, 'Email and password are required.');
  const key = `${String(email).toLowerCase()}|${req.ip}`;
  if (tooManyAttempts(key)) {
    return res.status(429).json({ error: 'Too many failed sign-in attempts. Please wait 15 minutes and try again.' });
  }
  const user = get('SELECT * FROM users WHERE lower(email) = lower(?)', String(email).trim());
  if (!user || !verifyPassword(password, user.password_hash)) {
    recordAttempt(key);
    insertAudit({ action: 'login_failed', entity: 'user', entityId: user?.id ?? null, summary: `Failed sign-in for ${email}`, details: { ip: req.ip } });
    return res.status(401).json({ error: 'Incorrect email or password.' });
  }
  if (user.status !== 'active') return res.status(403).json({ error: 'This account has been deactivated. Contact your administrator.' });
  clearAttempts(key);
  setSessionCookie(res, createSessionToken(user));
  insertAudit({
    company_id: user.company_id, userId: user.id, userName: user.name,
    action: 'login', entity: 'user', entityId: user.id, summary: `${user.name} signed in`,
  });
  const u = publicUser(user);
  if (u.company_id) {
    const c = get('SELECT name FROM companies WHERE id = ?', u.company_id);
    u.company_name = c ? c.name : null;
  }
  res.json({ user: u, permissions: permissionsFor(u.role) });
}));

router.post('/auth/logout', (req, res) => {
  if (req.user) audit(req, 'logout', 'user', req.user.id, `${req.user.name} signed out`);
  clearSessionCookie(res);
  res.json({ ok: true });
});

router.get('/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user, permissions: permissionsFor(req.user.role), roles: ROLES, roleLabels: ROLE_LABELS });
});

router.post('/auth/password', requireAuth, asyncH(async (req, res) => {
  const { current_password, new_password } = req.body || {};
  if (!current_password || !new_password) return badRequest(res, 'Current and new password are required.');
  if (String(new_password).length < 8) return badRequest(res, 'New password must be at least 8 characters.');
  const row = get('SELECT * FROM users WHERE id = ?', req.user.id);
  if (!verifyPassword(current_password, row.password_hash)) return badRequest(res, 'Current password is incorrect.');
  run('UPDATE users SET password_hash = ?, updated_at = strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\') WHERE id = ?', hashPassword(new_password), req.user.id);
  audit(req, 'password_change', 'user', req.user.id, 'Password changed');
  res.json({ ok: true });
}));

// Self-service profile update (name / email) — any signed-in user, own record only.
router.put('/auth/profile', requireAuth, asyncH(async (req, res) => {
  const b = req.body || {};
  const name = b.name !== undefined ? String(b.name).trim() : undefined;
  const email = b.email !== undefined ? String(b.email).trim().toLowerCase() : undefined;
  if (name !== undefined && !name) return badRequest(res, 'Name cannot be empty.');
  if (email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return badRequest(res, 'Enter a valid email address.');
  if (email) {
    const clash = get('SELECT id FROM users WHERE lower(email) = lower(?) AND id != ?', email, req.user.id);
    if (clash) return res.status(409).json({ error: 'That email is already in use by another account.' });
  }
  run(
    `UPDATE users SET name = COALESCE(?, name), email = COALESCE(?, email),
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    name ?? null, email ?? null, req.user.id
  );
  audit(req, 'profile_update', 'user', req.user.id, 'Updated own profile');
  const fresh = publicUser(get('SELECT * FROM users WHERE id = ?', req.user.id));
  res.json({ user: fresh });
}));

// ---------------- NOTIFICATIONS (computed live from records) ----------------
router.get('/notifications', requireAuth, asyncH(async (req, res) => {
  const u = req.user;
  const today = new Date().toISOString().slice(0, 10);
  const items = [];

  const companyProjects = u.role === 'super_admin'
    ? all('SELECT * FROM projects')
    : all('SELECT * FROM projects WHERE company_id = ?', u.company_id);
  const pids = companyProjects.map((p) => p.id);

  // overdue tasks
  if (pids.length) {
    const overdue = all(
      `SELECT t.id, t.title, t.due_date, t.priority, p.name AS project_name FROM tasks t
       JOIN projects p ON p.id = t.project_id
       WHERE t.status IN ('todo','in_progress') AND t.due_date < ? AND t.project_id IN (${pids.map(() => '?').join(',')})
       ${u.role === 'worker' ? 'AND t.assignee_id = ?' : ''}
       ORDER BY t.due_date LIMIT 8`,
      today, ...pids, ...(u.role === 'worker' ? [u.id] : [])
    );
    for (const t of overdue) {
      items.push({ type: 'overdue_task', severity: t.priority === 'urgent' || t.priority === 'high' ? 'high' : 'medium',
        title: 'Overdue task', body: `${t.title} was due ${t.due_date} (${t.project_name})`, link: '/tasks' });
    }

    // behind-schedule activities
    if (can(u.role, 'progress.view')) {
      const acts = all(
        `SELECT id, title, planned_end, planned_qty, completed_qty, project_id FROM work_activities
         WHERE project_id IN (${pids.map(() => '?').join(',')}) AND status != 'completed'`,
        ...pids
      ).filter((a) => isBehindSchedule(a, today));
      for (const a of acts.slice(0, 6)) {
        items.push({ type: 'delay', severity: 'high', title: 'Work behind schedule',
          body: `${a.title} — planned end ${a.planned_end} passed with work remaining`, link: '/progress' });
      }
    }
  }

  // low stock
  if (can(u.role, 'inventory.view')) {
    const mats = u.role === 'super_admin' ? all('SELECT * FROM materials') : all('SELECT * FROM materials WHERE company_id = ?', u.company_id);
    const matIds = mats.map((m) => m.id);
    if (matIds.length) {
      const movs = all(`SELECT * FROM stock_movements WHERE material_id IN (${matIds.map(() => '?').join(',')})`, ...matIds);
      for (const m of mats) {
        const bal = closingBalance(movs.filter((x) => x.material_id === m.id));
        if (isLowStock(bal, m.low_stock_threshold)) {
          items.push({ type: 'low_stock', severity: 'medium', title: 'Low stock alert',
            body: `${m.name}: ${bal} ${m.unit} left (minimum ${m.low_stock_threshold})`, link: '/inventory' });
        }
      }
    }
  }

  // defects / safety / quotations
  if (pids.length) {
    const defs = all(
      `SELECT d.title, d.severity, p.name AS project_name FROM defects d JOIN projects p ON p.id = d.project_id
       WHERE d.status != 'closed' AND d.severity IN ('high','critical') AND d.project_id IN (${pids.map(() => '?').join(',')}) LIMIT 5`,
      ...pids
    );
    for (const x of defs) items.push({ type: 'defect', severity: 'high', title: 'Open high-severity defect', body: `${x.title} (${x.project_name})`, link: '/quality' });

    const obs = all(
      `SELECT s.title, s.risk_level, p.name AS project_name FROM safety_observations s JOIN projects p ON p.id = s.project_id
       WHERE s.status = 'open' AND s.risk_level = 'high' AND s.project_id IN (${pids.map(() => '?').join(',')}) LIMIT 5`,
      ...pids
    );
    for (const x of obs) items.push({ type: 'safety', severity: 'high', title: 'Open high-risk safety observation', body: `${x.title} (${x.project_name})`, link: '/quality' });

    if (can(u.role, 'quotations.approve')) {
      const quotes = all(
        `SELECT quote_number, title, total FROM quotations WHERE status = 'sent' AND company_id = ? LIMIT 5`,
        u.company_id
      );
      for (const q of quotes) items.push({ type: 'quotation', severity: 'medium', title: 'Quotation awaiting approval', body: `${q.quote_number} — ${q.title} (RM ${q.total.toLocaleString()})`, link: '/financials' });
    }

    // milestone: project expected end within 14 days
    const soon = companyProjects.filter((p) => p.status === 'in_progress' && p.expected_end_date && p.expected_end_date >= today && p.expected_end_date <= new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10));
    for (const p of soon) items.push({ type: 'milestone', severity: 'medium', title: 'Project deadline approaching', body: `${p.name} expected completion ${p.expected_end_date}`, link: '/projects' });
  }

  items.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'high' ? -1 : 1));
  res.json({ items, generated_at: new Date().toISOString() });
}));

// ---------------- USERS (company admins & super admin) ----------------
router.get('/users', requireAuth, requirePerm('users.manage'), asyncH(async (req, res) => {
  const rows = req.user.role === 'super_admin'
    ? all('SELECT id, company_id, email, name, role, phone, status, worker_profile_id, created_at FROM users ORDER BY name')
    : all('SELECT id, company_id, email, name, role, phone, status, worker_profile_id, created_at FROM users WHERE company_id = ? ORDER BY name', req.user.company_id);
  res.json({ users: rows });
}));

router.post('/users', requireAuth, requirePerm('users.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['name', 'email', 'password', 'role'])) return;
  if (!ROLES.includes(b.role)) return badRequest(res, 'Invalid role.');
  if (String(b.password).length < 8) return badRequest(res, 'Password must be at least 8 characters.');
  if (b.role === 'super_admin' && req.user.role !== 'super_admin') return badRequest(res, 'Only a Super Administrator can create Super Administrators.');
  let companyId = b.company_id ?? req.user.company_id;
  if (req.user.role !== 'super_admin') companyId = req.user.company_id;
  if (b.role !== 'super_admin' && !companyId) return badRequest(res, 'A company must be selected for this role.');
  if (get('SELECT id FROM users WHERE lower(email) = lower(?)', String(b.email).trim())) {
    return res.status(409).json({ error: 'A user with this email already exists.' });
  }
  const id = run(`INSERT INTO users (company_id, email, name, password_hash, role, phone, status)
                  VALUES (?, ?, ?, ?, ?, ?, 'active')`,
    companyId, String(b.email).trim().toLowerCase(), String(b.name).trim(), hashPassword(b.password), b.role, b.phone || '').lastInsertRowid;
  // auto-create worker profile for worker role
  if (b.role === 'worker' && companyId) {
    const pid = run(`INSERT INTO worker_profiles (company_id, user_id, name, trade, skill_level, daily_rate)
                     VALUES (?, ?, ?, ?, ?, 0)`, companyId, id, String(b.name).trim(), b.trade || 'Painter', 'skilled').lastInsertRowid;
    run('UPDATE users SET worker_profile_id = ? WHERE id = ?', pid, id);
  }
  audit(req, 'user_create', 'user', id, `Created user ${b.email} (${b.role})`);
  res.status(201).json({ id });
}));

router.put('/users/:id', requireAuth, requirePerm('users.manage'), asyncH(async (req, res) => {
  const id = Number(req.params.id);
  const target = get('SELECT * FROM users WHERE id = ?', id);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (req.user.role !== 'super_admin' && target.company_id !== req.user.company_id) return res.status(403).json({ error: 'This user belongs to another company.' });
  const b = req.body || {};
  if (id === req.user.id && (b.role !== undefined && b.role !== target.role || b.status !== undefined && b.status !== target.status)) {
    return badRequest(res, 'You cannot change your own role or status.');
  }
  if (b.role !== undefined) {
    if (!ROLES.includes(b.role)) return badRequest(res, 'Invalid role.');
    if (b.role === 'super_admin' && req.user.role !== 'super_admin') return badRequest(res, 'Only a Super Administrator can assign that role.');
  }
  if (b.status !== undefined && !['active', 'inactive'].includes(b.status)) return badRequest(res, 'Invalid status.');
  if (b.password) {
    if (String(b.password).length < 8) return badRequest(res, 'Password must be at least 8 characters.');
    run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(b.password), id);
  }
  run(
    `UPDATE users SET name = COALESCE(?, name), role = COALESCE(?, role), phone = COALESCE(?, phone),
      status = COALESCE(?, status), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    b.name ?? null, b.role ?? null, b.phone ?? null, b.status ?? null, id
  );
  audit(req, 'user_update', 'user', id, `Updated user ${target.email}`);
  res.json({ ok: true });
}));

router.delete('/users/:id', requireAuth, requirePerm('users.manage'), asyncH(async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) return badRequest(res, 'You cannot delete your own account.');
  const target = get('SELECT * FROM users WHERE id = ?', id);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (req.user.role !== 'super_admin' && target.company_id !== req.user.company_id) return res.status(403).json({ error: 'This user belongs to another company.' });
  if (target.role === 'company_admin') {
    const remaining = get(
      `SELECT COUNT(*) c FROM users WHERE company_id = ? AND role IN ('company_admin') AND status = 'active' AND id != ?`,
      target.company_id, id
    ).c;
    if (remaining === 0) return badRequest(res, 'Cannot remove the last active administrator of a company.');
  }
  run('DELETE FROM users WHERE id = ?', id);
  audit(req, 'user_delete', 'user', id, `Deleted user ${target.email}`);
  res.json({ ok: true });
}));

// ---------------- COMPANIES ----------------
router.get('/companies', requireAuth, requirePerm('company.manage'), asyncH(async (req, res) => {
  const rows = req.user.role === 'super_admin'
    ? all('SELECT * FROM companies ORDER BY name')
    : all('SELECT * FROM companies WHERE id = ?', req.user.company_id);
  res.json({ companies: rows });
}));

router.post('/companies', requireAuth, requirePerm('companies.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  if (!need(res, b, ['name'])) return;
  const id = run('INSERT INTO companies (name, registration_no, address, phone, email) VALUES (?, ?, ?, ?, ?)',
    b.name, b.registration_no || '', b.address || '', b.phone || '', b.email || '').lastInsertRowid;
  audit(req, 'company_create', 'company', id, `Created company ${b.name}`);
  res.status(201).json({ id });
}));

router.put('/companies/:id', requireAuth, requirePerm('company.manage'), asyncH(async (req, res) => {
  const id = Number(req.params.id);
  const target = get('SELECT * FROM companies WHERE id = ?', id);
  if (!target) return res.status(404).json({ error: 'Company not found.' });
  if (req.user.role !== 'super_admin' && target.id !== req.user.company_id) return badRequest(res, 'You can only edit your own company.');
  const b = req.body || {};
  run(`UPDATE companies SET name = COALESCE(?, name), registration_no = COALESCE(?, registration_no),
       address = COALESCE(?, address), phone = COALESCE(?, phone), email = COALESCE(?, email),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`,
    b.name ?? null, b.registration_no ?? null, b.address ?? null, b.phone ?? null, b.email ?? null, id);
  audit(req, 'company_update', 'company', id, `Updated company ${target.name}`);
  res.json({ ok: true });
}));

// ---------------- SETTINGS ----------------
router.get('/settings', requireAuth, asyncH(async (req, res) => {
  const rows = all('SELECT key, value FROM settings ORDER BY key');
  res.json({ settings: Object.fromEntries(rows.map((r) => [r.key, r.value])) });
}));

router.put('/settings', requireAuth, requirePerm('settings.manage'), asyncH(async (req, res) => {
  const b = req.body || {};
  const allowed = ['stock.low_alert', 'tasks.reminders', 'milestones.notify', 'ai.engine', 'report.footer'];
  let count = 0;
  for (const [k, v] of Object.entries(b)) {
    if (!allowed.includes(k)) continue;
    setSetting(k, v);
    count++;
  }
  audit(req, 'settings_update', 'settings', null, `Updated ${count} setting(s)`);
  res.json({ ok: true, updated: count });
}));

// ---------------- AUDIT ----------------
router.get('/audit', requireAuth, requirePerm('audit.view'), asyncH(async (req, res) => {
  const limit = Math.min(500, Number(req.query.limit) || 200);
  const rows = req.user.role === 'super_admin'
    ? all('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?', limit)
    : all('SELECT * FROM audit_log WHERE company_id = ? OR company_id IS NULL ORDER BY id DESC LIMIT ?', req.user.company_id, limit);
  res.json({ entries: rows });
}));

// ---------------- BACKUP ----------------
function dumpDatabase(companyId = null) {
  const tables = all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map((r) => r.name);
  const out = { exported_at: new Date().toISOString(), tables: {} };
  for (const t of tables) {
    if (companyId != null) {
      const cols = all(`PRAGMA table_info(${t})`).map((c) => c.name);
      if (cols.includes('company_id')) {
        out.tables[t] = all(`SELECT * FROM ${t} WHERE company_id = ?`, companyId);
      } else if (cols.includes('project_id')) {
        out.tables[t] = all(`SELECT * FROM ${t} WHERE project_id IN (SELECT id FROM projects WHERE company_id = ?)`, companyId);
      } else if (t === 'projects') {
        out.tables[t] = all('SELECT * FROM projects WHERE company_id = ?', companyId);
      } else if (t === 'users') {
        out.tables[t] = all('SELECT id, company_id, email, name, role, phone, status, created_at FROM users WHERE company_id = ?', companyId);
      } else if (t === 'audit_log') {
        out.tables[t] = all('SELECT * FROM audit_log WHERE company_id = ?', companyId);
      } else if (t === 'settings') {
        out.tables[t] = all('SELECT * FROM settings');
      } else {
        out.tables[t] = [];
      }
    } else if (t === 'users') {
      out.tables[t] = all('SELECT id, company_id, email, name, role, phone, status, created_at FROM users');
    } else {
      out.tables[t] = all(`SELECT * FROM ${t}`);
    }
  }
  return out;
}

router.get('/backup/download', requireAuth, requirePerm('backup.manage'), asyncH(async (req, res) => {
  const companyId = req.user.role === 'super_admin' ? null : req.user.company_id;
  const dump = dumpDatabase(companyId);
  const stamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-');
  audit(req, 'backup_download', 'backup', null, 'Downloaded database backup');
  sendDownload(res, `buildpilot-backup-${stamp}.json`, JSON.stringify(dump, null, 2), 'application/json');
}));

router.post('/backup/run', requireAuth, requirePerm('backup.manage'), asyncH(async (req, res) => {
  const dump = dumpDatabase(null);
  const stamp = new Date().toISOString().slice(0, 10);
  const file = path.join(BACKUP_DIR, `backup-${stamp}.json`);
  fs.writeFileSync(file, JSON.stringify(dump));
  // keep last 7 daily backups
  const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith('backup-')).sort();
  for (const f of files.slice(0, Math.max(0, files.length - 7))) fs.rmSync(path.join(BACKUP_DIR, f), { force: true });
  audit(req, 'backup_run', 'backup', null, 'Manual backup written');
  res.json({ ok: true, file: path.basename(file), size: fs.statSync(file).size });
}));

router.get('/backup/list', requireAuth, requirePerm('backup.manage'), asyncH(async (req, res) => {
  const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith('backup-'))
    .map((f) => ({ name: f, size: fs.statSync(path.join(BACKUP_DIR, f)).size }))
    .sort().reverse();
  res.json({ files });
}));

// database file path helper (used by index.js on startup for daily snapshot)
export function dailySnapshot() {
  try {
    const dump = dumpDatabase(null);
    const stamp = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(path.join(BACKUP_DIR, `backup-${stamp}.json`), JSON.stringify(dump));
  } catch (e) {
    console.error('Daily snapshot failed:', e.message);
  }
  void DATA_DIR;
}

export default router;
