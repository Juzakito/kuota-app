import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Download, ShieldAlert, X } from 'lucide-react';
import { API_BASE, CURRENT_APP_VERSION_CODE, type AppUpdateNotice } from '../api/client';

/**
 * Kuota v3.9 · Manejo real de HTTP 426 APP_UPDATE_REQUIRED y aviso suave de nueva versión APK.
 */
export const AppUpdateOverlay: React.FC = () => {
  const [mandatory, setMandatory] = useState<AppUpdateNotice | null>(null);
  const [softNotice, setSoftNotice] = useState<AppUpdateNotice | null>(null);

  useEffect(() => {
    const onRequired = (ev: Event) => {
      const detail = (ev as CustomEvent<AppUpdateNotice>).detail;
      if (detail) setMandatory(detail);
    };
    window.addEventListener('kuota:app-update-required', onRequired);

    // Chequeo silencioso de versión al abrir la app nativa
    if (Capacitor.isNativePlatform()) {
      fetch(`${API_BASE}/health`)
        .then((r) => (r.ok ? r.json() : null))
        .then((h) => {
          if (!h) return;
          const minCode = Number(h.min_app_version_code || 0);
          const latestCode = Number(h.latest_app_version_code || 0);
          const downloadUrl = String(h.download_url || 'https://github.com/Kuota-inc/kuota-app/releases');
          if (minCode > CURRENT_APP_VERSION_CODE) {
            setMandatory({
              mandatory: true,
              message: 'Tu versión de Kuota ya no es compatible. Actualiza para seguir operando con seguridad.',
              min_version_code: minCode,
              latest_version_code: latestCode,
              latest_version_name: h.version,
              download_url: downloadUrl
            });
          } else if (latestCode > CURRENT_APP_VERSION_CODE) {
            setSoftNotice({
              mandatory: false,
              message: `Kuota v${h.version || 'nueva'} disponible`,
              latest_version_code: latestCode,
              latest_version_name: h.version,
              download_url: downloadUrl
            });
          }
        })
        .catch(() => {});
    }

    return () => window.removeEventListener('kuota:app-update-required', onRequired);
  }, []);

  if (mandatory) {
    return (
      <div className="fixed inset-0 z-[100] bg-[#0b1d4d]/90 backdrop-blur-sm flex items-center justify-center p-5">
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label="Actualización obligatoria de Kuota"
          className="w-full max-w-sm bg-white rounded-3xl p-6 text-center space-y-4 shadow-2xl"
        >
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#eff3ff] text-[#00248b] flex items-center justify-center">
            <ShieldAlert size={28} />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-black text-[#0b2545]">Actualización necesaria</h2>
            <p className="text-xs text-[#4a5f7e] leading-relaxed">{mandatory.message}</p>
          </div>
          <a
            href={mandatory.download_url}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full h-11 rounded-full bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white text-xs font-black inline-flex items-center justify-center gap-2 shadow-md"
          >
            <Download size={15} /> Descargar última versión
          </a>
        </div>
      </div>
    );
  }

  if (!softNotice) return null;

  return (
    <div className="mx-3 mt-2 px-3.5 py-2 rounded-2xl bg-[#eff3ff] border border-[#c5d4fa] flex items-center justify-between gap-2 text-[11px]">
      <span className="font-bold text-[#00248b] truncate">{softNotice.message}</span>
      <div className="flex items-center gap-1.5 shrink-0">
        <a
          href={softNotice.download_url}
          target="_blank"
          rel="noopener noreferrer"
          className="px-2.5 py-1 rounded-full bg-[#00248b] text-white font-black text-[10px]"
        >
          Actualizar
        </a>
        <button
          type="button"
          aria-label="Ocultar aviso"
          onClick={() => setSoftNotice(null)}
          className="text-[#4a5f7e] p-0.5 cursor-pointer"
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
};
