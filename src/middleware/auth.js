import mongoose from 'mongoose';
import { Membership } from '../models/Membership.js';
import { User } from '../models/User.js';
import { forbidden, unauthorized } from '../utils/errors.js';
import { createHomeVault, ensureVaults } from '../utils/family.js';
import { verifyToken } from '../utils/tokens.js';

/**
 * Requires `Authorization: Bearer <token>`.
 * The vault being viewed comes from the `X-Family-Id` header (default: the user's own vault).
 * Sets req.user, req.membership, req.familyId and req.role (the user's role in that vault).
 */
export async function requireAuth(req, _res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) throw unauthorized('Please log in to continue.', 'NO_TOKEN');

  let payload;
  try {
    payload = verifyToken(token);
  } catch (err) {
    throw unauthorized(
      err.name === 'TokenExpiredError' ? 'Your session expired. Please log in again.' : 'Please log in again.',
      'INVALID_TOKEN',
    );
  }

  const user = await User.findById(payload.sub);
  if (!user || (user.tokenVersion ?? 0) !== (payload.v ?? 0)) {
    throw unauthorized('Your session is no longer valid. Please log in again.', 'INVALID_TOKEN');
  }

  await ensureVaults(user);

  const wanted = req.get('x-family-id');
  let membership = null;
  if (wanted && mongoose.isValidObjectId(wanted)) {
    membership = await Membership.findOne({ userId: user._id, familyId: wanted });
  }
  if (!membership) {
    // Not (or no longer) a member of the requested vault → fall back to their own vault.
    req.vaultDenied = Boolean(wanted) && wanted !== String(user.familyId);
    membership = await Membership.findOne({ userId: user._id, familyId: user.familyId });
  }
  if (!membership) {
    // Safety net: own vault missing (e.g. deleted by hand) → make a new one.
    await createHomeVault(user);
    await user.save();
    membership = await Membership.findOne({ userId: user._id, familyId: user.familyId });
  }

  req.user = user;
  req.membership = membership;
  req.familyId = membership.familyId;
  req.role = membership.role;

  // Track activity at most every 10 minutes (shown in the family list)
  if (!user.lastSeenAt || Date.now() - user.lastSeenAt.getTime() > 10 * 60 * 1000) {
    User.updateOne({ _id: user._id }, { lastSeenAt: new Date() }).catch(() => {});
  }
  next();
}

/** For routes that act on the selected vault: refuse if the user lost access to it. */
export function requireVault(req, _res, next) {
  if (req.vaultDenied) {
    throw forbidden("You don't have access to that vault anymore. Showing your own vault.", 'VAULT_ACCESS_LOST');
  }
  next();
}

/** Allow only the given roles (owner / member / viewer) in the selected vault. */
export const requireRole =
  (...roles) =>
  (req, _res, next) => {
    if (!roles.includes(req.role)) {
      throw forbidden(
        req.role === 'viewer'
          ? 'You have view-only access. Ask the vault owner to give you edit access.'
          : 'Only the vault owner can do that.',
        'ROLE_REQUIRED',
      );
    }
    next();
  };

export const canWrite = requireRole('owner', 'member');
export const ownerOnly = requireRole('owner');
