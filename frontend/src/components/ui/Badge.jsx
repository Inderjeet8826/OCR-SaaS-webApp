const TONES = {
  stone: 'bg-stone-100 text-stone-700 border-stone-200',
  emerald: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  rose: 'bg-rose-50 text-rose-800 border-rose-200',
};

export function Badge({ children, tone = 'stone', className = '' }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-xs font-medium ${TONES[tone] || TONES.stone} ${className}`}
    >
      {children}
    </span>
  );
}
