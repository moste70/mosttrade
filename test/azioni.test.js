import test from 'node:test';
import assert from 'node:assert/strict';
import { eseguiCiclo } from '../src/motore.js';
import { regoleValide, PANIERE, compraAzioni, vendiAzioni, nuovoPortafoglioAzioni, REGOLE_PREDEFINITE, costoOrdine, statoBorsa, stimaGiro, COSTI } from '../src/azioni.js';
import { normalizza } from '../src/analista.js';
import { cfgTest, serieSenzaSegnale, telegramFinto } from './aiuti.js';

const cfg = { ...cfgTest, tradingBtc: false };
const GIORNO = Date.parse('2027-01-12T08:00:00Z') / 1000; // martedì, 09:00 a Roma

// barre a 5 minuti dalle 09:00 per `n` barre, prezzo da funzione
function barre(n, prezzo, inizio = GIORNO) {
  return Array.from({ length: n }, (_, i) => {
    const p = prezzo(i);
    return { t: inizio + i * 300, o: p, h: p * 1.001, l: p * 0.999, c: p, v: 1000 };
  });
}
const ora = (hhmmUtc, giorno = '2027-01-12') => Date.parse(`${giorno}T${hhmmUtc}:00Z`);

function decisione(simbolo, fiducia, azione = 'compra') {
  return async () => normalizza({ analisi_mercato: 'x', sentiment_news: 0, rischio_evento: false, senza_posizione: { azione: 'attendi', fiducia: 0, quota_capitale: 0 }, in_posizione: { azione: 'tieni', fiducia: 50 }, motivazione: 'm', azioni: { azione, simbolo, fiducia, motivazione: 'momento positivo' } });
}

function deps({ adesso, dati, stato = null, analista = null, regole = null }) {
  const tg = telegramFinto();
  const candele = serieSenzaSegnale();
  const u = candele.at(-1);
  // la candela BTC deve cambiare a ogni giro per permettere una nuova decisione
  const cand = candele.map((c, i) => ({ ...c, time: Math.floor(adesso / 1000) - 3600 - (candele.length - 1 - i) * 3600 - (Math.floor(adesso / 1000) % 3600) }));
  return {
    tg,
    d: {
      cfg, adesso, stato, modo: 'completo',
      candele: async () => cand,
      prezzo: async () => ({ ask: u.close, bid: u.close, ultimo: u.close }),
      news: async () => ({ sentiment: 0, rischioEvento: false, titoli: [] }),
      analista, telegram: tg,
      azioni: async () => dati,
      regole: () => regole,
    },
  };
}

test('regole: i valori fuori dai limiti vengono riportati dentro', () => {
  const r = regoleValide({ stopPct: 0.2, obiettivoPct: 0.001, fiduciaMinima: 10, operazioniMaxGiorno: 9, paniere: ['XXX'] });
  assert.equal(r.stopPct, 0.025);
  assert.equal(r.obiettivoPct, 0.012);
  assert.equal(r.fiduciaMinima, 55);
  assert.equal(r.operazioniMaxGiorno, 3);
  assert.equal(regoleValide({ perditaMaxGiornoPct: 0.5 }).perditaMaxGiornoPct, 0.05);
  assert.deepEqual(r.paniere, REGOLE_PREDEFINITE.paniere);
});

test('azioni intere, commissione e cambio per i titoli in dollari', () => {
  const p = nuovoPortafoglioAzioni(cfg);
  const ford = PANIERE.find((t) => t.simbolo === 'F');
  const pos = compraAzioni(p, ford, 12, 1.1, regoleValide(), cfg, '2027-01-12T15:00:00Z', 'prova');
  assert.equal(pos.quote, 45); // (500 € − costi) / (12 $ + spread e slippage) al cambio 1,1
  assert.ok(p.cassa >= 0 && p.cassa < 12);
  const op = vendiAzioni(p, 12, 1.1, cfg, '2027-01-12T16:00:00Z', 'prova');
  assert.ok(op.spese > 5 && op.spese < 5.6, String(op.spese));
  assert.ok(op.risultato < -6 && op.risultato > -7, String(op.risultato)); // 2×1 $ commissione + 2×2 $ cambio + TAF + spread e slippage
  assert.equal(op.tassaTransazioni, 0);
});

