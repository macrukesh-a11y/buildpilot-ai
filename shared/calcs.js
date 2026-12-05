// Shared pure calculation helpers — used by the server (authoritative writes),
// the client (display) and the test suite. No side effects.

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Completion % = Completed quantity / Planned quantity × 100 (capped at 100 for display). */
export function completionPct(completed, planned) {
  const p = Number(planned) || 0;
  const c = Number(completed) || 0;
  if (p <= 0) return 0;
  return Math.min(100, round2((c / p) * 100));
}

/** Raw ratio (may exceed 100 when an authorised adjustment allows it). */
export function rawCompletionPct(completed, planned) {
  const p = Number(planned) || 0;
  if (p <= 0) return 0;
  return round2(((Number(completed) || 0) / p) * 100);
}

export function remainingQty(planned, completed) {
  return Math.max(0, round2((Number(planned) || 0) - (Number(completed) || 0)));
}

/**
 * Block completed > planned unless an authorised adjustment is in place.
 * Authorised adjustment = the record carries an authorised flag (set by an
 * administrator with a reason, written to the audit log).
 */
export function validateCompletedQty(completed, planned, authorised = false) {
  const c = Number(completed);
  const p = Number(planned);
  if (!Number.isFinite(c)) return { ok: false, error: 'Completed quantity must be a number.' };
  if (c < 0) return { ok: false, error: 'Completed quantity cannot be negative.' };
  if (!Number.isFinite(p) || p < 0) return { ok: false, error: 'Planned quantity must be a non-negative number.' };
  if (c > p && !authorised) {
    return {
      ok: false,
      error: `Completed quantity (${c}) exceeds planned quantity (${p}). An authorised adjustment is required before this can be saved.`,
    };
  }
  return { ok: true };
}

export const STOCK_SIGN = { opening: 1, receive: 1, issue: -1, adjust: 1 };

/** Closing balance = opening + received − used (+/− authorised adjustments). */
export function closingBalance(movements) {
  return round2(
    (movements || []).reduce((sum, m) => sum + (STOCK_SIGN[m.movement_type] ?? 1) * (Number(m.qty) || 0), 0)
  );
}

export function isLowStock(closing, threshold) {
  const t = Number(threshold);
  if (t === null || t === undefined || !Number.isFinite(t)) return false;
  return Number(closing) < t;
}

export function budgetSummary(budget, actual) {
  const b = round2(Number(budget) || 0);
  const a = round2(Number(actual) || 0);
  const variance = round2(b - a);
  const pctUsed = b > 0 ? round2((a / b) * 100) : 0;
  return { budget: b, actual: a, variance, pctUsed, overBudget: a > b };
}

/** Activity is behind schedule when the planned end has passed with work remaining. */
export function isBehindSchedule(activity, todayISO) {
  if (!activity || !activity.planned_end) return false;
  if (activity.status === 'completed' || activity.status === 'cancelled') return false;
  const today = todayISO || isoDate(new Date());
  if (activity.planned_end >= today) return false;
  return remainingQty(activity.planned_qty, activity.completed_qty) > 0;
}

export function projectBehindSchedule(project, activities, todayISO) {
  if (project.status === 'completed' || project.status === 'cancelled') return false;
  if (project.expected_end_date && project.expected_end_date < (todayISO || isoDate(new Date()))) {
    const totalP = (activities || []).reduce((s, a) => s + (Number(a.planned_qty) || 0), 0);
    const totalC = (activities || []).reduce((s, a) => s + (Number(a.completed_qty) || 0), 0);
    if (totalC < totalP) return true;
  }
  return (activities || []).some((a) => isBehindSchedule(a, todayISO));
}

/** Weighted overall completion across activities: Σ completed / Σ planned × 100. */
export function overallCompletion(activities) {
  const list = activities || [];
  const planned = list.reduce((s, a) => s + (Number(a.planned_qty) || 0), 0);
  const completed = list.reduce((s, a) => s + (Number(a.completed_qty) || 0), 0);
  if (planned <= 0) return 0;
  return Math.min(100, round2((completed / planned) * 100));
}

/** Productivity in qty per worker-day from progress entries. */
export function productivityFromEntries(entries) {
  let qty = 0;
  let workerDays = 0;
  for (const e of entries || []) {
    qty += Number(e.qty) || 0;
    workerDays += (Number(e.worker_count) || 0) * ((Number(e.hours) || 8) / 8);
  }
  if (workerDays <= 0) return null;
  return round2(qty / workerDays);
}

/**
 * Manpower estimate (ESTIMATE — derived from historical productivity).
 * workers = remaining qty / (productivity per worker-day × working days left)
 */
export function manpowerEstimate({ remaining, productivityPerWorkerDay, workingDays }) {
  const r = Number(remaining);
  const prod = Number(productivityPerWorkerDay);
  const days = Number(workingDays);
  if (!(r > 0) || !(prod > 0) || !(days > 0)) return null;
  return Math.max(1, Math.ceil(r / (prod * days)));
}

export function workingDaysBetween(fromISO, toISO) {
  if (!fromISO || !toISO) return 0;
  const a = new Date(fromISO + 'T00:00:00');
  const b = new Date(toISO + 'T00:00:00');
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  let count = 0;
  const cur = new Date(a);
  while (cur <= b) {
    const day = cur.getDay();
    if (day !== 0 && day !== 6) count++;
    cur.setDate(cur.getDate() + 1);
  }
  return count;
}

export function isoDate(d) {
  const dt = d instanceof Date ? d : new Date(d);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDaysISO(iso, days) {
  const dt = new Date(iso + 'T00:00:00');
  dt.setDate(dt.getDate() + days);
  return isoDate(dt);
}

export function quotationTotals(items, taxRate = 0) {
  const subtotal = round2((items || []).reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.price) || 0), 0));
  const taxAmount = round2(subtotal * ((Number(taxRate) || 0) / 100));
  return { subtotal, taxAmount, total: round2(subtotal + taxAmount) };
}
