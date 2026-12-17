import { RotateCcw, ShieldCheck } from 'lucide-react';
import { Badge } from './ui/Badge.jsx';
import { Button } from './ui/Button.jsx';

export function Header({
  hasActiveDocument,
  backendHealthy,
  visionFallbackEnabled,
  onReset,
}) {
  return (
    <header className="border-b border-stone-200 bg-white/95 sticky top-0 z-30">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-lg bg-emerald-700 text-white flex items-center justify-center shrink-0">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="h-4.5 w-4.5"
              aria-hidden="true"
            >
              <path d="M4 7V5a1 1 0 0 1 1-1h2" strokeLinecap="round" />
              <path d="M20 7V5a1 1 0 0 0-1-1h-2" strokeLinecap="round" />
              <path d="M4 17v2a1 1 0 0 0 1 1h2" strokeLinecap="round" />
              <path d="M20 17v2a1 1 0 0 1-1 1h-2" strokeLinecap="round" />
              <path d="M8 9h8M8 12h8M8 15h5" strokeLinecap="round" />
            </svg>
          </div>
          <div className="flex items-baseline gap-2.5">
            <span className="text-base font-semibold tracking-tight text-stone-900">
              DocLens
            </span>
            <span className="hidden sm:inline text-xs text-stone-500">
              Document Intelligence
            </span>
          </div>
        </div>

        <nav className="flex items-center gap-3" aria-label="Primary">
          <Badge tone={backendHealthy === false ? 'rose' : 'emerald'}>
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>
              {backendHealthy === false
                ? 'Backend Offline'
                : visionFallbackEnabled
                  ? 'Hybrid OCR · Local + Vision'
                  : 'Local OCR · No External APIs'}
            </span>
          </Badge>

          {hasActiveDocument && (
            <Button variant="secondary" size="sm" onClick={onReset}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New Document</span>
            </Button>
          )}
        </nav>
      </div>
    </header>
  );
}
