import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { AppError } from '../middleware/error.middleware.js';
import { recognizeImage } from './ocr.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PDFJS_ROOT = path.resolve(__dirname, '../node_modules/pdfjs-dist');
const STANDARD_FONT_DATA_URL = pathToFileURL(
  path.join(PDFJS_ROOT, 'standard_fonts/')
).href;
const CMAP_URL = pathToFileURL(path.join(PDFJS_ROOT, 'cmaps/')).href;

// Ensure PDF.js worker resolves in Node ESM environments
pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(
  path.join(PDFJS_ROOT, 'legacy/build/pdf.worker.mjs')
).href;

const MIN_SELECTABLE_TEXT_CHARS = 25;

/**
 * Canvas factory bridging pdfjs-dist rendering to @napi-rs/canvas in Node.js.
 */
class NodeCanvasFactory {
  create(width, height) {
    const safeWidth = Math.max(1, Math.ceil(width));
    const safeHeight = Math.max(1, Math.ceil(height));
    const canvas = createCanvas(safeWidth, safeHeight);
    const context = canvas.getContext('2d');
    return { canvas, context };
  }

  reset(canvasAndContext, width, height) {
    canvasAndContext.canvas.width = Math.max(1, Math.ceil(width));
    canvasAndContext.canvas.height = Math.max(1, Math.ceil(height));
  }

  destroy(canvasAndContext) {
    if (canvasAndContext?.canvas) {
      canvasAndContext.canvas.width = 0;
      canvasAndContext.canvas.height = 0;
    }
    canvasAndContext.canvas = null;
    canvasAndContext.context = null;
  }
}

function getMaxPdfPages() {
  return Math.max(1, Number(process.env.MAX_PDF_PAGES || 10));
}

/**
 * Groups pdfjs text items into reading-order lines based on Y/X coordinates.
 */
function buildTextLinesFromPdfContent(textContent, pageHeight) {
  const rawItems = (textContent.items || [])
    .filter((item) => typeof item.str === 'string' && item.str.length > 0)
    .map((item) => {
      const tx = item.transform?.[4] ?? 0;
      const ty = item.transform?.[5] ?? 0;
      const fontHeight = Math.abs(item.transform?.[3] ?? item.height ?? 12) || 12;
      const top = pageHeight - ty;
      return {
        str: item.str,
        x: tx,
        top,
        width: item.width || 0,
        height: fontHeight,
        hasEOL: Boolean(item.hasEOL),
      };
    });

  if (rawItems.length === 0) {
    return { text: '', lines: [] };
  }

  // Sort top-to-bottom, then left-to-right within same baseline band
  rawItems.sort((a, b) => {
    const yDiff = a.top - b.top;
    if (Math.abs(yDiff) > Math.max(a.height, b.height) * 0.45) {
      return yDiff;
    }
    return a.x - b.x;
  });

  const rows = [];
  for (const item of rawItems) {
    const currentRow = rows[rows.length - 1];
    const tolerance = Math.max(item.height * 0.5, 4);
    if (currentRow && Math.abs(currentRow.top - item.top) <= tolerance) {
      currentRow.items.push(item);
    } else {
      rows.push({ top: item.top, items: [item] });
    }
  }

  const lines = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    let lineText = '';
    let prevEnd = null;
    let minX = Infinity;
    let maxX = 0;
    let maxHeight = 0;

    for (const item of row.items) {
      const trimmed = item.str;
      if (!trimmed.trim() && !lineText) continue;

      if (prevEnd !== null) {
        const gap = item.x - prevEnd;
        const spaceThreshold = Math.max(item.height * 0.2, 2);
        if (gap > spaceThreshold && !lineText.endsWith(' ') && !trimmed.startsWith(' ')) {
          lineText += ' ';
        }
      }
      lineText += trimmed;
      prevEnd = item.x + item.width;
      minX = Math.min(minX, item.x);
      maxX = Math.max(maxX, item.x + item.width);
      maxHeight = Math.max(maxHeight, item.height);
    }

    const normalized = lineText.replace(/\s+/g, ' ').trim();
    if (!normalized) continue;

    lines.push({
      text: normalized,
      confidence: null,
      bbox: {
        x0: Math.round(minX === Infinity ? 0 : minX),
        y0: Math.round(Math.max(0, row.top - maxHeight)),
        x1: Math.round(maxX),
        y1: Math.round(row.top),
      },
      words: [],
    });
  }

  return {
    text: lines.map((l) => l.text).join('\n'),
    lines,
  };
}

/**
 * Determines whether extracted PDF text is rich enough to skip OCR rendering.
 */
function hasUsableSelectableText(text) {
  const meaningfulChars = (text.match(/[A-Za-z0-9\u0900-\u097F]/g) || []).length;
  return meaningfulChars >= MIN_SELECTABLE_TEXT_CHARS;
}

/**
 * Renders a PDF page into an upright PNG buffer using @napi-rs/canvas.
 */
async function renderPageToPngBuffer(page, canvasFactory) {
  const baseViewport = page.getViewport({ scale: 1.0 });
  const targetWidth = 1800;
  let scale = Math.min(Math.max(targetWidth / Math.max(baseViewport.width, 1), 1.5), 2.5);

  const maxSide = Math.max(baseViewport.width, baseViewport.height) * scale;
  if (maxSide > 2600) {
    scale = 2600 / Math.max(baseViewport.width, baseViewport.height);
  }

  const viewport = page.getViewport({ scale });
  const canvasAndContext = canvasFactory.create(viewport.width, viewport.height);

  try {
    // Fill white background before PDF rendering in case PDF has transparent background
    canvasAndContext.context.fillStyle = '#ffffff';
    canvasAndContext.context.fillRect(0, 0, canvasAndContext.canvas.width, canvasAndContext.canvas.height);

    await page.render({
      canvasContext: canvasAndContext.context,
      viewport,
      canvasFactory,
    }).promise;

    return canvasAndContext.canvas.toBuffer('image/png');
  } finally {
    canvasFactory.destroy(canvasAndContext);
  }
}

