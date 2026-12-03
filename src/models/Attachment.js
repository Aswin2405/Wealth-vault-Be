import mongoose from 'mongoose';

/**
 * Photos / bills / FD receipts, stored directly in MongoDB so every family
 * member's phone can load them. Kept in their own collection so record
 * queries stay small.
 */
const attachmentSchema = new mongoose.Schema(
  {
    familyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Family', required: true, index: true },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    mime: { type: String, required: true },
    size: { type: Number, required: true },
    data: { type: Buffer, required: true },
    /** Set once a record references this file; unclaimed uploads are cleaned up. */
    claimed: { type: Boolean, default: false, index: true },
  },
  { timestamps: true },
);

export const Attachment = mongoose.model('Attachment', attachmentSchema);
