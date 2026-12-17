import {
  normalizeDate,
  normalizeDevanagariDigits,
  splitCleanLines,
} from '../utils/textNormalizer.js';
import {
  formatAadhaar,
  isValidAadhaar,
  isValidPinCode,
  maskAadhaar,
  verifyVerhoeff,
} from '../utils/validators.js';
import { buildFieldMeta } from './extractorHelpers.js';

const AADHAAR_BOILERPLATE_RE =
  /^(?:government of india|unique identification|uidai|aadhaar|mera aadhaar|meri pehchan|enrolment|enrollment|vid|help@|www\.|to|address|date of birth|dob|yob|year of birth|male|female|transgender|भारत सरकार|आधार|मेरा आधार|मेरी पहचान|पता|जन्म\s*तिथि|पुरुष|महिला)\b/i;

function extractAadhaarNumber(text) {
  const normalized = normalizeDevanagariDigits(text);
  // Ignore 16-digit VID numbers
  const strippedVid = normalized.replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, ' ');
  const candidates = strippedVid.match(/\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/g) || [];

  let validCandidate = null;
  let fallbackCandidate = null;

  for (const cand of candidates) {
    const digits = cand.replace(/\D/g, '');
    if (digits.length !== 12) continue;
    if (verifyVerhoeff(digits)) {
      validCandidate = digits;
      break;
    }
    if (!fallbackCandidate) {
      fallbackCandidate = digits;
    }
  }

  const chosen = validCandidate || fallbackCandidate;
  if (!chosen) return { aadhaarNumber: null, aadhaarMasked: null, checksumValid: false };

  return {
    aadhaarNumber: formatAadhaar(chosen),
    aadhaarMasked: maskAadhaar(chosen),
    checksumValid: Boolean(validCandidate),
  };
}

function extractDobOrYob(lines) {
  for (const line of lines) {
    const clean = normalizeDevanagariDigits(line);
    const dobMatch = clean.match(
      /(?:DOB|Date of Birth|D\.O\.B\.?|जन्म\s*तिथि)\s*[:/-]?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}[./-]\d{1,2}[./-]\d{1,2})/i
    );
    if (dobMatch) {
      const normalized = normalizeDate(dobMatch[1]);
      if (normalized) return { dateOfBirth: normalized, yearOfBirth: normalized.slice(0, 4) };
    }

    const yobMatch = clean.match(/(?:Year of Birth|YOB|जन्म\s*वर्ष)\s*[:/-]?\s*((?:19|20)\d{2})/i);
    if (yobMatch) {
      return { dateOfBirth: null, yearOfBirth: yobMatch[1] };
    }
  }

  // Fallback standalone DD/MM/YYYY if near gender/name area
  for (const line of lines) {
    const clean = normalizeDevanagariDigits(line);
    const anyDate = clean.match(/\b(\d{2}[./-]\d{2}[./-](?:19|20)\d{2})\b/);
    if (anyDate) {
      const normalized = normalizeDate(anyDate[1]);
      if (normalized) return { dateOfBirth: normalized, yearOfBirth: normalized.slice(0, 4) };
    }
  }

  return { dateOfBirth: null, yearOfBirth: null };
}

function extractGender(text) {
  if (/\btransgender\b/i.test(text)) return 'Transgender';
  if (/\bfemale\b|महिला/i.test(text)) return 'Female';
  if (/\bmale\b|पुरुष/i.test(text)) return 'Male';
  return null;
}

function isLikelyEnglishName(line) {
  if (!line || line.length < 3 || line.length > 60) return false;
  if (/\d/.test(line)) return false;
  if (AADHAAR_BOILERPLATE_RE.test(line)) return false;
  if (/^(?:s\/o|d\/o|w\/o|c\/o)\b/i.test(line)) return false;
  return /^[A-Za-z][A-Za-z.\s'-]{2,}$/.test(line.trim());
}

function extractFullName(lines) {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const explicit = line.match(/^(?:Name|नाम)\s*[:\-]\s*(.+)$/i);
    if (explicit && isLikelyEnglishName(explicit[1])) {
      return explicit[1].trim();
    }

    // Standard Aadhaar layout places English name 1-2 lines above DOB / YOB
    if (/(?:DOB|Date of Birth|Year of Birth|YOB|जन्म\s*तिथि)/i.test(line)) {
      for (let back = 1; back <= 2; back += 1) {
        const candidate = lines[i - back];
        if (isLikelyEnglishName(candidate)) {
          return candidate.trim();
        }
      }
    }
  }

  // Fallback: line immediately after Government of India (skipping Devanagari line if present)
  const govIdx = lines.findIndex((l) => /government of india/i.test(l));
  if (govIdx >= 0) {
    for (let j = govIdx + 1; j <= Math.min(govIdx + 3, lines.length - 1); j += 1) {
      if (isLikelyEnglishName(lines[j])) {
        return lines[j].trim();
      }
    }
  }

  return null;
}

