// Cliente API tipado para Kuota App v3 (Fase 3: Tienda Agentic + Saldo/Agente Comprador · Fase 4: Cashback 2.5%, BNPL 0%, Red Proveedores y Crédito).
import { apiRequest } from './client';
import { getBuyerId, getBuyerToken } from './v2';

function buyerRequest<T = any>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const bid = getBuyerId();
  const btok = getBuyerToken();
  return apiRequest<T>(endpoint, {
    ...options,
    headers: {
      ...(bid ? { 'X-Buyer-Id': bid } : {}),
      ...(btok ? { 'X-Buyer-Token': btok } : {}),
      ...(options.headers || {})
    }
  });
}

// ── Tipos Fase 3 · Tienda Agentic Commerce ────────────────────────────────────
export interface MerchantStore {
  merchant_id: string;
  slug: string;
  title: string;
  tagline: string | null;
  whatsapp_phone: string | null;
  active: boolean;
  accept_ai_agents: boolean;
  theme_color: string;
  created_at: string;
  updated_at: string;
}

export interface MyStoreResponse {
  is_formal: boolean;
  suggested_slug: string;
  store: MerchantStore | null;
  storefront_url: string | null;
  agent_manifest_url: string | null;
  catalog_count: number;
  catalog: Array<{ id: string; name: string; price_cents: number; is_frequent: number }>;
  stats: { total_orders: number; paid_orders: number; revenue_cents: number };
}

export interface StoreOrder {
  id: string;
  store_slug: string;
  buyer_name: string | null;
  buyer_phone: string | null;
  channel: 'WEB_STORE' | 'BUYER_AGENT' | 'WHATSAPP_CATALOG';
  items: Array<{ product_id: string; name: string; price_cents: number; qty: number }>;
  total_cents: number;
  payment_method: 'KUOTA_BALANCE' | 'KUOTA_PAYMENTS' | 'YAPE_PLIN';
  status: 'PENDING' | 'PAID' | 'FULFILLED' | 'CANCELLED';
  boleta_number: string | null;
  created_at: string;
  paid_at: string | null;
}

// ── Tipos Fase 3 · Comprador (Saldo + Agente) ─────────────────────────────────
export interface BuyerWalletTxn {
  id: string;
  kind: 'TOPUP' | 'PURCHASE' | 'REFUND';
  amount_cents: number;
  balance_after_cents: number;
  reference_id: string | null;
  description: string | null;
  mode: string;
  created_at: string;
}

export interface BuyerAgentSettings {
  active: boolean;
  max_per_order_cents: number;
  require_confirmation_over_cents: number;
  allowed_categories: string[];
}

export interface BuyerAgentOrder {
  id: string;
  prompt: string;
  matched_merchant_id: string | null;
  matched_merchant_name: string | null;
  matched_store_slug: string | null;
  matched_product_id: string | null;
  matched_product_name: string | null;
  matched_price_cents: number | null;
  status: 'QUOTED' | 'AWAITING_CONFIRMATION' | 'PAID' | 'CANCELLED';
  store_order_id: string | null;
  agent_reasoning: string | null;
  created_at: string;
  resolved_at: string | null;
}

// ── Tipos Fase 4 · Cashback, Red de Proveedores, BNPL y Crédito ──────────────
export interface CashbackResponse {
  wallet: {
    balance_cents: number;
    total_earned_cents: number;
    total_spent_network_cents: number;
    total_withdrawn_cents: number;
    updated_at: string;
  };
  rate_info: {
    market_pos_pct: number;
    kuota_pos_pct: number;
    cashback_pct: number;
    network_bonus_default_pct: number;
    examples: Array<{ sale_cents: number; cashback_cents: number }>;
  };
  settlement_account: string | null;
  ledger: Array<{
    id: string;
    kind: 'EARNED' | 'SPENT_NETWORK' | 'WITHDRAWN';
    amount_cents: number;
    discount_bonus_cents: number;
    ref_id: string | null;
    description: string | null;
    created_at: string;
  }>;
}

