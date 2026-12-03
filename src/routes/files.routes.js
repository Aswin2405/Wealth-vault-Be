import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../config/env.js';
import { canWrite, requireAuth, requireVault } from '../middleware/auth.js';
import { objectId, validate } from '../middleware/common.js';
import { Attachment } from '../models/Attachment.js';
import { badRequest, notFound } from '../utils/errors.js';

const router = Router();
router.use(requireAuth, requireVault);

const ALLOWED = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.maxUploadBytes, files: 1 },
  fileFilter: (_req, file, cb) =>
    ALLOWED.test(file.mimetype) ? cb(null, true) : cb(badRequest('Only photos (JPG, PNG, WEBP, HEIC) or PDF files are allowed.')),
});

/** Upload one photo / bill. Returns its id to put in a record's photos/documents. */
router.post('/', canWrite, upload.single('file'), async (req, res) => {
  if (!req.file) throw badRequest('No file received. Attach it as the "file" field.');
  const doc = await Attachment.create({
    familyId: req.familyId,
    uploadedBy: req.user._id,
    mime: req.file.mimetype,
    size: req.file.size,
    data: req.file.buffer,
  });
  res.status(201).json({ id: String(doc._id), mime: doc.mime, size: doc.size });
});

/** Stream a file. Only members of the same family can read it. */
router.get('/:id', validate(z.object({ id: objectId }), 'params'), async (req, res) => {
  const etag = `"${req.validated.id}"`;
  if (req.get('if-none-match') === etag) return res.status(304).end();

  const file = await Attachment.findOne({ _id: req.validated.id, familyId: req.familyId });
  if (!file) throw notFound('File not found.');
  res.set({
    'Content-Type': file.mime,
    'Content-Length': String(file.size),
    // Files never change (edits create new ids), so phones can cache them forever
    'Cache-Control': 'private, max-age=31536000, immutable',
    ETag: etag,
  });
  res.send(file.data);
});

export default router;
