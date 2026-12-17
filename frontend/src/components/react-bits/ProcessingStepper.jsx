import { Check, Loader2 } from 'lucide-react';

/**
 * React Bits-inspired Stepper component for OCR processing stages.
 */
export function ProcessingStepper({ steps, activeStepIndex }) {
  return (
    <ol className="space-y-3" aria-label="Processing progress">
      {steps.map((step, index) => {
        const isDone = index < activeStepIndex;
        const isCurrent = index === activeStepIndex;

        return (
          <li
            key={step.id}
            className={`flex items-start gap-3 rounded-lg border px-3.5 py-2.5 transition-colors ${
              isCurrent
                ? 'border-emerald-200 bg-emerald-50/70'
                : isDone
                  ? 'border-stone-200 bg-white'
                  : 'border-stone-100 bg-stone-50/70 opacity-60'
            }`}
          >
            <span
              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-medium ${
                isDone
                  ? 'bg-emerald-700 text-white'
                  : isCurrent
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-stone-200 text-stone-600'
              }`}
            >
              {isDone ? (
                <Check className="h-3.5 w-3.5" />
              ) : isCurrent ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                index + 1
              )}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium text-stone-900">{step.label}</p>
              <p className="text-xs text-stone-500">{step.description}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
