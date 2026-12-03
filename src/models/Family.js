import mongoose from 'mongoose';
import { cleanJSON } from './plugins.js';

const familySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    /** Share this code with family members so they can join the vault. */
    inviteCode: { type: String, unique: true, sparse: true },
    inviteCodeUpdatedAt: { type: Date },
  },
  { timestamps: true },
);

cleanJSON(familySchema);

export const Family = mongoose.model('Family', familySchema);
