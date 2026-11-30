// APK-006 · Suite de regresión del Validador Yape/Plin y bancos peruanos (9 paquetes permitidos).
// Valida parsing de montos (con y sin miles), pagadores, referencias y rechazo estricto de salientes/promos/apps no permitidas.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ALLOWED_PAYMENT_PACKAGES, parsePaymentNotification } from '../src/services/notificationParser.js';

describe('Validador Yape/Plin — Suite de regresión de muestras reales (APK-006)', () => {
  test('la lista blanca cubre las billeteras y bancos peruanos oficiales soportados', () => {
    assert.ok(ALLOWED_PAYMENT_PACKAGES.size >= 14);
    assert.ok(ALLOWED_PAYMENT_PACKAGES.has('com.bcp.innovacxion.yapeapp'));
    assert.ok(ALLOWED_PAYMENT_PACKAGES.has('pe.com.yape.android'));
    assert.ok(ALLOWED_PAYMENT_PACKAGES.has('pe.com.interbank.mobilebanking'));
    assert.ok(ALLOWED_PAYMENT_PACKAGES.has('com.bbva.nxt_peru'));
    assert.ok(ALLOWED_PAYMENT_PACKAGES.has('pe.com.scotiabank.blpm.android.client'));
  });

  const validSamples: Array<{
    name: string;
    pkg: string;
    title: string;
    text: string;
    expectedChannel: 'YAPE' | 'PLIN' | 'BANK';
    expectedCents: number;
    expectedPayer?: string;
    expectedOp?: string;
  }> = [
    {
      name: 'Yape clásico con centavos',
      pkg: 'com.bcp.innovacxion.yapeapp',
      title: 'Yape!',
      text: 'Rosa Perez te envió un pago por S/ 45.50. Cod. 889912',
      expectedChannel: 'YAPE',
      expectedCents: 4550,
      expectedPayer: 'Rosa Perez',
      expectedOp: '889912'
    },
    {
      name: 'Yape con miles y tilde',
      pkg: 'com.bcp.innovacxion.yapeapp',
      title: 'Yape!',
      text: 'Juan Carlos Quispe te yapeó S/ 1,250.00 Op: YP-99441',
      expectedChannel: 'YAPE',
      expectedCents: 125000,
      expectedPayer: 'Juan Carlos Quispe',
      expectedOp: 'YP-99441'
    },
    {
      name: 'Yape paquete alternativo',
      pkg: 'com.yape.android',
      title: 'Confirmación de Pago',
      text: 'Recibiste un yape de María Torres por S/ 18.00',
      expectedChannel: 'YAPE',
      expectedCents: 1800,
      expectedPayer: 'María Torres'
    },
    {
      name: 'Plin Interbank estándar',
      pkg: 'pe.com.interbank.mobilebanking',
      title: 'Plin recibido',
      text: 'Carlos Mendoza te plineó S/ 89.90 N° Op: 774411',
      expectedChannel: 'PLIN',
      expectedCents: 8990,
      expectedPayer: 'Carlos Mendoza',
      expectedOp: '774411'
    },
    {
      name: 'Interbank abono bancario',
      pkg: 'pe.com.interbank.mobilebanking',
      title: 'Interbank',
      text: 'Recibiste un pago de Lucia Vega por S/ 320.00 Ref: IBK9921',
      expectedChannel: 'PLIN',
      expectedCents: 32000,
      expectedPayer: 'Lucia Vega',
      expectedOp: 'IBK9921'
    },
    {
      name: 'BCP abono en cuenta',
      pkg: 'com.bcp.bank.bcp',
      title: 'BCP Móvil',
      text: 'Abono en tu cuenta por S/ 2,400.50 transferencia de Inversiones Lima S.A.C. Operación: 4412098',
      expectedChannel: 'BANK',
      expectedCents: 240050,
      expectedOp: '4412098'
    },
    {
      name: 'BBVA Plin recibido',
      pkg: 'com.bbva.nxt_peru',
      title: 'BBVA Perú · Plin',
      text: 'Recibiste un plin de Diego Salas por S/ 64.00 Op: 123456',
      expectedChannel: 'PLIN',
      expectedCents: 6400,
      expectedPayer: 'Diego Salas',
      expectedOp: '123456'
    },
    {
      name: 'BBVA transferencia PEN',
      pkg: 'com.bbva.nxt_peru',
      title: 'BBVA',
      text: 'Depósito recibido por PEN 500.00 en tu cuenta ahorros Ref: BBVA7788',
      expectedChannel: 'BANK',
      expectedCents: 50000,
      expectedOp: 'BBVA7788'
    },
    {
      name: 'Lukita pago recibido',
      pkg: 'com.bbva.lukita',
      title: 'Lukita',
      text: 'Ana Díaz te envió S/ 32.50',
      expectedChannel: 'PLIN',
      expectedCents: 3250,
      expectedPayer: 'Ana Díaz'
    },
    {
      name: 'Scotiabank Plin',
      pkg: 'pe.com.scotiabank.blpm.android.client',
      title: 'Scotiabank',
      text: 'Pago recibido vía Plin de Pedro Castillo por S/. 150.00',
      expectedChannel: 'PLIN',
      expectedCents: 15000
    },
    {
      name: 'BanBif transferencia recibida',
      pkg: 'pe.com.banbif.app',
      title: 'BanBif App',
      text: 'Transferencia recibida por S/ 780.25 Op: BF2026',
      expectedChannel: 'BANK',
      expectedCents: 78025,
      expectedOp: 'BF2026'
    },
    {
      name: 'Caja Arequipa abono',
      pkg: 'pe.com.cajaarequipa.movil',
      title: 'Caja Arequipa',
      text: 'Abono recibido de parte de Jorge Ramos por S/ 95.00',
      expectedChannel: 'BANK',
      expectedCents: 9500,
      expectedPayer: 'Jorge Ramos'
    }
  ];

  for (const s of validSamples) {
    test(`acepta y parsea: ${s.name}`, () => {
      const r = parsePaymentNotification(s.pkg, s.title, s.text);
      assert.equal(r.accepted, true, `falló muestra ${s.name}: ${JSON.stringify(r)}`);
      assert.equal(r.channel, s.expectedChannel);
      assert.equal(r.amount_cents, s.expectedCents);
      if (s.expectedPayer) assert.equal(r.payer_name, s.expectedPayer);
      if (s.expectedOp) assert.equal(r.operation_ref, s.expectedOp);
    });
  }

  test('rechaza estrictamente apps fuera de la lista blanca (WhatsApp, SMS, Gmail)', () => {
    const wa = parsePaymentNotification('com.whatsapp', 'Rosa Perez', 'Te yapeé S/ 50.00');
    assert.equal(wa.accepted, false);
    assert.equal(wa.reason, 'PACKAGE_NOT_ALLOWED');

    const sms = parsePaymentNotification('com.google.android.apps.messaging', 'BCP', 'Recibiste S/ 100.00');
    assert.equal(sms.accepted, false);
    assert.equal(sms.reason, 'PACKAGE_NOT_ALLOWED');
  });

  test('ignora pagos salientes, consumos y retiros del propio comercio', () => {
    const out1 = parsePaymentNotification('com.bcp.innovacxion.yapeapp', 'Yape!', 'Yapeaste S/ 45.00 a Bodega Don Pepe');
    assert.equal(out1.accepted, false);
    assert.equal(out1.reason, 'OUTGOING_IGNORED');

    const out2 = parsePaymentNotification('pe.com.interbank.mobilebanking', 'Interbank', 'Enviaste un Plin de S/ 120.00 a Luis');
    assert.equal(out2.accepted, false);
    assert.equal(out2.reason, 'OUTGOING_IGNORED');

    const out3 = parsePaymentNotification('com.bcp.bank.bcp', 'BCP', 'Compra aprobada por S/ 80.00 en Supermercados');
    assert.equal(out3.accepted, false);
    assert.equal(out3.reason, 'OUTGOING_IGNORED');
  });

  test('ignora promociones bancarias y notificaciones sin monto', () => {
    const promo = parsePaymentNotification('com.bcp.innovacxion.yapeapp', 'Yape Promos', 'Aprovecha 2x1 en entradas de cine hoy');
    assert.equal(promo.accepted, false);
    assert.equal(promo.reason, 'NOT_A_PAYMENT');

    const noAmt = parsePaymentNotification('pe.com.interbank.mobilebanking', 'Plin', 'Recibiste un pago nuevo, abre la app para verlo');
    assert.equal(noAmt.accepted, false);
    assert.equal(noAmt.reason, 'NO_AMOUNT');
  });
});
