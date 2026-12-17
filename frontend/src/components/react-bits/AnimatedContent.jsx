import { useEffect, useState } from 'react';

/**
 * React Bits-inspired AnimatedContent wrapper for purposeful state/section entrances.
 */
export function AnimatedContent({ children, className = '' }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div
      className={`transition-all duration-300 ease-out ${
        mounted ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
      } ${className}`}
    >
      {children}
    </div>
  );
}
