# BuildPilot AI — Construction Management PWA

Professional construction management platform for painting, waterproofing, roof repair, rope access,
glass/facade, ACP and general maintenance contractors. Works as an installable PWA on iPhone, Android
and desktop browsers, with a single-server deployment (API + built UI on one port).

> **Fictional demo data** — the seeded project *Fraser Place – Painting Works* and all its records are
> fictional test data.

---

## Quick start (production mode)

```bash
# 1. Requirements: Node.js 20+ (no external services, no paid APIs)
npm install

# 2. Seed the demo database (two companies, 7 users, full demo project)
npm run seed

# 3. Build the frontend and start (serves UI + API on port 3000)
npm run build
npm start
```

Open **http://localhost:3000** — log in with any demo account below.

### Development mode

```bash
npm run dev        # Vite dev server on :5173 (proxies /api → :3000)
# in another terminal:
node server/index.js   # API on :3000 (auto-builds dist if missing)
```

### Demo accounts (from `npm run seed`)

| Role | Email | Password |
|---|---|---|
| Super Administrator | `super@buildpilot.ai` | `Super123!` |
| Company Administrator | `admin@buildpilot.ai` | `Admin123!` |
| Management | `management@buildpilot.ai` | `Management123!` |
| Project Manager | `pm@buildpilot.ai` | `PM123!` |
| Supervisor | `supervisor@buildpilot.ai` | `Supervisor123!` |
| Worker | `worker@buildpilot.ai` | `Worker123!` |
| Second-company admin (isolation demo) | `tenant2@buildpilot.ai` | `Tenant123!` |

All passwords are also shown as one-click chips on the login screen.

---

## Features

- **12 sections** — Dashboard, Projects, Building View, Daily Progress, Tasks & Schedule, Workforce,
  Materials & Inventory, Costs & Quotations, Quality & Safety, Reports, AI Assistant, Settings.
- **6 roles** with a single permission matrix (`shared/permissions.js`) enforced on server **and**
  client: super_admin, company_admin, management, project_manager, supervisor, worker.
- **Company data isolation** — every query is company-scoped; super_admin sees all companies.
- **Completion %** = completed ÷ planned × 100, per activity, category, project and portfolio.
  Completed > planned is blocked unless an admin authorises the adjustment with a reason (audited).
- **Workforce** — workers, daily attendance, overtime (1.5× daily rate), assignments,
  productivity (qty per worker-day) and labour cost.
- **Inventory** — closing balance from stock movements, low-stock alerts, issues blocked when
  stock is insufficient, suppliers and purchases (optionally auto-received into stock).
- **Financials** — budgets vs actual by cost type, cost records, payments in/out, outstanding
  against contract value, recorded profitability, quotation line items with SST and a
  draft → sent → approved/rejected lifecycle (approval restricted to Management/Admin).
- **Quality & Safety** — defects with severity/status workflow, inspections with pass/fail
  checklists, safety observations, incident register.
- **Reports** — daily / weekly / monthly / project-status builders on the server, exported from the
  browser as **PDF** (jsPDF + AutoTable), **Excel** (.xlsx, SheetJS), **CSV** (server endpoint) and
  print-friendly CSS.
- **Building View** — 2D floor-plan grid and an interactive **Three.js 3D** view with the required
  status colours (green completed · yellow in-progress · red not-started · grey not-updated) at
  building, floor, room and work-section level, with cascade updates. The procedural 3D model is
  **always labelled a schematic, never presented as an actual building/BIM model**; a real
  `.glb`/`.gltf` file can be uploaded per building and is labelled as the uploaded file.
- **AI Assistant** — a deterministic, in-process analytics engine (no external AI APIs, no fees)
  with 14 intents (summary, delays, manpower, stock, costs, defects, safety, attendance, tasks,
  reports, WhatsApp draft, compare, help + search fallback). Every answer lists its data sources;
  projections are labelled **ESTIMATE** / **ASSUMPTION**. History is persisted per user (capped 200).
- **Notifications** — computed live: overdue tasks, behind-schedule activities, low stock,
  high-severity defects, high-risk safety observations, quotations awaiting approval,
  approaching project deadlines. Bell with unread badge (60 s poll).
- **Settings** — own profile + password change, user management, company management (super),
  platform settings, admin audit history, JSON backup export + server-side backup runner.
