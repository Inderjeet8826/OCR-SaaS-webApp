import { normalizeDate, normalizeDevanagariDigits } from '../utils/textNormalizer.js';

const DATE_PATTERN =
  '(\\d{1,4}[./-]\\d{1,2}[./-]\\d{2,4}|\\d{1,2}[\\s,-]+[A-Za-z]{3,9}[\\s,-]+\\d{4}|[A-Za-z]{3,9}\\s+\\d{1,2},?\\s+\\d{4})';

const EXPIRY_LABEL_SOURCE =
  '(?:Date\\s*of\\s*Expiry|Expiry\\s*Date|Expires?\\s*On|Expired\\s*On|Valid\\s*Up\\s*to|Valid\\s*Till|Valid\\s*Until|Validity\\s*(?:\\((?:NT|TR|Non-?Transport|Transport)\\))?|Regn?\\.?\\s*Validity|Registration\\s*Validity|Fitness\\s*Up\\s*to|Tax\\s*Up\\s*to|Permit\\s*(?:Valid\\s*)?Up\\s*to|Policy\\s*End\\s*Date|Cover\\s*End)';

const EXPIRY_LABEL_RE = new RegExp(
  `${EXPIRY_LABEL_SOURCE}\\s*[:\\-]?\\s*${DATE_PATTERN}`,
  'gi'
);

const EXPIRY_LABEL_ONLY_RE = new RegExp(EXPIRY_LABEL_SOURCE, 'i');
const ANY_DATE_RE = new RegExp(DATE_PATTERN, 'g');

const VALIDITY_RANGE_RE = new RegExp(
  `(?:Period\\s*of\\s*Insurance|Policy\\s*Period|Validity\\s*Period)\\s*[:\\-]?\\s*(?:From\\s*[:\\-]?)?\\s*${DATE_PATTERN}[\\s\\S]{0,160}?(?:\\bTo\\b|\\bTill\\b|\\bUpto\\b|-)\\s*[:\\-]?\\s*${DATE_PATTERN}`,
  'i'
);

const FROM_TO_RANGE_RE = new RegExp(
  `\\bFrom\\s*[:\\-]\\s*${DATE_PATTERN}[\\s\\S]{0,160}?\\bTo\\s*[:\\-]\\s*${DATE_PATTERN}`,
  'i'
);

const TRANSACTION_SCALAR_FIELDS = new Set([
  'freightAmount',
  'advanceAmount',
  'balanceAmount',
  'subtotal',
  'taxAmount',
  'totalAmount',
  'invoiceNumber',
  'ewayBillNumber',
  'biltyNumber',
  'slipNumber',
  'consignmentNumber',
  'policyNumber',
  'transactionId',
  'utrNumber',
]);

const TRANSACTION_KEY_RE =
  /\b(?:amount|amt|freight|advance|adv|balance|bal|total|subtotal|tax|gst|rate|pay|paid|due|utr|cheque|chq|chalan|challan|bill|invoice|inv|slip|bilty|lr|policy|txn|transaction|ref|account|price|charge|detention|diesel|cash|upi|neft|rtgs)\b/i;

/**
 * Extracts generic Label: Value pairs from printed or pen-written documents.
 */
