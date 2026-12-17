const VARIANTS = {
  primary:
    'bg-emerald-700 text-white hover:bg-emerald-800 border border-emerald-700 shadow-xs disabled:bg-stone-300 disabled:border-stone-300 disabled:text-stone-500',
  secondary:
    'bg-white text-stone-800 hover:bg-stone-100 border border-stone-300 shadow-xs disabled:opacity-50',
  ghost:
    'bg-transparent text-stone-600 hover:text-stone-900 hover:bg-stone-100 border border-transparent',
};

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  ...props
}) {
  const sizes = {
    sm: 'px-2.5 py-1.5 text-xs',
    md: 'px-4 py-2 text-sm',
    lg: 'px-5 py-2.5 text-sm',
  };

  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors cursor-pointer disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-1 ${VARIANTS[variant] || VARIANTS.primary} ${sizes[size] || sizes.md} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
