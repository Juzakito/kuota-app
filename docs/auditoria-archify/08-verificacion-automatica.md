# Verificación Automática de la Auditoría contra el Código Actual

> **Generado:** 2026-12-03 20:32 UTC  
> **Versión de la app en el código:** v4.5.0 (2026-12-02)  
> **Cómo se genera:** el agente `kuota-portal-agent` ejecuta `.github/scripts/audit-verify.py` en cada push a `main`. Lee el código y compara; no usa los informes manuales como fuente de verdad.

---

## 1. Cifras del código vs. lo documentado

| Concepto | En el código hoy | Documentado en los informes | Lectura |
| :--- | :--- | :--- | :--- |
| Endpoints HTTP declarados en `backend/src/routes` | **302** | 14 (críticos, inventario 02) | El inventario cubre solo los críticos; hay 288 rutas sin documentar. |
| Controles de seguridad (`CTL-*`) | n/d (se catalogan a mano) | 27 | Revisar si hay controles nuevos desde v4.0. |
| Hallazgos (`FND-*`) | 6 verificados | 6 | Ver sección 2. |
| Migraciones SQL | **44** | n/d | Las migraciones nuevas pueden afectar controles de datos. |
| Archivos de prueba backend / frontend | **15** / **1** | n/d | |

### Endpoints por archivo de rutas

| Archivo | Rutas |
| :--- | ---: |
| `buyer.routes.ts` | 32 |
| `internal.routes.ts` | 31 |
| `security.routes.ts` | 29 |
| `provider.routes.ts` | 25 |
| `merchant.routes.ts` | 23 |
| `store.routes.ts` | 23 |
| `agent.routes.ts` | 16 |
| `paymentLink.routes.ts` | 15 |
| `onboarding.routes.ts` | 14 |
| `agentProtocol.routes.ts` | 12 |
| `dailyCloseAndPush.routes.ts` | 10 |
| `credit.routes.ts` | 9 |
| `merchantErp.routes.ts` | 9 |
| `fiadoExpenses.routes.ts` | 8 |
| `agentOpenWa.routes.ts` | 7 |
| `legal.routes.ts` | 7 |
| `webhook.routes.ts` | 6 |
| `dev.routes.ts` | 5 |
| `cashierPage.routes.ts` | 4 |
| `public.routes.ts` | 4 |
| `agentMetaSignup.routes.ts` | 3 |
| `seo.routes.ts` | 3 |
| `storePage.routes.ts` | 3 |
| `payPage.routes.ts` | 2 |
| `opsPage.routes.ts` | 1 |
| `providerPayments.routes.ts` | 1 |

---

## 2. Estado actual de cada hallazgo

| ID | Hallazgo | Estado hoy | Evidencia encontrada en el código |
| :--- | :--- | :--- | :--- |
| **FND-01** | Revocación mono-dispositivo vs multi-cajero | `VIGENTE` | `revokeSessions(... exceptDeviceId)` sigue revocando las demás sesiones del comercio (backend/src/security/auth.ts). |
| **FND-02** | Aislamiento multi-tenant solo en la capa de aplicación | `VIGENTE` | No hay `ENABLE ROW LEVEL SECURITY` en migraciones ni en el código: el aislamiento sigue dependiendo de `WHERE merchant_id`. |
| **FND-03** | Simulación de liquidación en producción | `MITIGADO` | `devRouter` solo se monta si `!config.isProd` (backend/src/app.ts): en producción `/api/v1/dev/*` responde 404, como pedía el criterio de aceptación. |
| **FND-04** | Comisión mínima fija en micro-transacciones | `VIGENTE` | `MIN_FEE_CENTS = 450` (S/ 4.50). |
| **FND-05** | Plazo de liquidación de 48 horas | `REVISAR` | La UI ahora afirma "48 horas hábiles" (`frontend/src/components/HelpFab.tsx`) sin SLA formal en el código: confirmar el plazo con 360Pay y registrarlo. |
| **FND-06** | Bitácora WORM y superusuario de base de datos | `VIGENTE` | Ninguna migración revoca privilegios sobre `audit_log`: la protección sigue dependiendo de triggers. |

**Leyenda:** `VIGENTE` = la evidencia del hallazgo sigue en el código. `MITIGADO` = el código ya aplica la recomendación. `REVISAR` = la evidencia cambió o no se encontró; requiere lectura humana.
