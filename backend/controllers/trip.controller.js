import { z } from 'zod';
import { AppError } from '../middleware/error.middleware.js';
import { verifyTripDocuments } from '../services/crossVerify.service.js';
import { verifyTripPacket } from '../services/documentPipeline.service.js';
import { deleteTempFile } from '../services/storage.service.js';
import { enqueueTripJob, getTripJob } from '../services/tripQueue.service.js';
import { normalizeDate } from '../utils/textNormalizer.js';

const reverifyBodySchema = z.object({
  documents: z.array(z.record(z.any())).min(1),
});

const languageSchema = z.enum(['eng', 'hin', 'eng+hin']).optional();
const MAX_SYNC_BATCHES = 3;
let activeSyncBatches = 0;

function parseHints(rawHints) {
  if (!rawHints) return [];
  if (Array.isArray(rawHints)) return rawHints;
  try {
    const parsed = JSON.parse(rawHints);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseTripUploadInput(req) {
  const files = req.files || [];
  if (files.length === 0) {
    throw new AppError(
      'Please upload at least one document file.',
      400,
      'MISSING_FILE'
    );
  }

  const parsedLang = languageSchema.safeParse(req.body?.language);
  if (!parsedLang.success) {
    throw new AppError(
      'Invalid language selection. Supported options: eng, hin, eng+hin.',
      400,
      'INVALID_REQUEST'
    );
  }

  return {
    files,
    language: parsedLang.data || process.env.OCR_LANGUAGES || 'eng+hin',
    hints: parseHints(req.body?.hints),
  };
}

/**
 * POST /api/trips/extract
 * Accepts 1..10 documents, enqueues them on the async worker queue, and returns 202 with jobId.
 */
export async function createTripBatch(req, res, next) {
  const files = req.files || [];
  try {
    const { language, hints } = parseTripUploadInput(req);
    const job = enqueueTripJob(files, { language, hints });

    return res.status(202).json({
      success: true,
      data: {
        jobId: job.jobId,
        status: job.status,
        totalFiles: job.totalFiles,
        completedFiles: job.completedFiles,
        items: job.items,
      },
    });
  } catch (err) {
    await Promise.all(files.map((f) => deleteTempFile(f.path)));
    return next(err);
  }
}

/**
 * POST /api/trips/verify-sync
 * Single blocking async endpoint: processes all uploaded trip files, cross-verifies,
 * cleans up temporary uploads, and returns 200 OK only after verification finishes.
 */
export async function verifyTripSync(req, res, next) {
  const files = req.files || [];
  try {
    const { language, hints } = parseTripUploadInput(req);

    if (activeSyncBatches >= MAX_SYNC_BATCHES) {
      throw new AppError(
        'Trip verification capacity is currently busy. Please retry shortly.',
        429,
        'OCR_CAPACITY_EXHAUSTED'
      );
    }

    activeSyncBatches += 1;
    try {
      const result = await verifyTripPacket({ files, language, hints });
      return res.status(200).json({
        success: true,
        data: result,
      });
    } finally {
      activeSyncBatches = Math.max(0, activeSyncBatches - 1);
    }
  } catch (err) {
    await Promise.all(files.map((f) => deleteTempFile(f.path)));
    return next(err);
  }
}

/**
 * GET /api/trips/:jobId
 * Returns live status, per-document extraction results, and final cross-verification summary.
 */
export function getTripStatus(req, res, next) {
  const job = getTripJob(req.params.jobId);
  if (!job) {
    return next(
      new AppError(
        'Trip verification job not found or expired.',
        404,
        'JOB_NOT_FOUND'
      )
    );
  }

  return res.status(200).json({
    success: true,
    data: job,
  });
}

/**
 * POST /api/trips/reverify
 * Recomputes expiry flags and cross-document verification after manual field edits.
 */
export function reverifyTrip(req, res, next) {
  const parsed = reverifyBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return next(
      new AppError(
        'Invalid documents payload for re-verification.',
        400,
        'INVALID_REQUEST'
      )
    );
  }

  const todayYmd = new Date().toISOString().slice(0, 10);
  const documents = parsed.data.documents.map((doc) => {
    const data = { ...(doc.structuredData || {}) };
    const meta = {
      ...(doc.fieldMeta || {}),
      validationErrors: { ...(doc.fieldMeta?.validationErrors || {}) },
      manualCheckFields: [...(doc.fieldMeta?.manualCheckFields || [])],
    };

    if (data.expiryDate) {
      const normalized = normalizeDate(data.expiryDate) || String(data.expiryDate);
      data.expiryDate = normalized;
      const expired = normalized < todayYmd;
      data.isExpired = expired;
      data.expiryStatus = expired ? 'Expired' : 'Active';
      if (expired) {
        meta.validationErrors.expiryDate = 'This document cannot be used as it is expired.';
      } else {
        delete meta.validationErrors.expiryDate;
      }
    } else if ('expiryDate' in data) {
      data.isExpired = null;
      data.expiryStatus = 'Unknown';
      delete meta.validationErrors.expiryDate;
    }

    // Remove manualCheck flag for fields the operator has now filled in
    meta.manualCheckFields = meta.manualCheckFields.filter((key) => {
      const val = data[key];
      return val === null || val === undefined || val === '';
    });

    return {
      ...doc,
      structuredData: data,
      fieldMeta: meta,
    };
  });

  const summary = verifyTripDocuments(documents);
  return res.status(200).json({
    success: true,
    data: {
      documents,
      summary,
    },
  });
}
