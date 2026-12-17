import { normalizeDevanagariDigits } from './textNormalizer.js';
import { GSTIN_REGEX, PAN_REGEX, verifyVerhoeff } from './validators.js';

export const DOCUMENT_TYPES = [
  'aadhaar',
  'pan',
  'invoice',
  'pod',
  'insurance',
  'dl',
  'rc',
  'loading_slip',
  'trip_bilty',
  'general',
];

/**
 * Classifies extracted document text and layout into aadhaar | pan | invoice | pod | general.
 * Falls back to 'general' whenever classification signals are weak or ambiguous.
 *
 * @param {string} rawText
 * @param {Array<{text: string, bbox?: object}>} lines
 * @returns {{ documentType: 'aadhaar'|'pan'|'invoice'|'pod'|'general', scores: object, confidence: number }}
 */
export function classifyDocument(rawText = '', lines = []) {
  const text = normalizeDevanagariDigits(rawText || '');
  const lower = text.toLowerCase();
  const upper = text.toUpperCase();

  const scores = {
    aadhaar: 0,
    pan: 0,
    invoice: 0,
    pod: 0,
    insurance: 0,
    dl: 0,
    rc: 0,
    loading_slip: 0,
    trip_bilty: 0,
  };

  // --- Aadhaar signals ---
  if (/\baadhaar\b|\buidai\b|\bunique identification\b/i.test(text)) scores.aadhaar += 35;
  if (/आधार|भारत सरकार|मेरा आधार|मेरी पहचान|भारतीय विशिष्ट पहचान/.test(text)) scores.aadhaar += 35;
  if (/\bgovernment of india\b/i.test(lower)) scores.aadhaar += 15;
  if (/\b(?:dob|year of birth|yob)\b|जन्म\s*तिथि/i.test(text)) scores.aadhaar += 12;
  if (/\b(?:male|female|transgender)\b|पुरुष|महिला/i.test(text)) scores.aadhaar += 10;
  if (/\bvid\s*:?\s*\d{4}\s*\d{4}\s*\d{4}\s*\d{4}\b/i.test(text)) scores.aadhaar += 25;

  const aadhaarMatches = text.match(/\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/g) || [];
  if (aadhaarMatches.length > 0) {
    const hasVerhoeffMatch = aadhaarMatches.some((m) =>
      verifyVerhoeff(m.replace(/\D/g, ''))
    );
    scores.aadhaar += hasVerhoeffMatch ? 40 : 20;
  }

  // --- PAN signals ---
  if (/\bincome tax department\b|\bpermanent account number\b|\bpan card\b/i.test(lower)) {
    scores.pan += 40;
  }
  if (/आयकर विभाग|स्थायी लेखा संख्या/.test(text)) scores.pan += 40;
  if (/\bgovt\.?\s*of\s*india\b/i.test(lower)) scores.pan += 15;
  if (/\bfather'?s?\s*name\b|पिता का नाम/i.test(text)) scores.pan += 18;

  const panTokens = upper.match(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/g) || [];
  if (panTokens.some((t) => PAN_REGEX.test(t))) {
    const hasGstin = new RegExp(GSTIN_REGEX.source).test(upper.replace(/\s+/g, ''));
    scores.pan += hasGstin ? 10 : 40;
  }

  // --- POD / Consignment Note / Lorry Receipt signals ---
  if (/\bconsignment\s*note\b|\blorry\s*receipt\b|\bdestination\s*copy\b|\bat\s*owner'?s\s*risk\b/i.test(lower)) {
    scores.pod += 40;
  }
  if (/\bconsignor\b/i.test(lower)) scores.pod += 22;
  if (/\bconsignee\b/i.test(lower)) scores.pod += 22;
  if (/\be-?\s*way\s*bill\b|\btruck\s*no\b|\bveh\.?\s*(?:reg\.?\s*)?no\b|\bbooking\s*officer\b/i.test(lower)) {
    scores.pod += 22;
  }
  if (/\bdetention\s*charges\b|\binbound\s*\/?\s*outbound\b|\bfreight\b|\bpackages\b/i.test(lower)) {
    scores.pod += 15;
  }

  // --- Invoice signals ---
  if (/\btax invoice\b|\bbill of supply\b/i.test(lower)) scores.invoice += 40;
  else if (/\binvoice\b/i.test(lower)) scores.invoice += 25;
  if (/\binvoice\s*(?:no|number|#)|inv[-\s]*no/i.test(lower)) scores.invoice += 18;
  if (/\bgstin\b|\bgst\s*(?:no|number|in)\b|\bhsn\b|\bsac\b|\bcgst\b|\bsgst\b|\bigst\b/i.test(lower)) {
    scores.invoice += 20;
  }
  if (/\b(?:subtotal|sub\s*total|grand\s*total|total\s*amount|amount\s*due|tax\s*amount|bill\s*to|sold\s*by)\b/i.test(lower)) {
    scores.invoice += 22;
  }
  if (/[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]/.test(upper)) {
    scores.invoice += 20;
  }

  // --- Insurance Policy signals ---
  if (/\b(?:certificate\s*of\s*insurance|insurance\s*policy|general\s*insurance|life\s*insurance|motor\s*insurance|health\s*insurance|vehicle\s*insurance|insurance\s*company|policy\s*schedule)\b/i.test(lower)) {
    scores.insurance += 45;
  }
  if (/\b(?:policy\s*(?:no|number)|period\s*of\s*insurance|date\s*of\s*expiry|expiry\s*date|valid\s*(?:upto|up\s*to|till))\b/i.test(lower)) {
    scores.insurance += 25;
  }
  if (/\b(?:insurer|insured\s*name|sum\s*insured|premium|irdai|idv|cover\s*note|policy\s*holder)\b/i.test(lower)) {
    scores.insurance += 18;
  }

  // --- Driving Licence (DL) signals ---
  if (/\b(?:driving\s*licen[cs]e|union\s*driving|authorisation\s*to\s*drive|motor\s*vehicles\s*act)\b/i.test(lower)) {
    scores.dl += 45;
  }
  if (/\b(?:validity\s*\((?:nt|tr)\)|cov|class\s*of\s*vehicle|badge\s*no|dl\s*no)\b/i.test(lower)) {
    scores.dl += 25;
  }
  if (/\b[A-Z]{2}[-\s]?[0-9]{2}[-\s]?(?:19|20)[0-9]{2}[-\s]?[0-9]{6,8}\b/.test(upper)) {
    scores.dl += 25;
  }

  // --- Registration Certificate (RC) signals ---
  if (/\b(?:certificate\s*of\s*registration|vehicle\s*registration\s*certificate|form\s*23a)\b/i.test(lower)) {
    scores.rc += 45;
  }
  if (/\b(?:regn\.?\s*(?:number|no|date|validity)|chassis\s*(?:no|number)|engine\s*(?:\/?\s*motor)?\s*(?:no|number)|regd\.?\s*owner|hypothecated|unladen\s*wt)\b/i.test(lower)) {
    scores.rc += 25;
  }

  // --- Loading Slip signals ---
  if (/\bloading\s*slip\b|\bdispatch\s*slip\b|\bweight\s*slip\b|\bkaata\s*parchi\b/i.test(lower)) {
    scores.loading_slip += 50;
  }
  if (/\bslip\s*(?:no|number)\b|\bloading\s*point\b|\bgaadi\s*no\b|\bdriver\s*name\b/i.test(lower)) {
    scores.loading_slip += 20;
  }

  // --- Trip Bilty signals ---
  if (/\b(?:trip\s*bilty|bilty|bilti|goods\s*receipt|g\.?\s*r\.?\s*no|lorry\s*challan)\b/i.test(lower)) {
    scores.trip_bilty += 48;
  }
  if (/\b(?:bhada|freight|advance|balance)\b/i.test(lower) && /\b(?:driver|truck|vehicle|consignor|consignee)\b/i.test(lower)) {
    scores.trip_bilty += 22;
  }

  // Layout heuristic: ID cards typically have fewer lines than multi-line invoices/PODs
  if (lines.length > 0 && lines.length <= 24) {
    if (scores.aadhaar >= 30) scores.aadhaar += 5;
    if (scores.pan >= 30) scores.pan += 5;
  }

  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [topType, topScore] = ranked[0];
  const [, secondScore] = ranked[1];

  const MIN_CLASSIFICATION_SCORE = 45;
  if (topScore < MIN_CLASSIFICATION_SCORE || topScore - secondScore < 10) {
    return {
      documentType: 'general',
      scores,
      confidence: 0,
    };
  }

  return {
    documentType: topType,
    scores,
    confidence: Math.min(100, topScore),
  };
}
