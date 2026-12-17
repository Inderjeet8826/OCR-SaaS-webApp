const DEVANAGARI_DIGITS = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

/**
 * Converts Devanagari numerals (०-९) to ASCII digits (0-9).
 */
export function normalizeDevanagariDigits(str = '') {
  return String(str).replace(/[०-९]/g, (ch) => DEVANAGARI_DIGITS[ch] ?? ch);
}

/**
 * Collapses repeated spaces/tabs while preserving intentional line breaks.
 */
export function normalizeWhitespace(text = '') {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Splits text into trimmed non-empty lines.
 */
export function splitCleanLines(text = '') {
  return normalizeWhitespace(text)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * Fixes common OCR digit/letter confusions in strictly numeric contexts.
 */
export function coerceNumericOcrTokens(str = '') {
  return normalizeDevanagariDigits(str)
    .replace(/[OoQq]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/[Ss]/g, '5')
    .replace(/[Bb]/g, '8');
}

const MONTHS = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

/**
 * Normalizes common Indian/international date formats (DD/MM/YYYY, DD-MM-YYYY, DD Mon YYYY, YYYY-MM-DD)
 * into ISO YYYY-MM-DD. Returns null if invalid.
 */
export function normalizeDate(raw = '') {
  if (!raw) return null;
  const cleaned = normalizeDevanagariDigits(String(raw)).trim();

  // YYYY-MM-DD or YYYY/MM/DD
  let m = cleaned.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/);
  if (m) {
    return validateAndFormatYmd(Number(m[1]), Number(m[2]), Number(m[3]));
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  m = cleaned.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (m) {
    return validateAndFormatYmd(Number(m[3]), Number(m[2]), Number(m[1]));
  }

  // DD Mon YYYY or DD-Mon-YYYY
  m = cleaned.match(/^(\d{1,2})[\s,-]+([A-Za-z]{3,9})[\s,-]+(\d{4})$/);
  if (m) {
    const month = MONTHS[m[2].toLowerCase()];
    if (month) {
      return validateAndFormatYmd(Number(m[3]), Number(month), Number(m[1]));
    }
  }

  // Mon DD, YYYY
  m = cleaned.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m) {
    const month = MONTHS[m[1].toLowerCase()];
    if (month) {
      return validateAndFormatYmd(Number(m[3]), Number(month), Number(m[2]));
    }
  }

  return null;
}

function validateAndFormatYmd(year, month, day) {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
