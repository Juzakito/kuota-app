// Motor de onboarding intuitivo y guía interactiva de funcionalidades para usuarios nuevos de Kuota.
// Persiste de forma independiente:
//  - Historia introductoria previa al registro (primer arranque de la app).
//  - Guía interactiva post-registro diferenciada por rol ('commerce' vs 'buyer').

export type OnboardingTourRole = 'commerce' | 'buyer';

export interface TourStepDef {
  id: string;
  badge: string;
  title: string;
  description: string;
  highlights: string[];
  /** Pestaña que se muestra suavemente de fondo sin disparar bloqueos de PIN o RUC. */
  previewTab?: string;
  /** Etiqueta del botón del dock inferior al que apunta este paso (si aplica). */
  dockHint?: string;
  accent: 'sapphire' | 'emerald' | 'indigo' | 'violet';
  iconKey: 'home' | 'validator' | 'sales' | 'pos' | 'agent' | 'shield' | 'network' | 'pay360' | 'lens';
}

const INTRO_KEY = 'kuota.onboarding.intro_seen.v1';
const TOUR_KEYS: Record<OnboardingTourRole, string> = {
  commerce: 'kuota.onboarding.tour_seen.commerce.v1',
  buyer: 'kuota.onboarding.tour_seen.buyer.v1'
};

function safeRead(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeWrite(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* sin almacenamiento */
  }
}

export function hasSeenIntro(): boolean {
  return safeRead(INTRO_KEY) === '1';
}

export function markIntroSeen(): void {
  safeWrite(INTRO_KEY, '1');
}

export function resetIntroSeen(): void {
  safeWrite(INTRO_KEY, null);
}

export function hasSeenRoleTour(role: OnboardingTourRole): boolean {
  return safeRead(TOUR_KEYS[role]) === '1';
}

export function markRoleTourSeen(role: OnboardingTourRole): void {
  safeWrite(TOUR_KEYS[role], '1');
}

export function resetRoleTour(role?: OnboardingTourRole): void {
  if (role) {
    safeWrite(TOUR_KEYS[role], null);
    return;
  }
  safeWrite(TOUR_KEYS.commerce, null);
  safeWrite(TOUR_KEYS.buyer, null);
}

export function shouldAutoShowRoleTour(role: OnboardingTourRole): boolean {
  return !hasSeenRoleTour(role);
}

export const COMMERCE_TOUR_STEPS: TourStepDef[] = [
  {
    id: 'commerce_home',
    badge: 'Tu centro de control',
    title: 'Todo lo que vendes hoy, en un vistazo',
    description:
      'Tu pantalla de Inicio suma en tiempo real cada Yape, Plin, cobro POS y pedido de tu Agente. También tienes Mostrador con voz y Cierre de caja.',
    highlights: [
      'Meta diaria con progreso en vivo',
      'Mostrador con anuncio por voz para tu caja',
      'Cierre de caja en 1 toque a las 9 PM'
    ],
    previewTab: 'inicio',
    dockHint: 'Inicio',
    accent: 'sapphire',
    iconKey: 'home'
  },
  {
    id: 'commerce_validator',
    badge: '0 % comisión · Automático',
    title: 'Validador Yape y Plin anti-estafas',
    description:
      'Cada vez que te transfieren, Kuota lee únicamente la notificación oficial del banco o billetera, ignora tus pagos salientes y confirma el ingreso con sonido.',
    highlights: [
      'Detecta Yape, Plin, BCP, BBVA, Interbank y Scotiabank',
      'Funciona en segundo plano y guarda pagos incluso sin señal',
      'Nunca lee tus chats ni mensajes personales'
    ],
    previewTab: 'inicio',
    dockHint: 'Inicio',
    accent: 'emerald',
    iconKey: 'validator'
  },
  {
    id: 'commerce_sales',
    badge: 'Historial, Boletas y Fiado',
    title: 'Ventas ordenadas y boletas al instante',
    description:
      'En Ventas encuentras cada cobro validado, compartes comprobantes PNG o tickets térmicos de 58 mm, emites boletas SUNAT y controlas Fiado y Gastos.',
    highlights: [
      'Comprobantes listos para enviar por WhatsApp',
      'Boletas electrónicas y seguimiento de abonos 48 h',
      'Control de Fiado, Gastos y clientes frecuentes'
    ],
    previewTab: 'ventas',
    dockHint: 'Ventas',
    accent: 'indigo',
    iconKey: 'sales'
  },
  {
    id: 'commerce_pos_studio',
    badge: 'Botón central Cobrar + PC',
    title: 'Cobra con tarjeta al 1% y gestiona en Studio',
    description:
      'El botón azul central te permite generar QR o links de cobro al 1% + IGV (con tu RUC). Para editar catálogo masivo, tienda online o MCP, abre Kuota Studio desde tu PC.',
    highlights: [
      'Comisión baja 1% + IGV · abono en hasta 48 h hábiles',
      'App ligera pensada para cobrar rápido en mostrador',
      'Kuota Studio en PC sincroniza tu catálogo en tiempo real'
    ],
    previewTab: 'inicio',
    dockHint: 'Cobrar',
    accent: 'sapphire',
    iconKey: 'pos'
  },
  {
    id: 'commerce_lens_catalog',
    badge: 'Kuota Lens IA · Google Lens + OCR',
    title: 'Escanea productos con cámara y arma tu catálogo',
    description:
      'En Mis productos › Tienda Agentic Commerce apunta la cámara a cualquier artículo: nuestro lente óptico lee etiquetas, códigos EAN y sugiere nombre y precio en S/ listos para confirmar.',
    highlights: [
      'Reconocimiento óptico de marcas, gramos/ml y códigos de barras 775/EAN',
      'Retícula inteligente multi-producto con confirmación en 1 toque',
      'Sincroniza foto e índice semántico en tu tienda, POS y WhatsApp'
    ],
    previewTab: 'inicio',
    dockHint: 'Inicio',
    accent: 'sapphire',
    iconKey: 'lens'
  },
  {
    id: 'commerce_agent',
    badge: 'Atención IA 24/7',
    title: 'Tu Agente WhatsApp vende mientras atiendes',
    description:
      'Conecta tu WhatsApp en 10 segundos. Tu agente responde precios y stock real, envía tu QR o link de pago y te avisa cuando un cliente necesita atención humana.',
    highlights: [
      'Personalizado automáticamente con el catálogo de tu negocio',
      'Envía cobros Yape/Plin o Kuota POS sin salir del chat',
      'Toma el control manual de cualquier conversación cuando quieras'
    ],
    previewTab: 'agente',
    dockHint: 'Agente',
    accent: 'violet',
    iconKey: 'agent'
  }
];

