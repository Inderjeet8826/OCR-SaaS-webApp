import { coerceNumericOcrTokens, normalizeDevanagariDigits } from './textNormalizer.js';

// Verhoeff tables for 12-digit Aadhaar checksum validation
const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];

const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const AADHAAR_REGEX = /^[2-9][0-9]{11}$/;
export const PIN_CODE_REGEX = /^[1-9][0-9]{5}$/;
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/**
 * Verifies Verhoeff checksum on a 12-digit numeric string.
 */
export function verifyVerhoeff(numStr) {
  if (!/^\d+$/.test(numStr)) return false;
  let c = 0;
  const reversed = numStr.split('').reverse().map(Number);
  for (let i = 0; i < reversed.length; i += 1) {
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][reversed[i]]];
  }
  return c === 0;
}

export function normalizePanCandidate(raw = '') {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length !== 10) return null;
  return PAN_REGEX.test(clean) ? clean : null;
}

export function isValidPan(pan) {
  return Boolean(pan && PAN_REGEX.test(String(pan).trim().toUpperCase()));
}

/**
 * Validates Aadhaar format (12 digits, starts with 2-9, valid Verhoeff checksum).
 */
export function isValidAadhaar(raw, { requireChecksum = true } = {}) {
  if (!raw) return false;
  const digits = normalizeDevanagariDigits(String(raw)).replace(/[\s-]/g, '');
  if (!AADHAAR_REGEX.test(digits)) return false;
  if (!requireChecksum) return true;
  return verifyVerhoeff(digits);
}

export function formatAadhaar(raw) {
  const digits = normalizeDevanagariDigits(String(raw || '')).replace(/\D/g, '');
  if (digits.length !== 12) return null;
  return `${digits.slice(0, 4)} ${digits.slice(4, 8)} ${digits.slice(8, 12)}`;
}

export function maskAadhaar(raw) {
  const digits = normalizeDevanagariDigits(String(raw || '')).replace(/\D/g, '');
  if (digits.length !== 12) return null;
  return `XXXX XXXX ${digits.slice(8, 12)}`;
}

export function isValidPinCode(raw) {
  if (!raw) return false;
  const digits = coerceNumericOcrTokens(String(raw)).replace(/\D/g, '');
  return PIN_CODE_REGEX.test(digits);
}

export function isValidGstin(raw) {
  if (!raw) return false;
  const clean = String(raw).toUpperCase().replace(/\s+/g, '');
  return GSTIN_REGEX.test(clean);
}

export function parseCurrencyAmount(raw) {
  if (raw === null || raw === undefined) return null;
  const str = normalizeDevanagariDigits(String(raw))
    .replace(/[₹$€£,\s]/g, '')
    .replace(/^(INR|RS\.?|USD)\s*/i, '')
    .replace(/[^0-9.-]/g, '');
  if (!str || Number.isNaN(Number(str))) return null;
  const num = Number(str);
  return Number.isFinite(num) ? Number(num.toFixed(2)) : null;
}
