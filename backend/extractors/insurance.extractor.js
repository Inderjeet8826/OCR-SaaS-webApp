import { normalizeDate, normalizeDevanagariDigits, splitCleanLines } from '../utils/textNormalizer.js';
import { isValidGstin } from '../utils/validators.js';
import { buildFieldMeta, extractExpiryInfo } from './extractorHelpers.js';

const DATE_PATTERN =
  '(\\d{1,4}[./-]\\d{1,2}[./-]\\d{2,4}|\\d{1,2}[\\s,-]+[A-Za-z]{3,9}[\\s,-]+\\d{4}|[A-Za-z]{3,9}\\s+\\d{1,2},?\\s+\\d{4})';

function matchFirst(lines, regex) {
  for (const line of lines) {
    const m = line.match(regex);
    if (m && m[1]) return m[1].trim();
  }
  return null;
}

function extractVehicleNumber(cleanLines, fullText) {
  const labeled = fullText.toUpperCase().match(
    /(?:REGISTRATION\s*(?:NO\.?|NUMBER)|REGN?\.?\s*(?:NO\.?|NUMBER)|VEHICLE\s*(?:NO\.?|NUMBER))\s*[:\-]?\s*([A-Z]{2}\s*[0-9]{1,2}\s*[A-Z]{1,3}\s*[0-9]{3,4})/
  );
  if (labeled?.[1]) return labeled[1].replace(/\s+/g, '');

  for (let i = 0; i < cleanLines.length - 1; i += 1) {
    if (/(?:registration|regn\.?|vehicle)\s*(?:no\.?|number)?$/i.test(cleanLines[i])) {
      const m = cleanLines[i + 1].toUpperCase().match(/\b([A-Z]{2}[0-9]{2}[A-Z]{1,3}[0-9]{4})\b/);
      if (m) return m[1];
    }
  }

  const standalone = fullText.toUpperCase().match(/\b([A-Z]{2}[0-9]{2}[A-Z]{1,3}[0-9]{4})\b/);
  return standalone ? standalone[1] : null;
}

/**
 * Extracts insurance policy details (name, GST if present, expiry date, vehicle number) and checks expiry.
 */
export function extractInsurance(rawText = '', lines = [], options = {}) {
  const cleanLines =
    lines.length > 0 ? lines.map((l) => l.text.trim()).filter(Boolean) : splitCleanLines(rawText);
  const fullText = normalizeDevanagariDigits(cleanLines.join('\n'));

  const policyNumber = matchFirst(
    cleanLines,
    /(?:Policy\s*(?:Nu\s*mber|No\.?|Number|#)|Certificate\s*(?:No\.?|Number))\s*[:#\-]?\s*([A-Z0-9/_-]{5,32})/i
  );

  const insurerName =
    cleanLines
      .slice(0, 8)
      .find((l) => /\b(?:insurance|assurance|general\s+ins|ergo|lombard|allianz)\b/i.test(l) && l.length <= 80) ||
    matchFirst(cleanLines, /(?:Insurer|Insurance\s*Company)\s*[:\-]\s*(.+)$/i);

  const insuredName = matchFirst(
    cleanLines,
    /(?:Insured\s*Name|Name\s*of\s*(?:the\s*)?Insured|Policy\s*Holder|Proposer\s*Name)\s*[:\-]?\s*([A-Za-z][A-Za-z.\s]{2,45}?)(?=\s+(?:Zone|Insured|Address|Policy|ID)\b|$)/i
  );

  const vehicleNumber = extractVehicleNumber(cleanLines, fullText);

  const gstMatch = fullText
    .toUpperCase()
    .match(/\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/);
  const gstNumber = gstMatch && isValidGstin(gstMatch[1]) ? gstMatch[1] : null;

  let startDate = null;
  const startMatch = fullText.match(
    new RegExp(
      `(?:Start\\s*Date|From\\s*Date|Policy\\s*Start|Inception\\s*Date|Commencement\\s*Date|Valid\\s*From|\\bFrom)\\s*[:\\-]?\\s*${DATE_PATTERN}`,
      'i'
    )
  );
  if (startMatch?.[1]) {
    startDate = normalizeDate(startMatch[1]);
  } else {
    const rangeStart = fullText.match(
      new RegExp(`(?:Period\\s*of\\s*Insurance|Policy\\s*Period|Validity\\s*Period)\\s*[:\\-]?\\s*${DATE_PATTERN}`, 'i')
    );
    if (rangeStart?.[1]) startDate = normalizeDate(rangeStart[1]);
  }

  const { expiryDate, isExpired, expiryStatus } = extractExpiryInfo(fullText, options);

  const structuredData = {
    policyNumber: policyNumber || null,
    insurerName: insurerName || null,
    insuredName: insuredName || null,
    vehicleNumber: vehicleNumber || null,
    gstNumber,
    startDate: startDate || null,
    expiryDate,
    isExpired,
    expiryStatus,
  };

  const validationErrors = {};
  if (isExpired === true) {
    validationErrors.expiryDate = 'This document cannot be used as it is expired.';
  }

  return {
    structuredData,
    fieldMeta: buildFieldMeta(structuredData, lines, validationErrors),
  };
}
