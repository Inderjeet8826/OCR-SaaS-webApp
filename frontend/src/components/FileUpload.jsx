import { useRef, useState } from 'react';
import { AlertCircle, ArrowRight, FileUp, Languages, Trash2, UploadCloud } from 'lucide-react';
import { formatFileSize } from '../utils/fileHelpers.js';
import { DocumentPreview } from './DocumentPreview.jsx';
import { AnimatedContent } from './react-bits/AnimatedContent.jsx';
import { SpotlightCard } from './react-bits/SpotlightCard.jsx';
import { Button } from './ui/Button.jsx';

const LANGUAGE_OPTIONS = [
  { value: 'eng+hin', label: 'English + Hindi' },
  { value: 'eng', label: 'English only' },
  { value: 'hin', label: 'Hindi only' },
];

export function FileUpload({
  file,
  previewUrl,
  language,
  error,
  onLanguageChange,
  onSelectFile,
  onRemoveFile,
  onExtract,
}) {
  const inputRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = e.dataTransfer?.files?.[0];
    if (dropped) {
      onSelectFile(dropped);
    }
  };

  const handleFileChange = (e) => {
    const selected = e.target.files?.[0];
    if (selected) {
      onSelectFile(selected);
    }
    e.target.value = '';
  };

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

        {!file ? (
          <SpotlightCard
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`rounded-xl border-2 border-dashed bg-white transition-colors ${
              isDragging
                ? 'border-emerald-600 bg-emerald-50/40'
                : 'border-stone-300 hover:border-stone-400'
            }`}
          >
            <div className="px-6 py-12 sm:py-14 flex flex-col items-center text-center">
              <div className="h-12 w-12 rounded-xl border border-stone-200 bg-stone-50 flex items-center justify-center text-emerald-700 mb-4">
                <UploadCloud className="h-6 w-6" />
              </div>

              <h2 className="text-base font-semibold text-stone-900">
                Drop a document here to extract text
              </h2>
              <p className="text-sm text-stone-500 mt-1 max-w-md">
                Supports Aadhaar cards, PAN cards, GST invoices, and general
                documents or multi-page PDFs.
              </p>

              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <input
                  ref={inputRef}
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.pdf"
                  onChange={handleFileChange}
                  className="hidden"
                  aria-label="Upload document file"
                />
                <Button onClick={() => inputRef.current?.click()}>
                  <FileUp className="h-4 w-4" />
                  Browse file
                </Button>

                <label className="inline-flex items-center gap-2 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-700">
                  <Languages className="h-4 w-4 text-stone-500" />
                  <span className="sr-only">OCR Language</span>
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

              <p className="mt-5 text-xs text-stone-400">
                JPG, JPEG, PNG, WEBP, or PDF · Max 10 MB · Up to 10 PDF pages
              </p>
            </div>
          </SpotlightCard>
        ) : (
          <div className="rounded-xl border border-stone-200 bg-white p-5 sm:p-6 shadow-xs">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
              <div className="md:col-span-6">
                <DocumentPreview file={file} previewUrl={previewUrl} compact />
              </div>

              <div className="md:col-span-6 flex flex-col justify-between space-y-5">
                <div>
                  <h2 className="text-base font-semibold text-stone-900">
                    Ready to process
                  </h2>
                  <p className="text-sm text-stone-500 mt-1">
                    Confirm your document preview and OCR language preference
                    before running extraction.
                  </p>

                  <dl className="mt-4 divide-y divide-stone-100 rounded-lg border border-stone-200 bg-stone-50/70 text-sm">
                    <div className="px-3.5 py-2.5 flex justify-between gap-4">
                      <dt className="text-stone-500">File name</dt>
                      <dd className="font-medium text-stone-900 truncate max-w-[200px]">
                        {file.name}
                      </dd>
                    </div>
                    <div className="px-3.5 py-2.5 flex justify-between gap-4">
                      <dt className="text-stone-500">Size</dt>
                      <dd className="font-mono text-stone-800">
                        {formatFileSize(file.size)}
                      </dd>
                    </div>
                    <div className="px-3.5 py-2.5 flex items-center justify-between gap-4">
                      <dt className="text-stone-500">OCR language</dt>
                      <dd>
                        <select
                          value={language}
                          onChange={(e) => onLanguageChange(e.target.value)}
                          className="rounded-md border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                        >
                          {LANGUAGE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Button onClick={onExtract} size="lg" className="flex-1 sm:flex-initial">
                    Extract Text
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                  <Button variant="secondary" size="lg" onClick={onRemoveFile}>
                    <Trash2 className="h-4 w-4 text-stone-500" />
                    Remove
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </AnimatedContent>
  );
}
