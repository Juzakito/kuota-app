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

export type PlanId = 'BASIC' | 'PRO';
export interface Plan {
  id: PlanId;
  name: string;
  /** Suscripción mensual sin IGV. */
  price_cents: number;
  /** Suscripción anual sin IGV (10 meses = 2 meses gratis + implementación presencial). */
  annual_price_cents: number;
  /** Tope por transacción (null = sin tope). */
  max_tx_cents: number | null;
  users: number;
  features: string[];
}

export const PLANS: Record<PlanId, Plan> = {
  BASIC: {
    id: 'BASIC',
    name: 'Basic',
    price_cents: 8000,
    annual_price_cents: 80000,
    max_tx_cents: 500_000,
    users: 1,
    features: ['Hasta S/ 5,000 por transacción', 'Cobro por QR y código de pago', 'Boleta automática al confirmar pago', 'Liquidación en 48 h hábiles']
  },
  PRO: {
    id: 'PRO',
    name: 'Pro',
    price_cents: 12000,
    annual_price_cents: 120000,
    max_tx_cents: null,
    users: 5,
    features: ['Más de S/ 5,000 por transacción', 'Cobranza masiva', 'Hasta 5 usuarios', 'Boleta automática al confirmar pago']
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
    features: ['Vende y confirma pagos por QR de Yape o Plin', 'Hasta 150 conversaciones al mes', 'Conciliación automática en Ventas']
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

export const planOf = (id: unknown): Plan => (id === 'PRO' ? PLANS.PRO : PLANS.BASIC);
export const agentPlanOf = (id: unknown): AgentPlan => (id === 'AGENT_STORE' ? AGENT_PLANS.AGENT_STORE : AGENT_PLANS.AGENT_QR);
export const withIgv = (cents: number) => cents + Math.ceil((cents * IGV_BPS) / 10_000);
