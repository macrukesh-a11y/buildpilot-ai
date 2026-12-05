// Display formatting helpers.
export function rm(n, decimals = 0) {
  const v = Number(n) || 0;
  return `RM ${v.toLocaleString('en-MY', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

export function num(n, decimals = 1) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('en-MY', { maximumFractionDigits: decimals });
}

export function pct(n, decimals = 0) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '—';
  return `${v.toFixed(decimals)}%`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function fmtDateShort(iso) {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${fmtDate(iso)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function timeAgo(iso) {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return fmtDate(iso);
}

export function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

export function dateNDaysAgo(n) {
  const d = new Date(Date.now() - n * 86400000);
  return d.toISOString().slice(0, 10);
}

export function initials(name) {
  return String(name || '?')
    .split(/\s+/).filter(Boolean)
    .slice(0, 2).map((w) => w[0].toUpperCase()).join('');
}

export const STATUS_COLORS = {
  // work / room statuses → badge class
  completed: 'green', in_progress: 'yellow', not_started: 'red', not_updated: 'grey',
  planning: 'blue', on_hold: 'grey', cancelled: 'grey',
  todo: 'blue', done: 'green', delayed: 'red',
  open: 'red', closed: 'green', resolved: 'green', investigating: 'yellow', reported: 'yellow',
  draft: 'grey', sent: 'blue', approved: 'green', rejected: 'red',
  present: 'green', absent: 'red', leave: 'purple', half_day: 'yellow',
  low: 'grey', medium: 'yellow', high: 'red', critical: 'red',
  active: 'green', inactive: 'grey',
  urgent: 'red',
  'in-progress': 'yellow',
};

export function statusLabel(s) {
  if (!s) return '—';
  return String(s).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function badge(status, label) {
  const cls = STATUS_COLORS[status] || 'grey';
  return <span className={`badge ${cls}`}>{label || statusLabel(status)}</span>;
}

/** Plain coloured chip for arbitrary text (roles, categories…). */
export function chip(text, color = 'blue', variant = '') {
  return <span className={`badge ${color} ${variant}`.trim()}>{text}</span>;
}

export const CATEGORY_LABELS = {
  painting: 'Painting',
  waterproofing: 'Waterproofing',
  roof_repair: 'Roof Repair',
  rope_access: 'Rope Access',
  glass_cleaning: 'Glass Cleaning',
  glass_facade: 'Glass & Facade',
  acp: 'ACP Works',
  external_wall_repair: 'External Wall Repair',
  building_maintenance: 'Building Maintenance',
  general_rectification: 'General Rectification',
};

export const ROLE_LABELS = {
  super_admin: 'Super Administrator',
  company_admin: 'Company Administrator',
  management: 'Management',
  project_manager: 'Project Manager',
  supervisor: 'Supervisor',
  worker: 'Worker',
};
