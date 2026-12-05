// Small HTTP helpers shared by route modules.
// NOTE: must stay synchronous — Express needs the handler function itself,
// not a Promise of one.
export function asyncH(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

/** Validate required non-empty fields; sends 400 and returns null if invalid. */
export function need(res, obj, fields) {
  const missing = fields.filter((f) => obj[f] === undefined || obj[f] === null || String(obj[f]).trim() === '');
  if (missing.length) {
    res.status(400).json({ error: `Missing required field(s): ${missing.join(', ')}.` });
    return null;
  }
  return true;
}

/** Coerce to number with validation; sends 400 and returns null if invalid. */
export function num(res, v, label, { min = -Infinity, max = Infinity } = {}) {
  const n = Number(v);
  if (!Number.isFinite(n)) {
    res.status(400).json({ error: `${label} must be a number.` });
    return null;
  }
  if (n < min || n > max) {
    res.status(400).json({ error: `${label} must be between ${min} and ${max}.` });
    return null;
  }
  return n;
}

export function isoDateOr(res, v, label, { required = false } = {}) {
  if (!v) {
    if (required) {
      res.status(400).json({ error: `${label} is required (YYYY-MM-DD).` });
      return null;
    }
    return undefined;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) {
    res.status(400).json({ error: `${label} must be in YYYY-MM-DD format.` });
    return null;
  }
  return String(v);
}

export function toCSV(rows) {
  if (!rows.length) return '';
  const headers = Object.keys(rows[0]);
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return [headers.join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');
}

export function sendDownload(res, filename, content, type = 'text/csv') {
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(content);
}

/** Standard list endpoint with optional search + limit. */
export function paginate(req) {
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  return { limit, offset };
}
