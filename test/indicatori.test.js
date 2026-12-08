import test from 'node:test';
import assert from 'node:assert/strict';
import { ema, rsi } from '../src/indicatori.js';
import { valutaIngresso } from '../src/strategia.js';
import { cfgTest, serieConSegnale, serieSenzaSegnale } from './aiuti.js';

test('EMA di una serie costante è la costante', () => {
  const e = ema(Array(30).fill(5), 9);
  assert.equal(e[29], 5);
  assert.equal(e[7], null);
});

test('RSI: sempre in salita = 100, sempre in discesa = 0', () => {
  const su = Array.from({ length: 30 }, (_, i) => 100 + i);
  const giu = Array.from({ length: 30 }, (_, i) => 100 - i);
  assert.equal(rsi(su)[29], 100);
  assert.equal(rsi(giu)[29], 0);
});

test('RSI di Wilder: valore di riferimento noto', () => {
  // serie classica di Wilder (New Concepts in Technical Trading Systems), RSI(14) ≈ 70,46 sul 15° valore
  const s = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28];
  assert.ok(Math.abs(rsi(s)[14] - 70.46) < 0.1);
});

test('segnale presente sulla serie costruita', () => {
  const v = valutaIngresso(serieConSegnale(), cfgTest);
  assert.equal(v.segnale, true, v.motivo);
});

test('nessun segnale su mercato laterale', () => {
  const v = valutaIngresso(serieSenzaSegnale(), cfgTest);
  assert.equal(v.segnale, false);
});
