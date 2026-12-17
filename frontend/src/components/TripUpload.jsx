import { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileUp,
  Languages,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { formatFileSize } from '../utils/fileHelpers.js';
import { AnimatedContent } from './react-bits/AnimatedContent.jsx';
import { SpotlightCard } from './react-bits/SpotlightCard.jsx';
import { Button } from './ui/Button.jsx';

const TRIP_SLOTS = [
  { value: 'insurance', label: 'Insurance' },
  { value: 'dl', label: 'Driving Licence' },
  { value: 'rc', label: 'RC' },
  { value: 'loading_slip', label: 'Loading Slip' },
  { value: 'trip_bilty', label: 'Trip Bilty' },
  { value: 'pod', label: 'POD' },
];

const HINT_OPTIONS = [
  { value: 'auto', label: 'Auto-detect' },
  ...TRIP_SLOTS,
  { value: 'general', label: 'Other / General' },
];

const LANGUAGE_OPTIONS = [
  { value: 'eng+hin', label: 'English + Hindi' },
  { value: 'eng', label: 'English only' },
  { value: 'hin', label: 'Hindi only' },
];

export function TripUpload({
  entries,
  language,
  error,
  onLanguageChange,
  onAddFiles,
  onUpdateHint,
  onRemoveEntry,
  onClearAll,
  onStartBatch,
}) {
  const inputRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);

  const taggedTypes = new Set(entries.map((e) => e.hint).filter((h) => h !== 'auto'));

  return (
    <AnimatedContent>
      <div className="max-w-4xl mx-auto space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
          >
            <AlertCircle className="h-4.5 w-4.5 shrink-0 mt-0.5 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        {/* Expected 6 Trip Document Types Checklist */}
        <div className="rounded-xl border border-stone-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-stone-600">
            Trip Checklist:
          </span>
          <div className="flex flex-wrap gap-1.5">
            {TRIP_SLOTS.map((slot) => {
              const tagged = taggedTypes.has(slot.value);
              return (
                <span
                  key={slot.value}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${
                    tagged
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-stone-200 bg-stone-50 text-stone-600'
                  }`}
                >
                  {tagged && <CheckCircle2 className="h-3 w-3 text-emerald-700" />}
                  {slot.label}
                </span>
              );
            })}
          </div>
        </div>

        <SpotlightCard
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setIsDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (e.dataTransfer?.files?.length) {
              onAddFiles(e.dataTransfer.files);
            }
          }}
          className={`rounded-xl border-2 border-dashed bg-white transition-colors ${
            isDragging
              ? 'border-emerald-600 bg-emerald-50/40'
              : 'border-stone-300 hover:border-stone-400'
          }`}
        >
          <div className="px-6 py-9 flex flex-col items-center text-center">
            <div className="h-11 w-11 rounded-xl border border-stone-200 bg-stone-50 flex items-center justify-center text-emerald-700 mb-3">
              <UploadCloud className="h-5.5 w-5.5" />
            </div>

            <h2 className="text-base font-semibold text-stone-900">
              Drop trip documents together (up to 10 files)
            </h2>
            <p className="text-sm text-stone-500 mt-1 max-w-lg">
              Upload Insurance, Driving Licence, RC, Loading Slip, Trip Bilty, and POD at once to extract fields, check expiry, and cross-verify names &amp; vehicle numbers.
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <input
                ref={inputRef}
                type="file"
                multiple
                accept=".jpg,.jpeg,.png,.webp,.pdf"
                onChange={(e) => {
                  if (e.target.files?.length) onAddFiles(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
                aria-label="Upload trip documents"
              />
              <Button onClick={() => inputRef.current?.click()}>
                <FileUp className="h-4 w-4" />
                {entries.length > 0 ? 'Add more files' : 'Select files'}
              </Button>

              <label className="inline-flex items-center gap-2 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-700">
                <Languages className="h-4 w-4 text-stone-500" />
                <select
                  value={language}
                  onChange={(e) => onLanguageChange(e.target.value)}
                  className="bg-transparent text-sm font-medium text-stone-800 focus:outline-none cursor-pointer"
                >
                  {LANGUAGE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        </SpotlightCard>

        {entries.length > 0 && (
          <div className="rounded-xl border border-stone-200 bg-white p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-stone-900">
                Queued Documents ({entries.length})
              </h3>
              <button
                type="button"
                onClick={onClearAll}
                className="inline-flex items-center gap-1 text-xs font-medium text-stone-500 hover:text-rose-700 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear all
              </button>
            </div>

            <div className="divide-y divide-stone-100 rounded-lg border border-stone-200">
              {entries.map((entry, idx) => (
                <div
                  key={entry.id}
                  className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="text-xs font-mono text-stone-400 w-5">
                      {idx + 1}.
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-stone-900 truncate max-w-[220px] sm:max-w-xs">
                        {entry.file.name}
                      </p>
                      <p className="text-xs font-mono text-stone-500">
                        {formatFileSize(entry.file.size)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      value={entry.hint}
                      onChange={(e) => onUpdateHint(entry.id, e.target.value)}
                      aria-label={`Document type for ${entry.file.name}`}
                      className="rounded-md border border-stone-300 bg-stone-50 px-2.5 py-1 text-xs font-medium text-stone-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    >
                      {HINT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => onRemoveEntry(entry.id)}
                      aria-label={`Remove ${entry.file.name}`}
                      className="p-1.5 rounded-md text-stone-400 hover:text-rose-700 hover:bg-stone-100 cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <Button size="lg" onClick={onStartBatch}>
                Verify Trip Documents ({entries.length})
                <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </AnimatedContent>
  );
}
