import React, { useEffect, useState } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Download, ShieldAlert, X } from 'lucide-react';
import { API_BASE, CURRENT_APP_VERSION_CODE, setRuntimeAppVersionCode, type AppUpdateNotice } from '../api/client';

const DEFAULT_RELEASE_URL = 'https://github.com/Kuota-inc/kuota-app/releases/latest';

function safeReleaseUrl(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return DEFAULT_RELEASE_URL;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:') return DEFAULT_RELEASE_URL;
    const host = u.hostname.toLowerCase();
    if (
      host === 'play.google.com' ||
      host === 'kuota.pro' ||
      host === 'app.kuota.pro' ||
      host === 'kuota-studio.vercel.app' ||
      (host === 'github.com' && u.pathname.startsWith('/Kuota-inc/'))
    ) {
      return u.toString();
    }
  } catch {
    /* fallback seguro */
  }
  return DEFAULT_RELEASE_URL;
}

/**
 * Kuota v5.7 · Manejo real de HTTP 426 APP_UPDATE_REQUIRED y aviso suave de nueva versión APK.
 * Lee el versionCode real instalado desde el paquete Android (NativeApp.getInfo) para evitar
 * falsos avisos cuando la constante JS difiere de build.gradle.
 */
export const AppUpdateOverlay: React.FC = () => {
  const [mandatory, setMandatory] = useState<AppUpdateNotice | null>(null);
  const [softNotice, setSoftNotice] = useState<AppUpdateNotice | null>(null);

  useEffect(() => {
    let cancelled = false;
    const onRequired = (ev: Event) => {
      const detail = (ev as CustomEvent<AppUpdateNotice>).detail;
      if (detail) setMandatory(detail);
    };
    window.addEventListener('kuota:app-update-required', onRequired);

    // Chequeo silencioso de versión al abrir la app nativa
    if (Capacitor.isNativePlatform()) {
      void Promise.all([
        NativeApp.getInfo().catch(() => null),
        fetch(`${API_BASE}/health`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
      ]).then(([appInfo, h]) => {
        if (cancelled) return;
        const nativeBuild = Number(appInfo?.build || 0);
        const installedCode = Number.isFinite(nativeBuild) && nativeBuild > 0 ? nativeBuild : CURRENT_APP_VERSION_CODE;
        setRuntimeAppVersionCode(installedCode);
        if (!h) return;

        const minCode = Number(h.min_app_version_code || 0);
        const latestCode = Number(h.latest_app_version_code || 0);
        const latestName = String(h.latest_app_version_name || h.version || '').trim();
        const downloadUrl = String(h.download_url || 'https://github.com/Kuota-inc/kuota-app/releases/latest');

        if (minCode > installedCode) {
          setMandatory({
            mandatory: true,
            message: 'Tu versión de Kuota ya no es compatible. Actualiza para seguir operando con seguridad.',
            min_version_code: minCode,
            latest_version_code: latestCode,
            latest_version_name: latestName || undefined,
            download_url: downloadUrl
          });
        } else if (latestCode > installedCode) {
          setSoftNotice({
            mandatory: false,
            message: latestName ? `Kuota v${latestName} disponible` : 'Nueva versión de Kuota disponible',
            latest_version_code: latestCode,
            latest_version_name: latestName || undefined,
            download_url: downloadUrl
          });
        }
      });
    }

    return () => {
      cancelled = true;
      window.removeEventListener('kuota:app-update-required', onRequired);
    };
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
            href={safeReleaseUrl(mandatory.download_url)}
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
    <div data-floating-banner="1" className="mx-3 mt-2 px-3 py-1.5 rounded-full kuota-card-soft flex items-center justify-between gap-2 text-[11px] shrink-0">
      <span className="font-display font-semibold text-[#0B2545] truncate">{softNotice.message}</span>
      <div className="flex items-center gap-1.5 shrink-0">
        <a
          href={safeReleaseUrl(softNotice.download_url)}
          target="_blank"
          rel="noopener noreferrer"
          className="px-2.5 py-1 rounded-full bg-[#1A3BB0] text-white font-display font-semibold text-[10px]"
        >
          Actualizar
        </a>
        <button
          type="button"
          aria-label="Ocultar aviso"
          onClick={() => setSoftNotice(null)}
          className="text-[#4A5F7E] p-0.5 cursor-pointer"
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
};
