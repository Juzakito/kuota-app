import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyVonKriesColorConstancy,
  computeRoiCropRect,
  evaluateProductOpticalFrame,
  validateGs1Gtin
} from '../src/lib/productOpticalEngine.ts';

function makeSolidFrame(w: number, h: number, lum: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = lum;
    buf[i + 1] = lum;
    buf[i + 2] = lum;
    buf[i + 3] = 255;
  }
  return buf;
}

function makeCrispLabelFrame(w: number, h: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Patrón nítido de etiqueta con bordes de texto sin quemar reflejo
      const checker = (Math.floor(x / 3) + Math.floor(y / 3)) % 2 === 0;
      const lum = checker ? 182 : 76;
      const p = (y * w + x) * 4;
      buf[p] = lum;
      buf[p + 1] = lum;
      buf[p + 2] = lum;
      buf[p + 3] = 255;
    }
  }
  return buf;
}

describe('Kuota Lens Global Standard · GS1 GTIN & Optical Telemetry Engine', () => {
  it('valida códigos GS1 reales (EAN-13 Perú 775, UPC-A y EAN-8) y genera GS1 Digital Link', () => {
    const peru = validateGs1Gtin('7751271000017');
    assert.ok(peru);
    assert.equal(peru.valid, true);
    assert.equal(peru.format, 'EAN-13');
    assert.equal(peru.gs1Origin, 'GS1 Perú');
    assert.equal(peru.isPeru775, true);
    assert.equal(peru.gtin14, '07751271000017');
    assert.equal(peru.digitalLinkUri, 'https://id.gs1.org/01/07751271000017');

    const upc = validateGs1Gtin('012345678905');
    assert.ok(upc);
    assert.equal(upc.format, 'UPC-A');
    assert.equal(upc.gs1Origin, 'GS1 EE. UU. / Canadá');

    const ean8 = validateGs1Gtin('77501231');
    // Verificamos check digit real de 7750123 -> (3*3 + 2*1 + 1*3 + 0*1 + 5*3 + 7*1 + 7*3) = 9+2+3+0+15+7+21 = 57 -> check 3
    assert.equal(ean8, null);
    const validEan8 = validateGs1Gtin('77501233');
    assert.ok(validEan8);
    assert.equal(validEan8.format, 'EAN-8');
  });

  it('rechaza RUCs peruanos de 11 dígitos, teléfonos de 9 dígitos y EANs con check digit corrupto', () => {
    assert.equal(validateGs1Gtin('20100190797'), null); // RUC 11 dígitos
    assert.equal(validateGs1Gtin('987654321'), null); // Celular 9 dígitos
    assert.equal(validateGs1Gtin('7751271000018'), null); // Check digit alterado
    assert.equal(validateGs1Gtin('0000000000000'), null); // Todo ceros
  });

  it('clasifica telemetría óptica (TOO_DARK, GLARE, MOVING, SOFT_FOCUS y LOCKED) y puntúa mejor frames nítidos', () => {
    const w = 120;
    const h = 90;

    const dark = evaluateProductOpticalFrame(makeSolidFrame(w, h, 18), w, h);
    assert.equal(dark.status, 'TOO_DARK');
    assert.equal(dark.ready, false);

    const glare = evaluateProductOpticalFrame(makeSolidFrame(w, h, 252), w, h);
    assert.equal(glare.status, 'GLARE');
    assert.equal(glare.ready, false);

    const blurry = evaluateProductOpticalFrame(makeSolidFrame(w, h, 128), w, h);
    assert.equal(blurry.status, 'SOFT_FOCUS');

    const crisp = evaluateProductOpticalFrame(makeCrispLabelFrame(w, h), w, h);
    assert.equal(crisp.status, 'LOCKED');
    assert.equal(crisp.ready, true);
    assert.ok(crisp.qualityScore > blurry.qualityScore + 500);

    // Si el siguiente frame cambia bruscamente respecto al anterior -> MOVING
    const moved = evaluateProductOpticalFrame(makeSolidFrame(w, h, 190), w, h, crisp.grayBuffer);
    assert.equal(moved.status, 'MOVING');
    assert.ok(crisp.qualityScore > moved.qualityScore);
  });

  it('calcula recortes ROI Macro dentro de los límites nativos del sensor', () => {
    const center = computeRoiCropRect(1920, 1080, { x: 0.5, y: 0.5 }, 0.5);
    assert.equal(center.sw, 960);
    assert.equal(center.sh, 540);
    assert.equal(center.sx, 480);
    assert.equal(center.sy, 270);

    const corner = computeRoiCropRect(1920, 1080, { x: 0.02, y: 0.98 }, 0.5);
    assert.equal(corner.sx, 0);
    assert.equal(corner.sy, 540);
    assert.ok(corner.sx + corner.sw <= 1920);
    assert.ok(corner.sy + corner.sh <= 1080);
  });

  it('neutraliza dominante LED naranja extrema (Von Kries) sin alterar imágenes ya balanceadas', () => {
    const w = 24;
    const h = 24;
    // Simular iluminación LED naranja intensa como en foto real (R=165, G=61, B=30)
    const orangeFrame = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < orangeFrame.length; i += 4) {
      orangeFrame[i] = 165;
      orangeFrame[i + 1] = 61;
      orangeFrame[i + 2] = 30;
      orangeFrame[i + 3] = 255;
    }
    const applied = applyVonKriesColorConstancy(orangeFrame, w, h);
    assert.equal(applied, true);
    assert.ok(orangeFrame[0]! < 130, 'Debe atenuar canal rojo saturado');
    assert.ok(orangeFrame[2]! > 55, 'Debe recuperar canal azul comprimido');

    // Escena neutra (R=140, G=138, B=135) -> no aplica transformación innecesaria
    const neutralFrame = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < neutralFrame.length; i += 4) {
      neutralFrame[i] = 140;
      neutralFrame[i + 1] = 138;
      neutralFrame[i + 2] = 135;
      neutralFrame[i + 3] = 255;
    }
    assert.equal(applyVonKriesColorConstancy(neutralFrame, w, h), false);
  });
});
