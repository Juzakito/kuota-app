// Utilidades puras para el Centro de Control MCP / OAuth 2.1 del comercio y validación de lotes de catálogo.
export interface McpConnectorLike {
  id: string;
  client_name: string;
  auth_method?: string;
  status: string;
}

export function formatMcpAuthMethod(method?: string): string {
  return method === 'OAUTH_2_1' ? 'OAuth 2.1' : 'Token manual';
}

export function summarizeMcpConnectors(connectors: McpConnectorLike[]) {
  let activeCount = 0;
  let oauthCount = 0;
  let manualCount = 0;
  let revokedCount = 0;
  for (const c of connectors) {
    if (c.status === 'ACTIVE') {
      activeCount++;
      if (c.auth_method === 'OAUTH_2_1') oauthCount++;
      else manualCount++;
    } else {
      revokedCount++;
    }
  }
  return { activeCount, oauthCount, manualCount, revokedCount };
}

export function buildMcpConnectGuide(mcpStoreOAuthUrl: string, client: 'claude' | 'chatgpt' | 'cursor'): string {
  const url = mcpStoreOAuthUrl.trim();
  if (client === 'claude') {
    return `En Claude.ai → Ajustes → Conectores → Agregar conector personalizado → pega ${url} e inicia sesión con tu Celular y PIN Kuota.`;
  }
  if (client === 'chatgpt') {
    return `En ChatGPT → Conectores / Aplicaciones MCP → Nuevo servidor MCP → pega ${url} y autoriza con OAuth 2.1 usando tu Celular y PIN.`;
  }
  return `En Cursor / VS Code → MCP Servers → agrega la URL Streamable HTTP ${url}; se abrirá el navegador para iniciar sesión en Kuota.`;
}

export interface BulkCatalogDraftItem {
  name: string;
  price_soles: number;
  stock?: number | null;
  sku?: string | null;
  category?: string;
}

export function validateBulkCatalogBatch(items: BulkCatalogDraftItem[]): {
  valid: BulkCatalogDraftItem[];
  errors: Array<{ index: number; message: string }>;
  truncated: boolean;
} {
  const truncated = items.length > 100;
  const slice = items.slice(0, 100);
  const valid: BulkCatalogDraftItem[] = [];
  const errors: Array<{ index: number; message: string }> = [];

  slice.forEach((it, index) => {
    const name = String(it?.name || '').trim();
    const price = Number(it?.price_soles);
    if (name.length < 2) {
      errors.push({ index, message: 'Nombre requerido (mín. 2 caracteres).' });
      return;
    }
    if (!Number.isFinite(price) || price < 1) {
      errors.push({ index, message: 'Precio inválido (mín. S/ 1.00).' });
      return;
    }
    const stock = it.stock === undefined || it.stock === null ? null : Math.max(0, Math.round(Number(it.stock)));
    valid.push({
      name: name.slice(0, 90),
      price_soles: Number(price.toFixed(2)),
      stock: Number.isFinite(stock as number) ? stock : null,
      sku: it.sku ? String(it.sku).trim().slice(0, 40) : null,
      category: it.category ? String(it.category).trim().slice(0, 40) : 'General'
    });
  });

  return { valid, errors, truncated };
}
