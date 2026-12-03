import React from 'react';
import { Capacitor } from '@capacitor/core';
import { X } from 'lucide-react';
import { KuotaNotifications } from '../plugins/kuotaNotifications';
import {
  sendTestEmergingNotification,
  setHeadsUpEnabled,
  setNotificationSoundEnabled
} from '../services/notificationAlerts';

export interface NotificationChannelFlags {
  validated_payments: boolean;
  pos: boolean;
  agent: boolean;
  settlements: boolean;
  product_news: boolean;
}

interface ProfileNotificationsModalProps {
  pushEnabled: boolean;
  headsUpOn: boolean;
  soundOn: boolean;
  voiceOn: boolean;
  androidPostGranted: boolean;
  channels: NotificationChannelFlags;
  busy: boolean;
  onPushChange: (v: boolean) => void;
  onHeadsUpChange: (v: boolean) => void;
  onSoundChange: (v: boolean) => void;
  onVoiceChange: (v: boolean) => void;
  onAndroidPostGranted: (v: boolean) => void;
  onChannelToggle: (key: keyof NotificationChannelFlags, value: boolean) => void;
  onSave: () => void;
  onClose: () => void;
  showToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

/** P10 · Modal modular de preferencias de notificaciones, sonido y Yape Parlante (extraído en v4.2). */
export const ProfileNotificationsModal: React.FC<ProfileNotificationsModalProps> = ({
  pushEnabled,
  headsUpOn,
  soundOn,
  voiceOn,
  androidPostGranted,
  channels,
  busy,
  onPushChange,
  onHeadsUpChange,
  onSoundChange,
  onVoiceChange,
  onAndroidPostGranted,
  onChannelToggle,
  onSave,
  onClose,
  showToast
}) => (
  <div className="space-y-3">
    <div className="flex items-center justify-between">
      <h4 className="text-base font-black text-[#0b2545]">Notificaciones</h4>
      <button type="button" onClick={onClose} aria-label="Cerrar" className="w-7 h-7 rounded-full bg-[#eff3ff] flex items-center justify-center cursor-pointer">
        <X size={16} />
      </button>
    </div>
    <label className="flex items-center justify-between p-3 rounded-2xl bg-[#eff3ff] text-xs font-black cursor-pointer">
      <span>Notificaciones push activadas</span>
      <input type="checkbox" checked={pushEnabled} onChange={(e) => onPushChange(e.target.checked)} className="w-4 h-4 accent-[#1a3bb0]" />
    </label>
    <div className="grid grid-cols-2 gap-2">
      <label className="flex items-center justify-between p-2.5 rounded-2xl bg-[#f7f9ff] border border-[#dbe3f6] text-[11px] font-bold cursor-pointer">
        <span>Emergentes</span>
        <input
          type="checkbox"
          checked={headsUpOn}
          onChange={(e) => {
            onHeadsUpChange(e.target.checked);
            setHeadsUpEnabled(e.target.checked);
          }}
          className="w-4 h-4 accent-[#1a3bb0]"
        />
      </label>
      <label className="flex items-center justify-between p-2.5 rounded-2xl bg-[#f7f9ff] border border-[#dbe3f6] text-[11px] font-bold cursor-pointer">
        <span>Con sonido</span>
        <input
          type="checkbox"
          checked={soundOn}
          onChange={(e) => {
            onSoundChange(e.target.checked);
            setNotificationSoundEnabled(e.target.checked);
          }}
          className="w-4 h-4 accent-[#1a3bb0]"
        />
      </label>
    </div>
    <div className="p-2.5 rounded-2xl bg-emerald-50/70 border border-emerald-200 flex items-center justify-between gap-2">
      <label className="flex items-center gap-2 text-[11px] font-bold text-emerald-950 cursor-pointer flex-1 min-w-0">
        <input
          type="checkbox"
          checked={voiceOn}
          onChange={(e) => {
            const next = e.target.checked;
            onVoiceChange(next);
            void KuotaNotifications.setVoiceAnnouncement({ enabled: next });
          }}
          className="w-4 h-4 accent-emerald-600 shrink-0"
        />
        <span className="truncate">Yape Parlante (anunciar monto y código por voz)</span>
      </label>
      <button
        type="button"
        onClick={() =>
          void KuotaNotifications.speakTestPayment({
            channel: 'YAPE',
            amountCents: 2500,
            payerName: 'Juan Pérez',
            securityCode: '482'
          })
        }
        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-black shrink-0 cursor-pointer"
      >
        Probar voz
      </button>
    </div>
    <div className="flex gap-2">
      <button
        type="button"
        onClick={async () => {
          const r = await sendTestEmergingNotification();
          onAndroidPostGranted(r.granted);
          if (!r.granted && Capacitor.isNativePlatform()) {
            showToast('Activa las notificaciones de Kuota en Ajustes de Android.', 'info');
          }
        }}
        className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-white text-[11px] font-black cursor-pointer"
      >
        Probar alerta y sonido
      </button>
      {Capacitor.isNativePlatform() && (
        <button
          type="button"
          onClick={() => void KuotaNotifications.openAppNotificationSettings()}
          className="px-3 py-2.5 rounded-xl bg-[#eff3ff] text-[#00248b] text-[11px] font-black cursor-pointer"
        >
          {androidPostGranted ? 'Ajustes Android' : 'Activar permiso'}
        </button>
      )}
    </div>
    <div className={`space-y-2 ${pushEnabled ? '' : 'opacity-50'}`}>
      {(
        [
          { k: 'validated_payments', label: 'Pagos validados Yape y Plin' },
          { k: 'pos', label: 'Cobros Kuota Payments / POS' },
          { k: 'agent', label: 'Actividad del Agente WhatsApp' },
          { k: 'settlements', label: 'Liquidaciones y abonos 48 h hábiles' },
          { k: 'product_news', label: 'Lanzamiento de nuevos productos' }
        ] as const
      ).map((row) => (
        <label key={row.k} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 text-xs font-semibold cursor-pointer">
          <span>{row.label}</span>
          <input
            type="checkbox"
            disabled={!pushEnabled}
            checked={channels[row.k]}
            onChange={(e) => onChannelToggle(row.k, e.target.checked)}
            className="w-4 h-4 accent-[#1a3bb0]"
          />
        </label>
      ))}
    </div>
    <button
      type="button"
      disabled={busy}
      onClick={onSave}
      className="w-full h-11 rounded-full bg-[#1a3bb0] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
    >
      {busy ? 'Guardando…' : 'Guardar preferencias'}
    </button>
  </div>
);
