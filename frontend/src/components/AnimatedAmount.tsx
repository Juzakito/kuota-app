import React, { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';

interface AnimatedAmountProps {
  cents: number;
  prefix?: string;
  durationMs?: number;
  className?: string;
}

const formatPen = (cents: number, prefix: string) =>
  `${prefix}${(cents / 100).toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;

/**
 * Contador numérico suave para montos en soles (60fps con rAF, respeta prefers-reduced-motion).
 */
export const AnimatedAmount: React.FC<AnimatedAmountProps> = ({
  cents,
  prefix = 'S/ ',
  durationMs = 420,
  className = ''
}) => {
  const reduced = useReducedMotion();
  const safeTarget = Number.isFinite(cents) ? cents : 0;
  const [display, setDisplay] = useState<number>(safeTarget);
  const prevRef = useRef<number>(safeTarget);

  useEffect(() => {
    if (reduced) {
      prevRef.current = safeTarget;
      return;
    }
    const from = prevRef.current;
    const to = safeTarget;
    if (from === to) return;

    let rafId = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      // Cubic ease-out: rápido al inicio, aterrizaje limpio y preciso
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(from + (to - from) * eased));
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        prevRef.current = to;
        setDisplay(to);
      }
    };
    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
      prevRef.current = to;
    };
  }, [safeTarget, durationMs, reduced]);

  return <span className={`tabular-nums ${className}`}>{formatPen(reduced ? safeTarget : display, prefix)}</span>;
};
