import { v4 as uuidv4 } from 'uuid';
import { extractAadhaar } from '../extractors/aadhaar.extractor.js';
import { extractDl } from '../extractors/dl.extractor.js';
import { extractExpiryInfo } from '../extractors/extractorHelpers.js';
import { extractGeneral } from '../extractors/general.extractor.js';
import { extractInvoice } from '../extractors/invoice.extractor.js';
import { extractInsurance } from '../extractors/insurance.extractor.js';
import { extractLogisticsSlipOrBilty } from '../extractors/logistics.extractor.js';
import { extractPan } from '../extractors/pan.extractor.js';
import { extractPod } from '../extractors/pod.extractor.js';
import { extractRc } from '../extractors/rc.extractor.js';
import { getModels } from '../models/index.js';
import { recognizeImage } from './ocr.service.js';
import { processPdf, renderPdfPagesToPngs } from './pdf.service.js';
import {
  deleteTempFile,
  sanitizeFileName,
  validateFileSignature,
} from './storage.service.js';
import {
  extractDocumentWithVision,
  isVisionFallbackEnabled,
  shouldTriggerVisionFallback,
} from './visionFallback.service.js';
import { classifyDocument, DOCUMENT_TYPES } from '../utils/documentClassifier.js';

function applyExpiryCheckIfNeeded(documentType, rawText, structuredData, fieldMeta) {
  if (documentType === 'insurance') return;
  const expiryInfo = extractExpiryInfo(rawText);
  if (expiryInfo.expiryDate) {
    structuredData.expiryDate = expiryInfo.expiryDate;
    structuredData.isExpired = expiryInfo.isExpired;
    structuredData.expiryStatus = expiryInfo.expiryStatus;
    if (expiryInfo.isExpired) {
      fieldMeta.validationErrors.expiryDate =
        'This document cannot be used as it is expired.';
    }
  }
}

/**
 * Re-runs classification/extractor on operator-edited rawText without re-running OCR or Vision APIs.
 */
export function reparseRawTextToStructured({
  documentType,
  rawText = '',
  pages = [],
}) {
  const safeType = DOCUMENT_TYPES.includes(documentType) ? documentType : null;
  const cleanType = safeType || classifyDocument(rawText, []).documentType;
  const syntheticLines = rawText
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((text) => ({ text, confidence: null, bbox: null, words: [] }));

  const { structuredData, fieldMeta } = runExtractor(
    cleanType,
    rawText,
    syntheticLines,
    pages
  );
  applyExpiryCheckIfNeeded(cleanType, rawText, structuredData, fieldMeta);
  return {
    documentType: cleanType,
    structuredData,
    fieldMeta,
  };
}

export function runExtractor(documentType, rawText, lines, pages) {
  switch (documentType) {
    case 'aadhaar':
      return extractAadhaar(rawText, lines);
    case 'pan':
      return extractPan(rawText, lines);
    case 'invoice':
      return extractInvoice(rawText, lines);
    case 'pod':
      return extractPod(rawText, lines);
    case 'insurance':
      return extractInsurance(rawText, lines);
    case 'dl':
      return extractDl(rawText, lines);
    case 'rc':
      return extractRc(rawText, lines);
    case 'loading_slip':
    case 'trip_bilty':
      return extractLogisticsSlipOrBilty(rawText, lines, documentType);
    case 'general':
    default:
      return extractGeneral(rawText, lines, pages);
  }
}

/**
 * Processes a single uploaded image or PDF through validation, OCR/PDF extraction,
 * classification, structured extraction, Vision fallback, optional DB persistence, and cleanup.
 */
