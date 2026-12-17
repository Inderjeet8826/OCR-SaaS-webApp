import { AlertCircle, CheckCircle2, Clock, Loader2 } from 'lucide-react';
import { AnimatedContent } from './react-bits/AnimatedContent.jsx';

export function TripProgress({ job }) {
  const total = job?.totalFiles || 0;
  const completed = job?.completedFiles || 0;
  const items = job?.items || [];
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;

  return (
    <AnimatedContent>
      <div className="max-w-2xl mx-auto rounded-xl border border-stone-200 bg-white p-6 sm:p-8 shadow-xs space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-stone-900">
              Verifying trip documents
            </h2>
            <p className="text-xs text-stone-500 mt-0.5">
              Extracting OCR fields, checking expiry dates, and cross-verifying names &amp; vehicle numbers.
            </p>
          </div>
          <span className="text-xs font-mono font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1 shrink-0">
            {completed} / {total} done
          </span>
        </div>

        <div className="h-2 w-full overflow-hidden rounded-full bg-stone-100">
          <div
            className="h-full rounded-full bg-emerald-700 transition-all duration-300"
            style={{ width: `${Math.max(pct, 6)}%` }}
          />
        </div>

        <ul className="space-y-2.5">
          {items.map((item) => (
            <li
              key={`${item.index}-${item.fileName}`}
              className="flex items-center justify-between gap-3 rounded-lg border border-stone-200 bg-stone-50/70 px-3.5 py-2.5 text-sm"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {item.status === 'completed' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                ) : item.status === 'failed' ? (
                  <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
                ) : item.status === 'processing' ? (
                  <Loader2 className="h-4 w-4 text-emerald-700 animate-spin shrink-0" />
                ) : (
                  <Clock className="h-4 w-4 text-stone-400 shrink-0" />
                )}
                <span className="truncate font-medium text-stone-800">
                  {item.fileName}
                </span>
              </div>

              <span className="text-xs font-medium text-stone-500 capitalize shrink-0">
                {item.status === 'completed'
                  ? item.documentType?.replace('_', ' ')
                  : item.status}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </AnimatedContent>
  );
}
