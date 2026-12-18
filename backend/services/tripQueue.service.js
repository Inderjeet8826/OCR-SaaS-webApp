import { v4 as uuidv4 } from 'uuid';
import { AppError } from '../middleware/error.middleware.js';
import {
  processUploadedDocument,
  runTripVerificationTask,
} from './documentPipeline.service.js';
import { sanitizeFileName } from './storage.service.js';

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
    const { summary } = await runTripVerificationTask({
      files,
      language,
      hints,
      processorFn,
      onItemStart: (idx) => {
        job.items[idx].status = 'processing';
        job.updatedAt = Date.now();
      },
      onItemComplete: (idx, item, completedCount) => {
        job.items[idx] = item;
        job.completedFiles = completedCount;
        job.updatedAt = Date.now();
      },
    });

    job.summary = summary;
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
