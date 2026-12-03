import dotenv from 'dotenv';

dotenv.config({ quiet: true });

const isProd = process.env.NODE_ENV === 'production';

function required(name) {
  const v = process.env[name];
  if (!v || !v.trim()) {
    throw new Error(`Missing required environment variable ${name}. Copy .env.example to .env and fill it in.`);
  }
  return v.trim();
}

const jwtSecret = required('JWT_SECRET');
if (jwtSecret.length < 32) {
  const msg = 'JWT_SECRET should be at least 32 characters long.';
  if (isProd) throw new Error(msg);
  console.warn(`⚠️  ${msg}`);
}

export const env = {
  isProd,
  port: Number(process.env.PORT) || 4000,
  // Required in production. In development, leaving it empty starts a local MongoDB (see config/localMongo.js).
  mongoUri: isProd ? required('MONGODB_URI') : (process.env.MONGODB_URI || '').trim(),
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '90d',
  corsOrigins: (process.env.CORS_ORIGINS || '*')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  // Optional: email password-reset codes through Brevo's HTTP API (free tier works on Render).
  brevoApiKey: (process.env.BREVO_API_KEY || '').trim(),
  mailFrom: (process.env.MAIL_FROM || '').trim(),
  maxUploadBytes: (Number(process.env.MAX_UPLOAD_MB) || 5) * 1024 * 1024,
};
