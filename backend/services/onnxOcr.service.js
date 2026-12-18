import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ocr from '@gutenye/ocr-node';
import { env as hfEnv, pipeline, RawImage } from '@huggingface/transformers';
import sharp from 'sharp';
import {
  cropRegionBuffer,
  preprocessImage,
  rotateImageBuffer,
  toRawRgba,
} from './image.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HF_CACHE_DIR = path.resolve(__dirname, '../.hf-cache');

const MAX_TROCR_LINES = 12;
const TROCR_LINE_CONFIDENCE_TRIGGER = 78;

let onnxOcrPromise = null;
let onnxQueue = Promise.resolve();

let trocrPromise = null;
let trocrQueue = Promise.resolve();

async function getOnnxOcr() {
  if (!onnxOcrPromise) {
    onnxOcrPromise = Ocr.create().catch((err) => {
      onnxOcrPromise = null;
      throw err;
    });
  }
  return onnxOcrPromise;
}

function enqueueOnnx(taskFn) {
  const next = onnxQueue.then(() => taskFn(), () => taskFn());
  onnxQueue = next.catch(() => {});
  return next;
}

async function getTrocrPipeline() {
  if (!trocrPromise) {
    hfEnv.cacheDir = HF_CACHE_DIR;
    hfEnv.allowLocalModels = true;
    trocrPromise = pipeline('image-to-text', 'Xenova/trocr-base-handwritten').catch((err) => {
      trocrPromise = null;
      throw err;
    });
  }
  return trocrPromise;
}

function enqueueTrocr(taskFn) {
  const next = trocrQueue.then(() => taskFn(), () => taskFn());
  trocrQueue = next.catch(() => {});
  return next;
}

/**
 * Normalizes a 4-point polygon box from @gutenye/ocr-node into { x0, y0, x1, y1 }
 * scaled back to the target image dimensions.
 */
function normalizeBox(box, scaleX, scaleY) {
  if (!Array.isArray(box) || box.length < 4) return null;
  const xs = box.map((pt) => pt[0] * scaleX);
  const ys = box.map((pt) => pt[1] * scaleY);
  return {
    x0: Math.round(Math.min(...xs)),
    y0: Math.round(Math.min(...ys)),
    x1: Math.round(Math.max(...xs)),
    y1: Math.round(Math.max(...ys)),
  };
}

/**
 * Sorts detected text lines into natural top-to-bottom, left-to-right reading order
 * and computes orientation metrics.
 */
function buildLinesFromOnnx(result, imgWidth, imgHeight) {
  const rawTexts = result?.texts || [];
  const scaleX = result?.resizedImageWidth ? imgWidth / result.resizedImageWidth : 1;
  const scaleY = result?.resizedImageHeight ? imgHeight / result.resizedImageHeight : 1;

  let horizontalLines = 0;
  let verticalLines = 0;

  const lines = rawTexts
    .map((item) => {
      const text = (item.text || '').trim();
      const bbox = normalizeBox(item.box, scaleX, scaleY);
      const confidence = Number(((item.mean || 0) * 100).toFixed(2));
      if (bbox) {
        const w = Math.max(1, bbox.x1 - bbox.x0);
        const h = Math.max(1, bbox.y1 - bbox.y0);
        if (w > h * 1.2) horizontalLines += 1;
        else if (h > w * 1.2) verticalLines += 1;
      }
      return {
        text,
        confidence,
        bbox,
        words: text
          ? text.split(/\s+/).map((w) => ({
              text: w,
              confidence,
              bbox,
            }))
          : [],
      };
    })
    .filter((l) => l.text.length > 0 || (l.bbox && l.bbox.x1 - l.bbox.x0 > 12));

  lines.sort((a, b) => {
    if (!a.bbox || !b.bbox) return 0;
    const avgHeight = Math.max(12, ((a.bbox.y1 - a.bbox.y0) + (b.bbox.y1 - b.bbox.y0)) / 2);
    const yDiff = a.bbox.y0 - b.bbox.y0;
    if (Math.abs(yDiff) > avgHeight * 0.5) return yDiff;
    return a.bbox.x0 - b.bbox.x0;
  });

  const nonEmptyLines = lines.filter((l) => l.text.length > 0);
  const avgConfidence =
    nonEmptyLines.length > 0
      ? Number(
          (
            nonEmptyLines.reduce((sum, l) => sum + l.confidence, 0) /
            nonEmptyLines.length
          ).toFixed(2)
        )
      : 0;

  const fullText = nonEmptyLines.map((l) => l.text).join('\n').trim();
  const totalBoxes = horizontalLines + verticalLines;
  const verticalRatio = totalBoxes > 0 ? verticalLines / totalBoxes : 0;

  return {
    text: fullText,
    confidence: avgConfidence,
    lines: nonEmptyLines,
    words: nonEmptyLines.flatMap((l) => l.words),
    metrics: {
      horizontalLines,
      verticalLines,
      verticalRatio,
      meaningfulChars: (fullText.match(/[A-Za-z0-9]/g) || []).length,
    },
  };
}

