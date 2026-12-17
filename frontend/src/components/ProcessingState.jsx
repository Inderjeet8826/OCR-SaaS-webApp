import { PROCESSING_STEPS } from '../hooks/useOcr.js';
import { AnimatedContent } from './react-bits/AnimatedContent.jsx';
import { ProcessingStepper } from './react-bits/ProcessingStepper.jsx';

export function ProcessingState({ fileName, activeStepIndex }) {
  return (
    <AnimatedContent>
      <div className="max-w-xl mx-auto rounded-xl border border-stone-200 bg-white p-6 sm:p-8 shadow-xs">
        <div className="flex items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="text-base font-semibold text-stone-900">
              Analyzing document
            </h2>
            <p className="text-xs text-stone-500 mt-0.5 truncate max-w-xs sm:max-w-sm">
              {fileName}
            </p>
          </div>
          <span className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1">
            Running locally
          </span>
        </div>

        {/* Indeterminate progress indicator (never fake percentages) */}
        <div
          className="h-1.5 w-full overflow-hidden rounded-full bg-stone-100 mb-6"
          role="progressbar"
          aria-valuetext="Processing document"
        >
          <div className="h-full w-2/5 rounded-full bg-emerald-700 animate-[indeterminate_1.4s_ease-in-out_infinite]" />
        </div>

        <ProcessingStepper
          steps={PROCESSING_STEPS}
          activeStepIndex={activeStepIndex}
        />
      </div>
    </AnimatedContent>
  );
}
