import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileCheck2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  downloadTextFile,
  formatDurationMs,
  getGeminiBadgeInfo,
  maskAadhaarDisplay,
} from '../utils/fileHelpers.js';
import { DocumentPreview } from './DocumentPreview.jsx';
import { AnimatedContent } from './react-bits/AnimatedContent.jsx';
import { ResultTabs } from './ResultTabs.jsx';
import { Badge } from './ui/Badge.jsx';
import { Button } from './ui/Button.jsx';

const DOC_TYPE_LABELS = {
  aadhaar: 'Aadhaar Card',
  pan: 'PAN Card',
  invoice: 'Invoice',
  pod: 'POD / Consignment Note',
  insurance: 'Insurance Policy',
  dl: 'Driving Licence',
  rc: 'Registration Certificate (RC)',
  loading_slip: 'Loading Slip',
  trip_bilty: 'Trip Bilty / LR',
  general: 'General Document',
};

export function OcrResults({
  file,
  previewUrl,
  result,
  editedData,
  editedRawText,
  approval,
  reparsing,
  onUpdateField,
  onUpdateRawText,
  onReparseFromRawText,
  onApprove,
  onUnapprove,
  onReset,
}) {
  const [revealSensitive, setRevealSensitive] = useState(false);
  const [copiedMode, setCopiedMode] = useState(null);
  const [reviewerName, setReviewerName] = useState('');

  const isDocumentExpired = result?.structuredData?.isExpired === true;
  const isDocumentActive = result?.structuredData?.isExpired === false;
  const geminiBadge = getGeminiBadgeInfo(result?.gemini);
  const isGeminiFailed = result?.gemini?.status === 'failed';
  const currentRawText =
    typeof editedRawText === 'string' ? editedRawText : result?.rawText || '';

  const buildExportJson = () => {
    const structured = { ...(editedData || {}) };
    if (!revealSensitive && structured.aadhaarNumber) {
      structured.aadhaarNumber = maskAadhaarDisplay(structured.aadhaarNumber);
    }
    return JSON.stringify(
      {
        documentId: result?.documentId,
        fileName: result?.fileName,
        documentType: result?.documentType,
        pageCount: result?.pageCount,
        confidence: result?.confidence,
        needsReview: result?.needsReview,
        processingTime: result?.processingTime,
        gemini: result?.gemini || null,
        approval: approval || null,
        rawText: currentRawText,
        structuredData: structured,
      },
      null,
      2
    );
  };

  const handleCopy = async (mode) => {
    const textToCopy =
      mode === 'json' ? buildExportJson() : currentRawText;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedMode(mode);
      setTimeout(() => setCopiedMode(null), 1800);
    } catch {
      // Fallback ignored if clipboard permission unavailable
    }
  };

  const baseName = (result?.fileName || 'document').replace(/\.[^.]+$/, '');

  return (
    <AnimatedContent>
      <div className="space-y-5">
        {/* Top Action & Metadata Bar */}
        <div className="rounded-xl border border-stone-200 bg-white px-4 py-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <Badge tone="emerald">
              <FileCheck2 className="h-3.5 w-3.5" />
              <span>{DOC_TYPE_LABELS[result?.documentType] || 'Document'}</span>
            </Badge>

            {typeof result?.confidence === 'number' ? (
              <Badge tone={result.confidence >= 85 ? 'stone' : 'amber'}>
                <span>Confidence: {result.confidence}%</span>
              </Badge>
            ) : (
              <Badge tone="stone">
                <span>Selectable PDF Text</span>
              </Badge>
            )}

            <Badge tone="stone">
              <Clock className="h-3 w-3" />
              <span>{formatDurationMs(result?.processingTime)}</span>
            </Badge>

            {isDocumentExpired && (
              <Badge tone="rose">
                <span>Expired</span>
              </Badge>
            )}
            {isDocumentActive && (
              <Badge tone="emerald">
                <span>Valid</span>
              </Badge>
            )}

            <Badge tone={geminiBadge.tone}>
              {result?.gemini?.used && <Sparkles className="h-3 w-3" />}
              <span>{geminiBadge.shortLabel}</span>
            </Badge>

            {approval?.approved && (
              <Badge tone="emerald">
                <CheckCircle2 className="h-3 w-3" />
                <span>Approved</span>
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleCopy('text')}
            >
              {copiedMode === 'text' ? (
                <Check className="h-3.5 w-3.5 text-emerald-700" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copiedMode === 'text' ? 'Copied' : 'Copy Text'}</span>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleCopy('json')}
            >
              {copiedMode === 'json' ? (
                <Check className="h-3.5 w-3.5 text-emerald-700" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copiedMode === 'json' ? 'Copied' : 'Copy JSON'}</span>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                downloadTextFile(`${baseName}-ocr.txt`, currentRawText)
              }
            >
              <Download className="h-3.5 w-3.5" />
              <span>TXT</span>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                downloadTextFile(
                  `${baseName}-structured.json`,
                  buildExportJson(),
                  'application/json;charset=utf-8'
                )
              }
            >
              <Download className="h-3.5 w-3.5" />
              <span>JSON</span>
            </Button>

            <Button variant="primary" size="sm" onClick={onReset}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Upload Another</span>
            </Button>
          </div>
        </div>

        {/* Gemini API Failure Alert */}
        {isGeminiFailed && (
          <div
            role="alert"
            className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3.5 text-sm text-rose-900 flex items-start gap-3"
          >
            <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5 text-rose-600" />
            <div>
              <p className="font-semibold">
                Gemini AI fallback failed — showing Local OCR output
              </p>
              <p className="text-xs text-rose-800 mt-0.5">
                {result?.gemini?.error || result?.gemini?.message} Please inspect and edit Raw Text or Structured Data before approving.
              </p>
            </div>
          </div>
        )}

        {/* Final Approval Bar */}
        <div
          className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
            approval?.approved
              ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
              : 'border-stone-200 bg-white text-stone-800'
          }`}
        >
          {approval?.approved ? (
            <>
              <div className="flex items-center gap-2 text-xs sm:text-sm">
                <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
                <span>
                  <strong>Final Data Approved</strong> by{' '}
                  <strong>{approval.approvedBy}</strong> at{' '}
                  {new Date(approval.approvedAt).toLocaleString()}
                </span>
              </div>
              <Button variant="secondary" size="sm" onClick={onUnapprove}>
                Re-edit / Unapprove
              </Button>
            </>
          ) : (
            <>
              <div className="text-xs text-stone-600">
                Check preview, edit Structured Data or Raw Text if needed, then approve final data.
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
                  onClick={() => onApprove(reviewerName)}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Approve Final Data</span>
                </Button>
              </div>
            </>
          )}
        </div>

        {/* Expired Document Alert Banner */}
        {isDocumentExpired && (
          <div
            role="alert"
            className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3.5 text-sm text-rose-900 flex items-start gap-3"
          >
            <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5 text-rose-600" />
            <div>
              <p className="font-semibold">
                This document cannot be used as it is expired.
              </p>
              <p className="text-xs text-rose-800 mt-0.5">
                Detected expiry date: {result?.structuredData?.expiryDate}. Please upload a valid, unexpired document.
              </p>
            </div>
          </div>
        )}

        {/* Manual Review / Warnings Banner */}
        {(result?.needsReview || (result?.warnings && result.warnings.length > 0)) && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs sm:text-sm flex items-start gap-2.5 ${
              result?.needsReview
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : 'border-stone-200 bg-white text-stone-700'
            }`}
          >
            <AlertTriangle
              className={`h-4 w-4 shrink-0 mt-0.5 ${
                result?.needsReview ? 'text-amber-600' : 'text-stone-500'
              }`}
            />
            <div className="space-y-1">
              {result?.needsReview && (
                <p className="font-medium">
                  Manual review recommended — verify highlighted or missing fields below.
                </p>
              )}
              {result?.warnings?.length > 0 && (
                <ul className="list-disc list-inside text-xs space-y-0.5 opacity-90">
                  {result.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {/* Two-Column Results Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5">
            <DocumentPreview
              file={file}
              previewUrl={previewUrl}
              pageCount={result?.pageCount}
            />
          </div>

          <div className="lg:col-span-7">
            <ResultTabs
              result={{ ...result, approval }}
              editedData={editedData}
              editedRawText={editedRawText}
              onUpdateField={onUpdateField}
              onUpdateRawText={onUpdateRawText}
              onReparseFromRawText={onReparseFromRawText}
              reparsing={reparsing}
              revealSensitive={revealSensitive}
              onToggleRevealSensitive={() => setRevealSensitive((v) => !v)}
            />
          </div>
        </div>
      </div>
    </AnimatedContent>
  );
}
