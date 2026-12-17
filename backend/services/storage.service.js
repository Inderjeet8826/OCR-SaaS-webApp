import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileTypeFromFile } from 'file-type';
import { v4 as uuidv4 } from 'uuid';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const UPLOADS_DIR = path.resolve(__dirname, '../uploads');

export const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf']);

/**
 * Ensures the private temporary uploads directory exists.
 */
export async function ensureUploadDir() {
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
}

/**
 * Sanitizes an original filename for safe display/metadata storage.
 * @param {string} originalName
 * @returns {string}
 */
export function sanitizeFileName(originalName = 'document') {
  const base = path.basename(originalName).replace(/[^\w.\- ]+/g, '_').trim();
  return base.slice(0, 180) || 'document';
}

/**
 * Generates a unique, non-predictable temporary filename on disk.
 * @param {string} originalName
 * @returns {string}
 */
export function generateTempFileName(originalName = 'document') {
  const ext = path.extname(originalName).toLowerCase();
  const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '';
  return `${uuidv4()}${safeExt}`;
}

/**
 * Validates actual file magic bytes against allowed image/PDF signatures.
 * @param {string} filePath
 * @returns {Promise<{ mime: string, ext: string }>}
 */
export async function validateFileSignature(filePath) {
  const detected = await fileTypeFromFile(filePath);
  if (!detected || !ALLOWED_MIME_TYPES.has(detected.mime)) {
    const error = new Error(
      'Unsupported or corrupted file. Allowed formats: JPG, JPEG, PNG, WEBP, PDF.'
    );
    error.statusCode = 415;
    error.code = 'UNSUPPORTED_FILE_TYPE';
    throw error;
  }
  return detected;
}

/**
 * Safely deletes a temporary uploaded file if it exists.
 * @param {string | null | undefined} filePath
 */
export async function deleteTempFile(filePath) {
  if (!filePath) return;
  try {
    await fs.unlink(filePath);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.error('[storage] Failed to delete temporary file:', err.message);
    }
  }
}

/**
 * Cleans up stale temporary files left behind by interrupted runs.
 * @param {number} maxAgeMs
 */
export async function cleanupStaleTempFiles(maxAgeMs = 30 * 60 * 1000) {
  try {
    await ensureUploadDir();
    const entries = await fs.readdir(UPLOADS_DIR);
    const now = Date.now();
    await Promise.all(
      entries
        .filter((name) => name !== '.gitkeep' && !name.startsWith('._'))
        .map(async (name) => {
          const fullPath = path.join(UPLOADS_DIR, name);
          const stat = await fs.stat(fullPath);
          if (now - stat.mtimeMs > maxAgeMs) {
            await deleteTempFile(fullPath);
          }
        })
    );
  } catch (err) {
    console.error('[storage] Stale file cleanup error:', err.message);
  }
}
