// Pruebas unitarias de integración RENIEC (Decolecta / apis.net.pe / apiperu.dev / Factiliza),
// OCR de DNI (decodificación segura de bytes mágicos) y alineación tarifaria 360 Pay (S/ 4.50 + IGV).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  clearReniecCache,
  lookupReniecDni,
  namesMatchReniec,
  parseReniecProviderPayload
} from '../src/integrations/reniec.js';
import { decodeBase64Image } from '../src/services/dniOcr.service.js';
import { computeStorePaymentFees, KUOTA_MIN_FEE_CENTS } from '../src/integrations/pay360.js';
import { computeFees, MIN_FEE_CENTS } from '../src/security/pricing.js';

describe('RENIEC DNI parser + cliente pagado con caché 24h', () => {
  test('normaliza respuestas de Decolecta, apis.net.pe, apiperu.dev y Factiliza', () => {
    const deco = parseReniecProviderPayload(
      '47891234',
      {
        first_name: 'Carlos Alberto',
        first_last_name: 'Mendoza',
        second_last_name: 'Quispe',
        full_name: 'Mendoza Quispe Carlos Alberto'
      },
      'DECOLECTA'
    );
    assert.equal(deco?.full_name, 'MENDOZA QUISPE CARLOS ALBERTO');
    assert.equal(deco?.apellido_paterno, 'MENDOZA');
    assert.equal(deco?.source, 'DECOLECTA');

    const apisnet = parseReniecProviderPayload(
      '47891234',
      {
        nombres: 'MARIA FERNANDA',
        apellidoPaterno: 'ROJAS',
        apellidoMaterno: 'SILVA',
        digitoVerificador: '7'
      },
      'APISNET'
    );
    assert.equal(apisnet?.full_name, 'MARIA FERNANDA ROJAS SILVA');
    assert.equal(apisnet?.verification_digit, '7');

    const apiperu = parseReniecProviderPayload(
      '70123456',
      {
        success: true,
        data: {
          numero: '70123456',
          nombres: 'LUIS ENRIQUE',
          apellido_paterno: 'CONDORI',
          apellido_materno: 'PAREDES',
          nombre_completo: 'CONDORI PAREDES, LUIS ENRIQUE',
          codigo_verificacion: 3
        }
      },
      'APIPERU'
    );
    assert.equal(apiperu?.full_name, 'CONDORI PAREDES, LUIS ENRIQUE');
    assert.equal(apiperu?.verification_digit, '3');

    const fact = parseReniecProviderPayload(
      '40234567',
      { status: 200, data: { nombres: 'JORGE', apellido_paterno: 'FLORES', apellido_materno: 'MAMANI' } },
      'FACTILIZA'
    );
    assert.equal(fact?.full_name, 'JORGE FLORES MAMANI');
  });

  test('namesMatchReniec tolera tildes y orden nombres/apellidos pero rechaza suplantación', () => {
    assert.equal(namesMatchReniec('MARÍA FERNANDA ROJAS SILVA', 'ROJAS SILVA, MARIA FERNANDA'), true);
    assert.equal(namesMatchReniec('CARLOS MENDOZA', 'MENDOZA QUISPE CARLOS ALBERTO'), true);
    assert.equal(namesMatchReniec('JUAN PEREZ LOPEZ', 'MENDOZA QUISPE CARLOS ALBERTO'), false);
  });

  let mockServer: http.Server;
  let hits = 0;
  const origToken = process.env.KUOTA_RENIEC_API_TOKEN;
  const origUrl = process.env.KUOTA_RENIEC_API_URL;
  const origProv = process.env.KUOTA_RENIEC_PROVIDER;

  before(async () => {
    mockServer = http.createServer((req, res) => {
      hits++;
      if (req.headers.authorization !== 'Bearer test-reniec-token') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Unauthorized' }));
        return;
      }
      if (req.url?.includes('47891234')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            nombres: 'CARLOS ALBERTO',
            apellidoPaterno: 'MENDOZA',
            apellidoMaterno: 'QUISPE',
            digitoVerificador: '4'
          })
        );
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Not found' }));
    });
    await new Promise<void>((r) => mockServer.listen(0, '127.0.0.1', () => r()));
    const port = (mockServer.address() as AddressInfo).port;
    process.env.KUOTA_RENIEC_API_TOKEN = 'test-reniec-token';
    process.env.KUOTA_RENIEC_PROVIDER = 'DECOLECTA';
    process.env.KUOTA_RENIEC_API_URL = `http://127.0.0.1:${port}/v1/reniec/dni`;
    clearReniecCache();
  });

  after(() => {
    mockServer?.close();
    if (origToken === undefined) delete process.env.KUOTA_RENIEC_API_TOKEN;
    else process.env.KUOTA_RENIEC_API_TOKEN = origToken;
    if (origUrl === undefined) delete process.env.KUOTA_RENIEC_API_URL;
    else process.env.KUOTA_RENIEC_API_URL = origUrl;
    if (origProv === undefined) delete process.env.KUOTA_RENIEC_PROVIDER;
    else process.env.KUOTA_RENIEC_PROVIDER = origProv;
    clearReniecCache();
  });

  test('lookupReniecDni consulta una vez y reutiliza caché 24h en la segunda llamada', async () => {
    hits = 0;
    const first = await lookupReniecDni('47891234');
    assert.equal(first.full_name, 'CARLOS ALBERTO MENDOZA QUISPE');
    assert.equal(first.verified, true);
    assert.equal(hits, 1);

    const second = await lookupReniecDni('47891234');
    assert.equal(second.cached, true);
    assert.equal(hits, 1);

    await assert.rejects(() => lookupReniecDni('99999999'), { code: 'DNI_NOT_FOUND' });
    await assert.rejects(() => lookupReniecDni('123'), { code: 'DNI_INVALID' });
  });
});

describe('DNI OCR validación de imagen y alineación tarifaria 360 Pay', () => {
  test('decodeBase64Image acepta JPEG válido y rechaza payloads falsos', () => {
    const fakeJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 0x41)]);
    const ok = decodeBase64Image(`data:image/jpeg;base64,${fakeJpeg.toString('base64')}`);
    assert.equal(ok?.mimeType, 'image/jpeg');
    assert.equal(decodeBase64Image('data:image/jpeg;base64,not-valid-base64!!!'), null);
    assert.equal(decodeBase64Image(`data:text/plain;base64,${Buffer.alloc(64, 0x41).toString('base64')}`), null);
  });

  test('comisión mínima de 360 Pay está alineada con pricing.ts (S/ 4.50 + IGV = S/ 5.31)', () => {
    assert.equal(KUOTA_MIN_FEE_CENTS, MIN_FEE_CENTS);
    assert.equal(KUOTA_MIN_FEE_CENTS, 450);
    const storeFees = computeStorePaymentFees(10_000); // S/ 100.00
    const linkFees = computeFees(10_000);
    assert.equal(storeFees.kuota_fee_cents, linkFees.base);
    assert.equal(storeFees.igv_cents, linkFees.igv);
    assert.equal(storeFees.net_to_merchant_cents, linkFees.net);
  });
});
