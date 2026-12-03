import { Router } from 'express';
import { z } from 'zod';
import { ownerOnly, requireAuth } from '../middleware/auth.js';
import { objectId, validate } from '../middleware/common.js';
import { Family } from '../models/Family.js';
import { User } from '../models/User.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/errors.js';
import { deleteFamilyData, familyRecordCounts, familyView, giveOwnVault, uniqueInviteCode } from '../utils/family.js';
import { normalizeInviteCode } from '../utils/tokens.js';

const router = Router();
router.use(requireAuth);

async function loadFamily(req) {
  const family = await Family.findById(req.user.familyId);
  if (!family) throw notFound('Your family vault was not found.');
  return family;
}

async function memberOf(req, userId) {
  const member = await User.findOne({ _id: userId, familyId: req.user.familyId });
  if (!member) throw notFound('That person is not in your family vault.');
  return member;
}

const memberView = (u) => ({
  id: String(u._id),
  name: u.name,
  email: u.email,
  role: u.role,
  joinedAt: u.createdAt,
  lastSeenAt: u.lastSeenAt ?? null,
});

const idParam = validate(z.object({ id: objectId }), 'params');

/** Family + members. */
router.get('/', async (req, res) => {
  const family = await loadFamily(req);
  const members = await User.find({ familyId: family._id }).sort({ role: 1, createdAt: 1 });
  const order = { owner: 0, member: 1, viewer: 2 };
  members.sort((a, b) => order[a.role] - order[b.role]);
  res.json({ family: await familyView(family, req.user), members: members.map(memberView) });
});

router.patch('/', ownerOnly, validate(z.object({ name: z.string().trim().min(1).max(60) })), async (req, res) => {
  const family = await loadFamily(req);
  family.name = req.body.name;
  await family.save();
  res.json({ family: await familyView(family, req.user) });
});

/** New invite code — the old one stops working. */
router.post('/invite-code', ownerOnly, async (req, res) => {
  const family = await loadFamily(req);
  family.inviteCode = await uniqueInviteCode();
  family.inviteCodeUpdatedAt = new Date();
  await family.save();
  res.json({ family: await familyView(family, req.user) });
});

/**
 * Join another family vault with its invite code.
 * If you are alone in a vault that already has records, the app must confirm
 * with `discardCurrent: true` because those records will be deleted.
 */
router.post(
  '/join',
  validate(z.object({ inviteCode: z.string().trim().min(4).max(20), discardCurrent: z.boolean().optional() })),
  async (req, res) => {
    const target = await Family.findOne({ inviteCode: normalizeInviteCode(req.body.inviteCode) });
    if (!target) throw notFound('That invite code is not valid. Ask the vault owner for the latest code.');
    if (String(target._id) === String(req.user.familyId)) throw badRequest("You're already in this family vault.");

    const current = await loadFamily(req);
    const others = await User.countDocuments({ familyId: current._id, _id: { $ne: req.user._id } });

    if (req.user.role === 'owner' && others > 0) {
      throw conflict(
        'You own a vault that other people use. Transfer ownership to someone else before joining another vault.',
        'OWNER_HAS_MEMBERS',
      );
    }

    if (others === 0) {
      const counts = await familyRecordCounts(current._id);
      if (counts.total > 0 && !req.body.discardCurrent) {
        throw conflict(
          `Your current vault has ${counts.total} record${counts.total === 1 ? '' : 's'}. Joining will delete them.`,
          'FAMILY_HAS_DATA',
        );
      }
      // Nobody else uses the old vault: clean it up entirely.
      await deleteFamilyData(current._id, { deleteFamily: true });
    }

    req.user.familyId = target._id;
    req.user.role = 'member';
    await req.user.save();
    res.json({ user: req.user.toJSON(), family: await familyView(target, req.user) });
  },
);

/** Leave the family (non-owners). You get a fresh empty vault of your own. */
router.post('/leave', async (req, res) => {
  if (req.user.role === 'owner') {
    const others = await User.countDocuments({ familyId: req.user.familyId, _id: { $ne: req.user._id } });
    if (others > 0) throw conflict('Transfer ownership to another member before leaving.', 'OWNER_HAS_MEMBERS');
    throw badRequest("You're the only member of this vault.");
  }
  const family = await giveOwnVault(req.user);
  res.json({ user: req.user.toJSON(), family: await familyView(family, req.user) });
});

/** Change a member's access: member (can edit) or viewer (read-only). */
router.patch(
  '/members/:id',
  ownerOnly,
  idParam,
  validate(z.object({ role: z.enum(['member', 'viewer']) })),
  async (req, res) => {
    if (req.validated.id === String(req.user._id)) throw badRequest("You can't change your own role.");
    const member = await memberOf(req, req.validated.id);
    member.role = req.body.role;
    await member.save();
    res.json({ member: memberView(member) });
  },
);

/** Make someone else the owner; you become a member. */
router.post('/members/:id/transfer', ownerOnly, idParam, async (req, res) => {
  if (req.validated.id === String(req.user._id)) throw badRequest("You're already the owner.");
  const member = await memberOf(req, req.validated.id);
  member.role = 'owner';
  req.user.role = 'member';
  await member.save();
  await req.user.save();
  await Family.updateOne({ _id: req.user.familyId }, { ownerId: member._id });
  const family = await loadFamily(req);
  res.json({ user: req.user.toJSON(), family: await familyView(family, req.user) });
});

/** Remove someone from the family. They keep their account with a fresh empty vault. */
router.delete('/members/:id', ownerOnly, idParam, async (req, res) => {
  if (req.validated.id === String(req.user._id)) throw forbidden("You can't remove yourself.");
  const member = await memberOf(req, req.validated.id);
  await giveOwnVault(member);
  res.json({ removed: true });
});

export default router;
