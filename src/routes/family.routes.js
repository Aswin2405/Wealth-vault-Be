import { Router } from 'express';
import { z } from 'zod';
import { ownerOnly, requireAuth, requireVault } from '../middleware/auth.js';
import { objectId, validate } from '../middleware/common.js';
import { Family } from '../models/Family.js';
import { Membership } from '../models/Membership.js';
import { User } from '../models/User.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/errors.js';
import { familyRecordCounts, familyView, sessionView, uniqueInviteCode, vaultsFor } from '../utils/family.js';
import { makeResetCode, setResetCode } from '../utils/resetCode.js';
import { normalizeInviteCode } from '../utils/tokens.js';

/**
 * Vault sharing. Everyone owns one vault and can be a member of others:
 *  - owner:  full control of their own vault
 *  - member: can add / edit / delete records ("Can edit")
 *  - viewer: read-only (default for anyone who joins with an invite code)
 * Routes act on the vault selected with the X-Family-Id header.
 */
const router = Router();
router.use(requireAuth);

async function loadFamily(req) {
  const family = await Family.findById(req.familyId);
  if (!family) throw notFound('This vault was not found.');
  return family;
}

async function membershipOf(req, userId) {
  const m = await Membership.findOne({ userId, familyId: req.familyId });
  if (!m) throw notFound('That person is not in this vault.');
  return m;
}

const idParam = validate(z.object({ id: objectId }), 'params');
const ORDER = { owner: 0, member: 1, viewer: 2 };

/** Every vault I can open (my own + shared with me). */
router.get('/vaults', async (req, res) => {
  res.json({ vaults: await vaultsFor(req.user) });
});

/** Selected vault + its members. */
router.get('/', requireVault, async (req, res) => {
  const family = await loadFamily(req);
  const memberships = await Membership.find({ familyId: family._id });
  const users = await User.find({ _id: { $in: memberships.map((m) => m.userId) } });
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const members = memberships
    .map((m) => {
      const u = byId.get(String(m.userId));
      if (!u) return null;
      return { id: String(u._id), name: u.name, email: u.email, role: m.role, joinedAt: m.createdAt, lastSeenAt: u.lastSeenAt ?? null };
    })
    .filter(Boolean)
    .sort((a, b) => ORDER[a.role] - ORDER[b.role] || new Date(a.joinedAt) - new Date(b.joinedAt));
  res.json({ family: await familyView(family, req.membership, req.user), members });
});

router.patch('/', requireVault, ownerOnly, validate(z.object({ name: z.string().trim().min(1).max(60) })), async (req, res) => {
  const family = await loadFamily(req);
  family.name = req.body.name;
  await family.save();
  res.json({ family: await familyView(family, req.membership, req.user) });
});

/** New invite code — the old one stops working. People who already joined keep access. */
router.post('/invite-code', requireVault, ownerOnly, async (req, res) => {
  const family = await loadFamily(req);
  family.inviteCode = await uniqueInviteCode();
  family.inviteCodeUpdatedAt = new Date();
  await family.save();
  res.json({ family: await familyView(family, req.membership, req.user) });
});

/**
 * Join someone else's vault with their invite code. You keep your own vault;
 * the new one is added to your list as view-only (the owner can allow editing).
 */
router.post('/join', validate(z.object({ inviteCode: z.string().trim().min(4).max(20) })), async (req, res) => {
  const target = await Family.findOne({ inviteCode: normalizeInviteCode(req.body.inviteCode) });
  if (!target) throw notFound('That invite code is not valid. Ask the vault owner for the latest code.');
  const existing = await Membership.findOne({ userId: req.user._id, familyId: target._id });
  if (existing) throw conflict(`You already have access to "${target.name}".`, 'ALREADY_MEMBER');
  const membership = await Membership.create({ userId: req.user._id, familyId: target._id, role: 'viewer' });
  res.json(await sessionView(req.user, membership));
});

/** Leave the selected vault (not your own). Returns your own vault. */
router.post('/leave', requireVault, async (req, res) => {
  if (String(req.familyId) === String(req.user.familyId)) throw badRequest("This is your own vault — you can't leave it.");
  await Membership.deleteOne({ _id: req.membership._id });
  const home = await Membership.findOne({ userId: req.user._id, familyId: req.user.familyId });
  res.json(await sessionView(req.user, home));
});

/** Change someone's access: member (can edit) or viewer (read-only). */
router.patch(
  '/members/:id',
  requireVault,
  ownerOnly,
  idParam,
  validate(z.object({ role: z.enum(['member', 'viewer']) })),
  async (req, res) => {
    if (req.validated.id === String(req.user._id)) throw badRequest("You can't change your own access.");
    const m = await membershipOf(req, req.validated.id);
    m.role = req.body.role;
    await m.save();
    res.json({ ok: true });
  },
);

/** Remove someone's access to this vault. Their own vault is not affected. */
router.delete('/members/:id', requireVault, ownerOnly, idParam, async (req, res) => {
  if (req.validated.id === String(req.user._id)) throw forbidden("You can't remove yourself.");
  const m = await membershipOf(req, req.validated.id);
  await m.deleteOne();
  res.json({ removed: true });
});

/**
 * Owner creates a one-time password reset code (24h) for someone who forgot their password.
 * Only for people who just use this vault — never for someone with records, members or other
 * shared vaults of their own, because the code would let the owner into that person's account.
 */
router.post('/members/:id/reset-code', requireVault, ownerOnly, idParam, async (req, res) => {
  if (req.validated.id === String(req.user._id)) throw badRequest('Use Change password in More to change your own password.');
  await membershipOf(req, req.validated.id);
  const member = await User.findById(req.validated.id);
  if (!member) throw notFound('That person is not in this vault.');

  const [counts, othersInTheirVault, otherVaults] = await Promise.all([
    familyRecordCounts(member.familyId),
    Membership.countDocuments({ familyId: member.familyId, userId: { $ne: member._id } }),
    Membership.countDocuments({ userId: member._id, familyId: { $nin: [member.familyId, req.familyId] } }),
  ]);
  if (counts.total > 0 || othersInTheirVault > 0 || otherVaults > 0) {
    throw forbidden(
      `${member.name} has their own vault data, so only they can reset their password (Forgot password → email code).`,
      'RESET_NOT_ALLOWED',
    );
  }

  const code = makeResetCode();
  const expiresAt = await setResetCode(member, code, 24 * 60 * 60 * 1000);
  res.json({ code, expiresAt, email: member.email });
});

export default router;
