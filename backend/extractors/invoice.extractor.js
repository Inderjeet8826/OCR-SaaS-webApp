import {
  normalizeDate,
  normalizeDevanagariDigits,
  splitCleanLines,
} from '../utils/textNormalizer.js';
import { isValidGstin, parseCurrencyAmount } from '../utils/validators.js';
import { buildFieldMeta } from './extractorHelpers.js';

function findLabeledMatch(lines, regex) {
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(regex);
    if (m && m[1]) {
      return m[1].trim();
    }
  }
  return null;
}

function extractAmountByLabels(lines, labelPattern, { excludePattern = null } = {}) {
  for (let i = 0; i < lines.length; i += 1) {
    const line = normalizeDevanagariDigits(lines[i]);
    if (excludePattern && excludePattern.test(line)) continue;
    const match = line.match(
      new RegExp(
        `\\b${labelPattern}\\s*[:\\-]?\\s*(?:INR|RS\\.?|₹|\\$|€|£)?\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)`,
        'i'
      )
    );
    if (match && match[1]) {
      const parsed = parseCurrencyAmount(match[1]);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}

/**
 * Extracts structured fields from an invoice document.
 */
export function extractInvoice(rawText = '', lines = []) {
  const cleanLines =
    lines.length > 0 ? lines.map((l) => l.text.trim()).filter(Boolean) : splitCleanLines(rawText);

  const invoiceNumber = findLabeledMatch(
    cleanLines,
    /(?:Invoice\s*(?:No\.?|Number|#)|Inv\.?\s*No\.?|Bill\s*No\.?)\s*[:#\-]?\s*([A-Za-z0-9][A-Za-z0-9/_-]{1,32})/i
  );

  let invoiceDate = null;
  const rawDate = findLabeledMatch(
    cleanLines,
    /(?:Invoice\s*Date|Bill\s*Date|Dated|Date)\s*[:\-]?\s*([0-9]{1,4}[./-][0-9A-Za-z]{1,9}[./-][0-9]{2,4}|[0-9]{1,2}\s+[A-Za-z]{3,9},?\s+[0-9]{4}|[A-Za-z]{3,9}\s+[0-9]{1,2},?\s+[0-9]{4})/i
  );
  if (rawDate) {
    invoiceDate = normalizeDate(rawDate);
  }

  let gstNumber = null;
  const gstMatch = rawText
    .toUpperCase()
    .match(/\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/);
  if (gstMatch && isValidGstin(gstMatch[1])) {
    gstNumber = gstMatch[1];
  }

  // Seller name: explicit label or top company-like header line before Tax Invoice / GSTIN
  let sellerName = findLabeledMatch(
    cleanLines,
    /(?:Seller|Sold\s*By|From|Supplier|Vendor)\s*[:\-]\s*(.+)$/i
  );
  if (!sellerName) {
    for (const line of cleanLines.slice(0, 5)) {
      if (
        !/^(?:tax\s*invoice|invoice|bill\s*of\s*supply|original|duplicate|page\s+\d)/i.test(line) &&
        !/^(?:gstin|invoice\s*no|date|bill\s*to)/i.test(line) &&
        line.length >= 3 &&
        line.length <= 70 &&
        /[A-Za-z]/.test(line)
      ) {
        sellerName = line;
        break;
      }
    }
  }

  let customerName = findLabeledMatch(
    cleanLines,
    /(?:Bill\s*To|Billed\s*To|Customer(?:\s*Name)?|Buyer|Client)\s*[:\-]\s*(.+)$/i
  );
  if (!customerName) {
    const billToIdx = cleanLines.findIndex((l) =>
      /^(?:bill\s*to|billed\s*to|buyer|customer)\s*[:\-]?$/i.test(l)
    );
    if (billToIdx >= 0 && cleanLines[billToIdx + 1]) {
      const nextLine = cleanLines[billToIdx + 1];
      if (!/^(?:gstin|address|invoice|date)/i.test(nextLine)) {
        customerName = nextLine;
      }
    }
  }

  const subtotal = extractAmountByLabels(
    cleanLines,
    '(?:Sub\\s*-?Total|Taxable\\s*(?:Amount|Value)|Net\\s*Amount)'
  );

  let taxAmount = extractAmountByLabels(
    cleanLines,
    '(?:Total\\s*Tax|Tax\\s*Amount|IGST|GST(?:\\s*@\\s*\\d+%?)?)'
  );
  if (taxAmount === null) {
    const cgst = extractAmountByLabels(cleanLines, 'CGST(?:\\s*@\\s*[0-9.]+%?)?');
    const sgst = extractAmountByLabels(cleanLines, 'SGST(?:\\s*@\\s*[0-9.]+%?)?');
    if (cgst !== null || sgst !== null) {
      taxAmount = Number(((cgst || 0) + (sgst || 0)).toFixed(2));
    }
  }

  const totalAmount =
    extractAmountByLabels(
      cleanLines,
      '(?:Grand\\s*Total|Total\\s*Payable|Amount\\s*Due|Invoice\\s*Total|Total\\s*Amount)'
    ) ??
    extractAmountByLabels(cleanLines, 'Total', {
      excludePattern: /\b(?:sub\s*-?\s*total|total\s*tax|taxable)\b/i,
    });

  const structuredData = {
    invoiceNumber: invoiceNumber || null,
    invoiceDate: invoiceDate || null,
    sellerName: sellerName || null,
    customerName: customerName || null,
    gstNumber: gstNumber || null,
    subtotal,
    taxAmount,
    totalAmount,
  };

  const validationErrors = {};
  if (gstNumber && !isValidGstin(gstNumber)) {
    validationErrors.gstNumber = 'GSTIN does not match standard 15-character format.';
  }

  return {
    structuredData,
    fieldMeta: buildFieldMeta(structuredData, lines, validationErrors),
  };
}
