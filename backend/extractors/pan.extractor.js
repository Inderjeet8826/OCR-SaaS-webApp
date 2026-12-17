import {
  normalizeDate,
  normalizeDevanagariDigits,
  splitCleanLines,
} from '../utils/textNormalizer.js';
import { isValidPan, normalizePanCandidate } from '../utils/validators.js';
import { buildFieldMeta } from './extractorHelpers.js';

const PAN_BOILERPLATE_RE =
  /^(?:income tax department|govt\.?\s*of india|government of india|permanent account number|pan|name|father'?s?\s*name|date of birth|signature|आयकर विभाग|भारत सरकार|स्थायी लेखा संख्या|नाम|पिता का नाम|जन्म की तारीख)\b/i;

function isLikelyNameLine(line) {
  if (!line || line.length < 3 || line.length > 60) return false;
  if (/\d/.test(line)) return false;
  if (PAN_BOILERPLATE_RE.test(line)) return false;
  return /^[A-Za-z][A-Za-z.\s'-]{2,}$/.test(line.trim());
}

function extractPanNumber(rawText) {
  const upper = rawText.toUpperCase();
  const matches = upper.match(/\b[A-Z0-9]{10}\b/g) || [];
  for (const token of matches) {
    const valid = normalizePanCandidate(token);
    if (valid) return valid;
  }
  return null;
}

function extractLabeledValue(lines, labelRegex) {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const inline = line.match(new RegExp(`${labelRegex.source}\\s*[:\\-]\\s*(.+)$`, 'i'));
    if (inline && isLikelyNameLine(inline[1])) {
      return inline[1].trim();
    }
    if (labelRegex.test(line) && i + 1 < lines.length && isLikelyNameLine(lines[i + 1])) {
      return lines[i + 1].trim();
    }
  }
  return null;
}

function extractPanDob(lines) {
  for (const line of lines) {
    const clean = normalizeDevanagariDigits(line);
    const match = clean.match(/\b(\d{1,2}[./-]\d{1,2}[./-](?:19|20)\d{2})\b/);
    if (match) {
      const normalized = normalizeDate(match[1]);
      if (normalized) return normalized;
    }
  }
  return null;
}

/**
 * Extracts structured fields from a PAN card document.
 */
export function extractPan(rawText = '', lines = []) {
  const cleanLines =
    lines.length > 0 ? lines.map((l) => l.text.trim()).filter(Boolean) : splitCleanLines(rawText);

  const panNumber = extractPanNumber(rawText);
  const dateOfBirth = extractPanDob(cleanLines);

  let fullName = extractLabeledValue(cleanLines, /(?:^|\b)(?:Name|नाम)\b(?!.*father)/i);
  let fatherName = extractLabeledValue(cleanLines, /(?:Father'?s?\s*Name|पिता का नाम)/i);

  // Positional fallback for classic PAN card layouts (lines before DOB / after PAN header)
  if (!fullName || !fatherName) {
    const candidateNames = cleanLines.filter(
      (line) => isLikelyNameLine(line) && line !== fullName && line !== fatherName
    );
    if (!fullName && candidateNames.length >= 1) {
      fullName = candidateNames[0];
    }
    if (!fatherName && candidateNames.length >= 2) {
      fatherName = candidateNames[1];
    }
  }

  const structuredData = {
    fullName: fullName || null,
    fatherName: fatherName || null,
    dateOfBirth: dateOfBirth || null,
    panNumber: panNumber || null,
  };

  const validationErrors = {};
  if (panNumber && !isValidPan(panNumber)) {
    validationErrors.panNumber = 'PAN number does not match standard format (AAAAA9999A).';
  }

  return {
    structuredData,
    fieldMeta: buildFieldMeta(structuredData, lines, validationErrors),
  };
}
