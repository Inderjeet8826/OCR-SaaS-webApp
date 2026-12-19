import { sharp, z } from '../libs.js';
import {
  applyManualCheckFlags,
  buildFieldMeta,
  extractExpiryInfo,
} from '../extractors/extractorHelpers.js';
import { normalizeDate, normalizeWhitespace } from '../utils/textNormalizer.js';
import {
  formatAadhaar,
  isValidAadhaar,
  isValidGstin,
  isValidPan,
  isValidPinCode,
  maskAadhaar,
  normalizePanCandidate,
  parseCurrencyAmount,
} from '../utils/validators.js';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

const visionResponseSchema = z.object({
  documentType: z.enum([
    'aadhaar',
    'pan',
    'invoice',
    'pod',
    'insurance',
    'dl',
    'rc',
    'loading_slip',
    'trip_bilty',
    'general',
  ]),
  confidence: z.number().min(0).max(100).optional(),
  rawText: z.string().default(''),
  structuredData: z.record(z.any()).default({}),
  warnings: z.array(z.string()).optional().default([]),
});

export function isVisionFallbackEnabled() {
  return Boolean(
    process.env.GEMINI_API_KEY &&
      process.env.GEMINI_API_KEY.trim().length > 0 &&
      process.env.ENABLE_VISION_FALLBACK !== 'false'
  );
}

/**
 * Decides whether a locally processed document should fall back to Gemini Vision.
 * Digital selectable-text PDFs (confidence === null & pdf-text source) are skipped (₹0).
 */
export function shouldTriggerVisionFallback({
  rawText = '',
  confidence = null,
  needsReview = false,
  documentType = 'general',
  structuredData = {},
  pages = [],
}) {
  if (!isVisionFallbackEnabled()) return false;

  const allDigitalPdf =
    pages.length > 0 && pages.every((p) => p.source === 'pdf-text');
  if (allDigitalPdf && rawText.trim().length >= 25) {
    return false;
  }

  if (needsReview || rawText.trim().length < 25) {
    return true;
  }

  if (documentType === 'pod') {
    const podCore = [
      structuredData.consignmentNumber,
      structuredData.consignorName,
      structuredData.consigneeName,
      structuredData.truckNumber,
      structuredData.ewayBillNumber,
    ].filter(Boolean);
    return podCore.length < 3;
  }

  if (documentType === 'insurance') {
    return (
      !structuredData.expiryDate ||
      !structuredData.insuredName ||
      !structuredData.vehicleNumber
    );
  }

  if (documentType === 'dl') {
    return !structuredData.dlNumber || !structuredData.holderName || !structuredData.expiryDate;
  }

  if (documentType === 'rc') {
    return (
      !structuredData.registrationNumber ||
      !structuredData.ownerName ||
      !structuredData.chassisNumber
    );
  }

  if (documentType === 'loading_slip' || documentType === 'trip_bilty') {
    return (
      !structuredData.vehicleNumber ||
      (!structuredData.freightAmount &&
        (!Array.isArray(structuredData.keyValues) || structuredData.keyValues.length < 3))
    );
  }

  if (documentType === 'aadhaar') {
    return !structuredData.aadhaarNumber || !structuredData.address;
  }

  if (documentType === 'pan') {
    return !structuredData.panNumber || !structuredData.fullName;
  }

  if (documentType === 'invoice') {
    return !structuredData.invoiceNumber && structuredData.totalAmount === null;
  }

  // General mobile photos / handwritten docs with moderate confidence or validity hints
  if (typeof confidence === 'number' && confidence < 92) {
    return true;
  }

  if (
    /\b(?:validity|valid\s*upto|valid\s*till|expiry|regn\.?\s*validity|driving\s*licence)\b/i.test(
      rawText
    ) &&
    !structuredData.expiryDate
  ) {
    return true;
  }

  return false;
}

/**
 * Resizes and compresses an image cleanly for Vision API token efficiency.
 */
