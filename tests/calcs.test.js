// Unit tests for shared calculation helpers (used by server + client).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  completionPct, rawCompletionPct, remainingQty, validateCompletedQty,
  closingBalance, isLowStock, budgetSummary, isBehindSchedule, projectBehindSchedule,
  overallCompletion, productivityFromEntries, manpowerEstimate, workingDaysBetween,
  quotationTotals, round2, addDaysISO, isoDate,
} from '../shared/calcs.js';

test('completionPct = completed / planned × 100', () => {
  assert.equal(completionPct(50, 100), 50);
  assert.equal(completionPct(0, 100), 0);
  assert.equal(completionPct(100, 100), 100);
  assert.equal(completionPct(75.5, 100), 75.5);
  assert.equal(completionPct(10, 0), 0, 'planned 0 → 0% (no divide by zero)');
});

test('completionPct caps display at 100 but rawCompletionPct does not', () => {
  assert.equal(completionPct(120, 100), 100);
  assert.equal(rawCompletionPct(120, 100), 120);
});

test('remainingQty never goes negative', () => {
  assert.equal(remainingQty(100, 40), 60);
  assert.equal(remainingQty(100, 140), 0);
  assert.equal(remainingQty(0, 0), 0);
});

test('validateCompletedQty blocks completed > planned without authorisation', () => {
  assert.equal(validateCompletedQty(90, 100).ok, true);
  assert.equal(validateCompletedQty(100, 100).ok, true);
  const blocked = validateCompletedQty(110, 100, false);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /exceeds planned/i);
  assert.equal(validateCompletedQty(110, 100, true).ok, true, 'authorised adjustment allows it');
  assert.equal(validateCompletedQty(-5, 100).ok, false, 'negative rejected');
  assert.equal(validateCompletedQty('abc', 100).ok, false, 'non-numeric rejected');
});

test('closing balance = opening + received − used (+adjustments)', () => {
  const movs = [
    { movement_type: 'opening', qty: 100 },
    { movement_type: 'receive', qty: 50 },
    { movement_type: 'issue', qty: 30 },
    { movement_type: 'issue', qty: 20 },
    { movement_type: 'adjust', qty: -5 },
  ];
  assert.equal(closingBalance(movs), 95);
  assert.equal(closingBalance([]), 0);
});

test('isLowStock compares closing against threshold', () => {
  assert.equal(isLowStock(10, 50), true);
  assert.equal(isLowStock(50, 50), false, 'equal to threshold is not low');
  assert.equal(isLowStock(49.99, 50), true);
  assert.equal(isLowStock(10, null), false, 'no threshold → no alert');
});

test('budgetSummary computes variance and over-budget flag', () => {
  const s = budgetSummary(100000, 80000);
  assert.equal(s.variance, 20000);
  assert.equal(s.pctUsed, 80);
  assert.equal(s.overBudget, false);
  const over = budgetSummary(100000, 120000);
  assert.equal(over.overBudget, true);
  assert.equal(over.variance, -20000);
});

test('isBehindSchedule: past planned end with remaining work', () => {
  const today = '2026-12-05';
  assert.equal(isBehindSchedule({ planned_end: '2026-12-01', planned_qty: 100, completed_qty: 60, status: 'in_progress' }, today), true);
  assert.equal(isBehindSchedule({ planned_end: '2026-12-01', planned_qty: 100, completed_qty: 100, status: 'completed' }, today), false);
  assert.equal(isBehindSchedule({ planned_end: '2026-12-20', planned_qty: 100, completed_qty: 10, status: 'in_progress' }, today), false, 'still within dates');
  assert.equal(isBehindSchedule({ planned_end: '2026-12-01', planned_qty: 100, completed_qty: 100, status: 'in_progress' }, today), false, 'no remaining work');
});

test('projectBehindSchedule detects late project with incomplete work', () => {
  const today = '2026-12-05';
  assert.equal(projectBehindSchedule({ status: 'in_progress', expected_end_date: '2026-12-01' }, [{ planned_qty: 100, completed_qty: 90 }], today), true);
  assert.equal(projectBehindSchedule({ status: 'completed', expected_end_date: '2026-12-01' }, [], today), false);
});

test('overallCompletion is quantity-weighted', () => {
  const pct = overallCompletion([
    { planned_qty: 100, completed_qty: 100 },
    { planned_qty: 300, completed_qty: 100 },
  ]);
  assert.equal(pct, 50, '200/400 = 50% (not average of 100% and 33%)');
  assert.equal(overallCompletion([]), 0);
});

test('productivityFromEntries = qty per worker-day', () => {
  const prod = productivityFromEntries([
    { qty: 40, worker_count: 4, hours: 8 },
    { qty: 60, worker_count: 6, hours: 8 },
  ]);
  assert.equal(prod, 10, '100 qty / 10 worker-days');
  const withOT = productivityFromEntries([{ qty: 44, worker_count: 4, hours: 10 }]);
  assert.equal(withOT, round2(44 / 5), '10h day counts as 1.25 worker-days');
  assert.equal(productivityFromEntries([]), null);
});

test('manpowerEstimate = remaining ÷ (productivity × working days), min 1', () => {
  assert.equal(manpowerEstimate({ remaining: 600, productivityPerWorkerDay: 10, workingDays: 6 }), 10);
  assert.equal(manpowerEstimate({ remaining: 10, productivityPerWorkerDay: 10, workingDays: 6 }), 1, 'never below 1');
  assert.equal(manpowerEstimate({ remaining: 0, productivityPerWorkerDay: 10, workingDays: 6 }), null, 'nothing left → no estimate');
  assert.equal(manpowerEstimate({ remaining: 100, productivityPerWorkerDay: 0, workingDays: 6 }), null, 'no productivity data → no guess');
});

test('workingDaysBetween counts weekdays inclusive', () => {
  // 2026-12-05 is Saturday; Mon 7 → Fri 11 = 5 weekdays
  assert.equal(workingDaysBetween('2026-12-07', '2026-12-11'), 5);
  assert.equal(workingDaysBetween('2026-12-05', '2026-12-06'), 0, 'weekend only');
});

test('quotationTotals computes subtotal, tax and total', () => {
  const t = quotationTotals([{ qty: 10, price: 100 }, { qty: 5, price: 200 }], 8);
  assert.equal(t.subtotal, 2000);
  assert.equal(t.taxAmount, 160);
  assert.equal(t.total, 2160);
});

test('date helpers are ISO-safe', () => {
  assert.equal(isoDate(new Date('2026-12-05T12:00:00')), '2026-12-05');
  assert.equal(addDaysISO('2026-12-31', 1), '2027-01-01');
  assert.equal(addDaysISO('2026-03-01', -1), '2026-02-28');
});
