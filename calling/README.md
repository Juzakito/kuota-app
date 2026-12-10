# Kuota CX · Contact Center & Marcador Predictivo Open-Source (estilo Genesys Cloud CX)

Sistema avanzado de gestión de llamadas outbound/inbound construido desde cero e integrado nativamente con **Kuota** (`backend/` + consola web dedicada en **`/cx`**), impulsado por un stack híbrido 100 % open-source alojado en GitHub.

---

## Ecosistema Open-Source de GitHub utilizado

| Capa Genesys Cloud CX | Herramienta Open-Source (GitHub) | Rol en Kuota CX |
|---|---|---|
| **Telefonía PSTN, SIP Trunks, Colas ACD, AMD y Grabación** | [asterisk/asterisk](https://github.com/asterisk/asterisk) | PJSIP para SIP Trunks Perú/Global, WebRTC WSS, ARI REST API, `app_amd` (detección de buzón), `MixMonitor` y `ChanSpy` (Monitor/Whisper/Barge). |
| **WebRTC SFU + SIP Gateway** | [livekit/livekit](https://github.com/livekit/livekit) + [livekit/sip](https://github.com/livekit/sip) | Transporte WebRTC de baja latencia + bridge SIP nativo para llamadas en navegador y agentes de voz IA. |
| **Softphone WebRTC en Navegador** | [onsip/SIP.js](https://github.com/onsip/SIP.js) | Señalización SIP/WebRTC sobre WSS en la consola `/cx` (con modo Sandbox Web Audio integrado si aún no conectas un SIP Trunk). |
| **Agentes de Voz IA (Opcional)** | [livekit/agents](https://github.com/livekit/agents) + [pipecat-ai/pipecat](https://github.com/pipecat-ai/pipecat) + Silero VAD | Pre-calificación automática en español y transferencia en caliente a asesor humano. |
| **Transcripción STT (Speech-to-Text)** | [SYSTRAN/faster-whisper](https://github.com/SYSTRAN/faster-whisper) vía [speaches-ai/speaches](https://github.com/speaches-ai/speaches) | Transcripción local rápida en español (`/v1/audio/transcriptions`) + scoring QA y análisis de sentimiento en Kuota CX. |
| **Voz Neuronal TTS** | [hexgrad/kokoro](https://github.com/hexgrad/kokoro) ([remsky/Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI)) / [rhasspy/piper](https://github.com/rhasspy/piper) | Síntesis de voz española en CPU para IVR y agentes de voz IA. |
| **Almacenamiento S3 de Grabaciones** | [minio/minio](https://github.com/minio/minio) | Bucket S3 auto-inicializado (`kuota-cx-recordings`) para grabaciones WAV/Opus. |
| **Observabilidad & Wallboard** | [prometheus/prometheus](https://github.com/prometheus/prometheus) + [grafana/grafana](https://github.com/grafana/grafana) | Scraping de `/api/v1/calling/metrics` y dashboard Grafana pre-cargado (`kuota-cx-wallboard.json`). |
| **Omnicanal WhatsApp + Pagos** | OpenWA / Meta Cloud + Kuota 360pay | Envío de WhatsApp y emisión de links firmados de cobro/activación Kuota directo desde la llamada activa. |

---

## Arranque Rápido

### 1. Modo Sandbox inmediato (sin Docker ni SIP Trunk)
Arranca el backend de Kuota y abre la consola Kuota CX en tu navegador:

```bash
npm run dev:backend
```

Abre **`http://localhost:3001/cx`** e ingresa el `adminToken` generado automáticamente en `backend/.dev-secrets.json` (o tu `KUOTA_ADMIN_TOKEN`).

Desde el primer minuto puedes:
- Subir y **refrescar bases de clientes en Excel (`.xlsx`) o `.csv`** con auto-mapeo de columnas, validación E.164 Perú (`+51`), deduplicación (`UPSERT_PHONE` / `UPSERT_DOC`) y filtro DNC.
- **Sincronizar en 1 clic clientes reales desde Kuota PostgreSQL** (`KYC Pendiente`, `Leads Agentic`, `Comercios Activos`, `Proveedores B2B`, `Padrón SUNAT/RUC`, `Cuotas y Fiados`).
- Ejecutar campañas **Preview, Progresivo, Power y Predictivo** (con cálculo dinámico de ratio y guardia automática de abandono ≤ 3 %).
- Usar el **Softphone WebRTC**, guiones dinámicos con objeciones, tipificación/callbacks, envío de **WhatsApp**, generación de **Links 360pay / Activación**, **Supervisión (Monitor/Whisper/Barge)** y **Transcripción + QA IA**.

### 2. Activar el Stack Open-Source Real en Docker (Asterisk + LiveKit SIP + Faster-Whisper + Kokoro + MinIO + Grafana)

```bash
cp calling/.env.example calling/.env
# Edita calling/.env con tus credenciales SIP Trunk (Perú o global) y secretos
# 1) Stack núcleo de telefonía y observabilidad (<600 MB RAM: Asterisk + LiveKit + SIP + MinIO + Prometheus + Grafana):
docker compose -f calling/docker-compose.yml up -d

# 2) Opcional: agregar Faster-Whisper STT + Kokoro TTS local (requiere ~4 GB RAM libres):
docker compose -f calling/docker-compose.yml --profile ai-speech up -d

# 3) Opcional: agregar también el Agente de Voz IA autónomo:
docker compose -f calling/docker-compose.yml --profile ai-speech --profile ai-voice up -d
```

Luego configura las variables correspondientes en `backend/.env` (ver sección **Kuota CX** en `backend/.env.example`) y reinicia el backend. En la pestaña **Guiones, DNC & Stack Open-Source** de `/cx` verás el estado en vivo de cada contenedor.

### Puertos del Stack Docker

| Servicio | Puerto | URL / Uso |
|---|---|---|
| Consola Web Kuota CX | `3001` | `http://localhost:3001/cx` |
| Asterisk SIP / ARI / WSS | `5060`, `8088`, `8089` | SIP Trunk + ARI + Softphone WebRTC |
| LiveKit Server & SIP | `7880`, `5062` | WebRTC SFU + SIP Gateway |
| Faster-Whisper (Speaches) | `8000` | `http://localhost:8000/v1/audio/transcriptions` |
| Kokoro TTS | `8880` | `http://localhost:8880/v1/audio/speech` |
| MinIO Console (Grabaciones) | `9001` (API `9000`) | `http://localhost:9001` |
| Prometheus | `9090` | `http://localhost:9090` |
| Grafana Wallboard | `3005` | `http://localhost:3005` |

---

## Cumplimiento Perú (Indecopi · Ley N.° 29571)
- **Lista Negra DNC Global (`cx_dnc_numbers`)**: cualquier número marcado como `DNC` durante una llamada o registrado manualmente queda bloqueado automáticamente en todas las importaciones Excel/CSV, sincronizaciones de Kuota DB y ciclos del marcador predictivo.
- **Horarios legales (`America/Lima`)**: cada cola ACD define días y ventana horaria (por defecto Lun–Sáb 08:00–20:00). Las campañas verifican la hora local de Lima antes de originar cada llamada.
- **Guardia de abandono predictivo**: si la tasa de abandono supera el objetivo configurado (por defecto `3.0 %`), el marcador reduce automáticamente el ratio a `1.0x` conservador.