export const BUYER_TOUR_STEPS: TourStepDef[] = [
  {
    id: 'buyer_limits',
    badge: 'Seguridad primero',
    title: 'Tus límites de gasto siempre te protegen',
    description:
      'Tu tope por compra y presupuesto mensual bloquean automáticamente cualquier intento de orden que exceda lo que definiste, tanto en la app como por MCP.',
    highlights: [
      'Protección obligatoria contra errores de IA o cobros duplicados',
      'Puedes ajustar tus topes en cualquier momento con tu PIN',
      'Cero custodia: nunca recargas saldo en Kuota'
    ],
    previewTab: 'buyer_home',
    dockHint: 'Inicio',
    accent: 'emerald',
    iconKey: 'shield'
  },
  {
    id: 'buyer_agent',
    badge: 'Agente IA + Notas de voz',
    title: 'Habla, sube audios o chatea con tu Agente IA',
    description:
      'Graba una nota de voz en vivo, sube un audio o escribe lo que necesitas. Tu agente IA conversa contigo, compara comercios verificados y arma propuestas dentro de tus límites.',
    highlights: [
      'Grabadora con onda de voz en vivo y subida de archivos de audio',
      'Agente conversacional con memoria y búsqueda semántica híbrida',
      'También puedes conectar Claude o ChatGPT con tu token MCP'
    ],
    previewTab: 'buyer_home',
    dockHint: 'Inicio',
    accent: 'sapphire',
    iconKey: 'agent'
  },
  {
    id: 'buyer_network',
    badge: 'Red Kuota Commerce',
    title: 'Explora comercios verificados por rubro',
    description:
      'En la pestaña Comercios filtra negocios reales por categoría o distrito y toca «Pedir con mi agente» para comprar directo en esa tienda.',
    highlights: [
      'Tiendas verificadas con catálogo y stock actualizado',
      'Filtros rápidos por rubro, distrito y entrega',
      'Acceso directo al chat con tu agente sobre esa tienda'
    ],
    previewTab: 'buyer_network',
    dockHint: 'Comercios',
    accent: 'indigo',
    iconKey: 'network'
  },
  {
    id: 'buyer_360pay',
    badge: '360 Pay · Pago directo',
    title: 'Apruebas y pagas desde tu banco o Yape',
    description:
      'Cuando eliges una propuesta, recibes tu código y QR 360 Pay con monto exacto. Pagas directo desde tu banco o billetera y sigues el pedido hasta recibirlo.',
    highlights: [
      'Orden exacta dentro de tus límites configurados',
      'Boleta, código de entrega y seguimiento en tiempo real',
      'Si también tienes negocio, cambia de perfil sin volver a registrarte'
    ],
    previewTab: 'buyer_prefs',
    dockHint: 'Prefs',
    accent: 'violet',
    iconKey: 'pay360'
  }
];

export function getTourSteps(role: OnboardingTourRole): TourStepDef[] {
  return role === 'buyer' ? BUYER_TOUR_STEPS : COMMERCE_TOUR_STEPS;
}
