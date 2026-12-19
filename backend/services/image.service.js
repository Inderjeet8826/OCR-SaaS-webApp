import { sharp } from '../libs.js';
import { AppError } from '../middleware/error.middleware.js';

const MAX_IMAGE_WIDTH = 10000;
const MAX_IMAGE_HEIGHT = 10000;
const MAX_IMAGE_PIXELS = 64_000_000;
const TARGET_MIN_WIDTH = 1500;
const TARGET_MAX_WIDTH = 2400;

export const PREPROCESSING_MODES = ['minimal', 'standard', 'high-contrast', 'blue-ink'];

/**
 * Reads and validates image metadata before preprocessing.
 * @param {string | Buffer} input
 */
export async function inspectImage(input) {
  let metadata;
  try {
    metadata = await sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
  } catch {
    throw new AppError(
      'Unable to decode image file. The image may be corrupted or unsupported.',
      400,
      'CORRUPTED_IMAGE'
    );
  }

  const width = metadata.width || 0;
  const height = metadata.height || 0;

  if (width < 16 || height < 16) {
    throw new AppError(
      'Image dimensions are too small for reliable OCR recognition.',
      400,
      'IMAGE_TOO_SMALL'
    );
  }

  if (width > MAX_IMAGE_WIDTH || height > MAX_IMAGE_HEIGHT || width * height > MAX_IMAGE_PIXELS) {
    throw new AppError(
      `Image dimensions (${width}x${height}) exceed maximum allowed limits.`,
      400,
      'IMAGE_DIMENSIONS_EXCEEDED'
    );
  }

  return metadata;
}

/**
 * Computes optimal resize width to improve OCR legibility without excessive memory usage.
 * @param {number} width
 * @returns {number | null}
 */
function getTargetWidth(width) {
  if (width < TARGET_MIN_WIDTH) {
    return Math.min(Math.round(width * 2), TARGET_MAX_WIDTH);
  }
  if (width > TARGET_MAX_WIDTH) {
    return TARGET_MAX_WIDTH;
  }
  return null;
}

/**
 * Rotates an image buffer by an explicit clockwise angle (0, 90, 180, 270).
 * @param {string | Buffer} input
 * @param {number} angle
 */
export async function rotateImageBuffer(input, angle = 0) {
  const normalizedAngle = ((angle % 360) + 360) % 360;
  let pipeline = sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS }).rotate();
  if (normalizedAngle !== 0) {
    pipeline = pipeline.rotate(normalizedAngle);
  }
  const { data, info } = await pipeline
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .png({ compressionLevel: 6 })
    .toBuffer({ resolveWithObject: true });

  return {
    buffer: data,
    width: info.width,
    height: info.height,
    angle: normalizedAngle,
  };
}

/**
 * Converts an image input into 4-channel RGBA raw pixel data for ONNX detectors.
 * @param {string | Buffer} input
 */
export async function toRawRgba(input) {
  const { data, info } = await sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    data,
    width: info.width,
    height: info.height,
  };
}

/**
 * Safely crops a bounding box region from an image buffer with optional padding.
 */
export async function cropRegionBuffer(input, bbox, padding = 8) {
  const meta = await sharp(input).metadata();
  const imgW = meta.width || 1;
  const imgH = meta.height || 1;

  const left = Math.max(0, Math.floor(bbox.x0 - padding));
  const top = Math.max(0, Math.floor(bbox.y0 - padding));
  const right = Math.min(imgW, Math.ceil(bbox.x1 + padding));
  const bottom = Math.min(imgH, Math.ceil(bbox.y1 + padding));
  const width = Math.max(8, right - left);
  const height = Math.max(8, bottom - top);

  return sharp(input)
    .extract({ left, top, width, height })
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .png()
    .toBuffer();
}

/**
 * Applies EXIF orientation correction, background flattening, resizing, and mode-specific enhancement.
 * @param {string | Buffer} input
 * @param {'minimal' | 'standard' | 'high-contrast' | 'blue-ink'} mode
 */
export async function preprocessImage(input, mode = 'standard') {
  if (!PREPROCESSING_MODES.includes(mode)) {
    throw new Error(`Unsupported preprocessing mode: ${mode}`);
  }

  const metadata = await inspectImage(input);

  // Rotate first so effective width/height reflect upright orientation
  let pipeline = sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS }).rotate();

  // Flatten alpha transparency onto white background to avoid dark artifacts
  pipeline = pipeline.flatten({ background: { r: 255, g: 255, b: 255 } });

  const orientedWidth =
    metadata.orientation && metadata.orientation >= 5 && metadata.orientation <= 8
      ? metadata.height
      : metadata.width;

  const targetWidth = getTargetWidth(orientedWidth);
  if (targetWidth) {
    pipeline = pipeline.resize({
      width: targetWidth,
      kernel: sharp.kernel.lanczos3,
      withoutEnlargement: false,
    });
  }

  if (mode === 'standard') {
    pipeline = pipeline
      .grayscale()
      .normalize()
      .sharpen({ sigma: 1.0, m1: 0.8, m2: 1.5 });
  } else if (mode === 'high-contrast') {
    pipeline = pipeline
      .grayscale()
      .median(3)
      .normalize()
      .linear(1.25, -20)
      .sharpen({ sigma: 1.4, m1: 1.0, m2: 2.0 })
      .threshold(145);
  } else if (mode === 'blue-ink') {
    // Red channel suppresses pink/red paper backgrounds while keeping blue/black ink dark
    pipeline = pipeline
      .extractChannel('red')
      .normalize()
      .linear(1.25, -15)
      .sharpen({ sigma: 1.1, m1: 0.9, m2: 1.6 });
  }

  const { data, info } = await pipeline
    .png({ compressionLevel: 6 })
    .toBuffer({ resolveWithObject: true });

  return {
    buffer: data,
    width: info.width,
    height: info.height,
    mode,
    originalWidth: metadata.width,
    originalHeight: metadata.height,
  };
}