test('Claude compra ENI: acquisto, poi vendita all\'asta di chiusura', async () => {
  const dati11 = { 'ENI.MI': { barre: barre(24, () => 24) } }; // fino alle 11:00
  const a = deps({ adesso: ora('10:01'), dati: dati11, analista: decisione('ENI.MI', 80) });
  const s = await eseguiCiclo(a.d);
  const pos = s.azioni.posizione;
  assert.ok(pos, 'dovrebbe aver comprato');
  assert.equal(pos.quote, 20);
  assert.ok(a.tg.inviati.some((m) => m.testo.includes('comprate 20 Eni')));
  // giornata intera senza stop né obiettivo, giro alle 17:40
  const datiSera = { 'ENI.MI': { barre: barre(102, (i) => (i < 24 ? 24 : 24.1)) } };
  const b = deps({ adesso: ora('16:40'), dati: datiSera, stato: s });
  const s2 = await eseguiCiclo(b.d);
  assert.equal(s2.azioni.posizione, null);
  const op = s2.azioni.operazioni[0];
  assert.match(op.motivoUscita, /chiusura/);
  assert.ok(b.tg.inviati.some((m) => m.testo.includes('vendute 20 Eni')));
});

test('stop loss intraday sulle barre a 5 minuti', async () => {
  const a = deps({ adesso: ora('10:01'), dati: { 'ENI.MI': { barre: barre(24, () => 24) } }, analista: decisione('ENI.MI', 80) });
  const s = await eseguiCiclo(a.d);
  const dopo = { 'ENI.MI': { barre: barre(40, (i) => (i < 30 ? 24 : 23.4)) } };
  const b = deps({ adesso: ora('11:21'), dati: dopo, stato: s });
  const s2 = await eseguiCiclo(b.d);
  assert.equal(s2.azioni.operazioni[0].motivoUscita, 'stop loss');
});

test('posizione rimasta aperta di notte: chiusa al prezzo di chiusura del giorno prima', async () => {
  const a = deps({ adesso: ora('10:01'), dati: { 'ENI.MI': { barre: barre(24, () => 24) } }, analista: decisione('ENI.MI', 80) });
  const s = await eseguiCiclo(a.d);
  const ieri = barre(102, (i) => (i < 24 ? 24 : 24.2));
  const oggi = barre(3, () => 25, Date.parse('2027-01-13T08:00:00Z') / 1000);
  const b = deps({ adesso: ora('08:20', '2027-01-13'), dati: { 'ENI.MI': { barre: [...ieri, ...oggi] } }, stato: s });
  const s2 = await eseguiCiclo(b.d);
  const op = s2.azioni.operazioni[0];
  assert.match(op.motivoUscita, /chiusura/);
  assert.ok(Math.abs(op.prezzoUscita - 24.2 * (1 - cfg.azioniSpread - cfg.azioniSlippage)) < 0.01);
});

test('niente acquisto: fiducia bassa, vicino alla chiusura, borsa chiusa, seconda operazione', async () => {
  const dati = { 'ENI.MI': { barre: barre(24, () => 24) } };
  let s = await eseguiCiclo(deps({ adesso: ora('10:01'), dati, analista: decisione('ENI.MI', 50) }).d);
  assert.equal(s.azioni.posizione, null);
  const tardi = { 'ENI.MI': { barre: barre(95, () => 24) } };
  s = await eseguiCiclo(deps({ adesso: ora('16:00'), dati: tardi, analista: decisione('ENI.MI', 90) }).d);
  assert.equal(s.azioni.posizione, null);
  s = await eseguiCiclo(deps({ adesso: ora('05:00'), dati: { 'ENI.MI': { barre: [] } }, analista: decisione('ENI.MI', 90) }).d);
  assert.equal(s.azioni.posizione, null);
  // una operazione chiusa oggi: con le regole a 1 operazione al giorno la seconda è bloccata
  const r1 = { ...REGOLE_PREDEFINITE, operazioniMaxGiorno: 1 };
  const a = deps({ adesso: ora('09:01'), dati: { 'ENI.MI': { barre: barre(12, () => 24) } }, analista: decisione('ENI.MI', 80), regole: r1 });
  s = await eseguiCiclo(a.d);
  s = await eseguiCiclo(deps({ adesso: ora('10:01'), dati: { 'ENI.MI': { barre: barre(24, (i) => (i < 14 ? 24 : 24.8)) } }, stato: s, regole: r1 }).d);
  assert.equal(s.azioni.operazioni.length, 1);
  s = await eseguiCiclo(deps({ adesso: ora('11:01'), dati: { 'ENI.MI': { barre: barre(36, () => 24.8) } }, stato: s, analista: decisione('ENI.MI', 90), regole: r1 }).d);
  assert.equal(s.azioni.posizione, null);
});

