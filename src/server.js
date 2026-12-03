import { createApp } from './app.js';
import { connectWithRetry, disconnect, isDbReady } from './config/db.js';
import { env } from './config/env.js';
import { Attachment } from './models/Attachment.js';

const app = createApp();

// Start listening right away so health checks answer during a cold start,
// while MongoDB connects in the background.
const server = app.listen(env.port, () => {
  console.log(`🚀 Wealth Vault API listening on port ${env.port} (${env.isProd ? 'production' : 'development'})`);
});

connectWithRetry().catch((err) => {
  console.error(`❌ ${err.message}`);
  process.exit(1);
});

// Remove photos that were uploaded but never attached to a record (e.g. the save was cancelled).
async function cleanupOrphanFiles() {
  if (!isDbReady()) return;
  try {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const { deletedCount } = await Attachment.deleteMany({ claimed: false, createdAt: { $lt: cutoff } });
    if (deletedCount) console.log(`🧹 Removed ${deletedCount} unused upload(s)`);
  } catch (err) {
    console.error('Cleanup failed:', err.message);
  }
}
const cleanupTimer = setInterval(cleanupOrphanFiles, 6 * 60 * 60 * 1000);
cleanupTimer.unref();

async function shutdown(signal) {
  console.log(`\n${signal} received — shutting down…`);
  clearInterval(cleanupTimer);
  server.close(async () => {
    await disconnect().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGUSR2', () => shutdown('SIGUSR2')); // nodemon restart
process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err));
