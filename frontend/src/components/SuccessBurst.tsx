import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { CheckCircle2 } from 'lucide-react';

interface SuccessBurstProps {
  size?: 'md' | 'lg';
}

const CONFETTI_DOTS = [
  { angle: 0, dist: 38, color: '#10b981', size: 6 },
  { angle: 45, dist: 42, color: '#1a3bb0', size: 5 },
  { angle: 90, dist: 36, color: '#f59e0b', size: 6 },
  { angle: 135, dist: 42, color: '#34d399', size: 5 },
  { angle: 180, dist: 38, color: '#3b82f6', size: 6 },
  { angle: 225, dist: 42, color: '#10b981', size: 5 },
  { angle: 270, dist: 36, color: '#6366f1', size: 6 },
  { angle: 315, dist: 42, color: '#f59e0b', size: 5 }
];

/**
 * Celebración fintech ligera (GPU-composited) para pagos confirmados.
 * Respeta prefers-reduced-motion sin bloquear el hilo principal.
 */
export const SuccessBurst: React.FC<SuccessBurstProps> = ({ size = 'lg' }) => {
  const reduced = useReducedMotion();
  const dim = size === 'lg' ? 'w-16 h-16' : 'w-14 h-14';
  const iconSize = size === 'lg' ? 34 : 30;

  return (
    <div className={`relative mx-auto flex items-center justify-center ${dim}`} aria-hidden="true">
      {!reduced && (
        <>
          {/* Onda expansiva esmeralda */}
          <motion.span
            initial={{ scale: 0.7, opacity: 0.75 }}
            animate={{ scale: 1.75, opacity: 0 }}
            transition={{ duration: 0.75, ease: 'easeOut' }}
            className="absolute inset-0 rounded-full border-2 border-emerald-400 pointer-events-none"
          />
          <motion.span
            initial={{ scale: 0.7, opacity: 0.5 }}
            animate={{ scale: 1.45, opacity: 0 }}
            transition={{ duration: 0.65, delay: 0.12, ease: 'easeOut' }}
            className="absolute inset-0 rounded-full bg-emerald-400/25 pointer-events-none"
          />
          {/* Destellos radiales */}
          {CONFETTI_DOTS.map((d) => {
            const rad = (d.angle * Math.PI) / 180;
            const x = Math.round(Math.cos(rad) * d.dist);
            const y = Math.round(Math.sin(rad) * d.dist);
            return (
              <motion.span
                key={d.angle}
                initial={{ x: 0, y: 0, scale: 0, opacity: 1 }}
                animate={{ x, y, scale: [0, 1.15, 0.7], opacity: [1, 1, 0] }}
                transition={{ duration: 0.65, delay: 0.08, ease: 'easeOut' }}
                style={{ width: d.size, height: d.size, backgroundColor: d.color }}
                className="absolute rounded-full pointer-events-none"
              />
            );
          })}
        </>
      )}

      <motion.div
        initial={reduced ? false : { scale: 0.4, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 420, damping: 20 }}
        className={`${dim} rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-lg shadow-emerald-600/30`}
      >
        <CheckCircle2 size={iconSize} strokeWidth={2.4} />
      </motion.div>
    </div>
  );
};
