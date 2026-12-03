import { Router } from 'express';
import { z } from 'zod';
import { canWrite, ownerOnly, requireAuth, requireVault } from '../middleware/auth.js';
import { objectId, validate } from '../middleware/common.js';
import { Attachment } from '../models/Attachment.js';
import { FD, Metal } from '../models/Records.js';
import { notFound } from '../utils/errors.js';
import { actor, deleteFamilyData } from '../utils/family.js';

const router = Router();
router.use(requireAuth, requireVault);

const isoDate = z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date');
const notes = z.string().trim().max(1000).optional();
const files = z.array(objectId).max(20).default([]);

const metalBody = z.object({
  kind: z.enum(['gold', 'silver']),
  name: z.string().trim().min(1, 'Enter a name').max(80),
  category: z.enum(['Jewellery', 'Coins', 'Bars', 'Other']),
  purity: z.string().trim().min(1).max(20),
  grams: z.number().positive('Weight must be more than 0').max(1_000_000),
  amount: z.number().min(0).max(1e12),
  year: z.number().int().min(1900).max(2100),
  photos: files,
  notes,
});

const fdBody = z
  .object({
    bank: z.string().trim().min(1, 'Enter the bank name').max(60),
    accountRef: z.string().trim().max(60).optional(),
    principal: z.number().positive('Deposit amount must be more than 0').max(1e12),
    rate: z.number().positive().max(30),
    startDate: isoDate,
    maturityDate: isoDate,
    tenureValue: z.number().int().positive().max(3660).optional(),
    tenureUnit: z.enum(['days', 'months', 'years']).optional(),
    autoRenew: z.boolean().default(false),
    renewMode: z.enum(['principal_interest', 'principal']).default('principal_interest'),
    documents: files,
    notes,
  })
  .refine((d) => Date.parse(d.maturityDate) > Date.parse(d.startDate), {
    message: 'Maturity date must be after the start date',
    path: ['maturityDate'],
  });

const createSchema = (body) => z.intersection(body, z.object({ clientId: z.string().trim().min(1).max(64) }));

/** Only keep attachment ids that really belong to this family, and mark them as used. */
async function claimFiles(familyId, ids) {
  if (!ids.length) return [];
  const owned = await Attachment.find({ _id: { $in: ids }, familyId }).select('_id');
  const ok = new Set(owned.map((a) => String(a._id)));
  const kept = ids.filter((id) => ok.has(id));
  if (kept.length) await Attachment.updateMany({ _id: { $in: kept } }, { claimed: true });
  return kept;
}

const dropFiles = (familyId, ids) => (ids.length ? Attachment.deleteMany({ _id: { $in: ids }, familyId }) : null);

/**
 * Shared CRUD for both record types.
 * `filesField` is "photos" (metals) or "documents" (FDs); `fields` are the editable keys.
 */
function crud(path, Model, body, filesField, fields) {
  const create = createSchema(body);
  const idParam = validate(z.object({ id: objectId }), 'params');

  router.post(`/${path}`, canWrite, validate(create), async (req, res) => {
    const { clientId, ...data } = req.body;
    // Idempotent create: a retried request returns the record it already made.
    const existing = await Model.findOne({ familyId: req.familyId, clientId });
    if (existing) return res.status(200).json({ record: existing });

    data[filesField] = await claimFiles(req.familyId, data[filesField]);
    try {
      const record = await Model.create({
        ...data,
        clientId,
        familyId: req.familyId,
        createdBy: actor(req.user),
        updatedBy: actor(req.user),
      });
      res.status(201).json({ record });
    } catch (err) {
      if (err?.code === 11000) {
        // Two identical retries raced: return the one that won.
        const record = await Model.findOne({ familyId: req.familyId, clientId });
        if (record) return res.status(200).json({ record });
      }
      throw err;
    }
  });

  router.put(`/${path}/:id`, canWrite, idParam, validate(body), async (req, res) => {
    const record = await Model.findOne({ _id: req.validated.id, familyId: req.familyId });
    if (!record) throw notFound('This record was deleted by someone else.');

    const next = await claimFiles(req.familyId, req.body[filesField]);
    const removed = (record[filesField] || []).filter((id) => !next.includes(id));

    // Replace editable fields (optional fields left out are cleared)
    for (const key of fields) record.set(key, req.body[key]);
    record.set(filesField, next);
    record.updatedBy = actor(req.user);
    await record.save();
    await dropFiles(req.familyId, removed);
    res.json({ record });
  });

  router.delete(`/${path}/:id`, canWrite, idParam, async (req, res) => {
    const record = await Model.findOneAndDelete({ _id: req.validated.id, familyId: req.familyId });
    if (record) await dropFiles(req.familyId, record[filesField] || []);
    res.json({ deleted: true }); // deleting twice is fine
  });
}

crud('metals', Metal, metalBody, 'photos', ['kind', 'name', 'category', 'purity', 'grams', 'amount', 'year', 'notes']);
crud('fds', FD, fdBody, 'documents', [
  'bank',
  'accountRef',
  'principal',
  'rate',
  'startDate',
  'maturityDate',
  'tenureValue',
  'tenureUnit',
  'autoRenew',
  'renewMode',
  'notes',
]);

/** Everything in the family vault in one round trip. */
router.get('/records', async (req, res) => {
  const [metals, fds] = await Promise.all([
    Metal.find({ familyId: req.familyId }).sort({ createdAt: -1 }),
    FD.find({ familyId: req.familyId }).sort({ createdAt: -1 }),
  ]);
  res.json({ metals, fds, serverTime: new Date().toISOString() });
});

/** Owner only: wipe every record and attachment in the vault. */
router.delete('/records', ownerOnly, async (req, res) => {
  await deleteFamilyData(req.familyId);
  res.json({ cleared: true });
});

export default router;
