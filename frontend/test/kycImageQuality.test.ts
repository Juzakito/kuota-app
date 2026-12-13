import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateFramePixels, validateCaptureDimensions } from '../src/lib/kycImageQuality.ts';

function makeFrame(width: number, height: number, fillFn: (x: number, y: number) => [number, number, number]) {
  const arr = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fillFn(x, y);
      const p = (y * width + x) * 4;
      arr[p] = r;
      arr[p + 1] = g;
      arr[p + 2] = b;
      arr[p + 3] = 255;
    }
  }
  return arr;
}

describe('KYC scanner image quality heuristics', () => {
  test('rechaza foto demasiado oscura (TOO_DARK)', () => {
    const dark = makeFrame(80, 50, () => [12, 12, 15]);
    const res = evaluateFramePixels(dark, 80, 50, 'dni_front');
    assert.equal(res.ok, false);
    assert.equal(res.code, 'TOO_DARK');
  });

  test('rechaza foto quemada con reflejo de flash (TOO_BRIGHT_GLARE)', () => {
    const glare = makeFrame(80, 50, () => [252, 252, 252]);
    const res = evaluateFramePixels(glare, 80, 50, 'dni_front');
    assert.equal(res.ok, false);
    assert.equal(res.code, 'TOO_BRIGHT_GLARE');
  });

  test('rechaza foto uniforme sin bordes/enfoque (BLURRY)', () => {
    const flat = makeFrame(80, 50, () => [130, 130, 130]);
    const res = evaluateFramePixels(flat, 80, 50, 'dni_front');
    assert.equal(res.ok, false);
    assert.equal(res.code, 'BLURRY');
  });

  test('aprueba foto bien iluminada con bordes nítidos de texto/DNI (OK)', () => {
    const sharp = makeFrame(80, 50, (x, y) => {
      const stripe = (x + y) % 4 < 2 ? 195 : 75;
      return [stripe, stripe, stripe];
    });
    const res = evaluateFramePixels(sharp, 80, 50, 'dni_front');
    assert.equal(res.ok, true);
    assert.equal(res.code, 'OK');
  });

  test('valida resolución mínima para DNI y selfie', () => {
    assert.equal(validateCaptureDimensions(320, 200, 'dni_front').ok, false);
    assert.equal(validateCaptureDimensions(1280, 800, 'dni_front').ok, true);
    assert.equal(validateCaptureDimensions(480, 640, 'selfie').ok, true);
  });
});
