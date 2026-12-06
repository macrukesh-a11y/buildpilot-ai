// BuildPilot AI — Express server: API + secure file serving + SPA hosting.
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import express from 'express';
import { ROOT, UPLOAD_DIR, get } from './db.js';
import { attachUser, requireAuth } from './auth.js';
import systemRoutes, { dailySnapshot } from './routes/system.js';
import dashboardRoutes from './routes/dashboard.js';
import projectRoutes from './routes/projects.js';
import progressRoutes from './routes/progress.js';
import workforceRoutes from './routes/workforce.js';
import inventoryRoutes from './routes/inventory.js';
import financialRoutes from './routes/financial.js';
import qualityRoutes from './routes/quality.js';
import buildingRoutes from './routes/building.js';
import reportRoutes from './routes/reports.js';
import aiRoutes from './routes/ai.js';

const PORT = Number(process.env.PORT) || 3000;
const DIST = path.join(ROOT, 'dist');

// Build the frontend if it is missing (e.g. after a workspace restore).
if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.log('Frontend build not found — running vite build…');
  try {
    execSync('npx vite build', { cwd: ROOT, stdio: 'inherit' });
  } catch (e) {
    console.error('Frontend build failed:', e.message);
    process.exit(1);
  }
}

// Auto-seed empty databases on first boot (fresh clone / ephemeral disk, e.g.
// Render). Tests opt out with BP_NO_SEED=1. Seeding is skipped when users exist.
if (process.env.BP_NO_SEED !== '1' && get('SELECT COUNT(*) c FROM users').c === 0) {
  console.log('Empty database — seeding demo data…');
  execSync('node server/seed.js', { cwd: ROOT, stdio: 'inherit' });
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

// basic security headers (no frame-blocking: the app is embedded by the preview shell)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

app.use(express.json({ limit: '2mb' }));
app.use(attachUser);

// health check
app.get('/api/health', (req, res) => {
  res.json({ ok: true, name: 'BuildPilot AI', version: '1.0.0', time: new Date().toISOString() });
});

// API (module prefixes keep endpoints unambiguous)
app.use('/api', systemRoutes);
app.use('/api', dashboardRoutes);
app.use('/api', projectRoutes);
app.use('/api', progressRoutes);
app.use('/api', workforceRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/financial', financialRoutes);
app.use('/api/quality', qualityRoutes);
app.use('/api', buildingRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/ai', aiRoutes);

// uploaded files — require an authenticated session (cookie) to read
app.use('/uploads', requireAuth, express.static(UPLOAD_DIR, { index: false, dotfiles: 'deny' }));

// frontend
app.use(express.static(DIST, { index: false, maxAge: '1h', setHeaders: (res, p) => {
  if (p.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
} }));

// SPA fallback for page routes
app.get(/^(?!\/api\/|\/uploads\/).*/, (req, res) => {
  const indexFile = path.join(DIST, 'index.html');
  if (fs.existsSync(indexFile)) return res.sendFile(indexFile);
  res.status(503).json({ error: 'Frontend build missing. Run: npm run build' });
});

// unknown API routes
app.use('/api', (req, res) => res.status(404).json({ error: `Unknown API endpoint: ${req.method} ${req.path}` }));

// error handler → clear JSON errors for the SPA
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  console.error(`[${new Date().toISOString()}]`, err);
  const status = err.status || err.statusCode || 500;
  const message = status === 500 ? 'Internal server error. The failure has been logged.' : err.message;
  if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) {
    return res.status(status).json({ error: message });
  }
  res.status(status).send(message);
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`BuildPilot AI running on http://0.0.0.0:${PORT}`);
  dailySnapshot();
});

// daily data snapshot (keeps last 7)
setInterval(dailySnapshot, 12 * 60 * 60 * 1000);