test('i portafogli BTC con trading vengono dismessi e archiviati', async () => {
  const { statoIniziale } = await import('../src/motore.js');
  const stato = statoIniziale(cfgTest, { ask: 50000, bid: 50000 }, Date.now());
  const a = deps({ adesso: ora('10:01'), dati: null, stato });
  const s = await eseguiCiclo(a.d);
  assert.deepEqual(Object.keys(s.portafogli), []);
  assert.equal(Object.keys(s.archivio.portafogliBtc.portafogli).length, 2);
  assert.ok(a.tg.inviati.some((m) => m.testo.includes('chiusi')));
});

test('regole aggiornate: notifica su Telegram', async () => {
  const dati = { 'ENI.MI': { barre: barre(12, () => 24) } };
  const s = await eseguiCiclo(deps({ adesso: ora('09:01'), dati }).d);
  const b = deps({ adesso: ora('10:01'), dati, stato: s, regole: { versione: 2, stopPct: 0.012, ultimaModifica: 'stop più stretto' } });
  const s2 = await eseguiCiclo(b.d);
  assert.equal(s2.regole.stopPct, 0.012);
  assert.ok(b.tg.inviati.some((m) => m.testo.includes('Regole azioni aggiornate')));
});

test('costi reali per borsa: Milano 0,19% min 1,50 €, Parigi min 3 €, tassa solo se si resta aperti oltre la giornata', () => {
  const eni = PANIERE.find((t) => t.simbolo === 'ENI.MI');
  const rno = PANIERE.find((t) => t.simbolo === 'RNO.PA');
  assert.equal(costoOrdine(eni, 20, 24, 1, 'compra'), 1.5);
  assert.ok(Math.abs(costoOrdine(eni, 200, 24, 1, 'compra') - 9.12) < 1e-9);
  assert.equal(costoOrdine(eni, 2000, 24, 1, 'compra'), 18);
  assert.equal(costoOrdine(rno, 10, 40, 1, 'compra'), 3);
  const p = nuovoPortafoglioAzioni(cfg);
  compraAzioni(p, rno, 40, 1, regoleValide(), cfg, '2027-01-12T09:00:00Z', 'prova');
  const op = vendiAzioni(p, 40, 1, cfg, '2027-01-13T09:00:00Z', 'prova'); // giorno dopo
  assert.ok(op.tassaTransazioni > 1.9 && op.tassaTransazioni < 2.1, String(op.tassaTransazioni)); // 0,4% di ~490 €
});

test('paniere allargato: sei borse, ogni titolo con i suoi costi, nessun doppione', () => {
  const borse = new Set(PANIERE.map((t) => t.borsa));
  for (const b of ['Milano', 'Francoforte', 'Parigi', 'Amsterdam', 'Madrid', 'New York', 'Tokyo']) assert.ok(borse.has(b), b);
  for (const t of PANIERE) assert.ok(COSTI[t.borsa], t.simbolo);
  assert.equal(new Set(PANIERE.map((t) => t.simbolo)).size, PANIERE.length);
  assert.equal(regoleValide().paniere.length, PANIERE.length);
});

