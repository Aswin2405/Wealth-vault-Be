import { Attachment } from '../models/Attachment.js';
import { Family } from '../models/Family.js';
import { Membership } from '../models/Membership.js';
import { FD, Metal } from '../models/Records.js';
import { User } from '../models/User.js';
import { makeInviteCode } from './tokens.js';

/** Generate a unique invite code (retries on the very unlikely collision). */
export async function uniqueInviteCode() {
  for (let i = 0; i < 6; i++) {
    const code = makeInviteCode();
    if (!(await Family.exists({ inviteCode: code }))) return code;
  }
  throw new Error('Could not generate a unique invite code');
}

/** Create a fresh vault owned by `user` (user must already have an _id). Does not add the membership. */
export async function createFamilyFor(user, name) {
  return Family.create({
    name: name?.trim() || `${user.name.split(' ')[0]}'s Vault`,
    ownerId: user._id,
    inviteCode: await uniqueInviteCode(),
    inviteCodeUpdatedAt: new Date(),
  });
}

/** Create the user's own vault + owner membership and make it their home vault. */
export async function createHomeVault(user, name) {
  const family = await createFamilyFor(user, name);
  await Membership.create({ userId: user._id, familyId: family._id, role: 'owner' });
  user.familyId = family._id;
  user.role = 'owner';
  return family;
}

/**
 * One-time upgrade of accounts created before multi-vault:
 *  - their old vault + role becomes a Membership (so dad/mom keep edit access to your vault)
 *  - anyone who wasn't an owner also gets their own empty vault as "home".
 */
const migrating = new Map();
export function ensureVaults(user) {
  if ((user.vaultsVersion ?? 0) >= 2) return Promise.resolve();
  const key = String(user._id);
  if (!migrating.has(key)) {
    migrating.set(
      key,
      (async () => {
        if (user.familyId) {
          await Membership.updateOne(
            { userId: user._id, familyId: user.familyId },
            { $setOnInsert: { role: user.role || 'owner' } },
            { upsert: true },
          );
        }
        if (!user.familyId || (user.role && user.role !== 'owner')) await createHomeVault(user);
        user.vaultsVersion = 2;
        await user.save();
      })().finally(() => migrating.delete(key)),
    );
  }
  return migrating.get(key);
}

export async function familyRecordCounts(familyId) {
  const [metals, fds] = await Promise.all([Metal.countDocuments({ familyId }), FD.countDocuments({ familyId })]);
  return { metals, fds, total: metals + fds };
}

/** Permanently delete a vault's records and files (and optionally the vault itself). */
export async function deleteFamilyData(familyId, { deleteFamily = false } = {}) {
  await Promise.all([Metal.deleteMany({ familyId }), FD.deleteMany({ familyId }), Attachment.deleteMany({ familyId })]);
  if (deleteFamily) {
    await Membership.deleteMany({ familyId });
    await Family.deleteOne({ _id: familyId });
  }
}

/** Vault info as the app sees it, from `user`'s point of view. Invite code hidden from viewers. */
export async function familyView(family, membership, user) {
  const [memberCount, owner] = await Promise.all([
    Membership.countDocuments({ familyId: family._id }),
    User.findById(family.ownerId).select('name'),
  ]);
  return {
    id: String(family._id),
    name: family.name,
    ownerId: String(family.ownerId),
    ownerName: owner?.name ?? 'Unknown',
    role: membership.role,
    isHome: String(family._id) === String(user.familyId),
    memberCount,
    inviteCode: membership.role === 'viewer' ? null : family.inviteCode,
  };
}

/** Every vault the user can open: their own first, then shared ones by name. */
export async function vaultsFor(user) {
  const memberships = await Membership.find({ userId: user._id });
  const families = await Family.find({ _id: { $in: memberships.map((m) => m.familyId) } });
  const owners = await User.find({ _id: { $in: families.map((f) => f.ownerId) } }).select('name');
  const ownerName = new Map(owners.map((o) => [String(o._id), o.name]));
  const byId = new Map(families.map((f) => [String(f._id), f]));
  return memberships
    .map((m) => {
      const f = byId.get(String(m.familyId));
      if (!f) return null;
      return {
        id: String(f._id),
        name: f.name,
        role: m.role,
        isHome: String(f._id) === String(user.familyId),
        ownerName: ownerName.get(String(f.ownerId)) ?? 'Unknown',
      };
    })
    .filter(Boolean)
    .sort((a, b) => (a.isHome ? -1 : b.isHome ? 1 : a.name.localeCompare(b.name)));
}

/** Everything the app needs after login / switching vaults. */
export async function sessionView(user, membership) {
  const family = await Family.findById(membership.familyId);
  return { user: user.toJSON(), family: await familyView(family, membership, user), vaults: await vaultsFor(user) };
}

/** Record author stamp. */
export const actor = (user) => ({ id: String(user._id), name: user.name });
