// Preferencias locales de la persona en este dispositivo (no viajan al servidor).
//  - biometric:  desbloquear la app con huella/rostro en lugar de escribir el PIN.
//  - listener:   registrar automáticamente los abonos de Yape/Plin detectados en las notificaciones.
//  - autoLock:   bloqueo automático por inactividad al volver a la app (0 | 1 | 3 | 5 min · v4.1).
//  - theme:      apariencia Claro / Oscuro / Automático (v4.1).
import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';

const KEYS = {
  biometric: 'kuota.pref.biometric',
  listener: 'kuota.pref.listener_off',
  autoLock: 'kuota.pref.autolock_min',
  theme: 'kuota.pref.theme'
} as const;

export type ThemePreference = 'light' | 'dark' | 'system';
export type AutoLockMinutes = 0 | 1 | 3 | 5;

type Listener = () => void;
const subscribers = new Set<Listener>();
const emit = () => subscribers.forEach((fn) => fn());

export function onSettingsChange(fn: Listener): () => void {
  subscribers.add(fn);
  return () => {
    subscribers.delete(fn);
  };
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* sin almacenamiento: la preferencia dura hasta cerrar la app */
  }
  emit();
}

export const isBiometricEnabled = () => read(KEYS.biometric) === '1';
export const setBiometricEnabled = (on: boolean) => write(KEYS.biometric, on ? '1' : null);

/** Por defecto el listener está activo; solo se guarda cuando la persona lo apaga. */
export const isListenerPreferred = () => read(KEYS.listener) !== '1';
export const setListenerPreferred = (on: boolean) => write(KEYS.listener, on ? null : '1');

/** Minutos en segundo plano antes de exigir Huella/PIN al volver (0 = desactivado). */
export function getAutoLockMinutes(): AutoLockMinutes {
  const raw = read(KEYS.autoLock);
  if (raw === null) return Capacitor.isNativePlatform() ? 1 : 0;
  const n = Number(raw);
  if (n === 0 || n === 1 || n === 3 || n === 5) return n;
  return Capacitor.isNativePlatform() ? 1 : 0;
}

export function setAutoLockMinutes(min: AutoLockMinutes) {
  write(KEYS.autoLock, String(min));
}

/** Preferencia de tema visual ('light' | 'dark' | 'system'). Por defecto respeta el sistema operativo. */
export function getThemePreference(): ThemePreference {
  const v = read(KEYS.theme);
  if (v === 'dark' || v === 'light' || v === 'system') return v;
  return 'system';
}

export function resolveEffectiveTheme(pref: ThemePreference = getThemePreference()): 'light' | 'dark' {
  if (pref === 'dark') return 'dark';
  if (pref === 'light') return 'light';
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

export function applyThemePreference(pref: ThemePreference = getThemePreference()) {
  if (typeof document === 'undefined') return;
  const effective = resolveEffectiveTheme(pref);
  const root = document.documentElement;
  root.setAttribute('data-theme', effective);
  root.classList.toggle('dark', effective === 'dark');
  if (Capacitor.isNativePlatform()) {
    void StatusBar.setStyle({ style: effective === 'dark' ? Style.Dark : Style.Light }).catch(() => {});
    void StatusBar.setBackgroundColor({ color: effective === 'dark' ? '#060D1C' : '#E6EDFD' }).catch(() => {});
  }
}

export function setThemePreference(pref: ThemePreference) {
  write(KEYS.theme, pref);
  applyThemePreference(pref);
}

export function resetSettings() {
  write(KEYS.biometric, null);
  write(KEYS.listener, null);
  write(KEYS.autoLock, null);
}
