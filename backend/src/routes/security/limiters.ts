// Limitadores compartidos de las rutas de autenticación (contadores en Postgres por nombre + IP).
import { rateLimit } from '../../security/guards.js';

export const authLimiter = rateLimit({ name: 'auth', windowMs: 60_000, max: 10 });
export const biometricLimiter = rateLimit({ name: 'biometric_auth', windowMs: 60_000, max: 20 });
export const deviceHydrateLimiter = rateLimit({ name: 'auth_device_hydrate', windowMs: 60_000, max: 120 });