async function prepareVisionImage(input) {
  const buffer = await sharp(input)
    .rotate()
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .resize({
      width: 1600,
      height: 2600,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 85 })
    .toBuffer();

  return {
    mimeType: 'image/jpeg',
    base64: buffer.toString('base64'),
  };
}

function buildExtractionPrompt(language, referenceDate) {
  const today = referenceDate || new Date().toISOString().slice(0, 10);
  return `You are a precision document OCR and structured extraction engine.
Carefully inspect the uploaded document image (it may be rotated 90/180/270 degrees, tilted, on colored paper, stamped, laminated with glare, or contain cursive/ballpoint handwriting).
Language hint: ${language}.
Current date context: ${today} (for resolving 2-digit handwritten years like "26" -> "2026" carefully without guessing illegible digits).

Return ONLY valid JSON matching this exact top-level shape:
{
  "documentType": "aadhaar" | "pan" | "invoice" | "pod" | "insurance" | "dl" | "rc" | "loading_slip" | "trip_bilty" | "general",
  "confidence": number (0 to 100 honest extraction confidence),
  "rawText": string (faithful transcription of readable text in upright reading order with line breaks),
  "structuredData": object,
  "warnings": string[]
}

Rules for structuredData by documentType (use null for any field not clearly visible/readable — NEVER guess or fabricate):
- "aadhaar": { "fullName", "dateOfBirth" (YYYY-MM-DD or YYYY), "yearOfBirth", "gender" ("Male"|"Female"|"Transgender"|null), "aadhaarNumber" (12 digits), "address", "pinCode" (6 digits) }
- "pan": { "fullName", "fatherName", "dateOfBirth" (YYYY-MM-DD), "panNumber" (10 chars) }
- "invoice": { "invoiceNumber", "invoiceDate" (YYYY-MM-DD), "sellerName", "customerName", "gstNumber" (15 chars), "subtotal" (number|null), "taxAmount" (number|null), "totalAmount" (number|null) }
- "pod": { "transporterName", "consignmentNumber", "date" (YYYY-MM-DD), "consignorName", "consignorGstin", "consigneeName", "consigneeGstin", "driverName", "origin", "destination", "truckNumber", "ewayBillNumber", "invoiceNumber", "packages" (number|null), "weight" (number|null), "freightAmount" (number|null), "totalAmount" (number|null), "gstNumber", "remarks", "keyValues": [{"key": string, "value": string}] }
- "insurance": { "policyNumber", "insurerName", "insuredName", "vehicleNumber", "gstNumber" (15 chars or null if absent), "startDate" (YYYY-MM-DD), "expiryDate" (YYYY-MM-DD) }
- "dl": { "dlNumber", "holderName", "fatherOrHusbandName", "dateOfBirth" (YYYY-MM-DD), "issueDate" (YYYY-MM-DD), "ntValidityDate" (YYYY-MM-DD or null, from Validity NT), "trValidityDate" (YYYY-MM-DD or null, from Validity TR / Transport), "expiryDate" (YYYY-MM-DD, earlier of trValidityDate and ntValidityDate), "vehicleClasses", "bloodGroup", "address" }
- "rc": { "registrationNumber", "ownerName", "fatherOrHusbandName", "chassisNumber", "engineNumber", "vehicleClass", "makeModel", "fuelType", "registrationDate" (YYYY-MM-DD), "expiryDate" (YYYY-MM-DD, from Regn. Validity / Fitness Upto), "hypothecatedTo", "address" }
- "loading_slip": { "slipNumber", "date" (YYYY-MM-DD), "vehicleNumber", "driverName", "consignorName", "consigneeName", "origin", "destination", "material", "packages" (number|null), "weight" (number|null), "freightAmount" (number|null), "advanceAmount" (number|null), "balanceAmount" (number|null), "totalAmount" (number|null), "ewayBillNumber", "gstNumber", "remarks", "keyValues": [{"key": string, "value": string}] (extract ALL handwritten & printed label-value pairs) }
- "trip_bilty": { "biltyNumber", "date" (YYYY-MM-DD), "vehicleNumber", "driverName", "consignorName", "consigneeName", "origin", "destination", "material", "packages" (number|null), "weight" (number|null), "freightAmount" (number|null), "advanceAmount" (number|null), "balanceAmount" (number|null), "totalAmount" (number|null), "ewayBillNumber", "gstNumber", "remarks", "keyValues": [{"key": string, "value": string}] (extract ALL handwritten & printed label-value pairs) }
- "general": { "documentSummary", "headings": string[], "keyValues": [{"key": string, "value": string}], "expiryDate" (YYYY-MM-DD or null if no validity/expiry date exists on the document) }

Important:
- For any document with an expiry/validity date (Driving Licence Valid Till / Validity NT/TR, Vehicle RC Regn. Validity / Fitness Upto, Insurance To/Expiry Date, Permit Upto), include "expiryDate" in YYYY-MM-DD format inside structuredData (do NOT use Date of Birth or Issue Date as expiryDate).
- Read handwritten entries and text partially under stamps carefully; if a value is truly illegible, return null and add a short warning.`;
}

