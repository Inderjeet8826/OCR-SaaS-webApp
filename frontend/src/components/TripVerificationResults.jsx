import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Truck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { downloadTextFile, getGeminiBadgeInfo } from '../utils/fileHelpers.js';
import { DocumentPreview } from './DocumentPreview.jsx';
import { ResultTabs } from './ResultTabs.jsx';
import { AnimatedContent } from './react-bits/AnimatedContent.jsx';
import { Badge } from './ui/Badge.jsx';
import { Button } from './ui/Button.jsx';

const DOC_TYPE_LABELS = {
  insurance: 'Insurance Policy',
  dl: 'Driving Licence',
  rc: 'Registration Certificate',
  loading_slip: 'Loading Slip',
  trip_bilty: 'Trip Bilty / LR',
  pod: 'POD / Consignment Note',
  invoice: 'Invoice',
  aadhaar: 'Aadhaar Card',
  pan: 'PAN Card',
  general: 'General Document',
};

const VERDICT_BADGE = {
  valid: { tone: 'emerald', label: 'Valid' },
  expired: { tone: 'rose', label: 'Expired' },
  mismatch: { tone: 'rose', label: 'Mismatch' },
  failed: { tone: 'rose', label: 'Failed' },
  needs_review: { tone: 'amber', label: 'Manual Check' },
};

const CHECK_TONE = {
  matched: 'emerald',
  mismatch: 'rose',
  partial: 'amber',
  incomplete: 'amber',
  missing: 'stone',
};

function buildTripTxtReport({ summary, items, tripApproval }) {
  const lines = [
    `DocLens Trip Verification Report`,
    `Overall Status: ${(summary.overallStatus || 'unknown').toUpperCase()}`,
    `Final Approval: ${
      tripApproval?.approved
        ? `APPROVED by ${tripApproval.approvedBy} at ${tripApproval.approvedAt}`
        : 'Pending Review'
    }`,
    `Vehicle Check: ${summary.checks?.vehicleNumber?.message || 'N/A'}`,
    `Owner (RC <-> Ins): ${summary.checks?.ownerName?.message || 'N/A'}`,
    `Driver (DL <-> RC): ${summary.checks?.dlRcName?.message || 'N/A'}`,
    '',
  ];

  items.forEach((doc, idx) => {
    lines.push(`=== [${idx + 1}] ${doc.fileName} (${doc.documentType}) ===`);
    lines.push(`Engine: ${getGeminiBadgeInfo(doc.gemini).fullLabel}`);
    lines.push(
      `Approval: ${
        doc.approval?.approved
          ? `Approved by ${doc.approval.approvedBy} at ${doc.approval.approvedAt}`
          : 'Unapproved'
      }`
    );
    lines.push(`Structured Data: ${JSON.stringify(doc.structuredData || {})}`);
    lines.push('--- Raw Text ---');
    lines.push(doc.rawText || '(empty)');
    lines.push('');
  });

  return lines.join('\n');
}

