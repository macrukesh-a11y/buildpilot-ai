// Shared permission matrix — imported by BOTH the server (enforced) and the
// client (nav / button visibility). Single source of truth.
// Roles: super_admin, company_admin, management, project_manager, supervisor, worker

export const ROLES = ['super_admin', 'company_admin', 'management', 'project_manager', 'supervisor', 'worker'];

export const ROLE_LABELS = {
  super_admin: 'Super Administrator',
  company_admin: 'Company Administrator',
  management: 'Management',
  project_manager: 'Project Manager',
  supervisor: 'Supervisor',
  worker: 'Worker',
};

const ALL = [...ROLES];
const ADMINS = ['super_admin', 'company_admin'];
const LEADS = ['super_admin', 'company_admin', 'project_manager', 'supervisor'];
const SITE = ['super_admin', 'company_admin', 'project_manager', 'supervisor'];
const VIEWERS = ['super_admin', 'company_admin', 'management', 'project_manager', 'supervisor'];

// permission key -> roles allowed
export const MATRIX = {
  // platform / company administration
  'platform.manage': ['super_admin'],
  'companies.manage': ['super_admin'],
  'company.manage': ADMINS,
  'users.manage': ADMINS,
  'audit.view': ADMINS,
  'backup.manage': ADMINS,
  'settings.manage': ADMINS,

  // dashboard & navigation
  'dashboard.view': ALL,

  // projects
  'projects.view': VIEWERS,
  'projects.manage': LEADS,
  'projects.delete': ['super_admin', 'company_admin'],

  // construction progress
  'progress.view': ALL,
  'progress.manage': SITE,
  'progress.enter': [...SITE, 'worker'],
  'progress.adjust': ADMINS, // authorise completed > planned / re-baseline planned qty

  // tasks & schedule
  'tasks.view': ALL,
  'tasks.manage': LEADS,
  'tasks.update.own': ALL,

  // building visualisation
  'building.view': ALL,
  'building.manage': SITE,

  // workforce
  'workforce.view': ALL, // workers see only their own profile/attendance
  'workforce.manage': SITE,
  'attendance.mark': SITE,

  // inventory
  'inventory.view': VIEWERS,
  'inventory.manage': SITE,

  // financials
  'costs.view': VIEWERS,
  'costs.manage': SITE,
  'budgets.view': VIEWERS,
  'budgets.manage': [...ADMINS, 'management'],
  'payments.manage': SITE,
  'quotations.view': VIEWERS,
  'quotations.manage': SITE,
  'quotations.approve': [...ADMINS, 'management'],

  // quality & safety
  'quality.view': ALL,
  'quality.manage': SITE,
  'quality.report': ALL,

  // reports
  'reports.view': ALL,
  'reports.generate': VIEWERS,
  'exports.generate': VIEWERS,

  // AI assistant
  'ai.use': ALL,

  // profile
  'profile.manage': ALL,
};

export function can(role, permission) {
  const allowed = MATRIX[permission];
  if (!allowed) return false;
  return allowed.includes(role);
}

export function permissionsFor(role) {
  return Object.fromEntries(Object.entries(MATRIX).map(([k, roles]) => [k, roles.includes(role)]));
}