export function extractGenericKeyValues(lines = []) {
  const keyValues = [];
  const seenKeys = new Set();

  for (const rawLine of lines) {
    const line = typeof rawLine === 'string' ? rawLine : rawLine?.text || '';
    const match = line.match(/^([A-Za-z][A-Za-z0-9\s./'&-]{1,36}?)(?:\s*:\s*|\s+-\s+)(.+)$/);
    if (!match) continue;
    const key = match[1].trim();
    const value = match[2].trim();
    if (!key || !value || value.length > 160) continue;
    if (/^(?:http|https|ftp)$/i.test(key) || /^\d+$/.test(key)) continue;

    const normKey = key.toLowerCase();
    if (!seenKeys.has(normKey)) {
      seenKeys.add(normKey);
      keyValues.push({ key, value });
    }
  }

  return keyValues;
}

/**
 * Extracts explicit expiry/validity dates from any document (Insurance, DL, RC, etc.)
 * without treating DOB or Issue Date as expiry.
 */
export function extractExpiryInfo(rawText = '', { referenceDate } = {}) {
  const fullText = normalizeDevanagariDigits(String(rawText || ''));
  const foundDates = [];

  for (const match of fullText.matchAll(EXPIRY_LABEL_RE)) {
    const parsed = normalizeDate(match[1]);
    if (parsed) foundDates.push(parsed);
  }

  const rangeMatch = fullText.match(VALIDITY_RANGE_RE) || fullText.match(FROM_TO_RANGE_RE);
  if (rangeMatch?.[2]) {
    const endParsed = normalizeDate(rangeMatch[2]);
    if (endParsed) foundDates.push(endParsed);
  }

  // Handle card layouts (like Indian RC/DL) where the expiry label sits on the line above its date value
  if (foundDates.length === 0) {
    const textLines = fullText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (let i = 0; i < textLines.length - 1; i += 1) {
      const labelMatch = textLines[i].match(EXPIRY_LABEL_ONLY_RE);
      if (!labelMatch) continue;

      const nextLineDates = [...textLines[i + 1].matchAll(ANY_DATE_RE)]
        .map((m) => normalizeDate(m[1]))
        .filter(Boolean);

      if (nextLineDates.length > 0) {
        const labelAtRight = labelMatch.index > textLines[i].length * 0.4;
        foundDates.push(
          labelAtRight ? nextLineDates[nextLineDates.length - 1] : nextLineDates[0]
        );
      }
    }
  }

  if (foundDates.length === 0) {
    return { expiryDate: null, isExpired: null, expiryStatus: 'Unknown' };
  }

  const todayYmd = referenceDate || new Date().toISOString().slice(0, 10);
  const expiredDates = foundDates.filter((d) => d < todayYmd).sort();
  const isExpired = expiredDates.length > 0;
  const expiryDate = isExpired
    ? expiredDates[0]
    : [...foundDates].sort().pop();

  return {
    expiryDate,
    isExpired,
    expiryStatus: isExpired ? 'Expired' : 'Active',
  };
}

/**
 * Finds the average OCR line confidence for lines containing a given extracted value.
 */
export function estimateFieldConfidence(value, lines = []) {
  if (value === null || value === undefined || value === '' || !Array.isArray(lines) || lines.length === 0) {
    return null;
  }

  const needle = String(value).trim().toLowerCase();
  if (!needle) return null;

  const tokens = needle.split(/\s+/).filter((t) => t.length >= 2);
  const matchedConfidences = [];

  for (const line of lines) {
    if (typeof line.confidence !== 'number') continue;
    const lineLower = (line.text || '').toLowerCase();
    if (
      lineLower.includes(needle) ||
      (tokens.length > 0 && tokens.some((tok) => lineLower.includes(tok)))
    ) {
      matchedConfidences.push(line.confidence);
    }
  }

  if (matchedConfidences.length === 0) return null;
  const avg =
    matchedConfidences.reduce((sum, c) => sum + c, 0) / matchedConfidences.length;
  return Number(avg.toFixed(1));
}

/**
 * Marks required fields that are missing or low confidence for manual verification & editing.
 */
export function applyManualCheckFlags(structuredData, requiredKeys = [], fieldMeta) {
  const manualCheckFields = new Set(fieldMeta.manualCheckFields || []);
  for (const key of requiredKeys) {
    const val = structuredData[key];
    if (val === null || val === undefined || val === '') {
      manualCheckFields.add(key);
    }
  }
  for (const key of fieldMeta.lowConfidenceFields || []) {
    manualCheckFields.add(key);
  }
  fieldMeta.manualCheckFields = [...manualCheckFields];
  return fieldMeta;
}

/**
 * Flags transaction-related numbers/amounts (scalars and keyValues) so operators manually verify them.
 */
export function applyTransactionVerifyFlags(structuredData, fieldMeta) {
  const scalarTxFields = [];
  const keyValueTxIndices = [];

  for (const [key, val] of Object.entries(structuredData || {})) {
    if (val === null || val === undefined || val === '') continue;
    if (TRANSACTION_SCALAR_FIELDS.has(key)) {
      scalarTxFields.push(key);
    }
  }

  if (Array.isArray(structuredData?.keyValues)) {
    structuredData.keyValues.forEach((kv, idx) => {
      if (kv?.key && TRANSACTION_KEY_RE.test(kv.key) && /\d/.test(String(kv.value || ''))) {
        keyValueTxIndices.push(idx);
      }
    });
  }

  fieldMeta.transactionVerifyFields = scalarTxFields;
  fieldMeta.transactionVerifyKeyValues = keyValueTxIndices;
  return fieldMeta;
}

/**
 * Builds fieldMeta (per-field confidence, lowConfidenceFields, validationErrors, manual & transaction flags).
 */
export function buildFieldMeta(structuredData, lines = [], validationErrors = {}, threshold = 80) {
  const fieldConfidence = {};
  const lowConfidenceFields = [];

  for (const [key, val] of Object.entries(structuredData)) {
    if (val === null || val === undefined || typeof val === 'object') continue;
    const conf = estimateFieldConfidence(val, lines);
    if (conf !== null) {
      fieldConfidence[key] = conf;
      if (conf < threshold) {
        lowConfidenceFields.push(key);
      }
    }
  }

  const meta = {
    fieldConfidence,
    lowConfidenceFields,
    manualCheckFields: [],
    transactionVerifyFields: [],
    transactionVerifyKeyValues: [],
    validationErrors,
  };

  return applyTransactionVerifyFlags(structuredData, meta);
}
