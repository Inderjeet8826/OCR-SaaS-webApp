import { multer } from '../libs.js';

/**
 * Application error with explicit HTTP status code and machine-readable error code.
 */
export class AppError extends Error {
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR') {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * 404 handler for unknown API routes.
 */
export function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
    code: 'NOT_FOUND',
  });
}

/**
 * Centralized Express error handler.
 */
export function errorHandler(err, _req, res, _next) {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      const maxMb = Number(process.env.MAX_FILE_SIZE_MB || 10);
      return res.status(413).json({
        success: false,
        message: `File exceeds maximum allowed size of ${maxMb} MB.`,
        code: 'FILE_TOO_LARGE',
      });
    }
    return res.status(400).json({
      success: false,
      message: err.message || 'Invalid file upload request.',
      code: 'UPLOAD_ERROR',
    });
  }

  const statusCode = err.statusCode || 500;
  const code = err.code || 'OCR_PROCESSING_FAILED';
  const message =
    statusCode >= 500 && !err.statusCode
      ? 'Unable to process the uploaded document'
      : err.message || 'Unable to process the uploaded document';

  if (statusCode >= 500) {
    console.error('[error]', code, err.message);
  }

  return res.status(statusCode).json({
    success: false,
    message,
    code,
  });
}
