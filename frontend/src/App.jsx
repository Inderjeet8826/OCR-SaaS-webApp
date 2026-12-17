import { useState } from 'react';
import { FileStack, FileText } from 'lucide-react';
import { FileUpload } from './components/FileUpload.jsx';
import { Header } from './components/Header.jsx';
import { Hero } from './components/Hero.jsx';
import { OcrResults } from './components/OcrResults.jsx';
import { ProcessingState } from './components/ProcessingState.jsx';
import { TripProgress } from './components/TripProgress.jsx';
import { TripUpload } from './components/TripUpload.jsx';
import { TripVerificationResults } from './components/TripVerificationResults.jsx';
import { useOcr } from './hooks/useOcr.js';
import { useTripBatch } from './hooks/useTripBatch.js';

export default function App() {
  const [workspaceMode, setWorkspaceMode] = useState('trip'); // 'trip' | 'single'

  const single = useOcr();
  const trip = useTripBatch();

  const isTripActive =
    workspaceMode === 'trip' && (trip.entries.length > 0 || Boolean(trip.job));
  const isSingleActive =
    workspaceMode === 'single' && (Boolean(single.file) || Boolean(single.result));

  const showTripResults = workspaceMode === 'trip' && trip.status === 'success' && trip.job;
  const showSingleResults = workspaceMode === 'single' && single.status === 'success' && single.result;

  return (
    <div className="min-h-screen flex flex-col bg-stone-50 text-stone-900 font-sans">
      <Header
        hasActiveDocument={isTripActive || isSingleActive}
        backendHealthy={single.backendHealthy}
        visionFallbackEnabled={single.visionFallbackEnabled}
        onReset={workspaceMode === 'trip' ? trip.resetBatch : single.removeFile}
      />

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pb-16">
        {!showTripResults && !showSingleResults && <Hero />}

        {/* Mode Switcher */}
        {!showTripResults && !showSingleResults && trip.status !== 'processing' && single.status !== 'processing' && (
          <div className="flex justify-center mb-6">
            <div className="inline-flex rounded-lg border border-stone-200 bg-white p-1 shadow-xs">
              <button
                type="button"
                onClick={() => setWorkspaceMode('trip')}
                className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                  workspaceMode === 'trip'
                    ? 'bg-emerald-700 text-white'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <FileStack className="h-4 w-4" />
                Trip Batch Verification
              </button>
              <button
                type="button"
                onClick={() => setWorkspaceMode('single')}
                className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                  workspaceMode === 'single'
                    ? 'bg-emerald-700 text-white'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <FileText className="h-4 w-4" />
                Single Document OCR
              </button>
            </div>
          </div>
        )}

        {/* Trip Multi-Doc Mode */}
        {workspaceMode === 'trip' && (
          <>
            {(trip.status === 'idle' || trip.status === 'error') && (
              <TripUpload
                entries={trip.entries}
                language={trip.language}
                error={trip.error}
                onLanguageChange={trip.setLanguage}
                onAddFiles={trip.addFiles}
                onUpdateHint={trip.updateHint}
                onRemoveEntry={trip.removeEntry}
                onClearAll={trip.resetBatch}
                onStartBatch={trip.startBatch}
              />
            )}

            {trip.status === 'processing' && <TripProgress job={trip.job} />}

            {showTripResults && (
              <div className="pt-8">
                <TripVerificationResults
                  entries={trip.entries}
                  job={trip.job}
                  reverifying={trip.reverifying}
                  reparsingIndex={trip.reparsingIndex}
                  tripApproval={trip.tripApproval}
                  onUpdateItemField={trip.updateItemField}
                  onUpdateItemRawText={trip.updateItemRawText}
                  onReparseItemRawText={trip.reparseItemRawText}
                  onApproveItem={trip.approveItem}
                  onUnapproveItem={trip.unapproveItem}
                  onApproveTripFinal={trip.approveTripFinal}
                  onUnapproveTripFinal={trip.unapproveTripFinal}
                  onReverify={trip.reverifyBatch}
                  onReset={trip.resetBatch}
                />
              </div>
            )}
          </>
        )}

        {/* Single Document Mode */}
        {workspaceMode === 'single' && (
          <>
            {single.status === 'processing' && (
              <div className="mt-2">
                <ProcessingState
                  fileName={single.file?.name}
                  activeStepIndex={single.activeStepIndex}
                />
              </div>
            )}

            {(single.status === 'idle' || single.status === 'error') && (
              <FileUpload
                file={single.file}
                previewUrl={single.previewUrl}
                language={single.language}
                error={single.error}
                onLanguageChange={single.setLanguage}
                onSelectFile={single.selectFile}
                onRemoveFile={single.removeFile}
                onExtract={single.processDocument}
              />
            )}

            {showSingleResults && (
              <div className="pt-8">
                <OcrResults
                  file={single.file}
                  previewUrl={single.previewUrl}
                  result={single.result}
                  editedData={single.editedData}
                  editedRawText={single.editedRawText}
                  approval={single.approval}
                  reparsing={single.reparsing}
                  onUpdateField={single.updateField}
                  onUpdateRawText={single.updateRawText}
                  onReparseFromRawText={single.reparseFromRawText}
                  onApprove={single.approveFinalData}
                  onUnapprove={single.unapproveFinalData}
                  onReset={single.removeFile}
                />
              </div>
            )}
          </>
        )}
      </main>

      <footer className="border-t border-stone-200 bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-stone-500">
          <span>
            DocLens · Hybrid OCR &amp; Trip Document Verification. Temporary files are deleted after processing.
          </span>
          <span>
            Always verify flagged expiry dates, cross-document mismatches, and transaction numbers manually.
          </span>
        </div>
      </footer>
    </div>
  );
}
