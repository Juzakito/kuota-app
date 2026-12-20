// Suite de pruebas unitarias del Frontend Kuota (Node 24 native TS test runner):
//   1. Paridad exacta del clasificador Yape/Plin/Bancos (INCOMING vs OUTGOING vs IGNORED).
//   2. Caché offline-first SWR (lectura 0 ms, aislamiento por comercio, expiración TTL y limpieza al salir).
//   3. Ticket térmico 58mm (escapado HTML anti-XSS y formato soles).
//   4. Parser CSV de catálogo (comas, punto y coma Excel Perú, prefijo S/, comillas, validación y tope 50).
//   5. Preferencias de dispositivo (bloqueo automático 0/1/3/5 min, modo oscuro OLED y reset).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hasBuyerPendingPaymentDetails,
  BUYER_PAYMENT_POLL_INTERVAL_MS,
  isBuyerOrderPaymentConfirmed,
  isBuyerOrderPaymentFailed,
  isBuyerOrderPaymentPending,
  startBuyerOrderPaymentPolling
} from '../src/lib/buyerPaymentPolling.ts';
import {
  classifyPaymentNotificationLocal,
  humanDirectionReason
} from '../src/services/paymentNotificationClassifier.ts';
import { clearAllSwr, invalidateSwr, readSwr, writeSwr } from '../src/lib/swrCache.ts';
import { buildDailyCloseTicket58mmHtml, buildThermalTicket58mmHtml, formatReceiptSoles } from '../src/lib/receiptCanvas.ts';
import { CATALOG_CSV_TEMPLATE, parseCatalogCsv, serializeCatalogCsv } from '../src/lib/catalogCsv.ts';
import { calculateCashChange, cashBillSuggestions } from '../src/lib/cashChange.ts';
import {
  buildMcpConnectGuide,
  formatMcpAuthMethod,
  summarizeMcpConnectors,
  validateBulkCatalogBatch
} from '../src/lib/mcpCatalogHelper.ts';
import {
  computeReconciliationRatePct,
  formatConfidenceLabel,
  formatOcrProviderLabel,
  formatVoucherStatusLabel
} from '../src/lib/reconciliationHelper.ts';
import {
  classifyHardwareTier,
  classifyViewport,
  resolveActiveTier
} from '../src/lib/hardwareProfile.ts';
import {
  availabilityBadge,
  computeCheckoutTotals,
  normalizeCheckoutDeliveryOptions
} from '../src/lib/checkoutMath.ts';
import {
  BUYER_TOUR_STEPS,
  COMMERCE_TOUR_STEPS,
  getTourSteps,
  hasSeenIntro,
  hasSeenRoleTour,
  markIntroSeen,
  markRoleTourSeen,
  resetIntroSeen,
  resetRoleTour,
  shouldAutoShowRoleTour
} from '../src/lib/onboardingTour.ts';
import {
  getAutoLockMinutes,
  getThemePreference,
  isBiometricEnabled,
  isListenerPreferred,
  onSettingsChange,
  resetSettings,
  resolveEffectiveTheme,
  setAutoLockMinutes,
  setBiometricEnabled,
  setListenerPreferred,
  setThemePreference
} from '../src/services/appSettings.ts';

function installMockLocalStorage() {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      get length() { return store.size; }
    }
  });
  return store;
}

