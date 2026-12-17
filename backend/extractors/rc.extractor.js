import { normalizeDate, normalizeDevanagariDigits, splitCleanLines } from '../utils/textNormalizer.js';
import { applyManualCheckFlags, buildFieldMeta, extractExpiryInfo } from './extractorHelpers.js';

const RC_REQUIRED_KEYS = [
  'registrationNumber',
  'ownerName',
  'chassisNumber',
  'engineNumber',
  'vehicleClass',
  'fuelType',
  'registrationDate',
  'expiryDate',
  'address',
];

const NEXT_LINE_LABEL_GUARD_RE =
  /^(?:Regn|Registration|Owner|Regd|Son|S\/D\/W|S\/O|Father|Chassis|Engine|Vehicle|Maker|Manufacturer|Model|Fuel|Date|Valid|Hypothecated|Address|Signature|Issuing|Tax|Owner\s*Serial)/i;

function matchInlineOrNext(lines, regex) {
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
 * Extracts all important Vehicle Registration Certificate (RC) fields and flags missing/low-confidence fields.
 */
export function extractRc(rawText = '', lines = [], options = {}) {
  const cleanLines =
    lines.length > 0 ? lines.map((l) => l.text.trim()).filter(Boolean) : splitCleanLines(rawText);
  const fullText = normalizeDevanagariDigits(cleanLines.join('\n'));

  const regMatch = fullText
    .toUpperCase()
    .match(/(?:REGN?\.?\s*(?:NO\.?|NUMBER)|REGISTRATION\s*(?:NO\.?|NUMBER))\s*[:\-]?\s*([A-Z]{2}[0-9]{1,2}[A-Z]{1,3}[0-9]{3,4})/);
  const fallbackReg = fullText.toUpperCase().match(/\b([A-Z]{2}[0-9]{2}[A-Z]{1,3}[0-9]{4})\b/);
  const registrationNumber = regMatch?.[1] || fallbackReg?.[1] || null;

  const ownerName = matchInlineOrNext(
    cleanLines,
    /(?:Regd\.?\s*Owner(?:\s*Name)?|Owner'?s?\s*Name|Name\s*of\s*(?:Regd\.?\s*)?Owner)\s*[:\-]?\s*(.+)?$/i
  );

  const fatherOrHusbandName = matchInlineOrNext(
    cleanLines,
    /(?:Son\s*\/\s*Wife\s*\/\s*Daughter\s*of.*|S\/D\/W\s*of|S\/O|Father'?s?\s*Name)\s*[:\-]?\s*(.+)?$/i
  );

  const chassisMatch = fullText.toUpperCase().match(/CHASSIS\s*(?:NO\.?|NUMBER)?\s*[:\-]?\s*([A-Z0-9]{10,20})/);
  const chassisNumber = chassisMatch ? chassisMatch[1] : null;

  const engineMatch = fullText.toUpperCase().match(/ENGINE(?:\s*\/\s*MOTOR)?\s*(?:NO\.?|NUMBER)?\s*[:\-]?\s*([A-Z0-9-]{6,20})/);
  const engineNumber = engineMatch ? engineMatch[1] : null;

  const vehicleClass = matchInlineOrNext(cleanLines, /\bVehicle\s*Class\s*[:\-]?\s*(.+)?$/i);
  const makeModel = matchInlineOrNext(cleanLines, /\b(?:Maker|Manufacturer|Model)\s*[:\-]?\s*(.+)?$/i);
  const fuelType = matchInlineOrNext(cleanLines, /\bFuel(?:\s*Type)?\s*[:\-]?\s*(.+)?$/i);

  const regDateRaw = fullText.match(
    /(?:Date\s*of\s*Regn\.?|Regn\.?\s*Date|Registration\s*Date)\s*[:\-]?\s*(\d{1,4}[./-]\d{1,2}[./-]\d{2,4})/i
  );
  const registrationDate = regDateRaw?.[1] ? normalizeDate(regDateRaw[1]) : null;

  const { expiryDate, isExpired, expiryStatus } = extractExpiryInfo(fullText, options);

  const hypMatch = fullText.match(/Hypothecated\s*To\s*[:\-]?\s*([^\n]+)/i);
  const hypothecatedTo = hypMatch ? hypMatch[1].trim() : null;

  const addrIdx = cleanLines.findIndex((l) => /\bAddress\b/i.test(l));
  let address = null;
  if (addrIdx >= 0) {
    const first = cleanLines[addrIdx].replace(/^.*?\bAddress\s*[:\-]?\s*/i, '').trim();
    const parts = [first, cleanLines[addrIdx + 1], cleanLines[addrIdx + 2]]
      .filter(Boolean)
      .filter((p) => !/^(?:Issuing|Signature|Tax|Regn)/i.test(p));
    address = parts.join(', ') || null;
  }

  const structuredData = {
    registrationNumber,
    ownerName,
    fatherOrHusbandName,
    chassisNumber,
    engineNumber,
    vehicleClass,
    makeModel,
    fuelType,
    registrationDate,
    expiryDate,
    hypothecatedTo,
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
    RC_REQUIRED_KEYS,
    buildFieldMeta(structuredData, lines, validationErrors)
  );

  return { structuredData, fieldMeta };
}
