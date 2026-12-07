import React, { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';

interface AnimatedAmountProps {
  cents: number;
  prefix?: string;
  durationMs?: number;
  decimals?: 0 | 2;
  className?: string;
}

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

const formatPen = (cents: number, prefix: string, decimals: 0 | 2) =>
  `${prefix}${(cents / 100).toLocaleString('es-PE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  })}`;

/**
 * Odómetro numérico vertical por dígitos (60/120fps vía GPU transform, tabular-nums).
 * Respeta prefers-reduced-motion renderizando el monto directo sin desplazamiento.
 */
export const AnimatedAmount: React.FC<AnimatedAmountProps> = ({
  cents,
  prefix = 'S/ ',
  durationMs = 520,
  decimals = 2,
  className = ''
}) => {
  const reduced = useReducedMotion();
  const safeTarget = Number.isFinite(cents) ? cents : 0;
  const formatted = formatPen(safeTarget, prefix, decimals);
  const [mounted, setMounted] = useState(false);
  const prevLenRef = useRef(formatted.length);

  useEffect(() => {
    prevLenRef.current = formatted.length;
    if (reduced) return;
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, [formatted.length, reduced]);

  if (reduced) {
    return <span className={`tabular-nums ${className}`}>{formatted}</span>;
  }

  const chars = Array.from(formatted);
  return (
    <span className={`inline-flex items-baseline tabular-nums leading-[1.15] ${className}`} aria-label={formatted}>
      {chars.map((ch, idx) => {
        const isDigit = ch >= '0' && ch <= '9';
        if (!isDigit) {
          return (
            <span key={`s-${idx}-${ch}`} aria-hidden="true" className="inline-block whitespace-pre">
              {ch}
            </span>
          );
        }
        const digit = mounted ? Number(ch) : 0;
        const delayMs = Math.min(180, idx * 24);
        return (
          <span
            key={`d-${chars.length - idx}`}
            aria-hidden="true"
            className="inline-block h-[1.15em] overflow-hidden align-bottom"
          >
            <span
              className="flex flex-col will-change-transform"
              style={{
                transform: `translate3d(0, -${digit * 1.15}em, 0)`,
                transitionProperty: 'transform',
                transitionDuration: `${durationMs}ms`,
                transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
                transitionDelay: `${delayMs}ms`
              }}
            >
              {DIGITS.map((d) => (
                <span key={d} className="block h-[1.15em] leading-[1.15em] text-center">
                  {d}
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
};
