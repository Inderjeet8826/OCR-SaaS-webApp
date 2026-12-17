import { v4 as uuidv4 } from 'uuid';
import { AppError } from '../middleware/error.middleware.js';
import { verifyTripDocuments } from './crossVerify.service.js';
import { processUploadedDocument } from './documentPipeline.service.js';
import { deleteTempFile, sanitizeFileName } from './storage.service.js';

const JOB_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_STORED_JOBS = 100;
const MAX_QUEUED_JOBS = 8;

const jobs = new Map();
let queueChain = Promise.resolve();
let pendingJobCount = 0;

function pruneExpiredJobs() {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobs.entries()) {
    if (job.updatedAt < cutoff) {
      jobs.delete(id);
    }
  }
  while (jobs.size > MAX_STORED_JOBS) {
    const oldestKey = jobs.keys().next().value;
    if (!oldestKey) break;
    jobs.delete(oldestKey);
  }
}

async function runTripJob(jobId, files, { language, hints, processorFn }) {
  const job = jobs.get(jobId);
  if (!job) return;

  job.status = 'processing';
  job.updatedAt = Date.now();

  try {
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      job.items[i].status = 'processing';
      job.updatedAt = Date.now();

      try {
        const result = await processorFn({
          filePath: file.path,
          originalName: file.originalname,
          fileSize: file.size,
          language,
          documentTypeHint: hints[i] || null,
        });
        job.items[i] = {
          index: i,
          status: 'completed',
          ...result,
        };
      } catch (err) {
        await deleteTempFile(file.path);
        job.items[i] = {
          index: i,
          fileName: sanitizeFileName(file.originalname),
          documentType: hints[i] && hints[i] !== 'auto' ? hints[i] : 'general',
          status: 'failed',
          error: err.message || 'Unable to process document.',
          code: err.code || 'OCR_PROCESSING_FAILED',
          structuredData: {},
          fieldMeta: {},
          warnings: [],
        };
      }

      job.completedFiles = i + 1;
      job.updatedAt = Date.now();
    }

    job.summary = verifyTripDocuments(job.items);
    job.status = 'completed';
    job.completedAt = new Date().toISOString();
    job.updatedAt = Date.now();
  } finally {
    pendingJobCount = Math.max(0, pendingJobCount - 1);
  }
}

/**
 * Enqueues a multi-document trip batch onto the sequential in-process queue.
 * Returns immediately with jobId so clients poll without hitting HTTP timeouts.
 */
export function enqueueTripJob(
  files,
  { language = 'eng+hin', hints = [], processorFn = processUploadedDocument } = {}
) {
  pruneExpiredJobs();

  if (pendingJobCount >= MAX_QUEUED_JOBS) {
    throw new AppError(
      'Batch OCR queue is currently full. Please retry in a moment.',
      429,
      'OCR_CAPACITY_EXHAUSTED'
    );
  }

  const jobId = uuidv4();
  const now = Date.now();
  const job = {
    jobId,
    status: 'queued',
    createdAt: new Date(now).toISOString(),
    completedAt: null,
    updatedAt: now,
    totalFiles: files.length,
    completedFiles: 0,
    items: files.map((file, idx) => ({
      index: idx,
      fileName: sanitizeFileName(file.originalname),
      documentTypeHint: hints[idx] || 'auto',
      status: 'queued',
    })),
    summary: null,
  };

  jobs.set(jobId, job);
  pendingJobCount += 1;

  queueChain = queueChain
    .then(() => runTripJob(jobId, files, { language, hints, processorFn }))
    .catch((err) => {
      const target = jobs.get(jobId);
      if (target) {
        target.status = 'failed';
        target.error = err.message || 'Batch processing failed.';
        target.updatedAt = Date.now();
      }
    });

  return job;
}

export function getTripJob(jobId) {
  pruneExpiredJobs();
  return jobs.get(jobId) || null;
}
