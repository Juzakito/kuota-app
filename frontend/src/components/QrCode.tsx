import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/**
 * QR generado en el dispositivo con visor reticle animado (estilo QR Scan).
 * El link de cobro nunca se envía a ningún servicio externo para dibujarlo.
 */
export const QrCode: React.FC<{
  value: string;
  size?: number;
  label: string;
  scanFrame?: boolean;
}> = ({ value, size = 160, label, scanFrame = true }) => {
  const [src, setSrc] = useState<{ value: string; url: string } | null>(null);

  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: size * 2,
      color: { dark: '#0b2545', light: '#ffffff' }
    })
      .then((url) => alive && setSrc({ value, url }))
      .catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [value, size]);

  if (!src || src.value !== value) {
    return (
      <div
        className="rounded-2xl bg-slate-100 motion-safe:animate-pulse"
        style={{ width: size, height: size }}
        aria-hidden="true"
      />
    );
  }

  if (!scanFrame) {
    return <img src={src.url} alt={label} width={size} height={size} className="rounded-xl shadow-sm" />;
  }

  return (
    <div
      className="kuota-qr-frame relative inline-flex items-center justify-center p-2 rounded-2xl bg-white shadow-sm"
      style={{ width: size + 16, height: size + 16 }}
    >
      <span className="kuota-qr-corner tl" aria-hidden="true" />
      <span className="kuota-qr-corner tr" aria-hidden="true" />
      <span className="kuota-qr-corner bl" aria-hidden="true" />
      <span className="kuota-qr-corner br" aria-hidden="true" />
      <img
        src={src.url}
        alt={label}
        width={size}
        height={size}
        className="rounded-xl block select-none"
      />
      <span className="kuota-qr-beam" aria-hidden="true" />
    </div>
  );
};
