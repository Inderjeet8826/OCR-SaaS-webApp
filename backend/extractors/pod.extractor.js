import { normalizeDate, normalizeDevanagariDigits, splitCleanLines } from '../utils/textNormalizer.js';
import { isValidGstin, parseCurrencyAmount } from '../utils/validators.js';
import { buildFieldMeta, extractGenericKeyValues } from './extractorHelpers.js';

function matchFirst(lines, regex) {
  for (const line of lines) {
    const m = line.match(regex);
    if (m && m[1]) return m[1].trim();
  }
  return null;
}

function matchAcrossText(text, regex) {
  const m = text.match(regex);
  return m && m[1] ? m[1].trim() : null;
}

/**
 * Extracts structured fields from a POD / Consignment Note / Lorry Receipt document.
 */
export function extractPod(rawText = '', lines = []) {
  const cleanLines =
    lines.length > 0 ? lines.map((l) => l.text.trim()).filter(Boolean) : splitCleanLines(rawText);
  const fullText = cleanLines.join('\n');

  // Transporter / logistics company name usually appears in top header lines
  let transporterName = matchFirst(
    cleanLines.slice(0, 8),
    /^([A-Z][A-Z0-9\s.&,-]{3,}(?:LOGISTICS|TRANSPORT|CARGO|FREIGHT|EXPRESS|CARRIERS|PVT\.?\s*LTD\.?|LTD\.?))$/i
  );
  if (!transporterName) {
    transporterName =
      cleanLines.find((l) => /(?:logistics|transport|cargo|freight|carriers)/i.test(l)) || null;
  }

  const consignmentNumber =
    matchAcrossText(
      fullText,
      /(?:Consignment\s*(?:Note\s*)?(?:No\.?|Number)|C\.?\s*N\.?\s*No\.?|L\.?\s*R\.?\s*No\.?|Docket\s*No\.?|S\.?\s*No\.?)\s*[:#\-]?\s*([A-Z0-9-]{5,20})/i
    ) || null;

  let date = null;
  const rawDate = matchAcrossText(
    fullText,
    /(?:Date|Dated)\s*[:\-]?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})/i
  );
  if (rawDate) {
    date = normalizeDate(rawDate);
  }

  const consignorName =
    matchFirst(cleanLines, /(?:Consignor)\s*[:\-]?\s*(.+)$/i) || null;
  const consigneeName =
    matchFirst(cleanLines, /(?:Consignee)\s*[:\-]?\s*(.+)$/i) || null;

  // Extract all valid 15-char GSTINs in the document
  const gstMatches = [
    ...new Set(
      (fullText.toUpperCase().match(/\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g) || [])
        .filter((g) => isValidGstin(g))
    ),
  ];

  const consignorGstin =
    matchAcrossText(
      fullText.toUpperCase(),
      /CONSIGNOR'?S?\s*GSTIN\s*(?:NO\.?)?\s*[:\-]?\s*([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])/
    ) || null;

  const consigneeGstin =
    matchAcrossText(
      fullText.toUpperCase(),
      /CONSIGNEE'?S?\s*GSTIN\s*(?:NO\.?)?\s*[:\-]?\s*([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])/
    ) || null;

  const gstNumber =
    gstMatches.find((g) => g !== consignorGstin && g !== consigneeGstin) ||
    gstMatches[0] ||
    null;

  const origin = matchFirst(cleanLines, /\bFrom\s*[:\-]\s*([A-Za-z][A-Za-z\s-]{1,40})/i);
  const destination = matchFirst(cleanLines, /\bTo\s*[:\-]\s*([A-Za-z][A-Za-z\s-]{1,40})/i);

  const truckNumber =
    matchAcrossText(
      fullText.toUpperCase(),
      /(?:TRUCK\s*NO\.?|VEH\.?\s*(?:REG\.?\s*)?NO\.?|VEHICLE\s*NO\.?)\s*[:\-]?\s*([A-Z]{2}\s*[0-9]{1,2}\s*[A-Z]{1,3}\s*[0-9]{3,4})/
    )?.replace(/\s+/g, '') ||
    matchAcrossText(
      fullText.toUpperCase(),
      /\b([A-Z]{2}[0-9]{2}[A-Z]{1,3}[0-9]{4})\b/
    ) ||
    null;

  const ewayBillNumber =
    matchAcrossText(
      normalizeDevanagariDigits(fullText),
      /(?:E-?\s*Way\s*Bill\s*(?:No\.?|Number)?)\s*[:\-]?\s*(\d{10,14})/i
    ) || null;

  const invoiceNumber =
    matchAcrossText(
      fullText,
      /(?:Inv\.?\s*No\.?|Invoice\s*No\.?)\s*[:\-]?\s*([A-Z0-9/_-]{4,25})/i
    ) || null;

  const rawPackages = matchFirst(
    cleanLines,
    /(?:Packages|No\.?\s*of\s*Boxes(?:\s*Received)?)\s*[:\-]?\s*(\d{1,6})/i
  );
  const packages = rawPackages ? Number(rawPackages) : null;

  const rawWeight = matchFirst(cleanLines, /(?:Weight|Declared)\s*[:\-]?\s*([0-9]+(?:\.[0-9]+)?)/i);
  const weight = rawWeight ? parseCurrencyAmount(rawWeight) : null;

  const remarks = matchFirst(cleanLines, /\bRemarks\s*[:\-]?\s*(.+)$/i);
  const driverName = matchFirst(cleanLines, /\bDriver(?:\s*Name)?\s*[:\-]\s*(.+)$/i);
  const freightMatch = normalizeDevanagariDigits(fullText).match(
    /\b(?:Total\s*Freight|Freight)\s*[:\-]?\s*(?:INR|RS\.?|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i
  );
  const freightAmount = freightMatch?.[1] ? parseCurrencyAmount(freightMatch[1]) : null;
  const totalMatch = normalizeDevanagariDigits(fullText).match(
    /\b(?:G\.?\s*TOTAL|Grand\s*Total)\s*[:\-]?\s*(?:INR|RS\.?|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i
  );
  const totalAmount = totalMatch?.[1] ? parseCurrencyAmount(totalMatch[1]) : null;
  const keyValues = extractGenericKeyValues(cleanLines);

  const structuredData = {
    transporterName,
    consignmentNumber,
    date,
    consignorName,
    consignorGstin,
    consigneeName,
    consigneeGstin,
    driverName,
    origin,
    destination,
    truckNumber,
    ewayBillNumber,
    invoiceNumber,
    packages,
    weight,
    freightAmount,
    totalAmount,
    gstNumber,
    remarks,
    keyValues,
  };

  const validationErrors = {};
  if (gstNumber && !isValidGstin(gstNumber)) {
    validationErrors.gstNumber = 'GSTIN format appears invalid.';
  }

  return {
    structuredData,
    fieldMeta: buildFieldMeta(structuredData, lines, validationErrors),
  };
}