function parseGeminiJsonText(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts || [];
  const textPart = parts.find((p) => typeof p.text === 'string' && !p.thought) || parts[0];
  const raw = (textPart?.text || '').trim();
  const stripped = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(stripped);
}

/**
 * Validates and normalizes Gemini Vision output through the same backend rules as local OCR.
 */
function postProcessVisionPayload(parsed, referenceDate) {
  const docType = parsed.documentType;
  const rawText = normalizeWhitespace(parsed.rawText || '');
  const src = parsed.structuredData || {};
  const validationErrors = {};
  const warnings = [...(parsed.warnings || [])];
  let structuredData = {};

  if (docType === 'aadhaar') {
    const formattedAadhaar = src.aadhaarNumber ? formatAadhaar(src.aadhaarNumber) : null;
    const masked = formattedAadhaar ? maskAadhaar(formattedAadhaar) : null;
    const dob = src.dateOfBirth ? normalizeDate(src.dateOfBirth) || String(src.dateOfBirth) : null;
    const pinCode = src.pinCode && isValidPinCode(src.pinCode) ? String(src.pinCode).trim() : null;
    structuredData = {
      fullName: src.fullName || null,
      dateOfBirth: dob,
      yearOfBirth: src.yearOfBirth || (dob ? dob.slice(0, 4) : null),
      gender: src.gender || null,
      aadhaarNumber: formattedAadhaar,
      aadhaarMasked: masked,
      address: src.address || null,
      pinCode,
    };
    if (formattedAadhaar && !isValidAadhaar(formattedAadhaar)) {
      validationErrors.aadhaarNumber =
        'Aadhaar number failed Verhoeff checksum verification. Please verify manually.';
    }
  } else if (docType === 'pan') {
    const pan = src.panNumber ? normalizePanCandidate(String(src.panNumber)) : null;
    structuredData = {
      fullName: src.fullName || null,
      fatherName: src.fatherName || null,
      dateOfBirth: src.dateOfBirth ? normalizeDate(src.dateOfBirth) : null,
      panNumber: pan || (src.panNumber ? String(src.panNumber).toUpperCase() : null),
    };
    if (structuredData.panNumber && !isValidPan(structuredData.panNumber)) {
      validationErrors.panNumber = 'PAN number does not match standard format (AAAAA9999A).';
    }
  } else if (docType === 'invoice') {
    const gst = src.gstNumber ? String(src.gstNumber).toUpperCase().trim() : null;
    structuredData = {
      invoiceNumber: src.invoiceNumber || null,
      invoiceDate: src.invoiceDate ? normalizeDate(src.invoiceDate) : null,
      sellerName: src.sellerName || null,
      customerName: src.customerName || null,
      gstNumber: gst,
      subtotal: parseCurrencyAmount(src.subtotal),
      taxAmount: parseCurrencyAmount(src.taxAmount),
      totalAmount: parseCurrencyAmount(src.totalAmount),
    };
    if (gst && !isValidGstin(gst)) {
      validationErrors.gstNumber = 'GSTIN does not match standard 15-character format.';
    }
  } else if (docType === 'pod') {
    const gst = src.gstNumber ? String(src.gstNumber).toUpperCase().trim() : null;
    structuredData = {
      transporterName: src.transporterName || null,
      consignmentNumber: src.consignmentNumber || null,
      date: src.date ? normalizeDate(src.date) : null,
      consignorName: src.consignorName || null,
      consignorGstin: src.consignorGstin ? String(src.consignorGstin).toUpperCase() : null,
      consigneeName: src.consigneeName || null,
      consigneeGstin: src.consigneeGstin ? String(src.consigneeGstin).toUpperCase() : null,
      driverName: src.driverName || null,
      origin: src.origin || null,
      destination: src.destination || null,
      truckNumber: src.truckNumber ? String(src.truckNumber).toUpperCase().replace(/\s+/g, '') : null,
      ewayBillNumber: src.ewayBillNumber || null,
      invoiceNumber: src.invoiceNumber || null,
      packages: src.packages !== null && src.packages !== undefined ? Number(src.packages) || null : null,
      weight: parseCurrencyAmount(src.weight),
      freightAmount: parseCurrencyAmount(src.freightAmount),
      totalAmount: parseCurrencyAmount(src.totalAmount),
      gstNumber: gst,
      remarks: src.remarks || null,
      keyValues: Array.isArray(src.keyValues) ? src.keyValues : [],
    };
    if (gst && !isValidGstin(gst)) {
      validationErrors.gstNumber = 'GSTIN format appears invalid.';
    }
  } else if (docType === 'insurance') {
    const gst = src.gstNumber ? String(src.gstNumber).toUpperCase().trim() : null;
    structuredData = {
      policyNumber: src.policyNumber || null,
      insurerName: src.insurerName || null,
      insuredName: src.insuredName || null,
      vehicleNumber: src.vehicleNumber ? String(src.vehicleNumber).toUpperCase().replace(/\s+/g, '') : null,
      gstNumber: gst,
      startDate: src.startDate ? normalizeDate(src.startDate) : null,
      expiryDate: src.expiryDate ? normalizeDate(src.expiryDate) : null,
      isExpired: null,
      expiryStatus: 'Unknown',
    };
    if (gst && !isValidGstin(gst)) {
      validationErrors.gstNumber = 'GSTIN format appears invalid.';
    }
  } else if (docType === 'dl') {
    const ntValidityDate = src.ntValidityDate ? normalizeDate(src.ntValidityDate) : null;
    const trValidityDate = src.trValidityDate ? normalizeDate(src.trValidityDate) : null;
    const rawExpiry = src.expiryDate ? normalizeDate(src.expiryDate) : null;
    const candidates = [trValidityDate, ntValidityDate, rawExpiry].filter(Boolean).sort();
    structuredData = {
      dlNumber: src.dlNumber ? String(src.dlNumber).toUpperCase().trim() : null,
      holderName: src.holderName || null,
      fatherOrHusbandName: src.fatherOrHusbandName || null,
      dateOfBirth: src.dateOfBirth ? normalizeDate(src.dateOfBirth) : null,
      issueDate: src.issueDate ? normalizeDate(src.issueDate) : null,
      ntValidityDate,
      trValidityDate,
      expiryDate: candidates[0] || null,
      vehicleClasses: src.vehicleClasses || null,
      bloodGroup: src.bloodGroup || null,
      address: src.address || null,
      isExpired: null,
      expiryStatus: 'Unknown',
    };
  } else if (docType === 'rc') {
    structuredData = {
      registrationNumber: src.registrationNumber
        ? String(src.registrationNumber).toUpperCase().replace(/\s+/g, '')
        : null,
      ownerName: src.ownerName || null,
      fatherOrHusbandName: src.fatherOrHusbandName || null,
      chassisNumber: src.chassisNumber ? String(src.chassisNumber).toUpperCase().trim() : null,
      engineNumber: src.engineNumber ? String(src.engineNumber).toUpperCase().trim() : null,
      vehicleClass: src.vehicleClass || null,
      makeModel: src.makeModel || null,
      fuelType: src.fuelType || null,
      registrationDate: src.registrationDate ? normalizeDate(src.registrationDate) : null,
      expiryDate: src.expiryDate ? normalizeDate(src.expiryDate) : null,
      hypothecatedTo: src.hypothecatedTo || null,
      address: src.address || null,
      isExpired: null,
      expiryStatus: 'Unknown',
    };
  } else if (docType === 'loading_slip' || docType === 'trip_bilty') {
    const numberFieldName = docType === 'trip_bilty' ? 'biltyNumber' : 'slipNumber';
    const gst = src.gstNumber ? String(src.gstNumber).toUpperCase().trim() : null;
    structuredData = {
      [numberFieldName]: src[numberFieldName] || null,
      date: src.date ? normalizeDate(src.date) : null,
      vehicleNumber: src.vehicleNumber
        ? String(src.vehicleNumber).toUpperCase().replace(/\s+/g, '')
        : null,
      driverName: src.driverName || null,
      consignorName: src.consignorName || null,
      consigneeName: src.consigneeName || null,
      origin: src.origin || null,
      destination: src.destination || null,
      material: src.material || null,
      packages: src.packages !== null && src.packages !== undefined ? Number(src.packages) || null : null,
      weight: parseCurrencyAmount(src.weight),
      freightAmount: parseCurrencyAmount(src.freightAmount),
      advanceAmount: parseCurrencyAmount(src.advanceAmount),
      balanceAmount: parseCurrencyAmount(src.balanceAmount),
      totalAmount: parseCurrencyAmount(src.totalAmount),
      ewayBillNumber: src.ewayBillNumber || null,
      gstNumber: gst,
      remarks: src.remarks || null,
      keyValues: Array.isArray(src.keyValues) ? src.keyValues : [],
    };
  } else {
    const lines = rawText ? rawText.split('\n').filter(Boolean) : [];
    const words = rawText ? rawText.split(/\s+/).filter(Boolean) : [];
    structuredData = {
      documentSummary: src.documentSummary || lines[0]?.slice(0, 120) || null,
      headings: Array.isArray(src.headings) ? src.headings : [],
      keyValues: Array.isArray(src.keyValues) ? src.keyValues : [],
      paragraphCount: rawText ? rawText.split(/\n{2,}/).filter(Boolean).length : 0,
      lineCount: lines.length,
      wordCount: words.length,
      pageCount: 1,
      sections: [],
    };
    if (src.expiryDate) {
      const normalizedExp = normalizeDate(src.expiryDate);
      if (normalizedExp) structuredData.expiryDate = normalizedExp;
    }
  }

  // Server-authoritative expiry check (from structured expiryDate or rawText validity labels)
  const fallbackExpiry = extractExpiryInfo(rawText, { referenceDate });
  const finalExpiry = structuredData.expiryDate || fallbackExpiry.expiryDate;
  if (finalExpiry) {
    const todayYmd = referenceDate || new Date().toISOString().slice(0, 10);
    const isExpired = finalExpiry < todayYmd;
    structuredData.expiryDate = finalExpiry;
    structuredData.isExpired = isExpired;
    structuredData.expiryStatus = isExpired ? 'Expired' : 'Active';
    if (isExpired) {
      validationErrors.expiryDate = 'This document cannot be used as it is expired.';
    }
  }

  const fieldMeta = buildFieldMeta(structuredData, [], validationErrors);
  if (docType === 'dl') {
    applyManualCheckFlags(
      structuredData,
      ['dlNumber', 'holderName', 'fatherOrHusbandName', 'dateOfBirth', 'issueDate', 'expiryDate', 'vehicleClasses', 'address'],
      fieldMeta
    );
  } else if (docType === 'rc') {
    applyManualCheckFlags(
      structuredData,
      ['registrationNumber', 'ownerName', 'chassisNumber', 'engineNumber', 'vehicleClass', 'fuelType', 'registrationDate', 'expiryDate', 'address'],
      fieldMeta
    );
  }

  return {
    documentType: docType,
    rawText,
    structuredData,
    fieldMeta,
    confidence:
      typeof parsed.confidence === 'number'
        ? Number(parsed.confidence.toFixed(2))
        : 92,
    warnings,
  };
}

