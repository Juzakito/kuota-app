// Caché persistente Stale-While-Revalidate (SWR) por comercio para apertura en 0 ms en redes 3G/4G.
// Mantiene memoria en RAM + respaldo en localStorage aislado por scope (merchantId) y se limpia al cerrar sesión.

const PREFIX = 'kuota.swr.v1.';
const memCache = new Map<string, { ts: number; data: unknown }>();

function storageKey(scope: string, key: string): string {
  const safeScope = (scope || 'anon').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48);
  return `${PREFIX}${safeScope}.${key}`;
}

function getStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    /* sin almacenamiento */
  }
  return null;
}

export function readSwr<T>(key: string, scope: string, maxAgeMs = 12 * 60 * 60_000): T | null {
  const full = storageKey(scope, key);
  const now = Date.now();
  const inMem = memCache.get(full);
  if (inMem) {
    if (now - inMem.ts <= maxAgeMs) return inMem.data as T;
    memCache.delete(full);
  }
  const st = getStorage();
  if (!st) return null;
  try {
    const raw = st.getItem(full);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts?: number; data?: T };
    if (!parsed || typeof parsed.ts !== 'number' || now - parsed.ts > maxAgeMs) {
      st.removeItem(full);
      return null;
    }
    memCache.set(full, { ts: parsed.ts, data: parsed.data });
    return (parsed.data ?? null) as T | null;
  } catch {
    return null;
  }
}

export function writeSwr<T>(key: string, data: T, scope: string): void {
  const full = storageKey(scope, key);
  const entry = { ts: Date.now(), data };
  memCache.set(full, entry);
  const st = getStorage();
  if (!st) return;
  try {
    st.setItem(full, JSON.stringify(entry));
  } catch {
    // Cuota llena: limpiar entradas SWR antiguas y reintentar una vez.
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < st.length; i++) {
        const k = st.key(i);
        if (k && k.startsWith(PREFIX)) keysToRemove.push(k);
      }
      for (const k of keysToRemove) st.removeItem(k);
      st.setItem(full, JSON.stringify(entry));
    } catch {
      /* mantener solo en RAM */
    }
  }
}

export function invalidateSwr(keyPrefix: string, scope: string): void {
  const targetPrefix = storageKey(scope, keyPrefix);
  for (const k of Array.from(memCache.keys())) {
    if (k.startsWith(targetPrefix)) memCache.delete(k);
  }
  const st = getStorage();
  if (!st) return;
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < st.length; i++) {
      const k = st.key(i);
      if (k && k.startsWith(targetPrefix)) toRemove.push(k);
    }
    for (const k of toRemove) st.removeItem(k);
  } catch {
    /* best-effort */
  }
}

export function clearAllSwr(): void {
  memCache.clear();
  const st = getStorage();
  if (!st) return;
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < st.length; i++) {
      const k = st.key(i);
      if (k && k.startsWith(PREFIX)) toRemove.push(k);
    }
    for (const k of toRemove) st.removeItem(k);
  } catch {
    /* best-effort */
  }
}
