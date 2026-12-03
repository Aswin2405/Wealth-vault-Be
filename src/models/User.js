import mongoose from 'mongoose';

export const ROLES = ['owner', 'member', 'viewer'];

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 120 },
    passwordHash: { type: String, required: true, select: false },
    familyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Family', required: true, index: true },
    role: { type: String, enum: ROLES, required: true },
    /** Bumped on password change / removal from a family to invalidate old tokens. */
    tokenVersion: { type: Number, default: 0 },
    lastSeenAt: { type: Date },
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
    return ret;
  },
});

export const User = mongoose.model('User', userSchema);
