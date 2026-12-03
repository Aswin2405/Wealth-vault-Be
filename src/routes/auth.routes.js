import bcrypt from 'bcryptjs';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/common.js';
import { Family } from '../models/Family.js';
import { Membership } from '../models/Membership.js';
import { User } from '../models/User.js';
import { AppError, conflict, notFound, unauthorized } from '../utils/errors.js';
import { createHomeVault, ensureVaults, sessionView } from '../utils/family.js';
import { mailEnabled, sendMail } from '../utils/mailer.js';
import { clearResetCode, makeResetCode, MAX_RESET_ATTEMPTS, setResetCode } from '../utils/resetCode.js';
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

/** Token + user + the vault to open (own vault unless `familyId` is given) + all their vaults. */
async function session(user, familyId = user.familyId) {
  await ensureVaults(user);
  const membership =
    (await Membership.findOne({ userId: user._id, familyId })) ?? (await Membership.findOne({ userId: user._id, familyId: user.familyId }));
  return { token: signToken(user), ...(await sessionView(user, membership)) };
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
  const user = new User({ name: userName, email: userEmail, passwordHash, role: 'owner', vaultsVersion: 2 });

  // Everyone gets their own vault. An invite code additionally gives view-only access to that vault.
  const home = await createHomeVault(user, familyName);
  try {
    await user.save();
  } catch (err) {
    await Membership.deleteMany({ familyId: home._id }); // don't leave an orphan vault behind
    await Family.deleteOne({ _id: home._id });
    throw err;
  }
  if (joinFamily) {
    await Membership.updateOne({ userId: user._id, familyId: joinFamily._id }, { $setOnInsert: { role: 'viewer' } }, { upsert: true });
  }

  res.status(201).json(await session(user, joinFamily?._id ?? home._id));
});

router.post('/login', authLimiter, validate(loginSchema), async (req, res) => {
  const user = await User.findOne({ email: req.body.email }).select('+passwordHash');
  const ok = user && (await bcrypt.compare(req.body.password, user.passwordHash));
  if (!ok) throw unauthorized('Incorrect email or password.', 'INVALID_CREDENTIALS');
  res.json(await session(user));
});

/** Current user + the selected vault (X-Family-Id; falls back to their own vault) + all their vaults. */
router.get('/me', requireAuth, async (req, res) => {
  res.json({ ...(await sessionView(req.user, req.membership)), vaultLost: Boolean(req.vaultDenied) });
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

// ── Forgot password ──────────────────────────────────────────────
// Two ways to get a 6-digit code:
//  1. Emailed here (when BREVO_API_KEY + MAIL_FROM are set), valid 15 minutes.
//  2. The vault owner creates one in the app (POST /family/members/:id/reset-code), valid 24 hours.

const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) =>
    next(new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Please wait a few minutes and try again.')),
});

router.post('/forgot-password', resetLimiter, validate(z.object({ email })), async (req, res) => {
  const emailEnabled = mailEnabled();
  if (emailEnabled) {
    const user = await User.findOne({ email: req.body.email });
    // Same response whether or not the account exists, so emails can't be probed.
    if (user) {
      const code = makeResetCode();
      await setResetCode(user, code, 15 * 60 * 1000);
      try {
        await sendMail({
          to: user.email,
          subject: `Your Wealth Vault reset code: ${code}`,
          text: `Hi ${user.name},\n\nYour password reset code is ${code}. It expires in 15 minutes.\n\nIf you didn't ask for this, you can ignore this email.`,
          html: `<p>Hi ${user.name.replace(/[<>&]/g, '')},</p><p>Your Wealth Vault password reset code is</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>It expires in 15 minutes. If you didn't ask for this, you can ignore this email.</p>`,
        });
      } catch (err) {
        console.error('Reset email failed:', err.message);
        throw new AppError(502, 'EMAIL_FAILED', "We couldn't send the email right now. Ask your vault owner for a reset code instead.");
      }
    }
  }
  res.json({ emailEnabled });
});

router.post(
  '/reset-password',
  resetLimiter,
  validate(z.object({ email, code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'), newPassword: password })),
  async (req, res) => {
    const invalid = () => new AppError(400, 'RESET_CODE_INVALID', 'That code is wrong or has expired. Ask for a new one.');
    const user = await User.findOne({ email: req.body.email }).select('+resetCodeHash +resetCodeExpires +resetAttempts');
    if (!user?.resetCodeHash || !user.resetCodeExpires || user.resetCodeExpires < new Date()) throw invalid();

    if (!(await bcrypt.compare(req.body.code, user.resetCodeHash))) {
      user.resetAttempts = (user.resetAttempts ?? 0) + 1;
      if (user.resetAttempts >= MAX_RESET_ATTEMPTS) clearResetCode(user); // too many guesses → code is burned
      await user.save();
      throw invalid();
    }

    user.passwordHash = await bcrypt.hash(req.body.newPassword, 12);
    user.tokenVersion = (user.tokenVersion ?? 0) + 1; // signs out every other device
    clearResetCode(user);
    await user.save();
    res.json(await session(user));
  },
);

export default router;