function extractAddressAndPin(lines) {
  let pinCode = null;
  let pinLineIdx = -1;
  const addressStartIdx = lines.findIndex((l) =>
    /^(?:address|पता|to)\b[:\-]?/i.test(l) || /(?:^|\s)(?:s\/o|d\/o|w\/o|c\/o)\b/i.test(l)
  );

  // Locate 6-digit Indian PIN code
  for (let i = Math.max(0, addressStartIdx); i < lines.length; i += 1) {
    const clean = normalizeDevanagariDigits(lines[i]);
    const matches = clean.match(/\b([1-9]\d{5})\b/g);
    if (matches) {
      const candidate = matches[matches.length - 1];
      if (isValidPinCode(candidate)) {
        pinCode = candidate;
        pinLineIdx = i;
      }
    }
  }

  let effectiveStart = addressStartIdx;
  if (effectiveStart === -1 && pinLineIdx >= 0) {
    // Recover address block anchored to the PIN code line when the "Address:" label is garbled
    effectiveStart = Math.max(0, pinLineIdx - 2);
    while (
      effectiveStart <= pinLineIdx &&
      AADHAAR_BOILERPLATE_RE.test(lines[effectiveStart])
    ) {
      effectiveStart += 1;
    }
  }

  if (effectiveStart === -1 || effectiveStart > (pinLineIdx >= 0 ? pinLineIdx : lines.length)) {
    return { address: null, pinCode };
  }

  const collected = [];
  for (let i = effectiveStart; i < lines.length; i += 1) {
    const raw = lines[i];
    if (/^\d{4}\s?\d{4}\s?\d{4}$/.test(normalizeDevanagariDigits(raw).trim())) break;
    if (/^(?:vid|help@|www\.|download|uidai)/i.test(raw)) break;

    const cleanedLine = raw
      .replace(/^(?:address|पता|to)\s*[:\-]?\s*/i, '')
      .trim();

    if (cleanedLine && !/^(?:government of india|unique identification)/i.test(cleanedLine)) {
      collected.push(cleanedLine);
    }

    if (pinCode && raw.includes(pinCode)) {
      break;
    }
    if (collected.length >= 6) break;
  }

  const address = collected.length > 0 ? collected.join(', ').replace(/\s*,\s*,+/g, ',') : null;
  return { address, pinCode };
}

/**
 * Extracts structured fields from an Aadhaar card document.
 */
export function extractAadhaar(rawText = '', lines = []) {
  const cleanLines =
    lines.length > 0 ? lines.map((l) => l.text.trim()).filter(Boolean) : splitCleanLines(rawText);

  const { aadhaarNumber, aadhaarMasked, checksumValid } = extractAadhaarNumber(rawText);
  const { dateOfBirth, yearOfBirth } = extractDobOrYob(cleanLines);
  const gender = extractGender(rawText);
  const fullName = extractFullName(cleanLines);
  const { address, pinCode } = extractAddressAndPin(cleanLines);

  const structuredData = {
    fullName,
    dateOfBirth: dateOfBirth || yearOfBirth,
    yearOfBirth,
    gender,
    aadhaarNumber,
    aadhaarMasked,
    address,
    pinCode,
  };

  const validationErrors = {};
  if (aadhaarNumber && !isValidAadhaar(aadhaarNumber, { requireChecksum: true })) {
    validationErrors.aadhaarNumber =
      checksumValid === false
        ? 'Aadhaar number failed Verhoeff checksum verification. Please verify manually.'
        : 'Invalid Aadhaar format.';
  }
  if (pinCode && !isValidPinCode(pinCode)) {
    validationErrors.pinCode = 'PIN code does not match 6-digit Indian PIN format.';
  }

  return {
    structuredData,
    fieldMeta: buildFieldMeta(structuredData, lines, validationErrors),
  };
}