- **PWA** — manifest + service worker (app-shell cache, network-only for `/api` and `/uploads`),
  installable on iOS/Android/desktop.
- **Uploads** — photos (≤10 MB), documents (≤25 MB, incl. dwg/dxf/zip), 3D models (≤60 MB),
  all auth-gated and extension-whitelisted.

---

## Testing

```bash
npm test                         # 54 automated tests (~3 s)
# 15 calculation unit tests + 9 permission-matrix tests + 30 API integration tests
# (real server on :3199 with temporary data directories, incl. multi-company isolation,
#  role denials, upload auth, progress rules, AI guard rails, backup permissions)

NODE_PATH=/opt/playwright/node_modules node ui-tests/run.cjs
# Browser UI pass: desktop 1440×900 (login → all 12 sections → project detail →
# 2D room selection → 3D canvas → form validation → AI chat → notifications → settings save),
# iPhone 13 (drawer + 5 sections), worker role (restricted nav + direct-URL block).
# Writes screenshots to ui-tests/shots/ and a machine-readable ui-tests/results.json.
```

Test results for this build: **54/54 automated tests pass**; UI pass finishes with
**0 page errors, 0 API errors** (the only console lines are the expected pre-login
`401 /api/auth/me` session probe).

---

## Architecture

```
shared/permissions.js   ← single source of truth: role → permission matrix (server + client + tests)
shared/calcs.js         ← completion, stock balance, budget, productivity, quotation maths
server/
  index.js              ← Express app: security headers, mounts, static dist + SPA fallback, :3000
  db.js                 ← SQLite (better-sqlite3), schema v2, audit helpers, BP_* env overrides
  auth.js               ← scrypt password hashing, HMAC-signed HttpOnly session cookies (12 h)
  uploads.js            ← multer configs (photos/docs/models) + clean 400 error wrapper
  routes/               ← system, projects, progress, workforce, inventory, financial,
                           quality, dashboard, building, reports, ai
  seed.js               ← demo data (2 companies, 7 users, Fraser Place project)
src/                    ← React 18 + Vite SPA (design system, charts, Markdown, Layout, 13 pages)
tests/                  ← calcs, permissions, API integration (node:test)
ui-tests/               ← Playwright script, screenshots, results.json
```

Key rules:

- Sessions are HttpOnly + `SameSite` cookies signed with an HMAC key in `server/data/secret.key`
  (created automatically, mode 0600 — never commit or expose it).
- All API responses are company-scoped; uploads are only readable by authenticated users.
- No external network calls at runtime; no paid services; no AI API keys.

### Main API namespaces

`/api/auth/*` · `/api/projects` · `/api/activities` · `/api/progress` · `/api/tasks` ·
`/api/workforce/*` · `/api/inventory/*` · `/api/financial/*` · `/api/quality/*` ·
`/api/building/*` · `/api/reports/*` · `/api/ai/*` · `/api/photos` · `/api/documents` ·
`/api/dashboard` · `/api/notifications` · `/api/users` · `/api/companies` · `/api/settings` ·
`/api/audit` · `/api/backup/*` · `/api/health`

---

## Deployment

The production server is a single Node process serving both the API and the built UI:

```bash
npm ci
npm run seed        # first run only
npm run build
npm start           # binds 0.0.0.0:3000
```

- **Environment overrides:** `BP_DATA_DIR`, `BP_UPLOAD_DIR`, `BP_BACKUP_DIR` (used by tests to
  isolate data), `PORT` is fixed at 3000 by `server/index.js`.
- The server rebuilds `dist/` automatically if it is missing.
- Put a TLS reverse proxy (Caddy/nginx) in front for public internet exposure; keep
  `server/data/secret.key`, databases and `uploads/` out of version control and backups of
  source code.
- Daily JSON snapshots rotate in `server/backups/` (last 7 kept); admins can also trigger a
  backup and download a company snapshot from **Settings → Backup & export**.
- iOS/Android install: open the URL in Safari/Chrome → Share → *Add to Home Screen* (PWA).

---

## Repository note

- **v1 prototype preserved:** the repo's original single-file browser prototype lives on the
  `backup/prototype-v1` branch and verbatim copies are kept in `prototype/`
  (`index-v1.html`, `README-v1.md`) — nothing from the original history was overwritten.
- The full application in this repository was built fresh after the original prototype and is
  the current `main` branch content.
