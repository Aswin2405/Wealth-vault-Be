import mongoose from 'mongoose';
import { ROLES } from './User.js';

/**
 * A person's access to one vault. Everyone owns their own vault and can also be
 * a member of other people's vaults (view-only unless the owner allows editing).
 */
const membershipSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    familyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Family', required: true },
    role: { type: String, enum: ROLES, required: true },
  },
  { timestamps: true },
);

membershipSchema.index({ userId: 1, familyId: 1 }, { unique: true });
membershipSchema.index({ familyId: 1 });

export const Membership = mongoose.model('Membership', membershipSchema);
