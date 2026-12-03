import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Development-only database: used when MONGODB_URI is empty and NODE_ENV isn't production.
 * Data is kept on disk in backend/.data/mongo, so it survives restarts.
 * Set MONGODB_URI in .env (e.g. your Atlas cluster) to use a real database instead.
 */
const dbPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.data/mongo');
let server = null;

export async function startLocalMongo() {
  let MongoMemoryServer;
  try {
    ({ MongoMemoryServer } = await import('mongodb-memory-server'));
  } catch {
    throw new Error('MONGODB_URI is empty. Put your MongoDB connection string in backend/.env (or run `npm install` to enable the local dev database).');
  }
  fs.mkdirSync(dbPath, { recursive: true });
  console.warn('⚠️  MONGODB_URI is not set — starting a LOCAL development MongoDB (first run downloads it, ~1 min).');
  console.warn(`   Data is stored in ${dbPath}. Set MONGODB_URI in backend/.env to use your Atlas database.`);
  server = await MongoMemoryServer.create({
    instance: { dbPath, storageEngine: 'wiredTiger', port: 27027 },
  });
  const uri = server.getUri('wealth-vault');
  console.log(`🗄️  Local MongoDB running at ${uri}`);
  return uri;
}

export async function stopLocalMongo() {
  if (server) await server.stop({ doCleanup: false }).catch(() => {});
  server = null;
}
