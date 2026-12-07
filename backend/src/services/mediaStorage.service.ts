// Almacenamiento de imágenes en Object Storage S3-compatible (Railway Bucket / Cloudflare R2 / AWS S3)
// usando firma AWS Signature V4 nativa con node:crypto (sin dependencias externas pesadas).
// En entornos locales o pruebas sin variables KUOTA_S3_*, el sistema cae de forma transparente a PostgreSQL.
import crypto from 'node:crypto';
import { db } from '../db/database.js';

export interface S3Config {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  urlStyle: 'virtual-host' | 'path';
}

export function getS3Config(): S3Config | null {
  const endpoint = String(process.env.KUOTA_S3_ENDPOINT || '').trim().replace(/\/+$/, '');
  const bucket = String(process.env.KUOTA_S3_BUCKET || '').trim();
  const accessKeyId = String(process.env.KUOTA_S3_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(process.env.KUOTA_S3_SECRET_ACCESS_KEY || '').trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  const region = String(process.env.KUOTA_S3_REGION || 'auto').trim() || 'auto';
  const rawStyle = String(process.env.KUOTA_S3_URL_STYLE || 'virtual-host').trim().toLowerCase();
  const urlStyle: 'virtual-host' | 'path' = rawStyle === 'path' ? 'path' : 'virtual-host';
  return { endpoint, bucket, region, accessKeyId, secretAccessKey, urlStyle };
}

export function isVercelBlobConfigured(): boolean {
  return Boolean(String(process.env.BLOB_READ_WRITE_TOKEN || '').trim());
}

export function getMediaStorageProvider(): 's3' | 'vercel_blob' | 'postgres' {
  if (getS3Config() !== null) return 's3';
  if (isVercelBlobConfigured()) return 'vercel_blob';
  return 'postgres';
}

export function isObjectStorageConfigured(): boolean {
  return getS3Config() !== null || isVercelBlobConfigured();
}

function sha256HexBuf(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacBuf(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeS3Path(key: string): string {
  return key
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()))
    .join('/');
}

function buildS3Target(cfg: S3Config, key: string): { url: string; host: string; canonicalUri: string } {
  const base = new URL(cfg.endpoint);
  const encodedKey = encodeS3Path(key);
  if (cfg.urlStyle === 'virtual-host') {
    const host = `${cfg.bucket}.${base.host}`;
    const canonicalUri = `/${encodedKey}`;
    return { url: `${base.protocol}//${host}${canonicalUri}`, host, canonicalUri };
  }
  const host = base.host;
  const canonicalUri = `/${encodeURIComponent(cfg.bucket)}/${encodedKey}`;
  return { url: `${base.protocol}//${host}${canonicalUri}`, host, canonicalUri };
}

function signS3Request(params: {
  cfg: S3Config;
  method: 'GET' | 'PUT' | 'DELETE';
  key: string;
  body?: Buffer;
  contentType?: string;
  cacheControl?: string;
}): { url: string; headers: Record<string, string> } {
  const { cfg, method, key, body, contentType, cacheControl } = params;
  const target = buildS3Target(cfg, key);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256HexBuf(body ?? Buffer.alloc(0));

  const signedHeaderMap: Record<string, string> = {
    host: target.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate
  };
  if (contentType) signedHeaderMap['content-type'] = contentType;
  if (cacheControl) signedHeaderMap['cache-control'] = cacheControl;

  const sortedKeys = Object.keys(signedHeaderMap).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${signedHeaderMap[k].trim()}\n`).join('');
  const signedHeaders = sortedKeys.join(';');
  const canonicalRequest = [method, target.canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');

  const scope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256HexBuf(canonicalRequest)].join('\n');

  const kDate = hmacBuf(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacBuf(kDate, cfg.region);
  const kService = hmacBuf(kRegion, 's3');
  const kSigning = hmacBuf(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const headers: Record<string, string> = {
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    Authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  };
  if (contentType) headers['Content-Type'] = contentType;
  if (cacheControl) headers['Cache-Control'] = cacheControl;
  return { url: target.url, headers };
}

export function extForMime(mime: string): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

export async function putMediaObject(key: string, buffer: Buffer, contentType: string): Promise<boolean> {
  const cfg = getS3Config();
  if (cfg) {
    const { url, headers } = signS3Request({
      cfg,
      method: 'PUT',
      key,
      body: buffer,
      contentType,
      cacheControl: 'public, max-age=31536000, immutable'
    });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12_000);
    try {
      const res = await fetch(url, { method: 'PUT', headers, body: new Uint8Array(buffer), signal: ctrl.signal });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        console.warn('[mediaStorage] S3 PUT failed', res.status, txt.slice(0, 180));
        return false;
      }
      return true;
    } catch (err) {
      console.warn('[mediaStorage] S3 PUT error', err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  if (isVercelBlobConfigured()) {
    try {
      const { put } = await import('@vercel/blob');
      await put(key, buffer, {
        access: 'private',
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType
      });
      return true;
    } catch (err) {
      console.warn('[mediaStorage] Vercel Blob PUT error', err instanceof Error ? err.message : String(err));
      return false;
    }
  }
  return false;
}

export async function getMediaObject(key: string): Promise<{ buffer: Buffer; contentType: string | null } | null> {
  const cfg = getS3Config();
  if (cfg) {
    const { url, headers } = signS3Request({ cfg, method: 'GET', key });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12_000);
    try {
      const res = await fetch(url, { method: 'GET', headers, signal: ctrl.signal });
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      return { buffer: Buffer.from(arr), contentType: res.headers.get('content-type') };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  if (isVercelBlobConfigured()) {
    try {
      const { get } = await import('@vercel/blob');
      const res = await get(key, { access: 'private' });
      if (!res || res.statusCode !== 200 || !res.stream) return null;
      const chunks: Buffer[] = [];
      const reader = res.stream.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) chunks.push(Buffer.from(value));
      }
      return { buffer: Buffer.concat(chunks), contentType: res.blob?.contentType ?? null };
    } catch {
      return null;
    }
  }
  return null;
}

export async function deleteMediaObject(key: string): Promise<void> {
  const cfg = getS3Config();
  if (cfg) {
    const { url, headers } = signS3Request({ cfg, method: 'DELETE', key });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8_000);
    try {
      await fetch(url, { method: 'DELETE', headers, signal: ctrl.signal });
    } catch {
      // Limpieza best-effort
    } finally {
      clearTimeout(timer);
    }
    return;
  }
  if (isVercelBlobConfigured()) {
    try {
      const { del } = await import('@vercel/blob');
      await del(key);
    } catch {
      // Limpieza best-effort
    }
  }
}

export function extractHostedMediaTokens(urls: unknown[]): string[] {
  const tokens = new Set<string>();
  for (const u of urls) {
    if (typeof u !== 'string') continue;
    const m = u.match(/\/api\/v1\/public\/product-media\/([A-Za-z0-9_-]{16,64})/);
    if (m && m[1]) tokens.add(m[1]);
  }
  return Array.from(tokens);
}

/** Elimina de S3 y de store_product_media fotos ya no referenciadas por ningún producto activo, tienda ni colección. */
export async function cleanupOrphanProductMedia(merchantId: string, candidateUrls: unknown[]): Promise<number> {
  const tokens = extractHostedMediaTokens(candidateUrls);
  if (!tokens.length) return 0;

  let removed = 0;
  for (const token of tokens) {
    try {
      const needle = `%/api/v1/public/product-media/${token}%`;
      const stillInProd = await db
        .prepare(
          `SELECT 1 FROM store_products sp
           JOIN products p ON p.id = sp.product_id
           WHERE sp.merchant_id = ? AND p.deleted_at IS NULL AND sp.photos_json LIKE ?
           LIMIT 1`
        )
        .get(merchantId, needle);
      if (stillInProd) continue;

      const stillInStore = await db
        .prepare(
          `SELECT 1 FROM merchant_stores
           WHERE merchant_id = ? AND (coalesce(logo_url, '') LIKE ? OR coalesce(banner_url, '') LIKE ?)
           LIMIT 1`
        )
        .get(merchantId, needle, needle);
      if (stillInStore) continue;

      const stillInCol = await db
        .prepare('SELECT 1 FROM store_collections WHERE merchant_id = ? AND coalesce(image_url, \'\') LIKE ? LIMIT 1')
        .get(merchantId, needle);
      if (stillInCol) continue;

      const row = (await db
        .prepare('SELECT id, storage_provider, storage_key FROM store_product_media WHERE merchant_id = ? AND token = ? LIMIT 1')
        .get(merchantId, token)) as { id: string; storage_provider?: string | null; storage_key?: string | null } | undefined;
      if (!row) continue;

      if ((row.storage_provider === 'S3' || row.storage_provider === 'VERCEL_BLOB') && row.storage_key) {
        await deleteMediaObject(row.storage_key);
      }
      await db.prepare('DELETE FROM store_product_media WHERE id = ? AND merchant_id = ?').run(row.id, merchantId);
      removed += 1;
    } catch {
      // No interrumpir flujo principal del usuario por limpieza asíncrona
    }
  }
  return removed;
}