export function TripVerificationResults({
  entries,
  job,
  reverifying,
  reparsingIndex,
  tripApproval,
  onUpdateItemField,
  onUpdateItemRawText,
  onReparseItemRawText,
  onApproveItem,
  onUnapproveItem,
  onApproveTripFinal,
  onUnapproveTripFinal,
  onReverify,
  onReset,
}) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [revealSensitive, setRevealSensitive] = useState(false);
  const [reviewerName, setReviewerName] = useState('');
  const [copiedDocText, setCopiedDocText] = useState(false);

  const items = job?.items || [];
  const summary = job?.summary || {};
  const counts = summary.counts || {};
  const checks = summary.checks || {};
  const verdicts = summary.documentVerdicts || [];

  const activeDoc = items[selectedIndex] || items[0];
  const activeVerdict = verdicts[selectedIndex];
  const activeEntry = entries[selectedIndex];
  const activeGeminiBadge = getGeminiBadgeInfo(activeDoc?.gemini);
  const approvedDocsCount = items.filter((d) => d.approval?.approved).length;

  const overallBanner =
    summary.overallStatus === 'valid'
      ? {
          cls: 'border-emerald-300 bg-emerald-50 text-emerald-950',
          icon: <CheckCircle2 className="h-5 w-5 text-emerald-700 shrink-0 mt-0.5" />,
          title: 'All trip documents verified',
          subtitle: 'Expiry dates, vehicle number, and owner/driver names match across uploaded documents.',
        }
      : summary.overallStatus === 'rejected'
        ? {
            cls: 'border-rose-300 bg-rose-50 text-rose-950',
            icon: <XCircle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />,
            title: 'Verification issues detected — manual intervention required',
            subtitle: 'One or more documents are expired, failed, or mismatched on name/vehicle number.',
          }
        : {
            cls: 'border-amber-300 bg-amber-50 text-amber-950',
            icon: <ShieldAlert className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />,
            title: 'Manual check required before approval',
            subtitle: 'Verify highlighted missing fields, transaction numbers, or single-document cross-checks below.',
          };

  return (
    <AnimatedContent>
      <div className="space-y-5">
        {/* Overall Trip Summary Banner */}
        <div className={`rounded-xl border p-4 sm:p-5 flex flex-wrap items-start justify-between gap-4 ${overallBanner.cls}`}>
          <div className="flex items-start gap-3">
            {overallBanner.icon}
            <div>
              <h2 className="text-base font-semibold">{overallBanner.title}</h2>
              <p className="text-xs sm:text-sm opacity-90 mt-0.5">{overallBanner.subtitle}</p>
              {Array.isArray(summary.alerts) && summary.alerts.length > 0 && (
                <ul className="mt-2 list-disc list-inside text-xs space-y-0.5">
                  {summary.alerts.map((alert, idx) => (
                    <li key={idx}>{alert}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={onReverify}
              disabled={reverifying}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${reverifying ? 'animate-spin' : ''}`} />
              <span>{reverifying ? 'Re-verifying...' : 'Re-verify Edits'}</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                downloadTextFile(
                  `trip-verification-${job.jobId.slice(0, 8)}.json`,
                  JSON.stringify({ tripApproval, summary, documents: items }, null, 2),
                  'application/json;charset=utf-8'
                )
              }
            >
              <Download className="h-3.5 w-3.5" />
              <span>Trip JSON</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                downloadTextFile(
                  `trip-verification-${job.jobId.slice(0, 8)}.txt`,
                  buildTripTxtReport({ summary, items, tripApproval })
                )
              }
            >
              <Download className="h-3.5 w-3.5" />
              <span>Trip TXT</span>
            </Button>
            <Button variant="primary" size="sm" onClick={onReset}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span>New Trip</span>
            </Button>
          </div>
        </div>

        {/* Final Trip Approval Bar */}
        <div
          className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
            tripApproval?.approved
              ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
              : 'border-stone-200 bg-white text-stone-800'
          }`}
        >
          {tripApproval?.approved ? (
            <>
              <div className="flex items-center gap-2 text-xs sm:text-sm">
                <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
                <span>
                  <strong>Final Trip Data Approved</strong> by{' '}
                  <strong>{tripApproval.approvedBy}</strong> at{' '}
                  {new Date(tripApproval.approvedAt).toLocaleString()} ({approvedDocsCount}/{items.length} docs approved)
                </span>
              </div>
              <Button variant="secondary" size="sm" onClick={onUnapproveTripFinal}>
                Re-edit / Unapprove
              </Button>
            </>
          ) : (
            <>
              <div className="text-xs text-stone-600">
                <strong>Final Sign-Off:</strong> Review extracted fields or edit Raw Text below, click <em>Re-verify Edits</em>, then approve ({approvedDocsCount}/{items.length} docs checked).
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={reviewerName}
                  onChange={(e) => setReviewerName(e.target.value)}
                  placeholder="Checked by (optional)"
                  className="rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => onApproveTripFinal(reviewerName)}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Approve Final Trip Data</span>
                </Button>
              </div>
            </>
          )}
        </div>

        {/* 4 Summary Cards: Counts + Vehicle + Owner + Driver (DL<->RC) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="rounded-xl border border-stone-200 bg-white p-4">
            <p className="text-xs font-medium text-stone-500">Documents Summary</p>
            <div className="mt-2 flex flex-wrap gap-1.5 text-xs font-medium">
              <Badge tone="emerald">{counts.valid || 0} Valid</Badge>
              <Badge tone="amber">{counts.needsReview || 0} Review</Badge>
              {(counts.expired || 0) > 0 && <Badge tone="rose">{counts.expired} Expired</Badge>}
              {(counts.mismatch || 0) > 0 && <Badge tone="rose">{counts.mismatch} Mismatch</Badge>}
              {(counts.failed || 0) > 0 && <Badge tone="rose">{counts.failed} Failed</Badge>}
            </div>
            <p className="mt-2 text-[11px] font-medium text-emerald-800">
              Approved: {approvedDocsCount} / {items.length}
            </p>
            {summary.missingRecommendedDocs?.length > 0 && (
              <p className="mt-1 text-[11px] text-stone-500">
                Not uploaded: {summary.missingRecommendedDocs.map((d) => DOC_TYPE_LABELS[d] || d).join(', ')}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-stone-200 bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-500">
                <Truck className="h-3.5 w-3.5" />
                Vehicle Number
              </span>
              <Badge tone={CHECK_TONE[checks.vehicleNumber?.status] || 'stone'}>
                {checks.vehicleNumber?.status || 'unknown'}
              </Badge>
            </div>
            <p className="mt-2 text-xs text-stone-700 leading-relaxed">
              {checks.vehicleNumber?.message}
            </p>
          </div>

          <div className="rounded-xl border border-stone-200 bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-500">
                <UserCheck className="h-3.5 w-3.5" />
                Owner (RC ↔ Ins)
              </span>
              <Badge tone={CHECK_TONE[checks.ownerName?.status] || 'stone'}>
                {checks.ownerName?.status || 'incomplete'}
              </Badge>
            </div>
            <p className="mt-2 text-xs text-stone-700 leading-relaxed">
              {checks.ownerName?.message}
            </p>
          </div>

          <div className="rounded-xl border border-stone-200 bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-500">
                <UserCheck className="h-3.5 w-3.5" />
                Driver (DL ↔ RC)
              </span>
              <Badge tone={CHECK_TONE[checks.dlRcName?.status] || 'stone'}>
                {checks.dlRcName?.status || 'incomplete'}
              </Badge>
            </div>
            <p className="mt-2 text-xs text-stone-700 leading-relaxed">
              {checks.dlRcName?.message || 'Upload DL & RC to verify name match.'}
            </p>
          </div>
        </div>

        {/* Document Switcher Strip */}
        <div className="flex flex-wrap gap-2">
          {items.map((doc, idx) => {
            const v = verdicts[idx];
            const badgeCfg = VERDICT_BADGE[v?.verdict] || VERDICT_BADGE.needs_review;
            const gemInfo = getGeminiBadgeInfo(doc.gemini);
            const selected = idx === selectedIndex;

            return (
              <button
                key={`${idx}-${doc.fileName}`}
                type="button"
                onClick={() => {
                  setSelectedIndex(idx);
                  setCopiedDocText(false);
                }}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                  selected
                    ? 'border-emerald-700 bg-emerald-50 text-stone-900 ring-1 ring-emerald-700'
                    : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                }`}
              >
                <span className="font-semibold">
                  {DOC_TYPE_LABELS[doc.documentType] || doc.documentType}
                </span>
                <Badge tone={badgeCfg.tone}>{badgeCfg.label}</Badge>
                <Badge tone={gemInfo.tone}>
                  {doc.gemini?.used && <Sparkles className="h-2.5 w-2.5" />}
                  {gemInfo.shortLabel}
                </Badge>
                {doc.approval?.approved && (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                )}
              </button>
            );
          })}
        </div>

        {/* Selected Document Detail View */}
        {activeDoc && (
          <div className="space-y-4">
            {/* Active Doc Engine & Approval Header */}
            {activeDoc.status !== 'failed' && (
              <div className="rounded-xl border border-stone-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-stone-900">{activeDoc.fileName}</span>
                  <Badge tone={activeGeminiBadge.tone}>
                    {activeDoc.gemini?.used && <Sparkles className="h-3 w-3" />}
                    <span>{activeGeminiBadge.fullLabel}</span>
                  </Badge>
                  {typeof activeDoc.confidence === 'number' && (
                    <Badge tone={activeDoc.confidence >= 85 ? 'stone' : 'amber'}>
                      Confidence: {activeDoc.confidence}%
                    </Badge>
                  )}
                  {activeDoc.approval?.approved && (
                    <Badge tone="emerald">
                      <CheckCircle2 className="h-3 w-3" />
                      <span>Approved by {activeDoc.approval.approvedBy}</span>
                    </Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(activeDoc.rawText || '');
                        setCopiedDocText(true);
                        setTimeout(() => setCopiedDocText(false), 1600);
                      } catch {
                        // Ignore clipboard permission errors
                      }
                    }}
                  >
                    {copiedDocText ? (
                      <Check className="h-3.5 w-3.5 text-emerald-700" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedDocText ? 'Copied' : 'Copy Text'}</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      downloadTextFile(
                        `${activeDoc.fileName.replace(/\.[^.]+$/, '')}-ocr.txt`,
                        activeDoc.rawText || ''
                      )
                    }
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>TXT</span>
                  </Button>
                  {activeDoc.approval?.approved ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onUnapproveItem(selectedIndex)}
                    >
                      Unapprove Doc
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => onApproveItem(selectedIndex, reviewerName)}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Approve Document</span>
                    </Button>
                  )}
                </div>
              </div>
            )}

            {/* Explicit Gemini API Failure Alert for Active Doc */}
            {activeDoc.gemini?.status === 'failed' && (
              <div
                role="alert"
                className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs sm:text-sm text-rose-900 flex items-start gap-2.5"
              >
                <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">
                    Gemini AI failed on {activeDoc.fileName} — showing Local OCR output
                  </p>
                  <p className="text-xs text-rose-800 mt-0.5">
                    {activeDoc.gemini.error || activeDoc.gemini.message} Review or edit the Raw Text tab, then click <em>Re-extract Fields from Text</em> if needed.
                  </p>
                </div>
              </div>
            )}

            {(activeVerdict?.reasons?.length > 0 || activeDoc.warnings?.length > 0) && (
              <div
                role="alert"
                className={`rounded-xl border px-4 py-3 text-xs sm:text-sm flex items-start gap-2.5 ${
                  activeVerdict?.expired ||
                  activeVerdict?.verdict === 'mismatch' ||
                  activeVerdict?.verdict === 'failed'
                    ? 'border-rose-300 bg-rose-50 text-rose-900'
                    : 'border-amber-200 bg-amber-50 text-amber-900'
                }`}
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">
                    {activeDoc.fileName} ({DOC_TYPE_LABELS[activeDoc.documentType] || activeDoc.documentType})
                  </p>
                  <ul className="list-disc list-inside text-xs mt-1 space-y-0.5">
                    {(activeVerdict?.reasons || []).map((r, i) => (
                      <li key={`r-${i}`}>{r}</li>
                    ))}
                    {(activeDoc.warnings || []).map((w, i) => (
                      <li key={`w-${i}`} className="opacity-90">
                        {w}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {activeDoc.status === 'failed' ? (
              <div className="rounded-xl border border-rose-200 bg-white p-6 text-sm text-rose-800">
                Could not process <strong>{activeDoc.fileName}</strong>: {activeDoc.error}
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-5">
                  <DocumentPreview
                    file={activeEntry?.file}
                    previewUrl={activeEntry?.previewUrl}
                    pageCount={activeDoc.pageCount}
                  />
                </div>
                <div className="lg:col-span-7">
                  <ResultTabs
                    result={activeDoc}
                    editedData={activeDoc.structuredData}
                    editedRawText={activeDoc.rawText}
                    onUpdateField={(key, val) => onUpdateItemField(selectedIndex, key, val)}
                    onUpdateRawText={(nextText, pageNum) =>
                      onUpdateItemRawText(selectedIndex, nextText, pageNum)
                    }
                    onReparseFromRawText={() => onReparseItemRawText(selectedIndex)}
                    reparsing={reparsingIndex === selectedIndex}
                    revealSensitive={revealSensitive}
                    onToggleRevealSensitive={() => setRevealSensitive((v) => !v)}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </AnimatedContent>
  );
}
