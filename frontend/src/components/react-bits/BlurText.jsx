import { useEffect, useState } from 'react';

/**
 * React Bits-inspired BlurText component: reveals heading words smoothly from blur to crisp focus.
 */
export function BlurText({ text, className = '', delayMs = 45 }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  const words = text.split(' ');

  return (
    <span className={`inline-flex flex-wrap ${className}`} aria-label={text}>
      {words.map((word, idx) => (
        <span
          key={`${word}-${idx}`}
          style={{ transitionDelay: `${idx * delayMs}ms` }}
          className={`inline-block mr-[0.26em] transition-all duration-500 ease-out ${
            visible
              ? 'opacity-100 blur-none translate-y-0'
              : 'opacity-0 blur-[6px] translate-y-1.5'
          }`}
        >
          {word}
        </span>
      ))}
    </span>
  );
}
