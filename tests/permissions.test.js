// Permission matrix tests — every role has an explicit grant set and
// sensitive capabilities are restricted as designed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLES, MATRIX, can, permissionsFor, ROLE_LABELS } from '../shared/permissions.js';

test('all six roles are defined with labels', () => {
  assert.deepEqual(ROLES, ['super_admin', 'company_admin', 'management', 'project_manager', 'supervisor', 'worker']);
  for (const r of ROLES) assert.ok(ROLE_LABELS[r], `label missing for ${r}`);
});

test('every permission grants at least one role and only known roles', () => {
  for (const [perm, roles] of Object.entries(MATRIX)) {
    assert.ok(Array.isArray(roles) && roles.length > 0, `${perm} grants nobody`);
    for (const r of roles) assert.ok(ROLES.includes(r), `${perm} grants unknown role ${r}`);
  }
});

test('super_admin holds every permission', () => {
  for (const perm of Object.keys(MATRIX)) {
    assert.equal(can('super_admin', perm), true, `super_admin missing ${perm}`);
  }
});

test('worker is blocked from sensitive capabilities', () => {
  const denied = [
    'users.manage', 'settings.manage', 'audit.view', 'backup.manage',
    'projects.manage', 'projects.delete', 'progress.adjust', 'progress.manage',
    'inventory.view', 'inventory.manage', 'costs.view', 'costs.manage',
    'budgets.manage', 'quotations.view', 'quotations.manage', 'quotations.approve',
    'attendance.mark', 'workforce.manage', 'quality.manage', 'tasks.manage',
    'progress.adjust', 'company.manage',
  ];
  for (const perm of denied) assert.equal(can('worker', perm), false, `worker must NOT have ${perm}`);
});

test('worker keeps the capabilities a site worker needs', () => {
  const allowed = ['dashboard.view', 'progress.view', 'progress.enter', 'tasks.view', 'tasks.update.own', 'quality.report', 'ai.use', 'building.view', 'profile.manage'];
  for (const perm of allowed) assert.equal(can('worker', perm), true, `worker should have ${perm}`);
});

test('unknown permission is denied for everyone', () => {
  for (const r of ROLES) assert.equal(can(r, 'does.not.exist'), false);
});

test('quotation approval is limited to management/admin', () => {
  assert.equal(can('management', 'quotations.approve'), true);
  assert.equal(can('company_admin', 'quotations.approve'), true);
  assert.equal(can('project_manager', 'quotations.approve'), false);
  assert.equal(can('supervisor', 'quotations.approve'), false);
});

test('authorised progress adjustments are administrator-only', () => {
  assert.equal(can('administrator', 'progress.adjust'), false, 'old role name no longer exists');
  assert.equal(can('super_admin', 'progress.adjust'), true);
  assert.equal(can('company_admin', 'progress.adjust'), true);
  assert.equal(can('project_manager', 'progress.adjust'), false);
  assert.equal(can('supervisor', 'progress.adjust'), false);
});

test('permissionsFor returns a boolean map for the client', () => {
  const map = permissionsFor('supervisor');
  assert.equal(map['projects.manage'], true);
  assert.equal(map['users.manage'], false);
  assert.equal(Object.values(map).every((v) => typeof v === 'boolean'), true);
});
