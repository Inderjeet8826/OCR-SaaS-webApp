import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorker, OEM, PSM } from 'tesseract.js';
import { preprocessImage } from './image.service.js';
import {
  autoOrientAndDetect,
  detectWithOnnx,
  refineLowConfidenceLinesWithTrocr,
} from './onnxOcr.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CACHE_PATH = path.resolve(__dirname, '../.tessdata-cache');

const SUPPORTED_LANGUAGES = new Set(['eng', 'hin', 'eng+hin']);

// Worker pool keyed by language string, plus per-language serialized task queue
const workerPool = new Map();
const workerQueues = new Map();

function getConfidenceThreshold() {
  const value = Number(process.env.OCR_CONFIDENCE_THRESHOLD || 85);
  return Number.isFinite(value) ? value : 85;
}

function normalizeLanguage(language) {
  if (language && SUPPORTED_LANGUAGES.has(language)) {
    return language;
  }
  return 'eng+hin';
}

async function getOrCreateWorker(language) {
  const lang = normalizeLanguage(language);
  if (workerPool.has(lang)) {
    return workerPool.get(lang);
  }

  const initPromise = (async () => {
    await fs.mkdir(CACHE_PATH, { recursive: true });
    const worker = await createWorker(lang, OEM.LSTM_ONLY, {
      cachePath: CACHE_PATH,
      logger: () => {},
    });
    await worker.setParameters({
      user_defined_dpi: '300',
      preserve_interword_spaces: '1',
    });
    return worker;
  })();

  workerPool.set(lang, initPromise);
  try {
    return await initPromise;
  } catch (err) {
    workerPool.delete(lang);
    throw err;
  }
}

function enqueueWorkerTask(language, taskFn) {
  const lang = normalizeLanguage(language);
  const previous = workerQueues.get(lang) || Promise.resolve();
  const next = previous.then(() => taskFn(), () => taskFn());
  workerQueues.set(lang, next.catch(() => {}));
  return next;
}

function extractStructuredTokens(data) {
  const lines = [];
  const words = [];

  for (const block of data.blocks || []) {
    for (const paragraph of block.paragraphs || []) {
      for (const line of paragraph.lines || []) {
        const lineText = (line.text || '').replace(/\s+$/g, '');
        if (!lineText.trim()) continue;

        const lineWords = [];
        for (const word of line.words || []) {
          const wordText = (word.text || '').trim();
          if (!wordText) continue;
          const wordEntry = {
            text: wordText,
            confidence: Number((word.confidence || 0).toFixed(2)),
            bbox: word.bbox || null,
          };
          words.push(wordEntry);
          lineWords.push(wordEntry);
        }

        lines.push({
          text: lineText,
          confidence: Number((line.confidence || 0).toFixed(2)),
          bbox: line.bbox || null,
          words: lineWords,
        });
      }
    }
  }

  lines.sort((a, b) => {
    if (!a.bbox || !b.bbox) return 0;
    const yDiff = a.bbox.y0 - b.bbox.y0;
    if (Math.abs(yDiff) > 10) return yDiff;
    return a.bbox.x0 - b.bbox.x0;
  });

  return { lines, words };
}

async function runSingleTesseractPass(buffer, language, psm = PSM.AUTO) {
  return enqueueWorkerTask(language, async () => {
    const worker = await getOrCreateWorker(language);
    await worker.setParameters({
      tessedit_pageseg_mode: psm,
    });

    const { data } = await worker.recognize(
      buffer,
      {},
      { text: true, blocks: true }
    );

    const { lines, words } = extractStructuredTokens(data);
    const rawText = (data.text || '').trim();
    const confidence = Number((data.confidence || 0).toFixed(2));

    return {
      text: rawText,
      confidence,
      lines,
      words,
      psm,
    };
  });
}

function scoreAttempt(attempt, validatorFn) {
  const cleanText = attempt.text.replace(/\s+/g, ' ').trim();
  const nonWsCount = cleanText.replace(/\s+/g, '').length;
  const alnumCount = (cleanText.match(/[A-Za-z0-9\u0900-\u097F]/g) || []).length;
  const alnumRatio = nonWsCount > 0 ? alnumCount / nonWsCount : 0;

  let score = attempt.confidence;
  if (nonWsCount < 10) {
    score -= 25;
  } else {
    score += Math.min(nonWsCount / 40, 8);
  }
  score += alnumRatio * 8;

  let validationPassed = true;
  if (typeof validatorFn === 'function') {
    validationPassed = Boolean(validatorFn(attempt.text));
    if (validationPassed) {
      score += 12;
    }
  }

  return { score, validationPassed, nonWsCount };
}

/**
 * Runs local ONNX (PaddleOCR + optional TrOCR handwritten) + Tesseract multi-pass OCR.
 * Supports auto-orientation (0/90/180/270), blue-ink/colored-form preprocessing, and Hindi Devanagari fallback.
 */
