import mongoose from 'mongoose';
import { env } from './env.js';

// Fail fast instead of silently queueing queries while the DB is down;
// the `requireDb` middleware turns that into a friendly 503 the app retries.
mongoose.set('bufferCommands', false);
mongoose.set('strictQuery', true);

const STATES = ['disconnected', 'connected', 'connecting', 'disconnecting'];

export const dbState = () => STATES[mongoose.connection.readyState] ?? 'unknown';
export const isDbReady = () => mongoose.connection.readyState === 1;

let attempt = 0;
let stopping = false;

/**
 * Connect with exponential backoff and keep retrying forever.
 * Free-tier clusters can take a while to accept connections after idling,
 * so the HTTP server starts immediately and reports `db: connecting` meanwhile.
 */
export async function connectWithRetry() {
  if (!env.mongoUri) {
    // Development without MONGODB_URI → local MongoDB stored in backend/.data/mongo
    const { startLocalMongo } = await import('./localMongo.js');
    env.mongoUri = await startLocalMongo();
  }
  while (!stopping) {
    attempt += 1;
    try {
      console.log(`🔌 Connecting to MongoDB (attempt ${attempt})…`);
      await mongoose.connect(env.mongoUri, {
        serverSelectionTimeoutMS: 15000,
        socketTimeoutMS: 45000,
        maxPoolSize: 10,
      });
      console.log('✅ MongoDB connected');
      attempt = 0;
      return;
    } catch (err) {
      const delay = Math.min(30000, 1000 * 2 ** Math.min(attempt, 5));
      console.error(`❌ MongoDB connection failed: ${err.message}. Retrying in ${delay / 1000}s`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

mongoose.connection.on('disconnected', () => {
  if (!stopping) console.warn('⚠️  MongoDB disconnected — the driver will try to reconnect');
});
mongoose.connection.on('reconnected', () => console.log('✅ MongoDB reconnected'));

export async function disconnect() {
  stopping = true;
  await mongoose.disconnect();
  const { stopLocalMongo } = await import('./localMongo.js');
  await stopLocalMongo();
}
