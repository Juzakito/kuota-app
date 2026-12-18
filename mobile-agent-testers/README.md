# Kuota · Mobile Agent Testers (`pe.kuota.app` + `https://kuota.pro/app`)

Integración completa de [pierridotite/mobile-agent-testers](https://github.com/pierridotite/mobile-agent-testers) + Explore-Compile-Replay (ECR) adaptada para **Kuota Perú** (APK Android Capacitor `pe.kuota.app`, iOS y Web App móvil `https://kuota.pro/app` + landing `https://kuota.pro`).

## Reglas importantes (del Skill oficial `mobile-agent-testers`)
1. **Runners de GitHub Actions:** los runners hospedados son gratuitos solo en repositorios **públicos** (~20 jobs paralelos en Linux, 5 en macOS). En repositorios privados (como `Kuota-inc/kuota-app`), los minutos macOS cuentan `10x`; por defecto `ios_personas` está en `none` para correr Android + Web Mobile en Linux (o localmente en tu emulador Android y Playwright WebKit/Chromium sin gastar minutos de CI).
2. **Cuota de modelo:** si ejecutas agentes Claude Code en CI, usa lotes de **4 a 8 personas** (`rosa,diego,felipe` + `camila,carlos,elena,renzo`).
3. **Privacidad y cifrado:** en repos públicos los logs son públicos. Si usas un repo público de testers, ejecuta primero `.\setup.ps1` en tu propia terminal para generar tu par de llaves (`~/.mobile-agent-testers/`, cuya llave privada nunca sale de tu PC) y cifrar capturas y reportes. Nunca subas `runs/`, `results/` ni `trace.params.json` al repositorio (ya están excluidos en `.gitignore`).
4. **Analítica bloqueada en tests:** `block_hosts` bloquea `app.posthog.com`, `us.i.posthog.com`, `eu.i.posthog.com` y `google-analytics.com` para no contaminar métricas reales de producción.

## Personas configuradas para Kuota (`personas.json`)
- **Android (`pe.kuota.app`):**
  - `rosa`: Bodeguera en SJL, 64 años, **texto al 200 %** (`font_scale: 2.0`) y alto contraste.
  - `diego`: Emprendedor en Gamarra, 22 años, **modo oscuro** (`theme: dark`), navegación rápida.
  - `felipe`: Repartidor en Miraflores, 28 años, **deuteranopía** (`color_filter: deuteranopia`), una mano.
  - `lucia`: Minimarket en Arequipa, 47 años, **Pixel Tablet**.
  - `mateo`: QA Engineer, entradas límite (ñ/tildes, PINs débiles `123456`, celulares inválidos).
- **Web Móvil (`https://kuota.pro/app` & `https://kuota.pro`):**
  - `camila`: **iPhone SE · Safari (WebKit 375×667)** — flujo completo *Quiero comprar*, límites 360 Pay, Red de Comercios, Rocki IA y MCP Claude/ChatGPT.
  - `carlos`: **Pixel 7 · Chrome (Oscuro)** — flujo *Soy comercio*, onboarding y documentos legales.
  - `elena`: **iPhone 15 Pro Max · Safari (`prefers-reduced-motion: reduce`)** — `kuota.pro` (`/`, `/comprar-con-ia`, `/agentic`, `/payments`, `/libro-de-reclamaciones`) y `/app`.
  - `renzo`: **Galaxy S24 · Chrome (Alto contraste + Deuteranopía)** — validaciones de error y auditoría táctil WCAG (`a11y.py`).

## Comandos locales (Windows / Linux)

### 1. Ejecutar navegador móvil por persona (Playwright WebKit / Chromium)
```powershell
$env:WEB_URL="https://kuota.pro/app"
$env:WEB_DEVICE="iPhone SE"
$env:LOCALE="es-PE"
$env:GEO="-12.0464,-77.0428"
$env:THEME="light"
$env:BLOCK_HOSTS="app.posthog.com eu.i.posthog.com us.i.posthog.com www.google-analytics.com analytics.google.com"
python scripts/web/browser.py serve
# En otra sesión:
python scripts/web/screen.py runs/local/camila/results/camila 01
```

### 2. Ejecutar sobre Emulador Android (`pe.kuota.app`) con trazas ECR (`trace.json`)
```powershell
$env:ECR_REAL_ADB="$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
$env:PATH="$PWD\scripts\android\shim;$env:PATH"
$env:ECR_ACTION_LOG="$PWD\runs\local\rosa\results\rosa\actions.tsv"
python scripts/android/screen.py runs/local/rosa/results/rosa 01
python scripts/ecr_trace.py runs/local/rosa/results/rosa --persona rosa --app-id pe.kuota.app
```

### 3. Consolidar `SUMMARY.md`, borradores de Issues y Mapa Interactivo de Pantallas
```powershell
python scripts/summarize.py runs/local > runs/local/SUMMARY.md
python scripts/draft_issues.py runs/local
python scripts/dashboard.py runs/local --port 8765
```
