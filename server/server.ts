// One process = web server + job worker. Running several copies is safe
// (jobs are claimed with SKIP LOCKED), so web and worker can be split later without code changes.
import express from 'express';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import cookieParser from 'cookie-parser';
import { pool, migrate, one } from './db.js';
import { loadClock, now } from './clock.js';
import { startWorker } from './jobs.js';
import { ensureDailyCheck } from './engagement.js';
import { DEFAULT_TREE } from '../shared/questions.js';
import { admin } from './routes/admin.js';
import { pub, webhooks } from './routes/public.js';
import { webUrl } from './tokens.js';
import './notify.js'; // registers the 'send' job handler

async function seed() {
  const cro = await one(pool, `SELECT count(*)::int AS n FROM cros`);
  if (cro.n === 0) {
    await pool.query(`INSERT INTO cros (name, phone, email) VALUES
      ('Riya (CRO)', '+919900000001', 'riya.cro@alcovia.example'),
      ('Karan (CRO)', '+919900000002', 'karan.cro@alcovia.example')`);
  }
  const tree = await one(pool, `SELECT count(*)::int AS n FROM question_trees`);
  if (tree.n === 0) {
    await pool.query(`INSERT INTO question_trees (tree, created_at) VALUES ($1, $2)`, [JSON.stringify(DEFAULT_TREE), now()]);
  }
  await ensureDailyCheck(pool);
}

/** Optional protection for a hosted demo: set ADMIN_PASSWORD to require HTTP basic auth on the admin API. */
function adminAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const pwd = process.env.ADMIN_PASSWORD;
  if (!pwd) return next();
  const [, encoded] = (req.get('authorization') ?? '').split(' ');
  const [, given] = Buffer.from(encoded ?? '', 'base64').toString().split(':');
  if (given === pwd) return next();
  res.set('WWW-Authenticate', 'Basic realm="Alcovia Ops"').status(401).send('Authentication required');
}

async function main() {
  await migrate();
  await loadClock();
  await seed();

  const app = express();
  // The webhook comes first: it needs the raw bytes to check the signature, so it must run before express.json().
  app.use('/webhooks', webhooks);
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/public', pub);
  app.use('/api/admin', adminAuth, admin);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // The React app. Production: serve the built files (web/dist) from this same server.
  // Dev: Vite serves it on :5173, so we just redirect any page URL there (old links keep working).
  const dist = fileURLToPath(new URL('../web/dist', import.meta.url));
  if (process.env.NODE_ENV === 'production' && existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/.*/, (_req, res) => res.sendFile(`${dist}/index.html`)); // React Router handles the URL
  } else if (process.env.NODE_ENV !== 'production') {
    app.get(/.*/, (req, res) => res.redirect(webUrl() + req.originalUrl));
  }

  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(err);
    res.status(500).json({ error: `Something went wrong: ${err.message}` });
  });

  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, () => console.log(`API running on http://localhost:${port}/api  ·  open the app at ${webUrl()}/admin`));
  startWorker();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