export async function recognizeImage(input, options = {}) {
  const language = normalizeLanguage(options.language || process.env.OCR_LANGUAGES);
  const threshold = Number.isFinite(options.confidenceThreshold)
    ? options.confidenceThreshold
    : getConfidenceThreshold();
  const validatorFn = options.validatorFn;
  const useOnnx = process.env.OCR_ENGINE !== 'tesseract-only' && language !== 'hin';
  const warnings = [];

  let orientedInput = input;
  let angleApplied = 0;
  const attempts = [];

  if (useOnnx) {
    try {
      const oriented = await autoOrientAndDetect(input);
      orientedInput = oriented.uprightBuffer;
      angleApplied = oriented.angleApplied;

      if (angleApplied !== 0) {
        warnings.push(`Auto-rotated document by ${angleApplied}° for upright alignment.`);
      }

      const eval0 = scoreAttempt(oriented.onnxResult, validatorFn);
      attempts.push({
        ...oriented.onnxResult,
        mode: 'minimal',
        psm: 'ONNX',
        engine: 'onnx-paddle',
        bufferUsed: oriented.uprightBuffer,
        ...eval0,
      });

      const needsExtraPass =
        !options.fastLocal &&
        (oriented.onnxResult.confidence < threshold ||
          eval0.nonWsCount < 15 ||
          !eval0.validationPassed);

      if (needsExtraPass) {
        for (const mode of ['standard', 'blue-ink', 'high-contrast']) {
          const prep = await preprocessImage(orientedInput, mode);
          const onnxRes = await detectWithOnnx(prep.buffer);
          const ev = scoreAttempt(onnxRes, validatorFn);
          attempts.push({
            ...onnxRes,
            mode,
            psm: 'ONNX',
            engine: 'onnx-paddle',
            bufferUsed: prep.buffer,
            ...ev,
          });
          if (onnxRes.confidence >= threshold && ev.nonWsCount >= 20 && ev.validationPassed) {
            break;
          }
        }
      }
    } catch (err) {
      warnings.push(`ONNX OCR fallback triggered (${err.message}).`);
    }
  }

  // Run Tesseract passes for Hindi-only, or when ONNX results are weak and Vision fallback isn't handling retries
  const bestOnnxSoFar = [...attempts].sort((a, b) => b.score - a.score)[0];
  const onnxStrong =
    Boolean(bestOnnxSoFar) &&
    bestOnnxSoFar.confidence >= threshold &&
    bestOnnxSoFar.nonWsCount >= 20 &&
    bestOnnxSoFar.validationPassed;

  const shouldRunTesseract =
    language === 'hin' ||
    (!options.fastLocal && language === 'eng+hin') ||
    (!options.fastLocal &&
      (!bestOnnxSoFar ||
        bestOnnxSoFar.confidence < threshold ||
        bestOnnxSoFar.nonWsCount < 15));

  if (shouldRunTesseract) {
    const tessPasses =
      language === 'eng+hin' && bestOnnxSoFar && bestOnnxSoFar.nonWsCount >= 20
        ? [{ mode: 'standard', psm: PSM.AUTO }]
        : [
            { mode: 'standard', psm: PSM.AUTO },
            { mode: 'high-contrast', psm: PSM.AUTO },
            { mode: 'minimal', psm: PSM.SPARSE_TEXT },
          ];

    for (const { mode, psm } of tessPasses) {
      const preprocessed = await preprocessImage(orientedInput, mode);
      const result = await runSingleTesseractPass(preprocessed.buffer, language, psm);
      const evaluation = scoreAttempt(result, validatorFn);

      attempts.push({
        ...result,
        mode,
        engine: 'tesseract',
        bufferUsed: preprocessed.buffer,
        ...evaluation,
      });

      if (
        result.confidence >= threshold &&
        evaluation.nonWsCount >= 15 &&
        evaluation.validationPassed
      ) {
        break;
      }
    }
  }

  attempts.sort((a, b) => b.score - a.score);
  let best = attempts[0];

  // If bilingual eng+hin and Tesseract found Devanagari text while ONNX won English, append Devanagari lines
  if (language === 'eng+hin' && best?.engine === 'onnx-paddle') {
    const tessDevanagariLines = attempts
      .filter((a) => a.engine === 'tesseract')
      .flatMap((a) => a.lines || [])
      .filter((l) => /[\u0900-\u097F]/.test(l.text));

    if (tessDevanagariLines.length > 0) {
      const mergedLines = [...best.lines, ...tessDevanagariLines];
      best = {
        ...best,
        lines: mergedLines,
        text: mergedLines.map((l) => l.text).join('\n').trim(),
      };
    }
  }

  // Optional TrOCR refinement for low-confidence handwritten lines
  if (best?.engine === 'onnx-paddle' && best.bufferUsed && best.confidence < threshold) {
    const { lines: trocrLines, refinedCount } = await refineLowConfidenceLinesWithTrocr(
      best.bufferUsed,
      best.lines
    );
    if (refinedCount > 0) {
      best = {
        ...best,
        lines: trocrLines,
        text: trocrLines.map((l) => l.text).join('\n').trim(),
        engine: 'onnx-paddle+trocr',
      };
      warnings.push(
        `Applied local TrOCR handwriting model to ${refinedCount} low-confidence line(s).`
      );
    }
  }

  if (attempts.length > 1) {
    warnings.push(
      `Multi-pass OCR ran ${attempts.length} passes; selected "${best.mode}" (${best.engine}).`
    );
  }

  const needsReview =
    best.confidence < threshold ||
    best.nonWsCount < 10 ||
    !best.validationPassed;

  if (needsReview) {
    warnings.push(
      `OCR confidence (${best.confidence}%) or extracted completeness is below threshold (${threshold}%). Manual review recommended.`
    );
  }

  return {
    text: best.text,
    confidence: best.confidence,
    needsReview,
    modeUsed: best.mode,
    psmUsed: best.psm,
    engineUsed: best.engine,
    angleApplied,
    passesAttempted: attempts.length,
    lines: best.lines,
    words: best.words,
    warnings,
  };
}

/**
 * Terminates all pooled Tesseract workers gracefully.
 */
export async function terminateAllWorkers() {
  const entries = [...workerPool.values()];
  workerPool.clear();
  workerQueues.clear();
  await Promise.all(
    entries.map(async (workerPromise) => {
      try {
        const worker = await workerPromise;
        await worker.terminate();
      } catch {
        // Ignore shutdown errors
      }
    })
  );
}