export interface NetworkSupplier {
  id: string;
  name: string;
  kind: 'AFFILIATED' | 'MERCHANT_SUPPLIER';
  category: string;
  network_discount_pct: number;
  min_order_cents: number;
  accepts_bnpl: boolean;
  accepts_cashback: boolean;
  accepts_credit: boolean;
  delivery_zones: string | null;
  whatsapp_orders: string | null;
  ruc_verified: boolean;
  is_self: boolean;
  sample_products: Array<{ name: string; price_cents: number }>;
}

export interface MySupplierProfile {
  active: boolean;
  wholesale_category: string;
  min_order_cents: number;
  network_discount_pct: number;
  accepts_bnpl: boolean;
  accepts_cashback: boolean;
  accepts_credit: boolean;
  delivery_zones: string;
  whatsapp_orders: string | null;
  total_network_sales_cents?: number;
}

export interface BnplOrder {
  id: string;
  supplier_id: string;
  supplier_name: string;
  description: string;
  principal_cents: number;
  cashback_applied_cents: number;
  discount_cents: number;
  financed_cents: number;
  grace_days: number;
  interest_rate_bps: number;
  interest_cents: number;
  total_due_cents: number;
  status: 'ACTIVE_GRACE' | 'CONVERTED_CREDIT' | 'PAID' | 'CANCELLED';
  due_grace_at: string;
  due_credit_at: string;
  paid_at: string | null;
  created_at: string;
}

export interface BnplOverview {
  is_formal: boolean;
  limit_cents: number;
  used_cents: number;
  available_cents: number;
  grace_days: number;
  on_time_count: number;
  next_grace_tier: { target_on_time: number; next_grace_days: number; remaining: number } | null;
  credit_conversion_rate_bps: number;
  credit_conversion_term_days: number;
  validated_sales_count: number;
  cashback_balance_cents: number;
  active_orders: BnplOrder[];
  history_orders: BnplOrder[];
}

export interface Phase4Summary {
  cashback: { balance_cents: number; total_earned_cents: number };
  bnpl: { limit_cents: number; available_cents: number; grace_days: number; on_time_count: number; active_count: number };
  credit: { level: number; limit_cents: number; used_cents: number; available_cents: number; score: number; tier: string };
  supplier: { active: boolean; network_discount_pct: number; total_network_sales_cents: number };
  store: { active: boolean; slug: string | null };
}

