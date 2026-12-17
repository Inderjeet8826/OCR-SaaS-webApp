import { useState } from 'react';
import { AlertTriangle, Eye, EyeOff, RefreshCw } from 'lucide-react';
import { formatFieldLabel, maskAadhaarDisplay } from '../utils/fileHelpers.js';

const TABS = [
  { id: 'structured', label: 'Structured Data' },
  { id: 'raw', label: 'Raw Text' },
  { id: 'json', label: 'JSON' },
];

export function ResultTabs({
  result,
  editedData,
  editedRawText,
  onUpdateField,
  onUpdateRawText,
  onReparseFromRawText,
  reparsing = false,
  revealSensitive,
  onToggleRevealSensitive,
}) {
  const [activeTab, setActiveTab] = useState('structured');
  const [selectedRawPage, setSelectedRawPage] = useState('all');

  const currentRawText =
    typeof editedRawText === 'string' ? editedRawText : result?.rawText || '';

  const fieldMeta = result?.fieldMeta || {};
  const lowConfidenceSet = new Set(fieldMeta.lowConfidenceFields || []);
  const manualCheckSet = new Set(fieldMeta.manualCheckFields || []);
  const txVerifySet = new Set(fieldMeta.transactionVerifyFields || []);
  const txKeyValueSet = new Set(fieldMeta.transactionVerifyKeyValues || []);
  const validationErrors = fieldMeta.validationErrors || {};
  const fieldConfidence = fieldMeta.fieldConfidence || {};
  const isGeneral = result?.documentType === 'general';

  // Keep internal aadhaarMasked / boolean flags out of text inputs
  const scalarEntries = Object.entries(editedData || {}).filter(
    ([key, val]) =>
      key !== 'aadhaarMasked' &&
      key !== 'isExpired' &&
      !Array.isArray(val) &&
      (val === null || typeof val !== 'object')
  );

  // Build safe JSON preview (respects Aadhaar mask toggle)
  const jsonOutput = (() => {
    const copy = { ...(editedData || {}) };
    if (!revealSensitive && copy.aadhaarNumber) {
      copy.aadhaarNumber = maskAadhaarDisplay(copy.aadhaarNumber);
    }
    return {
      documentType: result?.documentType,
      pageCount: result?.pageCount,
      confidence: result?.confidence,
      needsReview: result?.needsReview,
      gemini: result?.gemini || null,
      approval: result?.approval || null,
      rawText: currentRawText,
      structuredData: copy,
    };
  })();

  return (
    <div className="rounded-xl border border-stone-200 bg-white overflow-hidden">
      {/* Tab Bar */}
      <div
        role="tablist"
        aria-label="Extraction views"
        className="flex items-center border-b border-stone-200 bg-stone-50/70 px-2 pt-2 gap-1"
      >
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2 text-xs sm:text-sm font-medium rounded-t-lg border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-emerald-700 text-emerald-800 bg-white'
                  : 'border-transparent text-stone-600 hover:text-stone-900'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      <div className="p-4 sm:p-5">
        {activeTab === 'structured' && (
          <div className="space-y-4">
            {scalarEntries.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {scalarEntries.map(([key, value]) => {
                  const isAadhaarField = key === 'aadhaarNumber';
                  const isMasked = isAadhaarField && !revealSensitive && Boolean(value);
                  const isLowConf = lowConfidenceSet.has(key);
                  const needsManualCheck = manualCheckSet.has(key);
                  const isTxField = txVerifySet.has(key);
                  const validationErr = validationErrors[key];
                  const confValue = fieldConfidence[key];
                  const isLongField = key === 'address' || key === 'documentSummary';

                  const displayValue =
                    value === null || value === undefined
                      ? ''
                      : isMasked
                        ? maskAadhaarDisplay(value)
                        : String(value);

                  return (
                    <div
                      key={key}
                      className={`${isLongField ? 'sm:col-span-2' : ''} rounded-lg border p-3 transition-colors ${
                        validationErr
                          ? 'border-rose-300 bg-rose-50/40'
                          : isLowConf || needsManualCheck
                            ? 'border-amber-300 bg-amber-50/40'
                            : isTxField
                              ? 'border-sky-300 bg-sky-50/40'
                              : 'border-stone-200 bg-stone-50/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label
                          htmlFor={`field-${key}`}
                          className="text-xs font-medium text-stone-600"
                        >
                          {formatFieldLabel(key)}
                        </label>

                        <div className="flex items-center gap-1.5">
                          {isTxField && (
                            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-sky-100 text-sky-800">
                              Verify #
                            </span>
                          )}
                          {typeof confValue === 'number' && (
                            <span
                              className={`text-[11px] font-mono px-1.5 py-0.5 rounded ${
                                isLowConf
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-stone-200/70 text-stone-600'
                              }`}
                            >
                              {confValue}%
                            </span>
                          )}

                          {isAadhaarField && value && (
                            <button
                              type="button"
                              onClick={onToggleRevealSensitive}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:text-emerald-800 cursor-pointer"
                            >
                              {revealSensitive ? (
                                <>
                                  <EyeOff className="h-3 w-3" />
                                  Hide
                                </>
                              ) : (
                                <>
                                  <Eye className="h-3 w-3" />
                                  Reveal
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      <input
                        id={`field-${key}`}
                        type="text"
                        value={displayValue}
                        readOnly={isMasked || isGeneral}
                        placeholder="Not detected"
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          onUpdateField(key, nextVal === '' ? null : nextVal);
                        }}
                        className={`w-full rounded-md border bg-white px-2.5 py-1.5 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-emerald-600 ${
                          isMasked ? 'font-mono tracking-wider text-stone-700 bg-stone-100' : 'border-stone-300'
                        }`}
                      />

                      {validationErr && (
                        <p className="mt-1.5 flex items-center gap-1 text-xs text-rose-700">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          <span>{validationErr}</span>
                        </p>
                      )}
                      {!validationErr && (isLowConf || needsManualCheck) && (
                        <p className="mt-1.5 text-xs text-amber-800">
                          {value === null || value === undefined
                            ? 'Not reliably extracted — please check and enter manually.'
                            : 'Low OCR confidence — please verify manually.'}
                        </p>
                      )}
                      {!validationErr && !isLowConf && !needsManualCheck && isTxField && (
                        <p className="mt-1.5 text-xs text-sky-800">
                          Transaction number/amount — please verify manually.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Pen-written / Labeled Key-Value Fields (Loading Slip, Trip Bilty, POD, General) */}
            {Array.isArray(editedData?.keyValues) && editedData.keyValues.length > 0 && (
              <div className="rounded-lg border border-stone-200 p-3.5 bg-stone-50/60">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500 mb-2.5">
                  Extracted Label-Value Details
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {editedData.keyValues.map((kv, idx) => {
                    const isTxKv = txKeyValueSet.has(idx);
                    return (
                      <div
                        key={`${kv.key}-${idx}`}
                        className={`rounded-md border p-2.5 ${
                          isTxKv
                            ? 'border-sky-300 bg-sky-50/40'
                            : 'border-stone-200 bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <label className="block text-[11px] font-medium text-stone-500">
                            {kv.key}
                          </label>
                          {isTxKv && (
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-sky-100 text-sky-800">
                              Verify #
                            </span>
                          )}
                        </div>
                        <input
                          type="text"
                          value={kv.value}
                          onChange={(e) => {
                            const nextKvs = editedData.keyValues.map((item, j) =>
                              j === idx ? { ...item, value: e.target.value } : item
                            );
                            onUpdateField('keyValues', nextKvs);
                          }}
                          className="w-full rounded border border-stone-200 bg-white px-2 py-1 text-xs sm:text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                        />
                        {isTxKv && (
                          <p className="mt-1 text-[11px] text-sky-800">
                            Transaction number — verify manually.
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* General Document Headings & Sections */}
            {isGeneral && (
              <div className="space-y-3 pt-1">
                {Array.isArray(editedData?.headings) && editedData.headings.length > 0 && (
                  <div className="rounded-lg border border-stone-200 p-3.5 bg-stone-50/60">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500 mb-2">
                      Detected Headings
                    </h3>
                    <div className="flex flex-wrap gap-1.5">
                      {editedData.headings.map((h, i) => (
                        <span
                          key={`${h}-${i}`}
                          className="rounded-md border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700"
                        >
                          {h}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {Array.isArray(editedData?.sections) && editedData.sections.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                      Document Sections
                    </h3>
                    {editedData.sections.map((sec, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-stone-200 bg-white p-3.5"
                      >
                        {sec.heading && (
                          <p className="text-sm font-semibold text-stone-900 mb-1">
                            {sec.heading}
                          </p>
                        )}
                        <p className="text-xs sm:text-sm text-stone-700 whitespace-pre-wrap leading-relaxed">
                          {sec.content || '—'}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'raw' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-200 bg-stone-50 px-3 py-2">
              <div className="text-xs text-stone-600">
                <span className="font-semibold text-stone-800">Editable Raw Text</span>
                {' — '}fix missing/misread details here, then sync structured fields if needed.
              </div>
              {onReparseFromRawText && (
                <button
                  type="button"
                  onClick={onReparseFromRawText}
                  disabled={reparsing || !currentRawText.trim()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-700 bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${reparsing ? 'animate-spin' : ''}`} />
                  <span>{reparsing ? 'Syncing...' : 'Re-extract Fields from Text'}</span>
                </button>
              )}
            </div>

            {Array.isArray(result?.pages) && result.pages.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedRawPage('all')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer ${
                    selectedRawPage === 'all'
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-stone-600 border-stone-200 hover:bg-stone-50'
                  }`}
                >
                  All Pages
                </button>
                {result.pages.map((p) => (
                  <button
                    key={p.pageNumber}
                    type="button"
                    onClick={() => setSelectedRawPage(p.pageNumber)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer ${
                      selectedRawPage === p.pageNumber
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white text-stone-600 border-stone-200 hover:bg-stone-50'
                    }`}
                  >
                    Page {p.pageNumber} ({p.source === 'pdf-text' ? 'PDF' : 'OCR'})
                  </button>
                ))}
              </div>
            )}

            <textarea
              aria-label="Editable raw OCR text"
              rows={16}
              value={
                selectedRawPage === 'all'
                  ? currentRawText
                  : result?.pages?.find((p) => p.pageNumber === selectedRawPage)?.text || ''
              }
              onChange={(e) => {
                if (onUpdateRawText) {
                  onUpdateRawText(
                    e.target.value,
                    selectedRawPage === 'all' ? null : selectedRawPage
                  );
                }
              }}
              placeholder="No readable text extracted. You can type or paste details here."
              className="w-full rounded-lg border border-stone-300 bg-white p-3.5 text-xs sm:text-sm font-mono text-stone-800 leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-600 resize-y min-h-[300px]"
            />
          </div>
        )}

        {activeTab === 'json' && (
          <pre className="rounded-lg border border-stone-200 bg-stone-900 p-4 text-xs font-mono text-stone-100 whitespace-pre-wrap break-words max-h-[480px] overflow-auto leading-relaxed">
            {JSON.stringify(jsonOutput, null, 2)}
          </pre>
        )}
      </div>
    </div>
  );
}
