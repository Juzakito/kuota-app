import React from 'react';
import { Capacitor } from '@capacitor/core';
import { X } from 'lucide-react';
import { KuotaNotifications } from '../plugins/kuotaNotifications';
import {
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

/** P10 · Preferencias de notificaciones, sonido y Yape Parlante (DESIGN.md · sin botones simulados). */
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
  onChannelToggle,
  onSave,
  onClose
}) => (
  <div className="space-y-3.5">
    <div className="flex items-center justify-between">
      <h4 className="font-display text-base font-bold text-[#0B2545]">Notificaciones</h4>
      <button
        type="button"
        onClick={onClose}
        aria-label="Cerrar"
        className="w-8 h-8 rounded-full bg-[#E6EDFD] text-[#0B2545] flex items-center justify-center cursor-pointer"
      >
        <X size={16} />
      </button>
    </div>

    <label className="flex items-center justify-between p-3.5 rounded-[18px] bg-[#E6EDFD]/70 text-xs font-semibold text-[#0B2545] cursor-pointer">
      <span>Notificaciones push activadas</span>
      <input
        type="checkbox"
        checked={pushEnabled}
        onChange={(e) => onPushChange(e.target.checked)}
        className="w-4 h-4 accent-[#1A3BB0]"
      />
    </label>

    <div className="grid grid-cols-2 gap-2">
      <label className="flex items-center justify-between p-3 rounded-[18px] bg-[#FFFEFF] border border-[#AFC5F6]/70 text-xs font-medium text-[#0B2545] cursor-pointer">
        <span>Emergentes</span>
        <input
          type="checkbox"
          checked={headsUpOn}
          onChange={(e) => {
            onHeadsUpChange(e.target.checked);
            setHeadsUpEnabled(e.target.checked);
          }}
          className="w-4 h-4 accent-[#1A3BB0]"
        />
      </label>
      <label className="flex items-center justify-between p-3 rounded-[18px] bg-[#FFFEFF] border border-[#AFC5F6]/70 text-xs font-medium text-[#0B2545] cursor-pointer">
        <span>Con sonido</span>
        <input
          type="checkbox"
          checked={soundOn}
          onChange={(e) => {
            onSoundChange(e.target.checked);
            setNotificationSoundEnabled(e.target.checked);
          }}
          className="w-4 h-4 accent-[#1A3BB0]"
        />
      </label>
    </div>

    <label className="flex items-center justify-between p-3.5 rounded-[18px] kuota-card-soft text-xs font-semibold text-[#0B2545] cursor-pointer gap-2">
      <span className="truncate">Yape Parlante (anunciar monto por voz)</span>
      <input
        type="checkbox"
        checked={voiceOn}
        onChange={(e) => {
          const next = e.target.checked;
          onVoiceChange(next);
          void KuotaNotifications.setVoiceAnnouncement({ enabled: next });
        }}
        className="w-4 h-4 accent-[#1A3BB0] shrink-0"
      />
    </label>

    {Capacitor.isNativePlatform() && (
      <button
        type="button"
        onClick={() => void KuotaNotifications.openAppNotificationSettings()}
        className="w-full h-11 rounded-full bg-[#E6EDFD] text-[#1A3BB0] text-xs font-semibold cursor-pointer"
      >
        {androidPostGranted ? 'Abrir ajustes de Android' : 'Activar permiso en Android'}
      </button>
    )}

    <div className={`divide-y divide-[#AFC5F6]/35 rounded-[20px] border border-[#AFC5F6]/50 px-3.5 ${pushEnabled ? '' : 'opacity-50'}`}>
      {(
        [
          { k: 'validated_payments', label: 'Pagos validados Yape y Plin' },
          { k: 'pos', label: 'Cobros KuotaPay' },
          { k: 'agent', label: 'Actividad del Agente WhatsApp' },
          { k: 'settlements', label: 'Abonos bancarios (48 h)' },
          { k: 'product_news', label: 'Novedades de Kuota' }
        ] as const
      ).map((row) => (
        <label key={row.k} className="flex items-center justify-between py-3 text-xs font-medium text-[#0B2545] cursor-pointer">
          <span>{row.label}</span>
          <input
            type="checkbox"
            disabled={!pushEnabled}
            checked={channels[row.k]}
            onChange={(e) => onChannelToggle(row.k, e.target.checked)}
            className="w-4 h-4 accent-[#1A3BB0]"
          />
        </label>
      ))}
    </div>

    <button
      type="button"
      disabled={busy}
      onClick={onSave}
      className="w-full h-12 rounded-full lg-btn-primary text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
    >
      {busy ? 'Guardando…' : 'Guardar'}
    </button>
  </div>
);
