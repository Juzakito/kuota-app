// connect_tiktok_business.mjs — Asistente en 1 solo comando para conectar TikTok Business API v1.3 y subir videos.
// 1) Abre https://business-api.tiktok.com/portal si aún faltan App ID y Secret, y los guarda en .claude/scripts/.env.tiktok
// 2) Abre automáticamente la URL OAuth 2.0 (http://localhost:3456/callback) y verifica conexión en vivo con /business/video/settings/
// 3) Opcionalmente publica por lote los videos pendientes con portada + hashtags.
//
// Uso:
//   npm run tiktok:connect
//   npm run tiktok:connect -- --connect-only
import path from 'path';
import readline from 'readline';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { getConfig, saveEnvFile, openInBrowser, verifyBusinessConnection } from './tiktok_auth.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(res => rl.question(question, ans => { rl.close(); res(ans.trim()); }));
}

async function main() {
  const connectOnly = process.argv.includes('--connect-only');
  console.log('\n══════════════════════════════════════════════════════════════');
  console.log('🔗 ASISTENTE DE CONEXIÓN · TIKTOK BUSINESS API v1.3 (KUOTA)');
  console.log('══════════════════════════════════════════════════════════════\n');

  let cfg = getConfig();

  if (!cfg.bizAppId || !cfg.bizSecret) {
    console.log('Abriendo https://business-api.tiktok.com/portal en tu navegador...');
    console.log('Ve a: My Apps → Kuota TikTok Publisher → App Detail → Basic Information.');
    console.log('Redirect URL configurado: https://kuota.pro/callback\n');
    openInBrowser('https://business-api.tiktok.com/portal');
    const appId = cfg.bizAppId || (await ask('1) Pega tu TIKTOK_BUSINESS_APP_ID (App ID): '));
    const secret = cfg.bizSecret || (await ask('2) Pega tu TIKTOK_BUSINESS_SECRET (Secret): '));
    if (!appId || !secret) {
      console.error('\n✗ Faltan App ID o Secret. No se modificó nada.');
      process.exit(1);
    }
    saveEnvFile({
      TIKTOK_BUSINESS_APP_ID: appId,
      TIKTOK_BUSINESS_SECRET: secret,
      TIKTOK_REDIRECT_URI: cfg.redirectUri || 'https://kuota.pro/callback',
    });
    console.log('✓ Credenciales guardadas en .claude/scripts/.env.tiktok (ignorado por git).\n');
    cfg = getConfig();
  } else {
    console.log('✓ App ID y Secret ya configurados en .claude/scripts/.env.tiktok.\n');
  }

  // 2. OAuth 2.0 Business si no hay token activo
  const hasActiveToken = Boolean(cfg.bizAccessToken && (!cfg.bizExpiresAt || Date.now() < cfg.bizExpiresAt - 5 * 60 * 1000));
  if (!hasActiveToken) {
    const customAuthUrl = await ask('   (Opcional) Si tu portal generó una "TikTok Account Authorization URL", pégala aquí (Enter = usar OAuth estándar): ');
    console.log('\nIniciando autorización OAuth 2.0 con tu cuenta TikTok Business...\n');
    const authArgs = [path.join(HERE, 'tiktok_auth.mjs'), '--provider', 'business'];
    if (customAuthUrl) authArgs.push('--auth-url', customAuthUrl);
    const authRes = spawnSync(process.execPath, authArgs, {
      cwd: ROOT,
      stdio: 'inherit',
    });
    if (authRes.status !== 0) {
      console.error('\n✗ Falló la autorización OAuth. Revisa el Redirect URL (http://localhost:3456/callback) y los permisos de tu app.');
      process.exit(authRes.status || 1);
    }
  } else {
    console.log(`✓ Token Business activo (business_id=${cfg.bizId || 'configurado'}). Verificando conexión...`);
    try {
      const check = await verifyBusinessConnection();
      console.log('✅ Conexión en vivo TikTok Business API v1.3 OK:', JSON.stringify(check.settings), '\n');
    } catch (e) {
      console.log(`⚠️ Aviso de verificación: ${e.message}\n`);
    }
  }

  if (connectOnly) {
    console.log('✅ Conexión TikTok Business API lista. Ahora puedes subir videos con: npm run tiktok:business -- --episode <slug> --host github --draft');
    process.exit(0);
  }

  // 3. Preguntar si desea subir ahora los episodios pendientes vía Business API
  const doUpload = (await ask('3) ¿Subir ahora los episodios pendientes por Business API? [S/n] (Enter = S): ')) || 'S';
  if (/^n(o)?$/i.test(doUpload)) {
    console.log('\n✅ Conexión guardada y lista para futuras subidas automáticas.');
    process.exit(0);
  }

  const hostChoice = (await ask('4) Hosting HTTPS para video_url [github / supabase / base] (Enter = github): ')) || 'github';
  const draftAns = (await ask('5) ¿Subir primero como BORRADOR (--draft)? [S/n] (Enter = S): ')) || 'S';
  const isDraft = !/^n(o)?$/i.test(draftAns);

  const pubArgs = [path.join(HERE, 'tiktok_publisher.mjs'), '--batch', '--mode', 'business', '--register'];
  if (hostChoice === 'github' || hostChoice === 'supabase') pubArgs.push('--host', hostChoice);
  if (isDraft) pubArgs.push('--draft');

  console.log(`\nEjecutando subida por lote (${isDraft ? 'BORRADOR' : 'PUBLICACIÓN DIRECTA'})...\n`);
  const pubRes = spawnSync(process.execPath, pubArgs, { cwd: ROOT, stdio: 'inherit' });
  process.exit(pubRes.status ?? 0);
}

main().catch(err => {
  console.error('\nError:', err.message);
  process.exit(1);
});
