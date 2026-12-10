# Kuota Growth & TikTok Video Automation HQ

Sistema completo de automatización de contenido **Kuota** (`https://kuota.pro` · `@kuota.pro`), integrando **Kuota-inc/growth-agents** (incluyendo el nuevo **Kuota CRM**, `kuota-analista` y migraciones de Supabase), **Lemo-Opuscar Sci-Fi Sitcom Toon**, **Temporada 1 completa (10 episodios)**, **programador de horarios desiguales en `America/Lima`**, **Oficina de Agentes estilo Pokémon RPG** y **conector TikTok Business API v1.3**.

---

## Comandos principales (desde `tiktok-automation/`)

```powershell
cd "C:\Users\josem\.gemini\antigravity\worktrees\Kuota Android\tiktok_video_automation\tiktok-automation"

# 1. Abrir la Oficina de Agentes estilo Pokémon RPG (http://localhost:4321)
npm run office

# 2. Planificar / revisar / ejecutar el cronograma desigual (horarios America/Lima)
npm run schedule:plan
npm run schedule:status
npm run schedule:run -- --mode business --host github --draft

# 3. Sincronizar ideas, guiones, renders, horarios Lima y videos publicados al CRM
npm run crm:sync

# 4. Producir un episodio nuevo o toda la temporada en lote (9:16 TikTok, -14 LUFS + portada 3:4)
node engine/pipeline/auto_tiktok.mjs --episode fondo-emergencia-moto --format tiktok
npm run batch

# 5. Conectar TikTok Business API v1.3 (App "Kuota TikTok Publisher", https://kuota.pro/callback)
npm run tiktok:connect -- --connect-only
npm run tiktok:status

# 6. Extraer métricas orgánicas + rendimiento por hora Lima para kuota-analista y el CRM
npm run tiktok:metrics

# 7. Re-grabar el video demo 1080p para el Accounts API Access Application Form (*8)
npm run demo:video

# 8. Correr suite de pruebas unitarias (blogcontent + cobertura de agentes/skills en el CRM)
npm test
```

---

## Arquitectura integrada

- **Oficina de Agentes Pokémon RPG (`office/` + pestaña `Oficina 🎮` en `Kuota Crm/dashboard/`):** mapa pixel-art interactivo (clic en agentes + caminar con `WASD`/Flechas usando a Rocki) con estado en vivo, galería de la Temporada 1 (10 portadas 3:4), cronograma desigual Lima y botones de acción directa.
- **Kuota CRM actualizado (`Kuota Crm/` + `supabase/migrations/`):** sincronizado con los últimos commits de `Kuota-inc/growth-agents` (`Métricas`, `Ideas`, `Blog`, `Redes`, `Equipo` + nueva pestaña `Oficina 🎮` + gráfica **Rendimiento por hora de subida (Lima)** + columna `Hora Lima` en `Redes`).
- **Temporada 1 completa (10 episodios en `Videos_redes/Guiones/` + `episodes/` + portadas `cover-tiktok.jpg`):**
  1. `la-paca-rechazada` — *La paca rechazada* (Publicado)
  2. `sueldo-fijo-bodega` — *La caja sin fondo* (Publicado)
  3. `el-cuaderno-fiado` — *El cuaderno del fiado* (Publicado)
  4. `cuota-chiquita-tcea` — *La cuota chiquita* (Renderizado + Programado)
  5. `precio-sin-gastos-fijos` — *El precio trampa* (Renderizado + Programado)
  6. `fondo-emergencia-moto` — *La moto varada* (Guion + Portada + Programado)
  7. `tope-rus-yape-sunat` — *El Yape invisible* (Guion + Portada + Programado)
  8. `trampa-pago-minimo` — *La trampa del mínimo* (Guion + Portada + Programado)
  9. `casacas-en-verano-inventario` — *Casacas en verano* (Guion + Portada + Programado)
  10. `regla-48-horas-impulso` — *La regla de 48 horas* (Guion + Portada + Programado)
- **OAuth Callback & Demo API:**
  - Página lista para `https://kuota.pro/callback`: `callback/index.html`
  - Screen recording 1080p (32 s) para el formulario de TikTok Accounts API (`*8`): `Videos_redes/tiktok-api-demo-kuota.mp4`

## Credenciales locales (nunca versionadas en git)
- `.claude/scripts/.env` → `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (pedir a Josué para habilitar el push automático hacia https://kuota-tracking.vercel.app con `npm run crm:sync`).
- `.claude/scripts/.env.tiktok` → `TIKTOK_BUSINESS_APP_ID`, `TIKTOK_BUSINESS_SECRET`, `TIKTOK_REDIRECT_URI=https://kuota.pro/callback` (se rellena con `npm run tiktok:connect` cuando TikTok apruebe `Kuota TikTok Publisher`).
