// Biometría estilo Yape (Enclave Seguro / Android Keystore + PIN + OTP + Challenge-Response EC P-256).
// - La huella NUNCA se captura ni se envía a internet; vive en el hardware del teléfono.
// - Al vincular: PIN + código OTP + generación de par de llaves EC P-256 en hardware (solo la llave pública sube al servidor).
// - Al iniciar sesión o desbloquear: el servidor envía un desafío aleatorio, el chip desbloquea la llave privada con la huella,
//   firma el desafío y el servidor verifica con la llave pública para emitir tokens de acceso sin digitar ni almacenar el PIN.
import { Capacitor } from '@capacitor/core';
import { KuotaBiometric } from '../plugins/kuotaBiometric';
import { isBiometricEnabled, setBiometricEnabled } from './appSettings';
import { apiRequest, getMerchantId, setMerchantId, setMerchantToken, setRefreshToken } from '../api/client';
import { deviceId } from '../api/payments';
import { setBuyerSession } from '../api/v2';
import type { ProfileKind } from '../api/profiles';

const BIOMETRIC_MERCHANT_KEY = 'kuota.biometric_merchant_id';
const BIOMETRIC_PHONE_KEY = 'kuota.biometric_phone';

export function getBiometricLinkedMerchantId(): string | null {
  try {
    return localStorage.getItem(BIOMETRIC_MERCHANT_KEY);
  } catch {
    return null;
  }
}

export function getBiometricLinkedPhone(): string | null {
  try {
    return localStorage.getItem(BIOMETRIC_PHONE_KEY);
  } catch {
    return null;
  }
}

function saveBiometricLinkMeta(merchantId: string | null, phoneMaskedOrFull?: string | null) {
  try {
    if (merchantId) localStorage.setItem(BIOMETRIC_MERCHANT_KEY, merchantId);
    else localStorage.removeItem(BIOMETRIC_MERCHANT_KEY);
    if (phoneMaskedOrFull) localStorage.setItem(BIOMETRIC_PHONE_KEY, phoneMaskedOrFull);
    else if (!merchantId) localStorage.removeItem(BIOMETRIC_PHONE_KEY);
  } catch {
    /* sin almacenamiento */
  }
}

/** ¿Hay una llave EC P-256 biométrica activa en el chip seguro para ingresar sin PIN? */
export async function biometricSigningAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || !isBiometricEnabled()) return false;
  try {
    const st = await KuotaBiometric.status();
    if (st.invalidated) {
      await forgetBiometric();
      return false;
    }
    return Boolean(st.available && (st.hasSigningKey || st.registered));
  } catch {
    return false;
  }
}

/** Compatibilidad con PinPrompt cuando existe clave biométrica legacy sellada. */
export async function biometricPinAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || !isBiometricEnabled()) return false;
  try {
    const st = await KuotaBiometric.status();
    return Boolean(st.registered && !st.invalidated);
  } catch {
    return false;
  }
}

/** Borra las llaves biométricas del chip seguro y revoca la llave pública en el servidor. */
export async function forgetBiometric(): Promise<void> {
  setBiometricEnabled(false);
  saveBiometricLinkMeta(null, null);
  try {
    await KuotaBiometric.disable();
  } catch {
    /* ya no había registro */
  }
  try {
    if (getMerchantId()) {
      await apiRequest('/auth/biometric/revoke', { method: 'POST', body: '{}' });
    }
  } catch {
    /* sin sesión activa o sin red: igual queda limpio en el dispositivo */
  }
}

/** Paso 1 de vinculación Yape: valida PIN de 6 dígitos y envía OTP por WhatsApp o SMS. */
export async function startBiometricEnrollment(pin: string, channel: 'WHATSAPP' | 'SMS' = 'WHATSAPP') {
  return apiRequest<{
    otp_id: string;
    phone_masked: string;
    channel: string;
    delivery_provider: string;
    expires_at: string;
    dev_code?: string;
  }>('/auth/biometric/enroll/start', {
    method: 'POST',
    body: JSON.stringify({ pin, channel })
  });
}

/**
 * Paso 2 y 3 de vinculación Yape:
 *  - Genera el par de llaves EC P-256 dentro del Android Keystore / iOS Secure Enclave pidiendo la huella en el sensor.
 *  - Envía únicamente la llave pública SPKI DER base64 + otp_id + otp_code al servidor.
 */
export async function completeBiometricEnrollment(opts: {
  otpId: string;
  otpCode: string;
  phoneMasked?: string;
  title?: string;
  subtitle?: string;
}): Promise<{ enrolled: boolean; key_id: string; algorithm: string }> {
  const enrolledHw = await KuotaBiometric.enrollSigningKey({
    title: opts.title ?? 'Vincular tu huella con Kuota',
    subtitle: opts.subtitle ?? 'Coloca tu dedo en el sensor para crear tu llave en el chip seguro',
    negativeText: 'Cancelar'
  });

  try {
    const res = await apiRequest<{ enrolled: boolean; key_id: string; algorithm: string }>('/auth/biometric/enroll/complete', {
      method: 'POST',
      body: JSON.stringify({
        otp_id: opts.otpId,
        otp_code: opts.otpCode,
        publicKey: enrolledHw.publicKey
      })
    });
    setBiometricEnabled(true);
    saveBiometricLinkMeta(getMerchantId(), opts.phoneMasked ?? null);
    return res;
  } catch (err) {
    // Si el servidor rechazó el OTP, limpiamos la llave recién creada en el chip.
    await KuotaBiometric.disable().catch(() => {});
    throw err;
  }
}

