import fs from 'node:fs';
import { multer } from '../libs.js';
import {
  ALLOWED_MIME_TYPES,
  UPLOADS_DIR,
  generateTempFileName,
} from '../services/storage.service.js';
import { AppError } from './error.middleware.js';

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const maxFileSizeMb = Number(process.env.MAX_FILE_SIZE_MB || 10);
const maxFileSizeBytes = maxFileSizeMb * 1024 * 1024;

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    cb(null, generateTempFileName(file.originalname));
  },
});

function fileFilter(_req, file, cb) {
  if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
    return cb(
      new AppError(
        'Unsupported file format. Please upload JPG, JPEG, PNG, WEBP, or PDF.',
        415,
        'UNSUPPORTED_FILE_TYPE'
      )
    );
  }
  return cb(null, true);
}

const multerUploader = multer({
  storage,
  limits: {
    fileSize: maxFileSizeBytes,
    files: 10,
  },
  fileFilter,
});

export const uploadSingleDocument = multerUploader.single('file');
export const uploadTripDocuments = multerUploader.array('files', 10);