describe('Kuota Frontend · Clasificador, SWR, Tickets, CSV Catálogo y Preferencias', () => {
  test('1. Clasifica correctamente ingresos reales vs yapeos salientes vs promociones', () => {
    const incoming = classifyPaymentNotificationLocal(
      'Confirmación de Pago',
      'Yape! Juan Carlos Pérez te envió un pago por S/ 25.00. El cód. de seguridad es: 482',
      'com.bcp.innovacxion.yapeapp'
    );
    assert.equal(incoming.direction, 'INCOMING');
    assert.equal(incoming.channel, 'YAPE');
    assert.equal(incoming.amountCents, 2500);
    assert.equal(incoming.payerName, 'Juan Carlos Pérez');
    assert.equal(incoming.operationRef, 'SEG-482');
    assert.equal(incoming.securityCode, '482');

    const plinIn = classifyPaymentNotificationLocal(
      'Plin',
      '¡Recibiste un Plin! Sofía Ramos te plineó S/ 45.00',
      'pe.com.interbank.mobilebanking'
    );
    assert.equal(plinIn.direction, 'INCOMING');
    assert.equal(plinIn.channel, 'PLIN');
    assert.equal(plinIn.amountCents, 4500);

    const outgoingSamples: Array<[string, string]> = [
      ['Yape', 'Yapeaste S/ 25.00 a Bodega Don Pepe'],
      ['Confirmación de Pago', 'Yapeo exitoso a Pollería Rokys por S/ 65.00'],
      ['Confirmación de Pago', 'Pago de servicio exitoso: Luz del Sur por S/ 125.40'],
      ['Yape', 'Recarga exitosa de S/ 10.00 al 987654321'],
      ['Yape', 'Recibiste tu comprobante de pago por S/ 45.00 a Enel'],
      ['BCP', 'Consumo aprobado por S/ 89.90 en Wong'],
      ['BBVA', 'Transferiste S/ 200.00 a Cuenta BCP']
    ];
    for (const [title, text] of outgoingSamples) {
      const r = classifyPaymentNotificationLocal(title, text);
      assert.equal(r.direction, 'OUTGOING', `Debe ser OUTGOING: ${title} | ${text}`);
      assert.ok(humanDirectionReason(r.reason).length > 4);
    }

    const ignoredSamples: Array<[string, string]> = [
      ['Yape', '¡Gana S/ 50 yapeando tus servicios hoy!'],
      ['Yape', 'Pide tu crédito Yape hasta S/ 1,500 al instante'],
      ['Yape', 'Carlos te solicita un yapeo de S/ 30.00'],
      ['Yape', 'Tu código de aprobación es 482910 para tu operación de S/ 50.00']
    ];
    for (const [title, text] of ignoredSamples) {
      const r = classifyPaymentNotificationLocal(title, text);
      assert.equal(r.direction, 'IGNORED', `Debe ser IGNORED: ${title} | ${text}`);
    }
  });

  test('2. Caché offline-first SWR aísla datos entre comercios y se limpia al cerrar sesión', () => {
    installMockLocalStorage();
    clearAllSwr();
    writeSwr('home_v2', { business_name: 'Bodega Sol', total: 12000 }, 'mer_A');
    writeSwr('home_v2', { business_name: 'Textil Luna', total: 45000 }, 'mer_B');

    assert.deepEqual(readSwr('home_v2', 'mer_A'), { business_name: 'Bodega Sol', total: 12000 });
    assert.deepEqual(readSwr('home_v2', 'mer_B'), { business_name: 'Textil Luna', total: 45000 });

    invalidateSwr('home_', 'mer_A');
    assert.equal(readSwr('home_v2', 'mer_A'), null);
    assert.deepEqual(readSwr('home_v2', 'mer_B'), { business_name: 'Textil Luna', total: 45000 });

    clearAllSwr();
    assert.equal(readSwr('home_v2', 'mer_B'), null);
  });

  test('3. Genera ticket térmico 58mm seguro (escapado HTML anti-XSS) y formatea soles', () => {
    assert.equal(formatReceiptSoles(4550), 'S/ 45.50');
    const html = buildThermalTicket58mmHtml({
      businessName: 'Bodega <Sol> & Luna',
      amountCents: 4550,
      channelLabel: 'Yape',
      statusLabel: 'Validada',
      concept: 'Arroz y azúcar',
      payerName: 'María <script>alert(1)</script>',
      operationRef: 'SEG-482',
      occurredAt: '2026-12-01T15:30:00.000Z',
      saleId: 'sale_test_123456'
    });
    assert.ok(html.includes('size: 58mm auto'));
    assert.ok(html.includes('S/ 45.50'));
    assert.ok(html.includes('SEG-482'));
    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.ok(html.includes('&lt;script&gt;'));
  });

  test('4. Parser CSV de catálogo soporta plantilla estándar y comillas', () => {
    const res = parseCatalogCsv(CATALOG_CSV_TEMPLATE);
    assert.equal(res.errors.length, 0);
    assert.equal(res.items.length, 3);
    assert.deepEqual(res.items[0], {
      name: 'Inca Kola 1.5L',
      price_cents: 650,
      stock: 24,
      barcode: '7750182001234'
    });
    assert.equal(res.items[2].barcode, null);
  });

  test('5. Parser CSV de catálogo soporta Excel Perú (punto y coma, prefijo S/ y coma decimal)', () => {
    const excelPeru = [
      '\uFEFFProducto;Precio;Stock;Codigo',
      '"Arroz, Extra 5kg";S/ 21,50;12;7750123456789',
      'Azúcar Rubia 1kg;S/ 4.20;;',
      'A;10.00;5;',
      'Gaseosa Mala;0.10;5;',
      'Agua Cielo;2.00;-3;'
    ].join('\r\n');
    const res = parseCatalogCsv(excelPeru);
    assert.equal(res.items.length, 2);
    assert.equal(res.errors.length, 3);
    assert.equal(res.items[0].name, 'Arroz, Extra 5kg');
    assert.equal(res.items[0].price_cents, 2150);
    assert.equal(res.items[0].stock, 12);
    assert.equal(res.items[1].price_cents, 420);
    assert.equal(res.items[1].stock, null);
  });

  test('6. Parser CSV aplica tope máximo de 50 productos por lote', () => {
    const lines = ['nombre,precio'];
    for (let i = 1; i <= 65; i++) lines.push(`Producto ${i}, ${i}.50`);
    const res = parseCatalogCsv(lines.join('\n'));
    assert.equal(res.items.length, 50);
    assert.equal(res.errors.length, 0);
  });

  test('7. Bloqueo automático guarda y lee 0, 1, 3 y 5 min correctamente', () => {
    installMockLocalStorage();
    assert.equal(getAutoLockMinutes(), 0);
    setAutoLockMinutes(3);
    assert.equal(getAutoLockMinutes(), 3);
    setAutoLockMinutes(5);
    assert.equal(getAutoLockMinutes(), 5);
    setAutoLockMinutes(1);
    assert.equal(getAutoLockMinutes(), 1);
    setAutoLockMinutes(0);
    assert.equal(getAutoLockMinutes(), 0);
  });

  test('8. Tema visual OLED persiste Claro / Oscuro / Automático y resuelve tema efectivo', () => {
    installMockLocalStorage();
    assert.equal(getThemePreference(), 'system');
    assert.equal(resolveEffectiveTheme('light'), 'light');
    assert.equal(resolveEffectiveTheme('dark'), 'dark');

    setThemePreference('light');
    assert.equal(getThemePreference(), 'light');
    setThemePreference('dark');
    assert.equal(getThemePreference(), 'dark');
    setThemePreference('system');
    assert.equal(getThemePreference(), 'system');
  });

  test('9. Preferencias notifican suscriptores y resetSettings limpia seguridad preservando tema', () => {
    installMockLocalStorage();
    let ticks = 0;
    const unsub = onSettingsChange(() => { ticks += 1; });

    setBiometricEnabled(true);
    setListenerPreferred(false);
    setAutoLockMinutes(5);
    setThemePreference('dark');

    assert.equal(isBiometricEnabled(), true);
    assert.equal(isListenerPreferred(), false);
    assert.ok(ticks >= 4);

    resetSettings();
    assert.equal(isBiometricEnabled(), false);
    assert.equal(isListenerPreferred(), true);
    assert.equal(getAutoLockMinutes(), 0);
    assert.equal(getThemePreference(), 'dark'); // El tema visual elegido por el usuario no se borra al cerrar sesión
    unsub();
  });

  test('10. serializeCatalogCsv genera CSV fórmula-seguro y hace round-trip con parseCatalogCsv', () => {
    const csv = serializeCatalogCsv([
      { name: '=CMD|calc', price_cents: 1250, stock: 4, barcode: '7750182001234' },
      { name: 'Café Molido 250g', price_cents: 2490, stock: null, barcode: '+evil' }
    ]);
    assert.ok(csv.includes("\"'=CMD|calc\""));
    assert.ok(csv.includes("\"'+evil\""));
    const parsed = parseCatalogCsv(csv);
    assert.equal(parsed.errors.length, 0);
    assert.equal(parsed.items.length, 2);
    assert.equal(parsed.items[0].price_cents, 1250);
    assert.equal(parsed.items[0].stock, 4);
    assert.equal(parsed.items[1].stock, null);
  });

  test('11. Calculadora de vuelto POS calcula exacto, vuelto, faltante y billetes sugeridos', () => {
    assert.deepEqual(calculateCashChange(1350, 0), { status: 'EMPTY', changeCents: 0, missingCents: 0 });
    assert.deepEqual(calculateCashChange(0, 2000), { status: 'EMPTY', changeCents: 0, missingCents: 0 });
    assert.deepEqual(calculateCashChange(1350, 1350), { status: 'EXACT', changeCents: 0, missingCents: 0 });
    assert.deepEqual(calculateCashChange(1350, 2000), { status: 'CHANGE', changeCents: 650, missingCents: 0 });
    assert.deepEqual(calculateCashChange(2500, 2000), { status: 'SHORT', changeCents: 0, missingCents: 500 });
    assert.deepEqual(calculateCashChange(-100, Number.NaN), { status: 'EMPTY', changeCents: 0, missingCents: 0 });
    assert.deepEqual(cashBillSuggestions(5000), [1000, 2000, 5000, 10000]);
    assert.deepEqual(cashBillSuggestions(15000), [1000, 2000, 5000, 10000, 20000]);
  });

  test('12. Genera Corte Z térmico 58mm (Cierre de Caja) con canales, gastos, utilidad neta y anti-XSS', () => {
    const html = buildDailyCloseTicket58mmHtml({
      businessName: 'Bodega <Prueba> & Más',
      dateLabel: '2026-12-02',
      totalCents: 35000,
      count: 9,
      avgTicketCents: 3889,
      expensesCents: 4500,
      expensesCount: 2,
      netProfitCents: 30500,
      channels: [
        { label: 'Yape', count: 6, cents: 24000 },
        { label: 'Kuota POS', count: 3, cents: 11000 }
      ],
      topConcept: { label: 'Café <img src=x onerror=alert(1)>', cents: 12000 }
    });
    assert.ok(html.includes('CIERRE DE CAJA · CORTE Z'));
    assert.ok(html.includes('S/ 350.00'));
    assert.ok(html.includes('Yape (6)'));
    assert.ok(html.includes('-S/ 45.00'));
    assert.ok(html.includes('S/ 305.00'));
    assert.ok(!html.includes('<img src=x'));
    assert.ok(html.includes('&lt;Prueba&gt;'));
  });

  test('13. Centro de Control MCP resume sesiones OAuth 2.1 vs manuales y construye guías por LLM', () => {
    assert.equal(formatMcpAuthMethod('OAUTH_2_1'), 'OAuth 2.1');
    assert.equal(formatMcpAuthMethod('MANUAL_TOKEN'), 'Token manual');
    const summary = summarizeMcpConnectors([
      { id: 'c1', client_name: 'Claude.ai (OAuth)', auth_method: 'OAUTH_2_1', status: 'ACTIVE' },
      { id: 'c2', client_name: 'Script CLI', auth_method: 'MANUAL_TOKEN', status: 'ACTIVE' },
      { id: 'c3', client_name: 'ChatGPT (OAuth)', auth_method: 'OAUTH_2_1', status: 'REVOKED' }
    ]);
    assert.deepEqual(summary, { activeCount: 2, oauthCount: 1, manualCount: 1, revokedCount: 1 });
    assert.ok(buildMcpConnectGuide('https://kuota.pe/mcp/store', 'claude').includes('https://kuota.pe/mcp/store'));
    assert.ok(buildMcpConnectGuide('https://kuota.pe/mcp/store', 'chatgpt').includes('OAuth 2.1'));
    assert.ok(buildMcpConnectGuide('https://kuota.pe/mcp/store', 'cursor').includes('Cursor'));
  });

  test('14. Validador de carga masiva MCP filtra ítems inválidos y aplica tope de 100 productos por lote', () => {
    const batch = Array.from({ length: 105 }, (_, i) => ({
      name: i === 2 ? 'A' : `Producto Lote ${i + 1}`,
      price_soles: i === 5 ? 0.5 : 19.9 + i,
      stock: 10,
      sku: `SKU-${i + 1}`
    }));
    const res = validateBulkCatalogBatch(batch);
    assert.equal(res.truncated, true);
    assert.equal(res.errors.length, 2);
    assert.equal(res.valid.length, 98);
    assert.equal(res.valid[0].price_soles, 19.9);
  });

  test('15. Utilidades de Conciliación Bancaria formatean estados, confianza y tasa de cruce', () => {
    assert.equal(formatVoucherStatusLabel('AUTO_MATCHED'), 'Conciliado automáticamente');
    assert.equal(formatVoucherStatusLabel('DUPLICATE_SUSPECT'), 'Alerta: voucher duplicado');
    assert.equal(formatConfidenceLabel(92), 'Alta (92%)');
    assert.equal(formatConfidenceLabel(65), 'Media (65%)');
    assert.equal(formatConfidenceLabel(0), 'Sin cruce');
    assert.equal(
      computeReconciliationRatePct({
        matched_count: 8,
        needs_review_count: 1,
        unmatched_count: 1,
        duplicate_alerts_count: 2,
        reconciled_cents: 80000,
        pending_cents: 12000
      }),
      80
    );
    assert.equal(formatOcrProviderLabel('GEMINI_VISION'), 'Visión IA (Gemini)');
    assert.equal(formatOcrProviderLabel('OPENAI_VISION'), 'Visión IA (OpenAI)');
    assert.equal(formatOcrProviderLabel('CAPTION_FALLBACK'), 'Captura WhatsApp');
    assert.equal(formatOcrProviderLabel('TEXT_PARSER'), 'Texto WhatsApp');
  });

  test('16. Onboarding intro y guía interactiva persisten por rol y permiten repetición limpia', () => {
    installMockLocalStorage();
    assert.equal(hasSeenIntro(), false);
    assert.equal(shouldAutoShowRoleTour('commerce'), true);
    assert.equal(shouldAutoShowRoleTour('buyer'), true);

    markIntroSeen();
    assert.equal(hasSeenIntro(), true);

    markRoleTourSeen('commerce');
    assert.equal(hasSeenRoleTour('commerce'), true);
    assert.equal(shouldAutoShowRoleTour('commerce'), false);
    assert.equal(hasSeenRoleTour('buyer'), false);
    assert.equal(shouldAutoShowRoleTour('buyer'), true);

    markRoleTourSeen('buyer');
    assert.equal(hasSeenRoleTour('buyer'), true);

    resetRoleTour('commerce');
    assert.equal(hasSeenRoleTour('commerce'), false);
    assert.equal(hasSeenRoleTour('buyer'), true);

    resetRoleTour();
    resetIntroSeen();
    assert.equal(hasSeenIntro(), false);
    assert.equal(hasSeenRoleTour('buyer'), false);

    assert.equal(getTourSteps('commerce').length, COMMERCE_TOUR_STEPS.length);
    assert.equal(getTourSteps('buyer').length, BUYER_TOUR_STEPS.length);
    assert.ok(COMMERCE_TOUR_STEPS.length >= 5);
    assert.ok(BUYER_TOUR_STEPS.length >= 4);
    for (const s of [...COMMERCE_TOUR_STEPS, ...BUYER_TOUR_STEPS]) {
      assert.ok(s.title.length > 5 && s.description.length > 20 && s.highlights.length >= 3);
      assert.notEqual(s.previewTab, 'cobros', 'El tour no debe disparar el gate de PIN en cobros');
    }
  });

  test('17. classifyHardwareTier adapta el confort a teléfonos económicos, red 3G y desktop', () => {
    assert.equal(
      classifyHardwareTier({ deviceMemoryGb: 2, cpuCores: 4, effectiveNetwork: '4g', saveData: false, reducedMotion: false }),
      'lite'
    );
    assert.equal(
      classifyHardwareTier({ deviceMemoryGb: 8, cpuCores: 8, effectiveNetwork: '3g', saveData: false, reducedMotion: false }),
      'lite'
    );
    assert.equal(
      classifyHardwareTier({ deviceMemoryGb: 8, cpuCores: 8, effectiveNetwork: '4g', saveData: true, reducedMotion: false }),
      'lite'
    );
    assert.equal(
      classifyHardwareTier({ deviceMemoryGb: 4, cpuCores: 6, effectiveNetwork: '4g', saveData: false, reducedMotion: false }),
      'balanced'
    );
    assert.equal(
      classifyHardwareTier({ deviceMemoryGb: 8, cpuCores: 8, effectiveNetwork: '4g', saveData: false, reducedMotion: false }),
      'comfort'
    );
    assert.equal(resolveActiveTier('comfort', 'lite'), 'lite');
    assert.equal(resolveActiveTier('lite', 'comfort'), 'comfort');
    assert.equal(resolveActiveTier('balanced', 'auto'), 'balanced');
    assert.equal(classifyViewport(320), 'compact');
    assert.equal(classifyViewport(412), 'phone');
    assert.equal(classifyViewport(820), 'tablet');
    assert.equal(classifyViewport(1280), 'desktop');
  });

  test('18. checkoutMath normaliza entregas, disponibilidad y desglose exacto antes de pagar', () => {
    const opts = normalizeCheckoutDeliveryOptions([
      { type: 'PICKUP', label: 'Recojo en Gamarra', fee_cents: 0, eta_text: 'En 1 hora' },
      { type: 'LOCAL', label: 'Motorizado Lima', fee_cents: 1200, eta_text: 'Hoy' },
      { type: 'PICKUP', label: 'Duplicado', fee_cents: 500, eta_text: 'Nunca' }
    ]);
    assert.equal(opts.length, 2);
    assert.equal(opts[0].type, 'PICKUP');
    assert.equal(opts[0].feeCents, 0);
    assert.equal(opts[1].type, 'LOCAL');
    assert.equal(opts[1].feeCents, 1200);

    const fallback = normalizeCheckoutDeliveryOptions([]);
    assert.equal(fallback[0].type, 'PICKUP');
    assert.equal(fallback[0].feeCents, 0);

    assert.deepEqual(availabilityBadge(null), { label: 'Disponible', tone: 'ok' });
    assert.deepEqual(availabilityBadge(0), { label: 'Agotado', tone: 'out' });
    assert.deepEqual(availabilityBadge(1), { label: '¡Última unidad!', tone: 'low' });
    assert.deepEqual(availabilityBadge(3), { label: '¡Últimas 3!', tone: 'low' });
    assert.deepEqual(availabilityBadge(10), { label: 'Disponible ahora', tone: 'ok' });

    assert.deepEqual(computeCheckoutTotals(8900, 0), {
      subtotalCents: 8900,
      deliveryFeeCents: 0,
      totalCents: 8900,
      isFreeDelivery: true
    });
    assert.deepEqual(computeCheckoutTotals(8900, 1200), {
      subtotalCents: 8900,
      deliveryFeeCents: 1200,
      totalCents: 10100,
      isFreeDelivery: false
    });
  });

  test('19. Checkout comprador cambia del CTA de pago a confirmación al recibir estado pagado', () => {
    assert.equal(hasBuyerPendingPaymentDetails({ status: 'PENDING_PAYMENT', payment: { id: 'p1' } }), true);
    assert.equal(hasBuyerPendingPaymentDetails({ status: 'PENDING', payment: { id: 'p2' } }), true);
    assert.equal(hasBuyerPendingPaymentDetails({ status: 'PAID', payment: { id: 'p1' } }), false);
    assert.equal(hasBuyerPendingPaymentDetails({ status: 'PENDING_PAYMENT', payment: null }), false);
    assert.equal(isBuyerOrderPaymentPending('PAID'), false);

    for (const status of ['PAID', 'ACCEPTED', 'SHIPPED', 'DELIVERED', 'FULFILLED']) {
      assert.equal(isBuyerOrderPaymentConfirmed(status), true, `${status} confirms payment`);
    }
    for (const status of ['FAILED', 'PENDING', 'PENDING_PAYMENT', 'REJECTED', 'CANCELLED', 'REFUNDED']) {
      assert.equal(isBuyerOrderPaymentConfirmed(status), false, `${status} must not confirm payment`);
    }
    assert.equal(isBuyerOrderPaymentFailed('FAILED'), true);
    assert.equal(isBuyerOrderPaymentFailed('PENDING_PAYMENT'), false);
  });

  test('20. Checkout comprador consulta cada 4 s solo en B4 pendiente y limpia el polling al pagarse', () => {
    let tick: (() => void) | null = null;
    let intervalMs = 0;
    let clearedTimer: number | null = null;
    let refreshCount = 0;
    const scheduler = {
      setInterval: (callback: TimerHandler, delay: number) => {
        tick = callback as () => void;
        intervalMs = delay;
        return 42;
      },
      clearInterval: (timer: number) => { clearedTimer = timer; }
    };
    const refresh = () => { refreshCount += 1; };

    assert.equal(isBuyerOrderPaymentPending('PENDING_PAYMENT'), true);
    const stopPendingPoll = startBuyerOrderPaymentPolling('B4', 'PENDING_PAYMENT', refresh, scheduler);
    assert.equal(intervalMs, BUYER_PAYMENT_POLL_INTERVAL_MS);
    assert.equal(intervalMs, 4000);
    tick?.();
    assert.equal(refreshCount, 1);

    stopPendingPoll();
    assert.equal(clearedTimer, 42);
    const stopPaidPoll = startBuyerOrderPaymentPolling('B4', 'PAID', refresh, scheduler);
    const stopOtherViewPoll = startBuyerOrderPaymentPolling('B1', 'PENDING', refresh, scheduler);
    assert.equal(refreshCount, 1);
    stopPaidPoll();
    stopOtherViewPoll();
  });
});
