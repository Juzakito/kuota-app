// Rutas de seguridad de Kuota (v4.6: divididas por tema en ./security/).
//   /api/v1/auth                    -> sesiones, recuperación de PIN, biometría e integridad del dispositivo
//   /api/v1/merchants/me/payments   -> límites, dispositivos vinculados y alertas de seguridad
import { Router } from 'express';
import { biometricRouter } from './security/biometric.routes.js';
import { pinRecoveryRouter } from './security/pinRecovery.routes.js';
import { sessionRouter } from './security/session.routes.js';

export { paymentSecurityRouter } from './security/paymentSecurity.routes.js';

export const authRouter = Router();
authRouter.use(sessionRouter);
authRouter.use(pinRecoveryRouter);
authRouter.use(biometricRouter);