export const v3Api = {
  // Fase 3 · Tienda Agentic Commerce (Comercio)
  getMyStore: () => apiRequest<MyStoreResponse>('/store/me'),
  saveMyStore: (data: {
    slug?: string;
    title?: string;
    tagline?: string;
    whatsapp_phone?: string;
    active?: boolean;
    accept_ai_agents?: boolean;
    theme_color?: string;
  }) =>
    apiRequest<{ store: MerchantStore; storefront_url: string; agent_manifest_url: string }>('/store/me', {
      method: 'PUT',
      body: JSON.stringify(data)
    }),
  getMyStoreOrders: () => apiRequest<{ items: StoreOrder[] }>('/store/me/orders'),
  fulfillStoreOrder: (id: string) =>
    apiRequest<{ id: string; status: string }>(`/store/me/orders/${encodeURIComponent(id)}/fulfill`, {
      method: 'POST',
      body: '{}'
    }),

  // Fase 3 · Comprador (Saldo Prepagado + Agente de Compras)
  topupBuyerWallet: (amount_cents: number, method: 'CARD' | 'YAPE' | 'PLIN' = 'CARD') =>
    buyerRequest<{ txn_id: string; balance_cents: number; amount_cents: number; sandbox: boolean }>('/buyer/wallet/topup', {
      method: 'POST',
      body: JSON.stringify({ amount_cents, method })
    }),
  getBuyerWalletTxns: () =>
    buyerRequest<{
      wallet: { balance_cents: number; total_recharged_cents: number; total_spent_cents: number; model: string; withdrawable: boolean };
      items: BuyerWalletTxn[];
    }>('/buyer/wallet/txns'),
  updateBuyerAgentSettings: (settings: Partial<BuyerAgentSettings>) =>
    buyerRequest<BuyerAgentSettings>('/buyer/agent/settings', {
      method: 'PUT',
      body: JSON.stringify(settings)
    }),
  requestBuyerAgent: (prompt: string, auto_buy = false) =>
    buyerRequest<{
      order: BuyerAgentOrder;
      auto_executed: boolean;
      has_enough_balance?: boolean;
      wallet_balance_cents: number;
      store_order?: StoreOrder;
    }>('/buyer/agent/request', {
      method: 'POST',
      body: JSON.stringify({ prompt, auto_buy })
    }),
  getBuyerAgentOrders: () => buyerRequest<{ items: BuyerAgentOrder[] }>('/buyer/agent/orders'),
  confirmBuyerAgentOrder: (id: string) =>
    buyerRequest<{ order: BuyerAgentOrder; boleta_number: string | null; wallet_balance_cents: number }>(
      `/buyer/agent/orders/${encodeURIComponent(id)}/confirm`,
      { method: 'POST', body: '{}' }
    ),
  cancelBuyerAgentOrder: (id: string) =>
    buyerRequest<{ id: string; status: string }>(`/buyer/agent/orders/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: '{}'
    }),

  // Fase 4 · Cashback 2.5%
  getCashback: () => apiRequest<CashbackResponse>('/merchants/me/cashback'),
  withdrawCashback: (amount_cents: number, pin: string) =>
    apiRequest<{ payout_id: string; amount_cents: number; destination: string; balance_after_cents: number }>(
      '/merchants/me/cashback/withdraw',
      { method: 'POST', body: JSON.stringify({ amount_cents, pin }) }
    ),

  // Fase 4 · Red de Proveedores Unificada
  getNetworkSuppliers: () => apiRequest<{ suppliers: NetworkSupplier[] }>('/merchants/me/network/suppliers'),
  getMySupplier: () => apiRequest<{ supplier: MySupplierProfile }>('/merchants/me/network/my-supplier'),
  saveMySupplier: (data: Partial<MySupplierProfile>) =>
    apiRequest<{ supplier: MySupplierProfile }>('/merchants/me/network/my-supplier', {
      method: 'PUT',
      body: JSON.stringify(data)
    }),

  // Fase 4 · BNPL Diario 0%
  getBnpl: () => apiRequest<BnplOverview>('/merchants/me/bnpl'),
  createBnplOrder: (data: {
    supplier_id: string;
    principal_cents: number;
    description: string;
    apply_cashback_cents?: number;
    pin: string;
  }) =>
    apiRequest<{ order: BnplOrder }>('/merchants/me/bnpl/orders', {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  payBnplOrder: (id: string) =>
    apiRequest<{ id: string; status: string; paid_in_grace: boolean; interest_cents: number; new_grace_days: number; on_time_count: number }>(
      `/merchants/me/bnpl/orders/${encodeURIComponent(id)}/pay`,
      { method: 'POST', body: '{}' }
    ),
  convertBnplOrder: (id: string) =>
    apiRequest<{ order: BnplOrder; message: string }>(`/merchants/me/bnpl/orders/${encodeURIComponent(id)}/convert`, {
      method: 'POST',
      body: '{}'
    }),

  // Fase 4 · Crédito por Niveles + Resumen unificado
  getPhase4Summary: () => apiRequest<Phase4Summary>('/merchants/me/phase4/summary'),
  getCreditLine: () => apiRequest<any>('/credit/line'),
  getCreditLevels: () => apiRequest<{ levels: any[] }>('/credit/levels'),
  getCreditScore: () => apiRequest<any>('/credit/score/me'),
  getActiveCreditPurchase: () => apiRequest<any>('/credit/purchases/active'),
  simulateCredit: (purchase_cents: number, installments: number) =>
    apiRequest<any>('/credit/simulations', {
      method: 'POST',
      body: JSON.stringify({ purchase_cents, installments })
    }),
  createCreditPurchase: (data: { provider_id: string; total_cents: number; installments: number; pin: string; idempotency_key: string }) =>
    apiRequest<any>('/credit/purchases', {
      method: 'POST',
      body: JSON.stringify(data)
    }),
  payCreditInstallment: (id: string) =>
    apiRequest<any>(`/credit/installments/${encodeURIComponent(id)}/pay`, {
      method: 'POST',
      body: '{}'
    })
};
