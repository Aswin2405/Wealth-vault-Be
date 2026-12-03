import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { dbState } from './config/db.js';
import { env } from './config/env.js';
import { errorHandler, notFoundHandler, requireDb } from './middleware/common.js';
import authRoutes from './routes/auth.routes.js';
import familyRoutes from './routes/family.routes.js';
import filesRoutes from './routes/files.routes.js';
import recordsRoutes from './routes/records.routes.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1); // behind Render / Railway / Fly proxies
  app.disable('x-powered-by');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      origin: env.corsOrigins.includes('*') ? true : env.corsOrigins,
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Family-Id'],
    }),
  );
  app.use(compression());
  app.use(express.json({ limit: '1mb' }));
  app.use(morgan(env.isProd ? 'tiny' : 'dev', { skip: (req) => req.path === '/api/health' }));

  // ── Health (no DB required) ── the app pings this to wake a sleeping server
  const health = (_req, res) => {
    const db = dbState();
    res.json({ status: 'ok', db, ready: db === 'connected', uptime: Math.round(process.uptime()), time: new Date().toISOString() });
  };
  app.get('/', (_req, res) => res.json({ name: 'Wealth Vault API', docs: '/api/health' }));
  app.get('/api/health', health);

  // ── API (DB required) ──
  app.use('/api', requireDb);
  app.use('/api/auth', authRoutes);
  app.use('/api/family', familyRoutes);
  app.use('/api/files', filesRoutes);
  app.use('/api', recordsRoutes); // /api/records, /api/metals, /api/fds

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
