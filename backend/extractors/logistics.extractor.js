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

function extractAmount(fullText, labelPattern) {
  const m = normalizeDevanagariDigits(fullText).match(
    new RegExp(
      `\\b${labelPattern}\\s*[:\\-]?\\s*(?:INR|RS\\.?|₹)?\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)`,
      'i'
    )
  );
  return m?.[1] ? parseCurrencyAmount(m[1]) : null;
}

/**
 * Shared extractor for Loading Slip and Trip Bilty (LR) documents, capturing both
 * structured logistics/transaction fields and all labeled pen-written keyValues.
 */
export function extractLogisticsSlipOrBilty(rawText = '', lines = [], kind = 'loading_slip') {
  const cleanLines =
    lines.length > 0 ? lines.map((l) => l.text.trim()).filter(Boolean) : splitCleanLines(rawText);
  const fullText = cleanLines.join('\n');

  const numberPattern =
    kind === 'trip_bilty'
      ? /(?:Bilty\s*(?:No\.?|Number)|L\.?\s*R\.?\s*(?:No\.?|Number)|G\.?\s*R\.?\s*No\.?|Consignment\s*(?:Note\s*)?No\.?)\s*[:#\-]?\s*([A-Z0-9/_-]{3,24})/i
      : /(?:Slip\s*(?:No\.?|Number)|Loading\s*Slip\s*(?:No\.?|Number)|Challan\s*No\.?|Serial\s*No\.?|S\.?\s*No\.?)\s*[:#\-]?\s*([A-Z0-9/_-]{2,24})/i;

  const docNumber = matchFirst(cleanLines, numberPattern);
  const dateMatch = normalizeDevanagariDigits(fullText).match(
    /(?:Date|Dated)\s*[:\-]?\s*(\d{1,4}[./-]\d{1,2}[./-]\d{2,4}|\d{1,2}[\s,-]+[A-Za-z]{3,9}[\s,-]+\d{4})/i
  );
  const date = dateMatch?.[1] ? normalizeDate(dateMatch[1]) : null;

  const vehMatch = fullText
    .toUpperCase()
    .match(/(?:TRUCK\s*NO\.?|VEH(?:ICLE)?\.?\s*NO\.?|GAADI\s*NO\.?)\s*[:\-]?\s*([A-Z]{2}\s*[0-9]{1,2}\s*[A-Z]{1,3}\s*[0-9]{3,4})/);
  const fallbackVeh = fullText.toUpperCase().match(/\b([A-Z]{2}[0-9]{2}[A-Z]{1,3}[0-9]{4})\b/);
  const vehicleNumber = (vehMatch?.[1] || fallbackVeh?.[1] || '').replace(/\s+/g, '') || null;

  const driverName = matchFirst(cleanLines, /(?:Driver(?:\s*Name)?)\s*[:\-]\s*(.+)$/i);
  const consignorName = matchFirst(cleanLines, /(?:Consignor|Party|Sender|From\s*Party)\s*[:\-]\s*(.+)$/i);
  const consigneeName = matchFirst(cleanLines, /(?:Consignee|Receiver|To\s*Party|Customer)\s*[:\-]\s*(.+)$/i);
  const origin = matchFirst(cleanLines, /\b(?:From|Origin|Loading\s*Point)\s*[:\-]\s*([A-Za-z][A-Za-z\s,-]{1,40})/i);
  const destination = matchFirst(cleanLines, /\b(?:To|Destination|Unloading\s*Point)\s*[:\-]\s*([A-Za-z][A-Za-z\s,-]{1,40})/i);
  const material = matchFirst(cleanLines, /(?:Material|Goods|Description|Item)\s*[:\-]\s*(.+)$/i);

  const rawPackages = matchFirst(cleanLines, /(?:Packages|Bags|Boxes|Qty|Quantity)\s*[:\-]?\s*(\d{1,6})/i);
  const packages = rawPackages ? Number(rawPackages) : null;
  const weight = extractAmount(fullText, '(?:Weight|Wt\\.?)');

  const freightAmount = extractAmount(fullText, '(?:Freight(?:\\s*Amount)?|Total\\s*Freight|Bhada)');
  const advanceAmount = extractAmount(fullText, '(?:Advance(?:\\s*Paid)?|Adv\\.?)');
  const balanceAmount = extractAmount(fullText, '(?:Balance(?:\\s*Due)?|Bal\\.?)');
  const totalAmount = extractAmount(fullText, '(?:Grand\\s*Total|Total\\s*Amount|Net\\s*Payable)');

  const ewayMatch = normalizeDevanagariDigits(fullText).match(
    /(?:E-?\s*Way\s*Bill\s*(?:No\.?|Number)?)\s*[:\-]?\s*(\d{10,14})/i
  );
  const ewayBillNumber = ewayMatch?.[1] || null;

  const gstMatch = fullText
    .toUpperCase()
    .match(/\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/);
  const gstNumber = gstMatch && isValidGstin(gstMatch[1]) ? gstMatch[1] : null;

  const remarks = matchFirst(cleanLines, /\bRemarks\s*[:\-]\s*(.+)$/i);
  const keyValues = extractGenericKeyValues(cleanLines);

  const numberFieldName = kind === 'trip_bilty' ? 'biltyNumber' : 'slipNumber';
  const structuredData = {
    [numberFieldName]: docNumber,
    date,
    vehicleNumber,
    driverName,
    consignorName,
    consigneeName,
    origin,
    destination,
    material,
    packages,
    weight,
    freightAmount,
    advanceAmount,
    balanceAmount,
    totalAmount,
    ewayBillNumber,
    gstNumber,
    remarks,
    keyValues,
  };

  return {
    structuredData,
    fieldMeta: buildFieldMeta(structuredData, lines, {}),
  };
}
