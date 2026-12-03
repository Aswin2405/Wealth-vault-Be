import { User } from '../models/User.js';
import { forbidden, unauthorized } from '../utils/errors.js';
import { verifyToken } from '../utils/tokens.js';

/** Requires `Authorization: Bearer <token>`; sets req.user and req.familyId. */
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

  req.user = user;
  req.familyId = user.familyId;

  // Track activity at most every 10 minutes (shown in the family list)
  if (!user.lastSeenAt || Date.now() - user.lastSeenAt.getTime() > 10 * 60 * 1000) {
    User.updateOne({ _id: user._id }, { lastSeenAt: new Date() }).catch(() => {});
  }
  next();
}

/** Allow only the given roles (owner / member / viewer). */
export const requireRole =
  (...roles) =>
  (req, _res, next) => {
    if (!roles.includes(req.user.role)) {
      throw forbidden(
        req.user.role === 'viewer'
          ? 'You have view-only access. Ask the vault owner to give you edit access.'
          : 'Only the vault owner can do that.',
        'ROLE_REQUIRED',
      );
    }
    next();
  };

export const canWrite = requireRole('owner', 'member');
export const ownerOnly = requireRole('owner');
