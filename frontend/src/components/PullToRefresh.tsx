import React, { useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { hapticLight } from '../lib/haptics';

interface PullToRefreshProps {
  onRefresh: () => Promise<void> | void;
  children: React.ReactNode;
  className?: string;
}

const THRESHOLD = 62;
const MAX_PULL = 96;

/**
 * Contenedor táctil pull-to-refresh ligero para Android WebView.
 * Solo se activa cuando el scroll padre está completamente arriba (scrollTop <= 2).
 */
export const PullToRefresh: React.FC<PullToRefreshProps> = ({ onRefresh, children, className = '' }) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const startYRef = useRef<number | null>(null);
  const thresholdHitRef = useRef(false);
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const isAtTop = (): boolean => {
    let el: HTMLElement | null = rootRef.current;
    while (el) {
      if (el.scrollTop > 2) return false;
      el = el.parentElement;
    }
    return window.scrollY <= 2;
  };

  const onTouchStart = (e: React.TouchEvent) => {
    if (refreshing || e.touches.length !== 1 || !isAtTop()) {
      startYRef.current = null;
      return;
    }
    startYRef.current = e.touches[0].clientY;
    thresholdHitRef.current = false;
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (startYRef.current === null || refreshing) return;
    const dy = e.touches[0].clientY - startYRef.current;
    if (dy <= 0) {
      setPull(0);
      return;
    }
    const damped = Math.min(MAX_PULL, Math.round(dy * 0.45));
    if (damped >= THRESHOLD && !thresholdHitRef.current) {
      thresholdHitRef.current = true;
      hapticLight();
    }
    setPull(damped);
  };

  const onTouchEnd = () => {
    if (startYRef.current === null) return;
    startYRef.current = null;
    if (pull >= THRESHOLD && !refreshing) {
      setRefreshing(true);
      setPull(48);
      Promise.resolve(onRefresh())
        .catch(() => {})
        .finally(() => {
          window.setTimeout(() => {
            setRefreshing(false);
            setPull(0);
          }, 320);
        });
    } else {
      setPull(0);
    }
  };

  return (
    <div
      ref={rootRef}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      className={className}
    >
      {(pull > 4 || refreshing) && (
        <div
          style={{ height: refreshing ? 40 : Math.min(44, pull * 0.65) }}
          className="flex items-center justify-center overflow-hidden transition-[height] duration-150"
          aria-live="polite"
        >
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white border border-[#d8e2ff] text-[10px] font-black text-[#1a3bb0] shadow-xs">
            <RefreshCw size={12} className={refreshing ? 'motion-safe:animate-spin' : ''} />
            {refreshing ? 'Actualizando…' : pull >= THRESHOLD ? 'Suelta para actualizar' : 'Desliza para actualizar'}
          </span>
        </div>
      )}
      {children}
    </div>
  );
};
