// Authentication (scrypt password hashing + HMAC-signed session cookies) and
// role-based authorisation middleware. Uses only Node built-ins for crypto.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, get, publicUser, insertAudit } from './db.js';
import { can } from '../shared/permissions.js';

const SECRET_FILE = path.join(DATA_DIR, 'secret.key');
let SECRET;
if (fs.existsSync(SECRET_FILE)) {
  SECRET = fs.readFileSync(SECRET_FILE, 'utf8').trim();
} else {
  SECRET = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(SECRET_FILE, SECRET, { mode: 0o600 });
}

export const SESSION_COOKIE = 'bp_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

// ---------- passwords ----------
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  try {
    const [scheme, salt, hash] = String(stored).split('$');
    if (scheme !== 'scrypt' || !salt || !hash) return false;
    const candidate = crypto.scryptSync(String(password), salt, 64);
    const expected = Buffer.from(hash, 'hex');
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  } catch {
    return false;
  }
}

// ---------- session tokens ----------
function sign(payloadB64) {
  return crypto.createHmac('sha256', SECRET).update(payloadB64).digest('base64url');
}

export function createSessionToken(user) {
  const payload = JSON.stringify({ uid: user.id, exp: Date.now() + SESSION_TTL_MS });
  const b64 = Buffer.from(payload).toString('base64url');
  return `${b64}.${sign(b64)}`;
}

export function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const idx = token.lastIndexOf('.');
  if (idx < 0) return null;
  const b64 = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expected = sign(b64);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

// ---------- cookies ----------
export function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function setSessionCookie(res, token) {
  const secure = res.req.secure || res.req.headers['x-forwarded-proto'] === 'https';
  res.append(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${secure ? '; Secure' : ''}`
  );
}

export function clearSessionCookie(res) {
  res.append('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

// ---------- middleware ----------
export function attachUser(req, res, next) {
  const token = parseCookies(req)[SESSION_COOKIE];
  const payload = verifySessionToken(token);
  if (payload) {
    const user = get('SELECT * FROM users WHERE id = ?', payload.uid);
    if (user && user.status === 'active') {
      req.user = publicUser(user);
      if (req.user.company_id) {
        const c = get('SELECT name FROM companies WHERE id = ?', req.user.company_id);
        req.user.company_name = c ? c.name : null;
      }
    }
  }
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'You are signed out. Please sign in again.' });
  next();
}

export function requirePerm(permission) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'You are signed out. Please sign in again.' });
    if (!can(req.user.role, permission)) {
      return res.status(403).json({
        error: `Your role (${req.user.role}) does not have permission for this action (${permission}).`,
      });
    }
    next();
  };
}

export function audit(req, action, entity, entityId, summary, details) {
  insertAudit({
    userId: req.user?.id ?? null,
    userName: req.user?.name ?? 'system',
    action,
    entity,
    entityId,
    summary,
    details,
  });
}

// Standard validation error responder
export function badRequest(res, message) {
  return res.status(400).json({ error: message });
}
