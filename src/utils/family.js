import { Attachment } from '../models/Attachment.js';
import { Family } from '../models/Family.js';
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

/** Create a fresh vault owned by `user` (user must already have an _id). */
export async function createFamilyFor(user, name) {
  const family = await Family.create({
    name: name?.trim() || `${user.name.split(' ')[0]}'s Vault`,
    ownerId: user._id,
    inviteCode: await uniqueInviteCode(),
    inviteCodeUpdatedAt: new Date(),
  });
  return family;
}

/** Move a user (who is leaving / was removed) into a brand-new empty vault of their own. */
export async function giveOwnVault(user) {
  const family = await createFamilyFor(user);
  user.familyId = family._id;
  user.role = 'owner';
  await user.save();
  return family;
}

export async function familyRecordCounts(familyId) {
  const [metals, fds] = await Promise.all([Metal.countDocuments({ familyId }), FD.countDocuments({ familyId })]);
  return { metals, fds, total: metals + fds };
}

/** Permanently delete a family vault and everything in it. */
export async function deleteFamilyData(familyId, { deleteFamily = false } = {}) {
  await Promise.all([
    Metal.deleteMany({ familyId }),
    FD.deleteMany({ familyId }),
    Attachment.deleteMany({ familyId }),
  ]);
  if (deleteFamily) await Family.deleteOne({ _id: familyId });
}

/** Family info as the app sees it. The invite code is hidden from view-only members. */
export async function familyView(family, viewer) {
  const memberCount = await User.countDocuments({ familyId: family._id });
  return {
    id: String(family._id),
    name: family.name,
    ownerId: String(family.ownerId),
    role: viewer.role,
    memberCount,
    inviteCode: viewer.role === 'viewer' ? null : family.inviteCode,
  };
}

/** Record author stamp. */
export const actor = (user) => ({ id: String(user._id), name: user.name });
