import { config } from './config.js';

/** IGV (18 %) en puntos básicos. */
export const IGV_BPS = 1800;
/** Comisión mínima por cobro, sin IGV: S/ 4.50 (el costo de 360pay es S/ 3.82 fijos por transacción; con IGV = S/ 5.31). */
export const MIN_FEE_CENTS = 450;

/** Tasa promedio de POS tradicionales usada para el cálculo de ahorro en F6. */
export const TRADITIONAL_POS_FEE_PCT = 3.45;

export interface Fees {
  /** Comisión de Kuota sin IGV. */
  base: number;
  igv: number;
  /** Total que se descuenta al comercio (comisión + IGV). */
  fee: number;
  net: number;
}

export function computeFees(amountCents: number, feeBps: number = config.feeBps): Fees {
  const base = Math.max(Math.ceil((amountCents * feeBps) / 10_000), MIN_FEE_CENTS);
  const igv = Math.ceil((base * IGV_BPS) / 10_000);
  const fee = base + igv;
  return { base, igv, fee, net: amountCents - fee };
}

export interface EarlyAdopterPromo {
  active: boolean;
  code: string;
  badge: string;
  label: string;
  subscription_price_cents: number;
  ends_at: string;
}

/** Promo Early Adopter: S/ 0 de suscripción durante diciembre 2026 (controlable por KUOTA_EARLY_ADOPTER_PROMO=0|1). */
export function getEarlyAdopterPromo(now: Date = new Date()): EarlyAdopterPromo {
  const override = String(process.env.KUOTA_EARLY_ADOPTER_PROMO || '').trim().toLowerCase();
  const endsAt = '2026-12-31T23:59:59-05:00';
  const defaultActive = now.getTime() <= Date.parse(endsAt);
  const active = override === '0' || override === 'false' ? false : override === '1' || override === 'true' ? true : defaultActive;
  return {
    active,
    code: 'EARLY_ADOPTER_DEC',
    badge: 'Early Adopter · S/ 0 en dic.',
    label: '0 suscripción durante diciembre para comercios early adopter (solo comisión 1% + IGV por cobro).',
    subscription_price_cents: 0,
    ends_at: endsAt
  };
}

export type PlanId = 'FREEMIUM' | 'BASIC' | 'PRO';
export interface Plan {
  id: PlanId;
  name: string;
  tagline: string;
  /** Suscripción mensual regular sin IGV (en céntimos). */
  price_cents: number;
  /** Suscripción anual regular sin IGV (10 meses = 2 meses gratis + implementación presencial). */
  annual_price_cents: number;
  /** Tope por transacción (null = sin tope). */
  max_tx_cents: number | null;
  /** Tope de ventas/cobros con tarjeta por día calendario Lima (null = ilimitadas). */
  max_daily_sales: number | null;
  users: number;
  multi_pos_qr: boolean;
  bulk_collections: boolean;
  features: string[];
}

export const PLANS: Record<PlanId, Plan> = {
  FREEMIUM: {
    id: 'FREEMIUM',
    name: 'Freemium',
    tagline: 'Para testear y negocios formales micro con cobros altos ocasionales',
    price_cents: 0,
    annual_price_cents: 0,
    max_tx_cents: null,
    max_daily_sales: 3,
    users: 1,
    multi_pos_qr: false,
    bulk_collections: false,
    features: [
      'S/ 0 suscripción mensual (solo 1 % + IGV por cobro)',
      'Hasta 3 ventas por día',
      'Facturación automática (boleta electrónica)',
      '1 usuario'
    ]
  },
  BASIC: {
    id: 'BASIC',
    name: 'Basic',
    tagline: 'Pequeños negocios que aceptan pagos con tarjetas: montos y frecuencia mediana',
    price_cents: 8000,
    annual_price_cents: 80000,
    max_tx_cents: 500_000,
    max_daily_sales: null,
    users: 1,
    multi_pos_qr: false,
    bulk_collections: false,
    features: [
      '1 usuario',
      'Hasta S/ 5,000 por transacción',
      'Liquidación en 48 horas hábiles',
      'Validación de Yapes y Plin en el mismo lugar',
      'Boleta automática al confirmar pago'
    ]
  },
  PRO: {
    id: 'PRO',
    name: 'Pro',
    tagline: 'Pequeño-medio negocios que aceptan pagos con tarjetas: montos altos y frecuentes',
    price_cents: 12000,
    annual_price_cents: 120000,
    max_tx_cents: null,
    max_daily_sales: null,
    users: 5,
    multi_pos_qr: true,
    bulk_collections: true,
    features: [
      'Todo lo del plan Basic',
      'Sin límite de monto por transacción (más de S/ 5,000)',
      'Cobranza masiva con recordatorios automáticos',
      'Hasta 5 usuarios y múltiples puntos de venta (QRs únicos por sede)'
    ]
  }
};

export type AgentPlanId = 'AGENT_QR' | 'AGENT_STORE';
export interface AgentPlan {
  id: AgentPlanId;
  name: string;
  /** Precio mensual en céntimos de sol (TC S/ 3.40: US$ 5 = S/ 17; US$ 99 = S/ 337). */
  price_cents: number;
  /** Precio anual en céntimos (10× mensual + implementación presencial incluida). */
  annual_price_cents: number;
  usd_reference: number;
  monthly_conversations: number;
  requires_formal: boolean;
  features: string[];
}

export const AGENT_PLANS: Record<AgentPlanId, AgentPlan> = {
  AGENT_QR: {
    id: 'AGENT_QR',
    name: 'Agente QR',
    price_cents: 1700,
    annual_price_cents: 17000,
    usd_reference: 5,
    monthly_conversations: 150,
    requires_formal: false,
    features: ['Vende y confirma pagos por QR de Yape o Plin (sin riel bancario)', 'Hasta 150 conversaciones al mes', 'Conciliación automática en Ventas']
  },
  AGENT_STORE: {
    id: 'AGENT_STORE',
    name: 'Agente + Tienda',
    price_cents: 33700,
    annual_price_cents: 337000,
    usd_reference: 99,
    monthly_conversations: 1500,
    requires_formal: true,
    features: ['Todo lo del Agente QR + cobros Kuota Payments', 'Más de 1,500 conversaciones al mes', 'Acceso prioritario a Tienda web (Fase 3)']
  }
};

export const isValidPlanId = (id: unknown): id is PlanId => id === 'FREEMIUM' || id === 'BASIC' || id === 'PRO';
export const planOf = (id: unknown): Plan => (id === 'PRO' ? PLANS.PRO : id === 'FREEMIUM' ? PLANS.FREEMIUM : PLANS.BASIC);
export const agentPlanOf = (id: unknown): AgentPlan => (id === 'AGENT_STORE' ? AGENT_PLANS.AGENT_STORE : AGENT_PLANS.AGENT_QR);
export const withIgv = (cents: number) => cents + Math.ceil((cents * IGV_BPS) / 10_000);