test('Tokyo: lotti da 100, commissione 0,08% min 80 ¥ più cambio, pausa pranzo', () => {
  const t = PANIERE.find((x) => x.simbolo === '7201.T');
  const cambi = { USD: 1.1, JPY: 165 };
  // 300 azioni a 260 ¥ = 78.000 ¥: commissione 80 ¥ (minimo) + cambio 2 $
  const c = costoOrdine(t, 300, 260, cambi, 'compra');
  assert.ok(Math.abs(c - (80 / 165 + 2 / 1.1)) < 1e-9, String(c));
  const p = nuovoPortafoglioAzioni(cfg);
  const pos = compraAzioni(p, t, 260, cambi, regoleValide(), cfg, '2027-01-12T01:00:00Z', 'prova');
  assert.equal(pos.quote % 100, 0);
  assert.equal(pos.quote, 300); // 500 € ≈ 82.500 ¥ → 3 lotti
  // titolo troppo caro per un lotto: nessun acquisto
  assert.equal(compraAzioni(nuovoPortafoglioAzioni(cfg), t, 900, cambi, regoleValide(), cfg, '2027-01-12T01:00:00Z', 'prova'), null);
  assert.equal(stimaGiro(t, 900, 500, cambi, cfg).acquistabile, false);
  const g = stimaGiro(t, 260, 500, cambi, cfg);
  assert.ok(g.acquistabile && g.costo_giro_stimato_pct > 0.9 && g.costo_giro_stimato_pct < 1.2, String(g.costo_giro_stimato_pct));
  // 09:00 a Tokyo = 00:00 UTC; pausa 11:30-12:30 = 02:30-03:30 UTC
  const b = [{ t: Date.parse('2027-01-12T00:00:00Z') / 1000, o: 260, h: 261, l: 259, c: 260, v: 1 }];
  assert.equal(statoBorsa(t, b, Date.parse('2027-01-12T01:00:00Z')).aperta, true);
  assert.equal(statoBorsa(t, b, Date.parse('2027-01-12T03:00:00Z')).aperta, false);
  assert.equal(statoBorsa(t, b, Date.parse('2027-01-12T05:00:00Z')).aperta, true);
  assert.equal(statoBorsa(t, b, Date.parse('2027-01-12T06:40:00Z')).aperta, false);
});

test('Francoforte e Amsterdam: 0,05% min 3 €, nessuna tassa sulle transazioni', () => {
  const dbk = PANIERE.find((x) => x.simbolo === 'DBK.DE');
  assert.equal(costoOrdine(dbk, 15, 30, 1, 'compra'), 3);
  const p = nuovoPortafoglioAzioni(cfg);
  compraAzioni(p, dbk, 30, 1, regoleValide(), cfg, '2027-01-12T09:00:00Z', 'prova');
  const op = vendiAzioni(p, 30, 1, cfg, '2027-01-13T09:00:00Z', 'prova');
  assert.equal(op.tassaTransazioni, 0);
});

test('il limite di operazioni vale sulla giornata italiana anche fra borse diverse (Tokyo di notte, poi Milano)', async () => {
  const notte = Date.parse('2027-01-12T00:00:00Z') / 1000;
  const datiTk = { '7201.T': { barre: barre(12, () => 260, notte) }, EURUSD: 1.1, EURJPY: 165 };
  const regole = { ...REGOLE_PREDEFINITE, operazioniMaxGiorno: 1 };
  let s = await eseguiCiclo(deps({ adesso: ora('01:01'), dati: datiTk, analista: decisione('7201.T', 80), regole }).d);
  assert.ok(s.azioni.posizione, 'dovrebbe aver comprato a Tokyo');
  assert.equal(s.azioni.posizione.quote % 100, 0);
  // dopo la chiusura di Tokyo la posizione viene venduta
  s = await eseguiCiclo(deps({ adesso: ora('07:20'), dati: { ...datiTk, '7201.T': { barre: barre(78, () => 261, notte) } }, stato: s, regole }).d);
  assert.equal(s.azioni.posizione, null);
  assert.equal(s.azioni.operazioni.length, 1);
  // a Milano lo stesso giorno: bloccato
  s = await eseguiCiclo(deps({ adesso: ora('10:01'), dati: { 'ENI.MI': { barre: barre(24, () => 24) } }, stato: s, analista: decisione('ENI.MI', 90), regole }).d);
  assert.equal(s.azioni.posizione, null);
});