export async function processUploadedDocument({
  filePath,
  originalName,
  fileSize,
  language = process.env.OCR_LANGUAGES || 'eng+hin',
  documentTypeHint = null,
}) {
  const startedAt = Date.now();
  let dbDocument = null;

  try {
    const detectedType = await validateFileSignature(filePath);
    const safeName = sanitizeFileName(originalName);
    const documentId = uuidv4();
    const models = getModels();

    if (models) {
      dbDocument = await models.Document.create({
        id: documentId,
        fileName: safeName,
        fileType: detectedType.mime,
        fileSize,
        documentType: 'general',
        status: 'processing',
        pageCount: 1,
      });
    }

    let pageCount = 1;
    let rawText = '';
    let confidence = null;
    let needsReview = false;
    let pages = [];
    let warnings = [];

    if (detectedType.mime === 'application/pdf') {
      const pdfOutput = await processPdf(filePath, { language });
      pageCount = pdfOutput.pageCount;
      rawText = pdfOutput.rawText;
      confidence = pdfOutput.confidence;
      needsReview = pdfOutput.needsReview;
      pages = pdfOutput.pages;
      warnings = [...pdfOutput.warnings];
    } else {
      const ocrOutput = await recognizeImage(filePath, { language });
      pageCount = 1;
      rawText = ocrOutput.text;
      confidence = ocrOutput.confidence;
      needsReview = ocrOutput.needsReview;
      warnings = [...ocrOutput.warnings];
      pages = [
        {
          pageNumber: 1,
          source: 'ocr',
          text: ocrOutput.text,
          confidence: ocrOutput.confidence,
          needsReview: ocrOutput.needsReview,
          modeUsed: ocrOutput.modeUsed,
          passesAttempted: ocrOutput.passesAttempted,
          lines: ocrOutput.lines,
          words: ocrOutput.words,
          warnings: ocrOutput.warnings,
        },
      ];
    }

    const allLines = pages.flatMap((p) => p.lines || []);
    const classification = classifyDocument(rawText, allLines);
    const validHint =
      documentTypeHint &&
      documentTypeHint !== 'auto' &&
      DOCUMENT_TYPES.includes(documentTypeHint)
        ? documentTypeHint
        : null;

    let documentType = validHint || classification.documentType;
    let classificationConfidence = validHint ? 100 : classification.confidence;

    let { structuredData, fieldMeta } = runExtractor(
      documentType,
      rawText,
      allLines,
      pages
    );

    applyExpiryCheckIfNeeded(documentType, rawText, structuredData, fieldMeta);

    let gemini = isVisionFallbackEnabled()
      ? {
          attempted: false,
          used: false,
          status: 'not_needed',
          model: null,
          message: 'Processed with Local OCR only (Gemini AI not required).',
          error: null,
        }
      : {
          attempted: false,
          used: false,
          status: 'disabled',
          model: null,
          message: 'Gemini Vision disabled or API key missing (Local OCR only).',
          error: null,
        };

    if (
      shouldTriggerVisionFallback({
        rawText,
        confidence,
        needsReview,
        documentType,
        structuredData,
        pages,
      })
    ) {
      gemini.attempted = true;
      try {
        let visionResult = null;
        if (detectedType.mime === 'application/pdf') {
          const scannedPageNums = pages
            .filter((p) => p.source === 'ocr')
            .map((p) => p.pageNumber)
            .slice(0, 3);
          if (scannedPageNums.length > 0) {
            const rendered = await renderPdfPagesToPngs(filePath, scannedPageNums);
            if (rendered.length === 1) {
              visionResult = await extractDocumentWithVision(rendered[0].buffer, { language });
              pages = pages.map((p) =>
                p.pageNumber === rendered[0].pageNumber
                  ? {
                      ...p,
                      text: visionResult.rawText,
                      confidence: visionResult.confidence,
                      needsReview: false,
                      modeUsed: visionResult.modelUsed,
                    }
                  : p
              );
            } else if (rendered.length > 1) {
              const pageOutputs = [];
              for (const item of rendered) {
                pageOutputs.push({
                  pageNumber: item.pageNumber,
                  res: await extractDocumentWithVision(item.buffer, { language }),
                });
              }
              const combinedText = pageOutputs
                .map((o) => `--- Page ${o.pageNumber} ---\n${o.res.rawText}`)
                .join('\n\n');
              visionResult = {
                ...pageOutputs[0].res,
                rawText: combinedText,
              };
            }
          } else {
            gemini = {
              attempted: false,
              used: false,
              status: 'not_needed',
              model: null,
              message: 'Selectable PDF text extracted locally (Gemini AI not required).',
              error: null,
            };
          }
        } else {
          visionResult = await extractDocumentWithVision(filePath, { language });
          pages[0] = {
            ...pages[0],
            text: visionResult.rawText,
            confidence: visionResult.confidence,
            needsReview: false,
            modeUsed: visionResult.modelUsed,
          };
        }

        if (visionResult) {
          documentType = validHint || visionResult.documentType;
          classificationConfidence = 95;
          rawText = visionResult.rawText;
          structuredData = visionResult.structuredData;
          fieldMeta = visionResult.fieldMeta;
          confidence = visionResult.confidence;
          needsReview = false;
          gemini = {
            attempted: true,
            used: true,
            status: 'used',
            model: visionResult.modelUsed,
            message: `Processed with Gemini AI (${visionResult.modelUsed}).`,
            error: null,
          };
          warnings = [
            `Enhanced with Gemini AI (${visionResult.modelUsed}) due to low local OCR confidence or missing fields.`,
            ...visionResult.warnings,
          ];
        }
      } catch (visionErr) {
        const errMsg = visionErr?.message || 'Unknown Gemini API error';
        gemini = {
          attempted: true,
          used: false,
          status: 'failed',
          model: null,
          message: `Gemini AI failed (${errMsg}) — showing local OCR result.`,
          error: errMsg,
        };
        needsReview = true;
        warnings.push(
          `Gemini API failed (${errMsg}); showing local OCR result — please verify carefully.`
        );
      }
    }

    if (Object.keys(fieldMeta.validationErrors || {}).length > 0) {
      needsReview = true;
      warnings.push(
        'One or more extracted fields failed format validation. Please verify manually.'
      );
    }

    if ((fieldMeta.lowConfidenceFields || []).length > 0) {
      needsReview = true;
    }

    if ((fieldMeta.manualCheckFields || []).length > 0) {
      needsReview = true;
      warnings.push(
        `Some ${documentType.toUpperCase()} fields could not be reliably extracted (${fieldMeta.manualCheckFields.join(', ')}). Please check and edit manually.`
      );
    }

    if (
      (fieldMeta.transactionVerifyFields || []).length > 0 ||
      (fieldMeta.transactionVerifyKeyValues || []).length > 0
    ) {
      needsReview = true;
      warnings.push(
        'Transaction-related numbers/amounts were detected. Please verify all amounts and reference numbers manually.'
      );
    }

    if (structuredData.isExpired === true) {
      needsReview = true;
      warnings.unshift(
        `This document cannot be used as it is expired (expired on ${structuredData.expiryDate}).`
      );
    }

    const processingTime = Date.now() - startedAt;

    if (models && dbDocument) {
      await dbDocument.update({
        documentType,
        status: 'completed',
        pageCount,
      });
      await models.OcrResult.create({
        documentId: dbDocument.id,
        rawText,
        structuredData,
        pageResults: pages,
        confidence,
        processingTime,
        needsReview,
      });
    }

    return {
      documentId,
      fileName: safeName,
      documentType,
      classificationConfidence,
      pageCount,
      confidence,
      needsReview,
      processingTime,
      rawText,
      structuredData,
      fieldMeta,
      pages,
      warnings,
      gemini,
    };
  } catch (err) {
    if (dbDocument) {
      try {
        await dbDocument.update({ status: 'failed' });
      } catch {
        // Ignore secondary DB failure
      }
    }
    throw err;
  } finally {
    await deleteTempFile(filePath);
  }
}
