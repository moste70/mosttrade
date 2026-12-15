import test from 'node:test';
import assert from 'node:assert/strict';
import { freniCalendario, freniTitolo, freniVix, CALENDARIO } from '../src/prudenza.js';
import { PANIERE } from '../src/azioni.js';

const eni = PANIERE.find((t) => t.simbolo === 'ENI.MI');
const ford = PANIERE.find((t) => t.simbolo === 'F');
const tokyo = PANIERE.find((t) => t.borsa === 'Tokyo');

test('giorno dopo la Fed: bloccate Europa e Tokyo, New York no', () => {
  // Fed il 27/1/2027 (mercoledì): giovedì 28 niente acquisti in Europa e a Tokyo
  assert.match(freniCalendario(eni, Date.parse('2027-01-28T10:00:00Z')), /Fed/);
  assert.match(freniCalendario(tokyo, Date.parse('2027-01-28T01:00:00Z')), /Fed/);
  assert.equal(freniCalendario(ford, Date.parse('2027-01-28T16:00:00Z')), null);
  assert.equal(freniCalendario(eni, Date.parse('2027-01-29T10:00:00Z')), null);
});

test("mezz'ora prima di CPI, BCE e Fed: niente aperture; dopo l'annuncio sì", () => {
  // CPI 13/1/2027 alle 8:30 New York = 14:30 Roma (13:30 UTC)
  assert.match(freniCalendario(eni, Date.parse('2027-01-13T13:10:00Z')), /inflazione/);
  assert.equal(freniCalendario(eni, Date.parse('2027-01-13T12:55:00Z')), null);
  assert.equal(freniCalendario(eni, Date.parse('2027-01-13T13:31:00Z')), null);
  // BCE 4/2/2027 alle 14:15 Francoforte = 13:15 UTC
  assert.match(freniCalendario(eni, Date.parse('2027-02-04T13:00:00Z')), /BCE/);
  // Fed 27/1/2027 alle 14:00 New York = 19:00 UTC
  assert.match(freniCalendario(ford, Date.parse('2027-01-27T18:40:00Z')), /Fed/);
});

test('calendari ordinati e validi almeno fino a fine 2027', () => {
  for (const k of ['fed', 'cpi', 'lavoro', 'bce']) {
    assert.deepEqual([...CALENDARIO[k]].sort(), CALENDARIO[k], k);
    assert.ok(CALENDARIO[k].at(-1) >= '2027-11-01', k);
  }
});

const giorno = (iso, n, prezzo, vol, salto = 0) => Array.from({ length: n }, (_, i) => ({ t: Date.parse(iso) / 1000 + i * 300, o: i === 0 ? prezzo * (1 + salto) : prezzo, h: prezzo, l: prezzo, c: prezzo, v: vol }));

test('trimestrale, dividendo, salto d\'apertura e volumi anomali bloccano il titolo', () => {
  const adesso = Date.parse('2027-01-12T09:30:00Z');
  const ieri = giorno('2027-01-11T08:00:00Z', 100, 20, 1000);
  const normale = { barre: [...ieri, ...giorno('2027-01-12T08:00:00Z', 18, 20, 1000)] };
  assert.equal(freniTitolo(eni, normale, adesso), null);
  assert.match(freniTitolo(eni, { ...normale, eventi: { dividendi: [Date.parse('2027-01-12T08:00:00Z') / 1000], trimestrali: [] } }, adesso), /dividendo/);
  assert.match(freniTitolo(eni, { ...normale, eventi: { dividendi: [], trimestrali: [Date.parse('2027-01-12T06:00:00Z') / 1000] } }, adesso), /trimestrale/);
  assert.match(freniTitolo(eni, { barre: [...ieri, ...giorno('2027-01-12T08:00:00Z', 18, 20, 1000, -0.05)] }, adesso), /salto/);
  assert.match(freniTitolo(eni, { barre: [...ieri, ...giorno('2027-01-12T08:00:00Z', 18, 20, 4000)] }, adesso), /volumi/);
});

test('VIX: sopra 30 metà capitale, fra 20 e 30 fiducia minima + 5', () => {
  const r = { fiduciaMinima: 60 };
  assert.deepEqual([freniVix(15, r).fattoreCapitale, freniVix(15, r).fiduciaMinima], [1, 60]);
  assert.deepEqual([freniVix(25, r).fattoreCapitale, freniVix(25, r).fiduciaMinima], [1, 65]);
  assert.equal(freniVix(35, r).fattoreCapitale, 0.5);
  assert.equal(freniVix(undefined, r).fattoreCapitale, 1);
});
