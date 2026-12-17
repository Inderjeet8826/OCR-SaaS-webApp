import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Image as ImageIcon,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { formatFileSize } from '../utils/fileHelpers.js';

export function DocumentPreview({
  file,
  previewUrl,
  pageCount: knownPageCount = null,
  compact = false,
}) {
  const isPdf =
    file?.type === 'application/pdf' ||
    file?.name?.toLowerCase().endsWith('.pdf');

  const [zoom, setZoom] = useState(1);
  const [pdfPageCount, setPdfPageCount] = useState(knownPageCount || 1);
  const [currentPage, setCurrentPage] = useState(1);
  const [pdfError, setPdfError] = useState(null);
  const [pdfLoading, setPdfLoading] = useState(false);

  const canvasRef = useRef(null);
  const pdfDocRef = useRef(null);

  useEffect(() => {
    setZoom(1);
    setCurrentPage(1);
    setPdfError(null);
  }, [previewUrl]);

  // Lazy-load pdfjs-dist and render PDF preview pages on canvas
  useEffect(() => {
    if (!isPdf || !previewUrl) return undefined;

    let cancelled = false;
    setPdfLoading(true);
    setPdfError(null);

    (async () => {
      try {
        const pdfjsLib = await import('pdfjs-dist');
        pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

        const loadingTask = pdfjsLib.getDocument({ url: previewUrl });
        const doc = await loadingTask.promise;
        if (cancelled) {
          await doc.destroy();
          return;
        }
        pdfDocRef.current = doc;
        setPdfPageCount(doc.numPages);
        setPdfLoading(false);
      } catch {
        if (!cancelled) {
          setPdfError('Unable to render PDF preview in browser.');
          setPdfLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (pdfDocRef.current) {
        pdfDocRef.current.destroy().catch(() => {});
        pdfDocRef.current = null;
      }
    };
  }, [isPdf, previewUrl]);

  useEffect(() => {
    if (!isPdf || pdfLoading || pdfError || !pdfDocRef.current || !canvasRef.current) {
      return undefined;
    }

    let cancelled = false;
    let renderTask = null;

    (async () => {
      try {
        const page = await pdfDocRef.current.getPage(currentPage);
        if (cancelled) return;

        const viewport = page.getViewport({ scale: 1.35 * zoom });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const context = canvas.getContext('2d');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);

        renderTask = page.render({ canvasContext: context, viewport });
        await renderTask.promise;
      } catch (err) {
        if (err?.name !== 'RenderingCancelledException' && !cancelled) {
          setPdfError('Could not display this PDF page.');
        }
      }
    })();

    return () => {
      cancelled = true;
      if (renderTask) {
        renderTask.cancel();
      }
    };
  }, [isPdf, pdfLoading, pdfError, currentPage, zoom, pdfPageCount]);

  const totalPages = knownPageCount || pdfPageCount;
  const maxHeightClass = compact ? 'h-64' : 'h-[460px] lg:h-[560px]';

  return (
    <div className="rounded-xl border border-stone-200 bg-white overflow-hidden flex flex-col">
      {/* Preview Toolbar */}
      <div className="px-3.5 py-2.5 border-b border-stone-200 bg-stone-50/80 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isPdf ? (
            <FileText className="h-4 w-4 text-emerald-700 shrink-0" />
          ) : (
            <ImageIcon className="h-4 w-4 text-emerald-700 shrink-0" />
          )}
          <span className="text-xs font-medium text-stone-700 truncate">
            Document Preview
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {isPdf && totalPages > 1 && (
            <div className="flex items-center gap-1 mr-1.5 border-r border-stone-200 pr-2">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage <= 1}
                aria-label="Previous page"
                className="p-1 rounded hover:bg-stone-200/70 disabled:opacity-40 text-stone-700 cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="text-xs font-mono text-stone-600 tabular-nums px-1">
                {currentPage}/{totalPages}
              </span>
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage >= totalPages}
                aria-label="Next page"
                className="p-1 rounded hover:bg-stone-200/70 disabled:opacity-40 text-stone-700 cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            disabled={zoom <= 0.5}
            aria-label="Zoom out"
            className="p-1 rounded hover:bg-stone-200/70 disabled:opacity-40 text-stone-700 cursor-pointer disabled:cursor-not-allowed"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="text-xs font-mono text-stone-600 w-10 text-center tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
            disabled={zoom >= 2.5}
            aria-label="Zoom in"
            className="p-1 rounded hover:bg-stone-200/70 disabled:opacity-40 text-stone-700 cursor-pointer disabled:cursor-not-allowed"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            aria-label="Reset zoom"
            title="Reset zoom"
            className="p-1 rounded hover:bg-stone-200/70 text-stone-600 cursor-pointer"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Preview Viewport */}
      <div
        className={`${maxHeightClass} overflow-auto bg-stone-100/80 p-4 flex items-start justify-center`}
      >
        {isPdf ? (
          pdfError ? (
            <div className="my-auto text-center text-xs text-stone-500">
              {pdfError}
            </div>
          ) : pdfLoading ? (
            <div className="my-auto text-xs text-stone-500">
              Loading PDF preview...
            </div>
          ) : (
            <canvas
              ref={canvasRef}
              className="shadow-sm border border-stone-200 bg-white max-w-none rounded"
            />
          )
        ) : (
          <img
            src={previewUrl}
            alt={file?.name || 'Uploaded document preview'}
            style={{ transform: `scale(${zoom})`, transformOrigin: 'top center' }}
            className="max-w-full rounded border border-stone-200 bg-white shadow-xs transition-transform duration-150"
          />
        )}
      </div>

      {/* File Info Footer */}
      {file && (
        <div className="px-3.5 py-2.5 border-t border-stone-200 bg-white flex items-center justify-between gap-3 text-xs text-stone-500">
          <span className="truncate font-medium text-stone-700">{file.name}</span>
          <span className="shrink-0 font-mono">
            {formatFileSize(file.size)}
            {isPdf && totalPages ? ` · ${totalPages}p` : ''}
          </span>
        </div>
      )}
    </div>
  );
}
