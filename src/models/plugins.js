/** Serialise documents as `{ id, ...fields }` (no `_id` / `__v`). */
export function cleanJSON(schema) {
  schema.set('toJSON', {
    virtuals: false,
    versionKey: false,
    transform(_doc, ret) {
      ret.id = String(ret._id);
      delete ret._id;
      if (ret.familyId) ret.familyId = String(ret.familyId);
      return ret;
    },
  });
}

/** Who created / last changed a record — shown in the app as "Added by Mom". */
export const actorSchema = {
  id: { type: String },
  name: { type: String },
};
