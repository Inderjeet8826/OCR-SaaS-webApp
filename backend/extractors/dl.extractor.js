import { normalizeDate, normalizeDevanagariDigits, splitCleanLines } from '../utils/textNormalizer.js';
import { applyManualCheckFlags, buildFieldMeta, extractExpiryInfo } from './extractorHelpers.js';

const DL_REQUIRED_KEYS = [
  'dlNumber',
  'holderName',
  'fatherOrHusbandName',
  'dateOfBirth',
  'issueDate',
  'expiryDate',
  'vehicleClasses',
  'address',
];

const NEXT_LINE_LABEL_GUARD_RE =
  /^(?:Name|Holder|Driver|S\/W\/D|S\/D\/W|Son|Father|DOB|Date|Issue|Valid|COV|Class|Blood|Address|Signature|Issuing|DL\s*No)/i;

function matchLabel(lines, regex) {
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(regex);
    if (m && m[1]) return m[1].trim();
    if (
      regex.test(lines[i]) &&
      lines[i + 1] &&
      !NEXT_LINE_LABEL_GUARD_RE.test(lines[i + 1])
    ) {
      return lines[i + 1].trim();
    }
  }
  return null;
}

/**
 * Extracts all key Driving Licence fields and marks missing/low-confidence fields for manual check.
 */
export function extractDl(rawText = '', lines = [], options = {}) {
  const cleanLines =
    lines.length > 0 ? lines.map((l) => l.text.trim()).filter(Boolean) : splitCleanLines(rawText);
  const fullText = normalizeDevanagariDigits(cleanLines.join('\n'));

  const dlMatch = fullText
    .toUpperCase()
    .match(/\b([A-Z]{2}[-\s]?[0-9]{2}[-\s]?(?:19|20)[0-9]{2}[-\s]?[0-9]{6,8}|[A-Z]{2}[0-9]{2}\s*[0-9]{11})\b/);
  const dlNumber = dlMatch ? dlMatch[1].replace(/\s+/g, '') : null;

  const holderName = matchLabel(
    cleanLines,
    /^(?:Name(?:\s*of\s*Holder)?|Holder'?s?\s*Name|Driver'?s?\s*Name|Licensee\s*Name)\s*[:\-]?\s*(.+)?$/i
  );
  const fatherOrHusbandName = matchLabel(
    cleanLines,
    /^(?:S\/W\/D\s*of|S\/D\/W\s*of|Son\/Daughter\/Wife\s*of|Father'?s?\s*Name|S\/O|D\/O|W\/O)\s*[:\-]?\s*(.+)?$/i
  );

  const dobRaw = fullText.match(
    /(?:DOB|Date\s*of\s*Birth)\s*[:\-]?\s*(\d{1,4}[./-]\d{1,2}[./-]\d{2,4})/i
  );
  const dateOfBirth = dobRaw?.[1] ? normalizeDate(dobRaw[1]) : null;

  const issueRaw = fullText.match(
    /(?:Issue\s*Date|Date\s*of\s*Issue|DOI)\s*[:\-]?\s*(\d{1,4}[./-]\d{1,2}[./-]\d{2,4})/i
  );
  const issueDate = issueRaw?.[1] ? normalizeDate(issueRaw[1]) : null;

  const { expiryDate, isExpired, expiryStatus } = extractExpiryInfo(fullText, options);

  const covMatch = fullText.match(
    /(?:COV|Class\s*of\s*Vehicle|Authorisation\s*to\s*Drive|Vehicle\s*Class)\s*[:\-]?\s*([A-Z0-9,\s/-]{2,40})/i
  );
  const vehicleClasses = covMatch ? covMatch[1].trim() : null;

  const bgMatch = fullText.match(/\bBlood\s*Group\s*[:\-]?\s*((?:A|B|AB|O)[+-])\b/i);
  const bloodGroup = bgMatch ? bgMatch[1].toUpperCase() : null;

  const addrIdx = cleanLines.findIndex((l) => /^Address\b/i.test(l));
  let address = null;
  if (addrIdx >= 0) {
    const first = cleanLines[addrIdx].replace(/^Address\s*[:\-]?\s*/i, '').trim();
    const parts = [first, cleanLines[addrIdx + 1], cleanLines[addrIdx + 2]]
      .filter(Boolean)
      .filter((p) => !/^(?:Signature|Issuing|Blood|COV|Validity)/i.test(p));
    address = parts.join(', ') || null;
  }

  const structuredData = {
    dlNumber,
    holderName,
    fatherOrHusbandName,
    dateOfBirth,
    issueDate,
    expiryDate,
    vehicleClasses,
    bloodGroup,
    address,
    isExpired,
    expiryStatus,
  };

  const validationErrors = {};
  if (isExpired === true) {
    validationErrors.expiryDate = 'This document cannot be used as it is expired.';
  }

  const fieldMeta = applyManualCheckFlags(
    structuredData,
    DL_REQUIRED_KEYS,
    buildFieldMeta(structuredData, lines, validationErrors)
  );

  return { structuredData, fieldMeta };
}
