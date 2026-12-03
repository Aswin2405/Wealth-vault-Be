import mongoose from 'mongoose';

export const ROLES = ['owner', 'member', 'viewer'];

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 120 },
    passwordHash: { type: String, required: true, select: false },
    /** The user's own ("home") vault, which they own. Access to other vaults lives in Membership. */
    familyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Family', required: true, index: true },
    /** Legacy (before multi-vault): role inside `familyId`. Always 'owner' after migration. */
    role: { type: String, enum: ROLES, default: 'owner' },
    /** 2 = memberships migrated (multi-vault). */
    vaultsVersion: { type: Number, default: 0 },
    /** Bumped on password change / removal from a family to invalidate old tokens. */
    tokenVersion: { type: Number, default: 0 },
    lastSeenAt: { type: Date },
    /** One active password-reset code (hashed), from email or issued by the vault owner. */
    resetCodeHash: { type: String, select: false },
    resetCodeExpires: { type: Date, select: false },
    resetAttempts: { type: Number, default: 0, select: false },
  },
  { timestamps: true },
);

userSchema.set('toJSON', {
  versionKey: false,
  transform(_doc, ret) {
    ret.id = String(ret._id);
    ret.familyId = String(ret.familyId);
    delete ret._id;
    delete ret.passwordHash;
    delete ret.tokenVersion;
    delete ret.vaultsVersion;
    delete ret.resetCodeHash;
    delete ret.resetCodeExpires;
    delete ret.resetAttempts;
    return ret;
  },
});

export const User = mongoose.model('User', userSchema);
