const TRIP_DOC_TYPES = [
  'insurance',
  'dl',
  'rc',
  'loading_slip',
  'trip_bilty',
  'pod',
];

const HONORIFICS_RE = /\b(?:mr|mrs|ms|shri|smt|sri|dr|m\/s|late)\b\.?/gi;

export function normalizeVehicleNumber(raw) {
  if (!raw) return null;
  const clean = String(raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return clean.length >= 6 ? clean : null;
}

export function normalizePersonName(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(HONORIFICS_RE, ' ')
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function editDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[a.length][b.length];
}

function tokensSimilar(t1, t2) {
  if (t1 === t2) return true;
  // Initial match (e.g. "s" vs "surendra")
  if ((t1.length === 1 && t2.startsWith(t1)) || (t2.length === 1 && t1.startsWith(t2))) {
    return true;
  }
  const maxLen = Math.max(t1.length, t2.length);
  if (maxLen <= 3) return false;
  return editDistance(t1, t2) <= (maxLen >= 7 ? 2 : 1);
}

/**
 * Compares two person/company names tolerating middle-name omission, initials, and minor OCR typos.
 */
export function namesMatch(nameA, nameB) {
  const normA = normalizePersonName(nameA);
  const normB = normalizePersonName(nameB);
  if (!normA || !normB) return null;
  if (normA === normB) return true;

  // Handle concatenated OCR names like "mrpushkaradsule" vs "pushkar adsule"
  const compactA = normA.replace(/\s+/g, '');
  const compactB = normB.replace(/\s+/g, '');
  if (compactA === compactB || editDistance(compactA, compactB) <= 2) {
    return true;
  }

  const tokensA = normA.split(' ').filter(Boolean);
  const tokensB = normB.split(' ').filter(Boolean);
  const [shorter, longer] =
    tokensA.length <= tokensB.length ? [tokensA, tokensB] : [tokensB, tokensA];

  let matchedCount = 0;
  for (const tok of shorter) {
    if (longer.some((other) => tokensSimilar(tok, other))) {
      matchedCount += 1;
    }
  }

  return matchedCount === shorter.length || matchedCount / longer.length >= 0.65;
}

function extractVehicleFromDoc(doc) {
  const data = doc?.structuredData || {};
  const type = doc?.documentType;
  if (type === 'rc') return normalizeVehicleNumber(data.registrationNumber);
  if (type === 'pod') return normalizeVehicleNumber(data.truckNumber || data.vehicleNumber);
  return normalizeVehicleNumber(data.vehicleNumber || data.registrationNumber || data.truckNumber);
}

function evaluateVehicleCheck(docs) {
  const entries = docs
    .map((doc, idx) => ({
      index: idx,
      fileName: doc.fileName,
      documentType: doc.documentType,
      value: extractVehicleFromDoc(doc),
    }))
    .filter((e) => Boolean(e.value));

  if (entries.length === 0) {
    return {
      status: 'missing',
      matchedValue: null,
      entries: [],
      message: 'No vehicle number detected across uploaded documents.',
    };
  }

  const unique = [...new Set(entries.map((e) => e.value))];
  if (unique.length === 1) {
    return {
      status: entries.length >= 2 ? 'matched' : 'partial',
      matchedValue: unique[0],
      entries,
      message:
        entries.length >= 2
          ? `Vehicle number ${unique[0]} matches across ${entries.length} documents.`
          : `Vehicle number ${unique[0]} found in 1 document only — verify others manually.`,
    };
  }

  return {
    status: 'mismatch',
    matchedValue: null,
    entries,
    message: `Vehicle number mismatch detected: ${unique.join(' vs ')}.`,
  };
}

function evaluateNamePairCheck({ label, leftEntries, rightEntries }) {
  const allEntries = [...leftEntries, ...rightEntries].filter((e) => Boolean(e.value));

  if (leftEntries.length === 0 || rightEntries.length === 0 || allEntries.length < 2) {
    return {
      status: 'incomplete',
      entries: allEntries,
      message:
        allEntries.length === 0
          ? `${label} could not be extracted for cross-check.`
          : `${label} extracted from ${allEntries[0].documentType.toUpperCase()} only — upload/check counterpart manually.`,
    };
  }

  const mismatches = [];
  for (const left of leftEntries) {
    for (const right of rightEntries) {
      if (!namesMatch(left.value, right.value)) {
        mismatches.push(`${left.documentType} ("${left.value}") ≠ ${right.documentType} ("${right.value}")`);
      }
    }
  }

  if (mismatches.length === 0) {
    return {
      status: 'matched',
      entries: allEntries,
      message: `${label} matches across ${allEntries.map((e) => e.documentType.toUpperCase()).join(' & ')}.`,
    };
  }

  return {
    status: 'mismatch',
    entries: allEntries,
    message: `${label} mismatch: ${mismatches[0]}.`,
  };
}

/**
 * Cross-verifies expiry dates, vehicle numbers, owner name (RC <-> Insurance),
 * and driver/holder name (DL <-> RC) across a trip batch.
 */
export function verifyTripDocuments(documents = [], { referenceDate } = {}) {
  const todayYmd = referenceDate || new Date().toISOString().slice(0, 10);

  const vehicleCheck = evaluateVehicleCheck(documents);

  const rcOwnerEntries = documents
    .map((d, idx) => ({ index: idx, fileName: d.fileName, documentType: d.documentType, value: d.structuredData?.ownerName }))
    .filter((e) => e.documentType === 'rc' && e.value);

  const insOwnerEntries = documents
    .map((d, idx) => ({ index: idx, fileName: d.fileName, documentType: d.documentType, value: d.structuredData?.insuredName }))
    .filter((e) => e.documentType === 'insurance' && e.value);

  const ownerCheck = evaluateNamePairCheck({
    label: 'Owner Name (RC vs Insurance)',
    leftEntries: rcOwnerEntries,
    rightEntries: insOwnerEntries,
  });

  const dlHolderEntries = documents
    .map((d, idx) => ({ index: idx, fileName: d.fileName, documentType: d.documentType, value: d.structuredData?.holderName }))
    .filter((e) => e.documentType === 'dl' && e.value);

  const dlRcNameCheck = evaluateNamePairCheck({
    label: 'Driver Name (DL vs RC)',
    leftEntries: dlHolderEntries,
    rightEntries: rcOwnerEntries,
  });

  const mismatchDocIndices = new Set();
  if (vehicleCheck.status === 'mismatch') {
    vehicleCheck.entries.forEach((e) => mismatchDocIndices.add(e.index));
  }
  if (ownerCheck.status === 'mismatch') {
    ownerCheck.entries.forEach((e) => mismatchDocIndices.add(e.index));
  }
  if (dlRcNameCheck.status === 'mismatch') {
    dlRcNameCheck.entries.forEach((e) => mismatchDocIndices.add(e.index));
  }

  const documentVerdicts = documents.map((doc, idx) => {
    const reasons = [];
    const data = doc?.structuredData || {};
    const meta = doc?.fieldMeta || {};

    if (doc?.status === 'failed') {
      return {
        index: idx,
        fileName: doc.fileName,
        documentType: doc.documentType || 'unknown',
        verdict: 'failed',
        expired: false,
        reasons: [doc.error || 'Document processing failed.'],
        manualCheckCount: 0,
        transactionVerifyCount: 0,
      };
    }

    const expiryDate = data.expiryDate || null;
    const isExpired =
      data.isExpired === true || (Boolean(expiryDate) && expiryDate < todayYmd);

    if (isExpired) {
      reasons.push(
        `Expired on ${expiryDate} — this document cannot be used.`
      );
    }

    if (mismatchDocIndices.has(idx)) {
      reasons.push('Cross-document name or vehicle number mismatch.');
    }

    const manualCheckCount = (meta.manualCheckFields || []).length;
    if (manualCheckCount > 0) {
      reasons.push(
        `Missing/uncertain fields need manual check: ${meta.manualCheckFields.join(', ')}.`
      );
    }

    const txCount =
      (meta.transactionVerifyFields || []).length +
      (meta.transactionVerifyKeyValues || []).length;
    if (txCount > 0) {
      reasons.push(
        `${txCount} transaction number/amount field(s) require manual verification.`
      );
    }

    const hasValidationErrors = Object.keys(meta.validationErrors || {}).some(
      (k) => k !== 'expiryDate'
    );
    if (hasValidationErrors) {
      reasons.push('Format validation error detected — please verify.');
    }

    const geminiFailed = doc?.gemini?.status === 'failed';
    if (geminiFailed) {
      reasons.push(
        `Gemini AI failed (${doc.gemini.error || 'error'}) — local OCR shown; verify raw text & fields.`
      );
    }

    let verdict = 'valid';
    if (isExpired) {
      verdict = 'expired';
    } else if (mismatchDocIndices.has(idx)) {
      verdict = 'mismatch';
    } else if (
      doc.needsReview ||
      geminiFailed ||
      manualCheckCount > 0 ||
      txCount > 0 ||
      hasValidationErrors
    ) {
      verdict = 'needs_review';
    }

    return {
      index: idx,
      fileName: doc.fileName,
      documentType: doc.documentType,
      verdict,
      expired: isExpired,
      expiryDate,
      reasons,
      manualCheckCount,
      transactionVerifyCount: txCount,
      geminiStatus: doc?.gemini?.status || null,
    };
  });

  const counts = {
    total: documents.length,
    valid: documentVerdicts.filter((v) => v.verdict === 'valid').length,
    expired: documentVerdicts.filter((v) => v.verdict === 'expired').length,
    mismatch: documentVerdicts.filter((v) => v.verdict === 'mismatch').length,
    needsReview: documentVerdicts.filter((v) => v.verdict === 'needs_review').length,
    failed: documentVerdicts.filter((v) => v.verdict === 'failed').length,
  };

  const alerts = [];
  if (counts.expired > 0) {
    const expiredNames = documentVerdicts
      .filter((v) => v.verdict === 'expired')
      .map((v) => `${v.documentType.toUpperCase()} (${v.fileName})`)
      .join(', ');
    alerts.push(`Expired document(s) detected: ${expiredNames}. Cannot be used.`);
  }
  if (vehicleCheck.status === 'mismatch') alerts.push(vehicleCheck.message);
  if (ownerCheck.status === 'mismatch') alerts.push(ownerCheck.message);
  if (dlRcNameCheck.status === 'mismatch') alerts.push(dlRcNameCheck.message);

  const geminiFailedDocs = documentVerdicts.filter((v) => v.geminiStatus === 'failed');
  if (geminiFailedDocs.length > 0) {
    alerts.push(
      `Gemini AI fallback failed on ${geminiFailedDocs.length} document(s): ${geminiFailedDocs.map((d) => d.fileName).join(', ')}. Local OCR was used — verify raw text & fields.`
    );
  }

  const txDocs = documentVerdicts.filter((v) => v.transactionVerifyCount > 0);
  if (txDocs.length > 0) {
    alerts.push(
      `Manual verification required for transaction numbers/amounts in ${txDocs.map((d) => d.documentType.toUpperCase()).join(', ')}.`
    );
  }

  let overallStatus = 'valid';
  if (counts.expired > 0 || counts.mismatch > 0 || counts.failed > 0) {
    overallStatus = 'rejected';
  } else if (counts.needsReview > 0 || vehicleCheck.status === 'partial') {
    overallStatus = 'needs_review';
  }

  const presentTypes = new Set(documents.map((d) => d.documentType));
  const missingRecommendedDocs = TRIP_DOC_TYPES.filter((t) => !presentTypes.has(t));

  return {
    overallStatus,
    counts,
    checks: {
      vehicleNumber: vehicleCheck,
      ownerName: ownerCheck,
      dlRcName: dlRcNameCheck,
    },
    documentVerdicts,
    missingRecommendedDocs,
    alerts,
  };
}
