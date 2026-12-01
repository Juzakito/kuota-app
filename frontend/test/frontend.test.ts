// Suite de pruebas unitarias del Frontend Kuota (Node 24 native TS test runner):
//   1. Paridad exacta del clasificador Yape/Plin/Bancos (INCOMING vs OUTGOING vs IGNORED).
//   2. Caché offline-first SWR (lectura 0 ms, aislamiento por comercio, expiración TTL y limpieza al salir).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyPaymentNotificationLocal,
  humanDirectionReason
} from '../src/services/paymentNotificationClassifier.ts';
import { clearAllSwr, invalidateSwr, readSwr, writeSwr } from '../src/lib/swrCache.ts';
import { buildThermalTicket58mmHtml, formatReceiptSoles } from '../src/lib/receiptCanvas.ts';

describe('Kuota Frontend · Clasificador Yape/Plin y caché SWR', () => {
  test('Clasifica correctamente ingresos reales vs yapeos de pago salientes vs promociones', () => {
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

  test('Caché offline-first SWR aísla datos entre comercios y se limpia al cerrar sesión', () => {
    clearAllSwr();
    writeSwr('home_v2', { business_name: 'Bodega Sol', total: 12000 }, 'mer_A');
    writeSwr('home_v2', { business_name: 'Textil Luna', total: 45000 }, 'mer_B');

    assert.deepEqual(readSwr('home_v2', 'mer_A'), { business_name: 'Bodega Sol', total: 12000 });
    assert.deepEqual(readSwr('home_v2', 'mer_B'), { business_name: 'Textil Luna', total: 45000 });

    // Invalidación selectiva solo afecta al comercio indicado
    invalidateSwr('home_', 'mer_A');
    assert.equal(readSwr('home_v2', 'mer_A'), null);
    assert.deepEqual(readSwr('home_v2', 'mer_B'), { business_name: 'Textil Luna', total: 45000 });

    // Limpieza total en logout
    clearAllSwr();
    assert.equal(readSwr('home_v2', 'mer_B'), null);
  });

  test('Genera ticket térmico 58mm seguro (escapado HTML) y formatea soles', () => {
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
});