test('cambio di capitale: archivia la fase precedente e riparte, ma solo a posizione chiusa', async () => {
  const { ricapitalizzaAzioni, nuovoPortafoglioAzioni } = await import('../src/azioni.js');
  const vecchio = { ...nuovoPortafoglioAzioni({ azioniCapitale: 500 }), avviatoIl: '2026-12-09T10:38:50Z', cassa: 497.5, commissioniTotali: 2.5, operazioni: [{ risultato: -2.5 }], eurusd: 1.08 };
  const stato = { azioni: { ...vecchio, posizione: { simbolo: 'ENI.MI' } }, storico: [{ t: 1, azioni: 500, misto: 100 }] };
  assert.equal(ricapitalizzaAzioni(stato, { azioniCapitale: 10000 }, '2026-12-11T13:00:00Z'), null);
  stato.azioni.posizione = null;
  const chiuso = ricapitalizzaAzioni(stato, { azioniCapitale: 10000 }, '2026-12-11T13:00:00Z');
  assert.equal(chiuso.valoreFinale, 497.5);
  assert.equal(stato.archivio.azioni.length, 1);
  assert.equal(stato.azioni.capitaleIniziale, 10000);
  assert.equal(stato.azioni.cassa, 10000);
  assert.equal(stato.azioni.operazioni.length, 0);
  assert.equal(stato.azioni.eurusd, 1.08);
  assert.equal(stato.storico[0].azioni, undefined);
  assert.equal(stato.storico[0].misto, 100);
  assert.equal(ricapitalizzaAzioni(stato, { azioniCapitale: 10000 }, '2026-12-11T14:00:00Z'), null);
});

test('tetto di giornata: dopo uno stop niente nuovi acquisti; dopo un guadagno sì; niente rivincita sullo stesso titolo', async () => {
  const { bloccoIngressoAzioni, COSTO_GIRO_PRUDENTE } = await import('../src/azioni.js');
  const r = regoleValide();
  assert.equal(r.operazioniMaxGiorno, 3);
  const eni = PANIERE.find((t) => t.simbolo === 'ENI.MI');
  const ucg = PANIERE.find((t) => t.simbolo === 'UCG.MI');
  const dati = { 'ENI.MI': { barre: barre(12, () => 24) }, 'UCG.MI': { barre: barre(12, () => 40) } };
  const adesso = ora('10:01');
  const op = (simbolo, risultato) => ({ simbolo, risultato, apertaIl: '2027-01-12T08:30:00Z', chiusaIl: '2027-01-12T09:00:00Z' });
  const p = (ops) => ({ cassa: 10000 + ops.reduce((s, o) => s + o.risultato, 0), posizione: null, operazioni: ops });
  // prima operazione: 1,8% + 0,6% = 2,4% entro il 3%
  assert.ok(r.stopPct + COSTO_GIRO_PRUDENTE <= r.perditaMaxGiornoPct);
  assert.equal(bloccoIngressoAzioni(p([]), eni, dati, r, adesso), null);
  // dopo uno stop (−2,3%) la giornata non ha più spazio
  assert.match(bloccoIngressoAzioni(p([op('ENI.MI', -230)]), ucg, dati, r, adesso), /tetto di perdita/);
  // dopo una piccola perdita (−0,4%) un altro titolo passa, lo stesso no
  assert.equal(bloccoIngressoAzioni(p([op('ENI.MI', -40)]), ucg, dati, r, adesso), null);
  assert.match(bloccoIngressoAzioni(p([op('ENI.MI', -40)]), eni, dati, r, adesso), /già chiuso in perdita/);
  // dopo due guadagni si può fare la terza, non la quarta
  assert.equal(bloccoIngressoAzioni(p([op('ENI.MI', 100), op('UCG.MI', 80)]), eni, dati, r, adesso), null);
  assert.match(bloccoIngressoAzioni(p([op('ENI.MI', 100), op('UCG.MI', 80), op('ENI.MI', 50)]), ucg, dati, r, adesso), /numero massimo/);
});

test('VIX sopra 30: l\'acquisto usa metà del capitale; fra 20 e 30 serve la fiducia minima + 5', async () => {
  const dati = (vix) => ({ 'ENI.MI': { barre: barre(12, () => 24) }, VIX: vix });
  let s = await eseguiCiclo(deps({ adesso: ora('09:01'), dati: dati(35), analista: decisione('ENI.MI', 75) }).d);
  assert.ok(s.azioni.posizione);
  assert.ok(s.azioni.posizione.costo < cfg.azioniCapitale * 0.51 && s.azioni.posizione.costo > cfg.azioniCapitale * 0.4, String(s.azioni.posizione.costo));
  s = await eseguiCiclo(deps({ adesso: ora('09:01'), dati: dati(25), analista: decisione('ENI.MI', 62) }).d);
  assert.equal(s.azioni.posizione, null);
  s = await eseguiCiclo(deps({ adesso: ora('09:01'), dati: dati(25), analista: decisione('ENI.MI', 66) }).d);
  assert.ok(s.azioni.posizione);
});
