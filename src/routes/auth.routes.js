import bcrypt from 'bcryptjs';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/common.js';
import { Family } from '../models/Family.js';
import { User } from '../models/User.js';
import { AppError, conflict, notFound, unauthorized } from '../utils/errors.js';
import { createFamilyFor, familyView } from '../utils/family.js';
import { normalizeInviteCode, signToken } from '../utils/tokens.js';

const router = Router();

// Brute-force protection for credential endpoints
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) =>
    next(new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Please wait a few minutes and try again.')),
});

const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address'));
const password = z.string().min(8, 'Password must be at least 8 characters').max(128);
const name = z.string().trim().min(1, 'Enter your name').max(60);

const registerSchema = z.object({
  name,
  email,
  password,
  familyName: z.string().trim().max(60).optional(),
  inviteCode: z.string().trim().max(20).optional(),
});

const loginSchema = z.object({ email, password: z.string().min(1, 'Enter your password') });

async function session(user) {
  const family = await Family.findById(user.familyId);
  return { token: signToken(user), user: user.toJSON(), family: await familyView(family, user) };
}

router.post('/register', authLimiter, validate(registerSchema), async (req, res) => {
  const { name: userName, email: userEmail, password: pw, familyName, inviteCode } = req.body;

  if (await User.exists({ email: userEmail })) {
    throw conflict('An account with this email already exists. Try logging in.', 'EMAIL_TAKEN');
  }

  // Joining a family? Validate the code before creating anything.
  let joinFamily = null;
  const code = normalizeInviteCode(inviteCode);
  if (code) {
    joinFamily = await Family.findOne({ inviteCode: code });
    if (!joinFamily) throw notFound('That invite code is not valid. Ask the vault owner for the latest code.');
  }

  const passwordHash = await bcrypt.hash(pw, 12);
  const user = new User({ name: userName, email: userEmail, passwordHash, role: joinFamily ? 'member' : 'owner' });

  if (joinFamily) {
    user.familyId = joinFamily._id;
    await user.save();
  } else {
    const family = await createFamilyFor(user, familyName);
    user.familyId = family._id;
    try {
      await user.save();
    } catch (err) {
      await Family.deleteOne({ _id: family._id }); // don't leave an orphan vault behind
      throw err;
    }
  }

  res.status(201).json(await session(user));
});

router.post('/login', authLimiter, validate(loginSchema), async (req, res) => {
  const user = await User.findOne({ email: req.body.email }).select('+passwordHash');
  const ok = user && (await bcrypt.compare(req.body.password, user.passwordHash));
  if (!ok) throw unauthorized('Incorrect email or password.', 'INVALID_CREDENTIALS');
  res.json(await session(user));
});

router.get('/me', requireAuth, async (req, res) => {
  const family = await Family.findById(req.user.familyId);
  res.json({ user: req.user.toJSON(), family: await familyView(family, req.user) });
});

router.patch('/me', requireAuth, validate(z.object({ name })), async (req, res) => {
  req.user.name = req.body.name;
  await req.user.save();
  res.json({ user: req.user.toJSON() });
});

router.post(
  '/change-password',
  requireAuth,
  authLimiter,
  validate(z.object({ currentPassword: z.string().min(1), newPassword: password })),
  async (req, res) => {
    const user = await User.findById(req.user._id).select('+passwordHash');
    if (!(await bcrypt.compare(req.body.currentPassword, user.passwordHash))) {
      throw unauthorized('Current password is incorrect.', 'INVALID_CREDENTIALS');
    }
    user.passwordHash = await bcrypt.hash(req.body.newPassword, 12);
    user.tokenVersion = (user.tokenVersion ?? 0) + 1; // signs out other devices
    await user.save();
    res.json({ token: signToken(user) });
  },
);

export default router;