/**
 * Extracts document type, raw text, and structured fields via Gemini Vision REST API.
 */
async function readGeminiErrorDetail(response) {
  try {
    const raw = await response.text?.();
    if (!raw) return '';
    try {
      const parsed = JSON.parse(raw);
      return parsed?.error?.message || raw.slice(0, 200);
    } catch {
      return raw.slice(0, 200);
    }
  } catch {
    return '';
  }
}

function formatGeminiHttpError(status, detail = '') {
  const suffix = detail ? `: ${detail}` : '.';
  if (status === 429) {
    return `Gemini API quota/rate limit exceeded (HTTP 429)${suffix}`;
  }
  if (status === 401 || status === 403) {
    return `Gemini API key invalid or unauthorized (HTTP ${status})${suffix}`;
  }
  if (status === 400) {
    return `Gemini API bad request / invalid API key or image (HTTP 400)${suffix}`;
  }
  if (status === 503 || status === 500) {
    return `Gemini API temporarily overloaded (HTTP ${status})${suffix}`;
  }
  return `Gemini Vision API responded with status ${status}${suffix}`;
}

export async function extractDocumentWithVision(
  input,
  { language = 'eng+hin', fetchImpl = fetch, referenceDate } = {}
) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured.');
  }

  const primaryModel = process.env.GEMINI_VISION_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  // Retry primary fast model once on transient 503/500 before escalating to heavier fallback models
  const attempts = [
    { model: primaryModel, delayMs: 0 },
    { model: primaryModel, delayMs: 500 },
    ...[...new Set(['gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-3.8-flash'])]
      .filter((m) => m !== primaryModel)
      .map((model) => ({ model, delayMs: 0 })),
  ];
  const { mimeType, base64 } = await prepareVisionImage(input);

  const requestBody = JSON.stringify({
    contents: [
      {
        role: 'user',
        parts: [
          { text: buildExtractionPrompt(language, referenceDate) },
          { inlineData: { mimeType, data: base64 } },
        ],
      },
    ],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      maxOutputTokens: 4096,
    },
  });

  let payload = null;
  let modelUsed = primaryModel;
  let lastStatus = null;
  let lastDetail = '';
  let skipPrimaryRetry = false;

  for (const { model, delayMs } of attempts) {
    if (skipPrimaryRetry && model === primaryModel) continue;
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    let response;
    try {
      response = await fetchImpl(
        `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: requestBody,
          signal: AbortSignal.timeout(45_000),
        }
      );
    } catch (netErr) {
      const msg =
        netErr?.name === 'TimeoutError' || netErr?.name === 'AbortError'
          ? 'Gemini API request timed out after 45s.'
          : `Gemini API network error: ${netErr?.message || 'connection failed'}.`;
      throw new Error(msg);
    }

    if (response.ok) {
      payload = await response.json();
      modelUsed = model;
      break;
    }

    lastStatus = response.status;
    lastDetail = await readGeminiErrorDetail(response);
    // Skip duplicate retry of primary on 404 (model retired/missing)
    if (response.status === 404 && model === primaryModel) {
      skipPrimaryRetry = true;
      continue;
    }
    // Retry with backoff/fallback on transient overload (503/500) or retired model (404)
    if (response.status !== 503 && response.status !== 500 && response.status !== 404) {
      throw new Error(formatGeminiHttpError(response.status, lastDetail));
    }
  }

  if (!payload) {
    throw new Error(formatGeminiHttpError(lastStatus, lastDetail));
  }

  const parsedJson = parseGeminiJsonText(payload);
  const validated = visionResponseSchema.parse(parsedJson);
  const normalized = postProcessVisionPayload(validated, referenceDate);

  return {
    ...normalized,
    modelUsed,
  };
}