/**
 * Processes a PDF file (text-based, scanned, or mixed) sequentially page-by-page.
 * @param {string | Buffer | Uint8Array} input
 * @param {object} options
 */
export async function processPdf(input, options = {}) {
  const maxPages = getMaxPdfPages();
  const raw = typeof input === 'string' ? await fs.readFile(input) : input;
  const data = Buffer.isBuffer(raw)
    ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
    : raw instanceof Uint8Array
      ? raw
      : new Uint8Array(raw);

  const canvasFactory = new NodeCanvasFactory();
  let pdfDoc;

  try {
    const loadingTask = pdfjsLib.getDocument({
      data,
      standardFontDataUrl: STANDARD_FONT_DATA_URL,
      cMapUrl: CMAP_URL,
      cMapPacked: true,
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
      canvasFactory,
      verbosity: 0,
    });

    pdfDoc = await loadingTask.promise;
  } catch (err) {
    if (err?.name === 'PasswordException') {
      throw new AppError(
        'Password-protected PDFs are not supported. Please upload an unlocked PDF.',
        400,
        'PDF_PASSWORD_PROTECTED'
      );
    }
    throw new AppError(
      'Unable to read PDF document. The file may be corrupted or invalid.',
      400,
      'CORRUPTED_PDF'
    );
  }

  try {
    const pageCount = pdfDoc.numPages;
    if (pageCount < 1) {
      throw new AppError('The uploaded PDF contains no pages.', 400, 'EMPTY_PDF');
    }
    if (pageCount > maxPages) {
      throw new AppError(
        `PDF has ${pageCount} pages, exceeding the maximum allowed limit of ${maxPages} pages.`,
        400,
        'PDF_PAGE_LIMIT_EXCEEDED'
      );
    }

    const pages = [];
    const warnings = [];
    const ocrConfidences = [];
    let anyNeedsReview = false;

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await pdfDoc.getPage(pageNumber);
      try {
        const viewport = page.getViewport({ scale: 1.0 });
        const textContent = await page.getTextContent();
        const extracted = buildTextLinesFromPdfContent(textContent, viewport.height);

        if (hasUsableSelectableText(extracted.text)) {
          pages.push({
            pageNumber,
            source: 'pdf-text',
            text: extracted.text,
            confidence: null,
            needsReview: false,
            lines: extracted.lines,
            words: [],
            warnings: [],
          });
        } else {
          const pngBuffer = await renderPageToPngBuffer(page, canvasFactory);
          const ocrResult = await recognizeImage(pngBuffer, options);

          if (typeof ocrResult.confidence === 'number') {
            ocrConfidences.push(ocrResult.confidence);
          }
          if (ocrResult.needsReview) {
            anyNeedsReview = true;
          }
          for (const w of ocrResult.warnings) {
            warnings.push(`Page ${pageNumber}: ${w}`);
          }

          pages.push({
            pageNumber,
            source: 'ocr',
            text: ocrResult.text,
            confidence: ocrResult.confidence,
            needsReview: ocrResult.needsReview,
            modeUsed: ocrResult.modeUsed,
            passesAttempted: ocrResult.passesAttempted,
            lines: ocrResult.lines,
            words: ocrResult.words,
            warnings: ocrResult.warnings,
          });
        }
      } finally {
        page.cleanup();
      }
    }

    const rawText = pages
      .map((p) => (pageCount > 1 ? `--- Page ${p.pageNumber} ---\n${p.text}` : p.text))
      .join('\n\n')
      .trim();

    const avgConfidence =
      ocrConfidences.length > 0
        ? Number(
            (
              ocrConfidences.reduce((sum, c) => sum + c, 0) / ocrConfidences.length
            ).toFixed(2)
          )
        : null;

    if (ocrConfidences.length === 0 && rawText.length > 0) {
      warnings.push(
        'Extracted selectable text directly from PDF without image OCR.'
      );
    }

    return {
      pageCount,
      rawText,
      confidence: avgConfidence,
      needsReview: anyNeedsReview || rawText.length === 0,
      pages,
      warnings,
    };
  } finally {
    await pdfDoc.destroy();
  }
}

/**
 * Renders specific 1-based PDF page numbers to PNG buffers for Vision fallback.
 */
export async function renderPdfPagesToPngs(input, pageNumbers = [1]) {
  const raw = typeof input === 'string' ? await fs.readFile(input) : input;
  const data = Buffer.isBuffer(raw)
    ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
    : raw instanceof Uint8Array
      ? raw
      : new Uint8Array(raw);

  const canvasFactory = new NodeCanvasFactory();
  const loadingTask = pdfjsLib.getDocument({
    data,
    standardFontDataUrl: STANDARD_FONT_DATA_URL,
    cMapUrl: CMAP_URL,
    cMapPacked: true,
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
    canvasFactory,
    verbosity: 0,
  });

  const pdfDoc = await loadingTask.promise;
  try {
    const buffers = [];
    for (const pageNumber of pageNumbers) {
      if (pageNumber < 1 || pageNumber > pdfDoc.numPages) continue;
      const page = await pdfDoc.getPage(pageNumber);
      try {
        buffers.push({
          pageNumber,
          buffer: await renderPageToPngBuffer(page, canvasFactory),
        });
      } finally {
        page.cleanup();
      }
    }
    return buffers;
  } finally {
    await pdfDoc.destroy();
  }
}