export interface BiometricLoginResponse {
  access_token: string;
  merchant_id: string;
  identity_token?: string;
  refresh_token?: string;
  profiles?: ProfileKind[];
  provider?: { provider_id: string; provider_token: string } | null;
  accounts?: Array<'COMMERCE' | 'BUYER'>;
  buyer?: { buyer_id: string; buyer_token: string; full_name: string; status: string } | null;
  biometric_verified?: boolean;
}

/**
 * Inicio de sesión / desbloqueo estilo Yape (100% challenge-response criptográfico, SIN PIN):
 *  1. Pide un desafío aleatorio de 256 bits al servidor para este dispositivo.
 *  2. Invoca BiometricPrompt / LocalAuthentication: el chip desbloquea la llave privada EC P-256 y firma el desafío.
 *  3. Envía la firma al servidor, que la verifica con la llave pública registrada y emite los tokens de sesión.
 */
export async function loginWithBiometric(opts: {
  phone?: string;
  merchantId?: string | null;
  title?: string;
  subtitle?: string;
} = {}): Promise<BiometricLoginResponse> {
  const devId = deviceId();
  const targetMerchantId = opts.merchantId ?? getMerchantId() ?? getBiometricLinkedMerchantId();
  const ch = await apiRequest<{ challenge_id: string; challenge: string; merchant_id: string; expires_at: string }>(
    '/auth/biometric/login/challenge',
    {
      method: 'POST',
      body: JSON.stringify({
        device_id: devId,
        ...(opts.phone ? { phone: opts.phone } : {}),
        ...(targetMerchantId ? { merchant_id: targetMerchantId } : {})
      })
    }
  );

  let signature: string;
  try {
    const signed = await KuotaBiometric.signChallenge({
      challenge: ch.challenge,
      title: opts.title ?? 'Ingresar a Kuota con huella',
      subtitle: opts.subtitle ?? 'Tu chip seguro firmará el acceso sin usar tu PIN',
      negativeText: 'Usar PIN'
    });
    signature = signed.signature;
  } catch (e: any) {
    if (e?.code === 'INVALIDATED' || e?.code === 'NOT_REGISTERED') {
      await forgetBiometric();
    }
    throw e;
  }

  const res = await apiRequest<BiometricLoginResponse>('/auth/biometric/login/verify', {
    method: 'POST',
    body: JSON.stringify({
      challenge_id: ch.challenge_id,
      signature,
      device_id: devId,
      device_label: Capacitor.getPlatform() === 'ios' ? 'App Kuota (iOS)' : 'App Kuota (Android)'
    })
  });

  if (res.merchant_id) setMerchantId(res.merchant_id);
  if (res.identity_token) setMerchantToken(res.identity_token);
  if (res.refresh_token) setRefreshToken(res.refresh_token);
  if (res.buyer?.buyer_id && res.buyer?.buyer_token) {
    setBuyerSession(res.buyer.buyer_id, res.buyer.buyer_token);
  }
  saveBiometricLinkMeta(res.merchant_id, getBiometricLinkedPhone());
  return res;
}

/** P1-5: registra llave de firma en sesión activa (usado por flujos heredados). */
export async function registerBiometricSigningKey(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const { publicKey } = await KuotaBiometric.registerSigningKey();
  await apiRequest('/auth/biometric-key', {
    method: 'POST',
    body: JSON.stringify({ publicKey })
  });
}

/** P1-5: obtiene un reto autenticado, lo firma con la llave EC P-256 y devuelve biometricToken. */
export async function biometricSignedChallenge(prompt: { title?: string; subtitle?: string } = {}): Promise<string> {
  const { challengeId, challenge } = await apiRequest<{ challengeId: string; challenge: string; expiresAt: string }>('/auth/biometric-challenge');
  try {
    const { signature } = await KuotaBiometric.signChallenge({
      challenge,
      title: prompt.title ?? 'Confirmar con tu huella',
      subtitle: prompt.subtitle,
      negativeText: 'Cancelar'
    });
    const { biometricToken } = await apiRequest<{ biometricToken: string; expiresAt: string }>('/auth/biometric-verify', {
      method: 'POST',
      body: JSON.stringify({ challengeId, signature })
    });
    return biometricToken;
  } catch (e: any) {
    if (e?.code === 'INVALIDATED' || e?.code === 'NOT_REGISTERED') await forgetBiometric();
    throw e;
  }
}

/** Compatibilidad con PinPrompt heredado cuando existe PIN sellado localmente. */
export async function pinFromBiometric(prompt: { title?: string; subtitle?: string } = {}): Promise<string> {
  try {
    const r = await KuotaBiometric.getPin({
      title: prompt.title ?? 'Confirmar con tu huella',
      subtitle: prompt.subtitle,
      negativeText: 'Usar PIN'
    });
    return r.pin;
  } catch (e: any) {
    if (e?.code === 'INVALIDATED' || e?.code === 'NOT_REGISTERED') await forgetBiometric();
    throw e;
  }
}
