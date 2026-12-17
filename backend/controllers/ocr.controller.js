import { z } from 'zod';
import { AppError } from '../middleware/error.middleware.js';
import {
  processUploadedDocument,
  reparseRawTextToStructured,
} from '../services/documentPipeline.service.js';
import { deleteTempFile } from '../services/storage.service.js';
import { isVisionFallbackEnabled } from '../services/visionFallback.service.js';

const extractBodySchema = z.object({
  language: z.enum(['eng', 'hin', 'eng+hin']).optional(),
});

let activeOcrJobs = 0;

function getMaxConcurrency() {
  return Math.max(1, Number(process.env.MAX_OCR_CONCURRENCY || 1));
}

/**
 * GET /api/health
 */
export function getHealth(_req, res) {
  res.status(200).json({
    success: true,
    data: {
      status: 'ok',
      service: 'doclens-backend',
      timestamp: new Date().toISOString(),
      databaseEnabled: process.env.ENABLE_DATABASE === 'true',
      visionFallbackEnabled: isVisionFallbackEnabled(),
      maxFileSizeMb: Number(process.env.MAX_FILE_SIZE_MB || 10),
      maxPdfPages: Number(process.env.MAX_PDF_PAGES || 10),
      maxConcurrency: getMaxConcurrency(),
      activeJobs: activeOcrJobs,
    },
  });
}

/**
 * POST /api/ocr/extract
 * Processes a single uploaded image or PDF document synchronously.
 */
export async function extractDocument(req, res, next) {
  const filePath = req.file?.path;

  try {
    if (!req.file) {
      throw new AppError(
        'No document file provided. Please upload a JPG, PNG, WEBP, or PDF file.',
        400,
        'MISSING_FILE'
      );
    }

    const parsedBody = extractBodySchema.safeParse(req.body || {});
    if (!parsedBody.success) {
      throw new AppError(
        'Invalid language selection. Supported options: eng, hin, eng+hin.',
        400,
        'INVALID_REQUEST'
      );
    }

    const maxConcurrency = getMaxConcurrency();
    if (activeOcrJobs >= maxConcurrency) {
      throw new AppError(
        'OCR processing capacity is currently busy. Please retry shortly.',
        429,
        'OCR_CAPACITY_EXHAUSTED'
      );
    }

    activeOcrJobs += 1;
    try {
      const data = await processUploadedDocument({
        filePath,
        originalName: req.file.originalname,
        fileSize: req.file.size,
        language: parsedBody.data.language || process.env.OCR_LANGUAGES || 'eng+hin',
      });

      return res.status(200).json({
        success: true,
        data,
      });
    } finally {
      activeOcrJobs = Math.max(0, activeOcrJobs - 1);
    }
  } catch (err) {
    await deleteTempFile(filePath);
    return next(err);
  }
}

const reparseSchema = z.object({
  documentType: z.string().optional(),
  rawText: z.string(),
  pages: z.array(z.record(z.any())).optional().default([]),
});

/**
 * POST /api/ocr/reparse
 * Re-extracts structured fields and expiry status from user-edited raw text.
 */
export function reparseDocument(req, res, next) {
  const parsed = reparseSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return next(
      new AppError(
        'Invalid payload for re-parsing raw text.',
        400,
        'INVALID_REQUEST'
      )
    );
  }

  const output = reparseRawTextToStructured(parsed.data);
  return res.status(200).json({
    success: true,
    data: output,
  });
}