export async function warmUpOnnxOcr() {
  try {
    await getOnnxOcr();
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs PaddleOCR ONNX detection + recognition on an image buffer.
 */
export async function detectWithOnnx(buffer) {
  return enqueueOnnx(async () => {
    const ocr = await getOnnxOcr();
    const raw = await toRawRgba(buffer);
    const rawResult = await ocr.detect({
      data: raw.data,
      width: raw.width,
      height: raw.height,
    });
    return buildLinesFromOnnx(rawResult, raw.width, raw.height);
  });
}

function scoreOrientationResult(result) {
  const { metrics, confidence } = result;
  const base =
    metrics.meaningfulChars * 1.4 +
    metrics.horizontalLines * 8 +
    confidence * 0.5 -
    metrics.verticalLines * 14;
  return base;
}

/**
 * Detects if a document is rotated (90°, 180°, 270°) and returns an upright buffer + ONNX output.
 */
export async function autoOrientAndDetect(input) {
  const basePreprocessed = await preprocessImage(input, 'minimal');
  const zeroResult = await detectWithOnnx(basePreprocessed.buffer);

  const looksUpright =
    zeroResult.metrics.horizontalLines >= 2 &&
    zeroResult.metrics.verticalRatio < 0.3 &&
    zeroResult.confidence >= 72 &&
    zeroResult.metrics.meaningfulChars >= 12;

  if (looksUpright) {
    return {
      uprightBuffer: basePreprocessed.buffer,
      angleApplied: 0,
      onnxResult: zeroResult,
    };
  }

  // Try 270 (fixes 90° clockwise scans), 90 (fixes 270°), and 180 (upside down)
  let best = {
    angleApplied: 0,
    uprightBuffer: basePreprocessed.buffer,
    onnxResult: zeroResult,
    score: scoreOrientationResult(zeroResult),
  };

  for (const angle of [270, 90, 180]) {
    const rotated = await rotateImageBuffer(basePreprocessed.buffer, angle);
    const res = await detectWithOnnx(rotated.buffer);
    const score = scoreOrientationResult(res);
    if (score > best.score) {
      best = {
        angleApplied: angle,
        uprightBuffer: rotated.buffer,
        onnxResult: res,
        score,
      };
    }
  }

  return {
    uprightBuffer: best.uprightBuffer,
    angleApplied: best.angleApplied,
    onnxResult: best.onnxResult,
  };
}

function isReasonableTrocrText(text = '') {
  const clean = text.trim();
  if (clean.length < 2 || clean.length > 90) return false;
  if (!/[A-Za-z0-9]/.test(clean)) return false;
  // Filter repetitive hallucinations like "aaaaaaa"
  if (/(.)\1{5,}/.test(clean)) return false;
  return true;
}

/**
 * Runs TrOCR-base-handwritten on low-confidence line crops to improve handwritten recognition.
 */
export async function refineLowConfidenceLinesWithTrocr(uprightBuffer, lines) {
  if (process.env.ENABLE_TROCR_HANDWRITING === 'false') {
    return { lines, refinedCount: 0 };
  }

  const candidateIndices = lines
    .map((line, idx) => ({ line, idx }))
    .filter(
      ({ line }) =>
        line.bbox &&
        line.confidence < TROCR_LINE_CONFIDENCE_TRIGGER &&
        line.bbox.x1 - line.bbox.x0 > 24 &&
        line.bbox.y1 - line.bbox.y0 > 12
    )
    .slice(0, MAX_TROCR_LINES);

  if (candidateIndices.length === 0) {
    return { lines, refinedCount: 0 };
  }

  const trocr = await enqueueTrocr(() => getTrocrPipeline());
  const updatedLines = lines.map((l) => ({ ...l }));
  let refinedCount = 0;

  for (const { line, idx } of candidateIndices) {
    try {
      const cropPng = await cropRegionBuffer(uprightBuffer, line.bbox, 6);
      const { data, info } = await sharp(cropPng)
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const rawImg = new RawImage(
        new Uint8ClampedArray(data),
        info.width,
        info.height,
        info.channels
      );

      const output = await enqueueTrocr(() => trocr(rawImg));
      const candidateText = output?.[0]?.generated_text?.trim() || '';

      if (isReasonableTrocrText(candidateText)) {
        updatedLines[idx] = {
          ...line,
          text: candidateText,
          source: 'trocr-handwritten',
          words: candidateText.split(/\s+/).map((w) => ({
            text: w,
            confidence: line.confidence,
            bbox: line.bbox,
          })),
        };
        refinedCount += 1;
      }
    } catch {
      // Keep original line on single-line crop failure
    }
  }

  return { lines: updatedLines, refinedCount };
}
