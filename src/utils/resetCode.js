import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';

export const MAX_RESET_ATTEMPTS = 5;

/** 6-digit numeric code — easy to read out over the phone to a family member. */
export const makeResetCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

/** Store a new reset code on the user (replaces any previous one). */
export async function setResetCode(user, code, ttlMs) {
  user.resetCodeHash = await bcrypt.hash(code, 10);
  user.resetCodeExpires = new Date(Date.now() + ttlMs);
  user.resetAttempts = 0;
  await user.save();
  return user.resetCodeExpires;
}

export function clearResetCode(user) {
  user.resetCodeHash = undefined;
  user.resetCodeExpires = undefined;
  user.resetAttempts = 0;
}
