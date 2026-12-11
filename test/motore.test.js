import test from 'node:test';
import assert from 'node:assert/strict';
import { eseguiCiclo } from '../src/motore.js';
import { dimensionePosizione, nuovoPortafoglio, compra, vendi, equity } from '../src/portafoglio.js';
import { filtroNews, sintesiNews, parseRss } from '../src/news.js';
import { normalizza, fotografiaMercato } from '../src/analista.js';
import { cfgTest, serieConSegnale, serieSenzaSegnale, candelaDopo, telegramFinto } from './aiuti.js';

const newsNeutre = async () => ({ sentiment: 0, rischioEvento: false, fearGreed: { valore: 50, etichetta: 'Neutral' }, titoli: [] });

function deps({ candele, prezzo, stato = null, risposta = null, news = newsNeutre, adesso, analista = null }) {
  const tg = telegramFinto(risposta);
  const ultima = candele[candele.length - 1];
  return {
    tg,
    d: {
      cfg: cfgTest,
      adesso: adesso ?? (ultima.time + 3600 + 300) * 1000,
      stato,
      candele: async () => candele,
      prezzo: async () => prezzo ?? { ask: ultima.close, bid: ultima.close * 0.9998, ultimo: ultima.close },
      news,
      analista,
      telegram: tg,
    },
  };
}

test('dimensione: rischio 1% con stop 4% e costi ≈ 20% del capitale, mai oltre il 25%', () => {
  const x = dimensionePosizione(100, cfgTest);
  assert.ok(x > 19 && x < 21, String(x));
  assert.equal(dimensionePosizione(100, { ...cfgTest, rischioPerTrade: 0.05 }), 25);
});

test('compravendita a prezzo invariato perde solo i costi (~0,9%)', () => {
  const p = nuovoPortafoglio('t', 'autonomo', 100);
  compra(p, 50, 80000, cfgTest);
  const op = vendi(p, 80000, cfgTest, 'prova');
  assert.ok(op.risultato < 0 && op.risultato > -0.5, String(op.risultato));
  assert.ok(Math.abs(p.cassa - 100 - op.risultato) < 0.01);
});

test('segnale: il portafoglio autonomo compra subito', async () => {
  const { d, tg } = deps({ candele: serieConSegnale() });
  const s = await eseguiCiclo(d);
  assert.ok(s.portafogli.autonomo.posizione, 'autonomo dovrebbe avere una posizione');
  assert.ok(tg.inviati.some((m) => m.testo.includes('Proposta di acquisto')));
});

test('con conferma: nessuna risposta → compra al massimo il 10% del capitale', async () => {
  const { d } = deps({ candele: serieConSegnale(), risposta: null });
  const s = await eseguiCiclo(d);
  const pos = s.portafogli.conferma.posizione;
  assert.ok(pos);
  assert.ok(pos.costo <= 10.0001, String(pos.costo));
  assert.match(s.proposte[0].esito, /autonomia/);
});

test('con conferma: "Compra" → importo pieno; "No" → niente', async () => {
  const a = deps({ candele: serieConSegnale(), risposta: 'piena' });
  const s1 = await eseguiCiclo(a.d);
  assert.ok(s1.portafogli.conferma.posizione.costo > 15);
  const b = deps({ candele: serieConSegnale(), risposta: 'no' });
  const s2 = await eseguiCiclo(b.d);
  assert.equal(s2.portafogli.conferma.posizione, null);
});

test('news molto negative bloccano l\'ingresso', async () => {
  const { d } = deps({ candele: serieConSegnale(), news: async () => ({ sentiment: -2, rischioEvento: true, titoli: [] }) });
  const s = await eseguiCiclo(d);
  assert.equal(s.portafogli.autonomo.posizione, null);
  assert.equal(s.portafogli.conferma.posizione, null);
});

test('stop loss: candela che buca lo stop chiude la posizione in perdita (~-4,9%)', async () => {
  const candele = serieConSegnale();
  const { d } = deps({ candele });
  const s = await eseguiCiclo(d);
  const pos = s.portafogli.autonomo.posizione;
  const dopo = candelaDopo(candele, { open: pos.prezzoIngresso, high: pos.prezzoIngresso, low: pos.prezzoIngresso * 0.9, close: pos.prezzoIngresso * 0.91 });
  const p2 = deps({ candele: dopo, stato: s, prezzo: { ask: pos.prezzoIngresso * 0.91, bid: pos.prezzoIngresso * 0.91, ultimo: pos.prezzoIngresso * 0.91 } });
  const s2 = await eseguiCiclo(p2.d);
  const op = s2.portafogli.autonomo.operazioni[0];
  assert.equal(op.motivoUscita, 'stop loss');
  assert.ok(op.risultatoPct < -4 && op.risultatoPct > -5.5, String(op.risultatoPct));
});

test('take profit: candela che tocca +8% chiude in guadagno', async () => {
  const candele = serieConSegnale();
  const { d } = deps({ candele });
  const s = await eseguiCiclo(d);
  const e = s.portafogli.autonomo.posizione.prezzoIngresso;
  const dopo = candelaDopo(candele, { open: e, high: e * 1.09, low: e * 0.99, close: e * 1.085 });
  const p2 = deps({ candele: dopo, stato: s, prezzo: { ask: e * 1.085, bid: e * 1.085, ultimo: e * 1.085 } });
  const s2 = await eseguiCiclo(p2.d);
  const op = s2.portafogli.autonomo.operazioni[0];
  assert.equal(op.motivoUscita, 'take profit');
  assert.ok(op.risultatoPct > 7 && op.risultatoPct < 8, String(op.risultatoPct));
});

test('stessa candela rivalutata due volte: nessun doppio acquisto', async () => {
  const candele = serieConSegnale();
  const { d } = deps({ candele });
  const s = await eseguiCiclo(d);
  const costo = s.portafogli.autonomo.posizione.costo;
  const p2 = deps({ candele, stato: s });
  const s2 = await eseguiCiclo(p2.d);
  assert.equal(s2.portafogli.autonomo.posizione.costo, costo);
  assert.equal(s2.proposte.length, 1);
});

test('compounding: dopo un guadagno la taglia successiva cresce', () => {
  const p = nuovoPortafoglio('t', 'autonomo', 100);
  const prima = dimensionePosizione(equity(p, 80000, cfgTest), cfgTest);
  compra(p, prima, 80000, cfgTest);
  vendi(p, 86400, cfgTest, 'tp');
  const dopo = dimensionePosizione(equity(p, 80000, cfgTest), cfgTest);
  assert.ok(dopo > prima);
});

test('limite giornaliero: dopo -3% nel giorno niente nuovi acquisti', async () => {
  const { d } = deps({ candele: serieSenzaSegnale() });
  const s = await eseguiCiclo(d);
  s.portafogli.autonomo.giorno.equityInizio = 110; // simula che stamattina valeva 110
  const c2 = serieConSegnale();
  const p2 = deps({ candele: c2, stato: s, adesso: d.adesso + 3600e3 });
  const s2 = await eseguiCiclo(p2.d);
  assert.equal(s2.portafogli.autonomo.giorno.bloccato, true);
  assert.equal(s2.portafogli.autonomo.posizione, null);
});

test('filtro news: solo in direzione prudente', () => {
  assert.equal(filtroNews({ sentiment: 2, rischioEvento: false }).fattoreTaglia, 1);
  assert.equal(filtroNews({ sentiment: -1, rischioEvento: false }).fattoreTaglia, 0.5);
  assert.equal(filtroNews({ sentiment: 0, rischioEvento: false, fearGreed: { valore: 85 } }).fattoreTaglia, 0.5);
  assert.equal(filtroNews({ sentiment: -2 }).blocca, true);
});

test('RSS e punteggio news', () => {
  const xml = `<rss><channel><item><title><![CDATA[Major exchange hacked, bitcoin plunges]]></title><pubDate>${new Date().toUTCString()}</pubDate></item><item><title>Bitcoin ETF inflows surge to record high</title><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;
  const items = parseRss(xml, 'Test');
  assert.equal(items.length, 2);
  const s = sintesiNews(items, null);
  assert.equal(s.numeroNews, 2);
  assert.ok(s.sentiment <= -1);
});

const claude = (sp, ip = { azione: 'tieni', fiducia: 50 }) => async () => normalizza({
  analisi_mercato: 'test', sentiment_news: 0, rischio_evento: false, senza_posizione: sp, in_posizione: ip, motivazione: 'motivo di prova',
}, 'test');

test('Claude: "compra" con fiducia alta e quota 10% → l\'autonomo investe il 10%', async () => {
  const { d } = deps({ candele: serieSenzaSegnale(), analista: claude({ azione: 'compra', fiducia: 75, quota_capitale: 0.1 }) });
  const s = await eseguiCiclo(d);
  assert.equal(s.portafogli.autonomo.posizione.costo, 10);
  assert.match(s.ultimaValutazione.fonte, /Claude/);
});

test('Claude: quota eccessiva viene tagliata dalla regola di rischio (~20%)', async () => {
  const { d } = deps({ candele: serieSenzaSegnale(), analista: claude({ azione: 'compra', fiducia: 90, quota_capitale: 0.9 }) });
  const s = await eseguiCiclo(d);
  const c = s.portafogli.autonomo.posizione.costo;
  assert.ok(c > 19 && c < 21, String(c));
});

test('Claude: fiducia sotto 60 → nessun acquisto', async () => {
  const { d } = deps({ candele: serieSenzaSegnale(), analista: claude({ azione: 'compra', fiducia: 55, quota_capitale: 0.2 }) });
  const s = await eseguiCiclo(d);
  assert.equal(s.portafogli.autonomo.posizione, null);
  assert.equal(s.portafogli.conferma.posizione, null);
});

test('Claude non disponibile → decide la regola tecnica', async () => {
  const { d } = deps({ candele: serieConSegnale(), analista: async () => null });
  const s = await eseguiCiclo(d);
  assert.ok(s.portafogli.autonomo.posizione);
  assert.match(s.ultimaValutazione.fonte, /regola tecnica/);
});

async function conPosizioni(prezzoDopo, risposta) {
  const candele = serieSenzaSegnale();
  const a = deps({ candele, analista: claude({ azione: 'compra', fiducia: 80, quota_capitale: 0.2 }), risposta: 'piena' });
  const s = await eseguiCiclo(a.d);
  const u = candele[candele.length - 1];
  const px = u.close * prezzoDopo;
  const dopo = candelaDopo(candele, { open: u.close, high: Math.max(u.close, px), low: Math.min(u.close, px), close: px });
  const b = deps({ candele: dopo, stato: s, risposta, prezzo: { ask: px, bid: px, ultimo: px }, analista: claude({ azione: 'attendi', fiducia: 0, quota_capitale: 0 }, { azione: 'vendi', fiducia: 80 }) });
  return eseguiCiclo(b.d);
}

test('Claude: "vendi" → l\'autonomo vende subito', async () => {
  const s = await conPosizioni(1.01, null);
  assert.equal(s.portafogli.autonomo.posizione, null);
  assert.match(s.portafogli.autonomo.operazioni[0].motivoUscita, /analista/);
});

test('con conferma: vendita senza risposta e posizione in perdita → vende in autonomia', async () => {
  const s = await conPosizioni(0.98, null);
  assert.equal(s.portafogli.conferma.posizione, null);
  assert.match(s.proposte.at(-1).esito, /evitare una perdita/);
});

test('con conferma: vendita senza risposta e posizione in guadagno → tiene', async () => {
  const s = await conPosizioni(1.03, null);
  assert.ok(s.portafogli.conferma.posizione);
  assert.match(s.proposte.at(-1).esito, /tenuta/);
});

test('con conferma: "Tieni" → non vende anche se in perdita', async () => {
  const s = await conPosizioni(0.98, 'tieni');
  assert.ok(s.portafogli.conferma.posizione);
});

test('normalizza limita i valori di Claude', () => {
  const v = normalizza({ sentiment_news: -7, senza_posizione: { azione: 'compra', fiducia: 300, quota_capitale: 2 }, in_posizione: { azione: 'boh', fiducia: -5 } });
  assert.equal(v.sentimentNews, -2);
  assert.equal(v.senzaPosizione.fiducia, 100);
  assert.equal(v.senzaPosizione.quota, 0.25);
  assert.equal(v.inPosizione.azione, 'tieni');
});

test('fotografia del mercato per Claude è compatta', () => {
  const f = fotografiaMercato(serieConSegnale());
  assert.equal(f.ultime_24_candele.length, 24);
  assert.ok(JSON.stringify(f).length < 6000);
});

test('modo raccolta: prepara i dati per Claude e non decide', async () => {
  let salvato = null;
  const { d } = deps({ candele: serieConSegnale() });
  d.modo = 'raccolta';
  d.salvaMercato = (x) => { salvato = x; };
  const s = await eseguiCiclo(d);
  assert.ok(salvato && salvato.candela === s.ultimoSegnale.candela);
  assert.ok(salvato.mercato.prezzo > 0);
  assert.equal(s.ultimaCandela, null);
  assert.equal(s.portafogli.autonomo.posizione, null);
});

test('modo esecuzione senza decisione di Claude: aspetta la riserva; la riserva usa la regola tecnica', async () => {
  const candele = serieConSegnale();
  const a = deps({ candele, analista: async () => null });
  a.d.modo = 'esecuzione';
  const s = await eseguiCiclo(a.d);
  assert.equal(s.ultimaCandela, null);
  assert.equal(s.portafogli.autonomo.posizione, null);
  const b = deps({ candele, stato: s, analista: async () => null });
  b.d.modo = 'riserva';
  const s2 = await eseguiCiclo(b.d);
  assert.ok(s2.portafogli.autonomo.posizione);
  assert.match(s2.ultimaValutazione.fonte, /regola tecnica/);
});

test('decisione di Claude letta dal file solo per la sua candela o la successiva', async () => {
  const fs = await import('node:fs');
  const { leggiDecisione } = await import('../src/analista.js');
  const f = '/tmp/mosttrade-decisione-test.json';
  fs.writeFileSync(f, JSON.stringify({ candela: 123, analisi_mercato: 'x', motivazione: 'y', sentiment_news: 0, rischio_evento: false, senza_posizione: { azione: 'compra', fiducia: 70, quota_capitale: 0.1 }, in_posizione: { azione: 'tieni', fiducia: 50 } }));
  assert.equal(leggiDecisione(f, 124), null);
  assert.equal(leggiDecisione(f, 123).senzaPosizione.azione, 'compra');
  assert.ok(leggiDecisione(f, 123 + 3600), 'vale anche per la candela successiva');
  assert.equal(leggiDecisione(f, 123 + 7200), null);
  assert.equal(leggiDecisione(f, 123 - 3600), null);
});

test('misto 70/30: avvio con le quote giuste e costi realistici', async () => {
  const { d, tg } = deps({ candele: serieSenzaSegnale() });
  d.prezzoEtf = async () => ({ simbolo: 'XGLE.MI', prezzo: 200 });
  const s = await eseguiCiclo(d);
  const M = s.misto;
  assert.ok(M.avviatoIl);
  const px = serieSenzaSegnale().at(-1).close;
  const etf = M.etf.quote * 200;
  const btc = M.btc * px;
  assert.ok(Math.abs(etf / (etf + btc) - 0.7) < 0.02, String(etf / (etf + btc)));
  const v = s.storico.at(-1).misto;
  assert.ok(v < 100 && v > 97, String(v)); // commissione fissa ETF + costi BTC
  assert.ok(tg.inviati.some((m) => m.testo.includes('Misto 70/30')));
});

test('misto: ribilanciamento solo dopo 30 giorni e torna al 70/30', async () => {
  const { ribilancia, ribilanciamentoDovuto, nuovoMisto, valoreMisto } = await import('../src/misto.js');
  const m = nuovoMisto(cfgTest);
  ribilancia(m, { prezzoEtf: 100, askBtc: 50000, bidBtc: 50000 }, cfgTest, '2027-01-01T00:00:00Z');
  assert.equal(ribilanciamentoDovuto(m, Date.parse('2027-01-20T00:00:00Z'), cfgTest), false);
  assert.equal(ribilanciamentoDovuto(m, Date.parse('2027-02-01T00:00:00Z'), cfgTest), true);
  // BTC raddoppia: il ribilanciamento vende BTC e compra ETF
  ribilancia(m, { prezzoEtf: 100, askBtc: 100000, bidBtc: 100000 }, cfgTest, '2027-02-01T00:00:00Z');
  const etf = m.etf.quote * 100 * (1 - cfgTest.etfSlippage);
  const tot = valoreMisto(m, 100000, cfgTest);
  assert.ok(Math.abs(etf / tot - 0.7) < 0.02, String(etf / tot));
  assert.match(m.movimenti.at(-1).testo, /venduti .* BTC.*comprate .* ETF/);
});

test('misto: dentro la soglia di 10 punti non si muove nulla e non si pagano costi', async () => {
  const { ribilancia, ribilanciamentoDovuto, nuovoMisto } = await import('../src/misto.js');
  const m = nuovoMisto(cfgTest);
  ribilancia(m, { prezzoEtf: 100, askBtc: 50000, bidBtc: 50000 }, cfgTest, '2027-01-01T00:00:00Z');
  const prima = { quote: m.etf.quote, btc: m.btc, comm: m.commissioniTotali };
  // BTC +20%: la quota sale a circa il 34%, sotto il 40%
  const ops = ribilancia(m, { prezzoEtf: 100, askBtc: 60000, bidBtc: 60000 }, cfgTest, '2027-02-01T00:00:00Z');
  assert.deepEqual(ops, []);
  assert.equal(m.etf.quote, prima.quote);
  assert.equal(m.btc, prima.btc);
  assert.equal(m.commissioniTotali, prima.comm);
  assert.ok(m.ultimaQuotaBtc > 30 && m.ultimaQuotaBtc < 40, String(m.ultimaQuotaBtc));
  assert.match(m.movimenti.at(-1).testo, /dentro la soglia/);
  // il prossimo controllo è fra 30 giorni
  assert.equal(ribilanciamentoDovuto(m, Date.parse('2027-02-20T00:00:00Z'), cfgTest), false);
  // BTC crolla del 50%: quota sotto il 20%, si ricompra BTC
  const ops2 = ribilancia(m, { prezzoEtf: 100, askBtc: 25000, bidBtc: 25000 }, cfgTest, '2027-03-05T00:00:00Z');
  assert.ok(ops2.some((o) => /comprati .* BTC/.test(o)), ops2.join());
});

test('misto: se il prezzo ETF non arriva il ciclo continua', async () => {
  const { d } = deps({ candele: serieSenzaSegnale() });
  d.prezzoEtf = async () => { throw new Error('HTTP 429'); };
  const s = await eseguiCiclo(d);
  assert.equal(s.misto.avviatoIl, null);
  assert.equal(s.storico.at(-1).misto, 100);
});

test('valutazione settimanale: il sabato mattina confronta i portafogli col buy & hold, una volta sola', async () => {
  const { valutazioneSettimanale } = await import('../src/motore.js');
  const tg = telegramFinto();
  const cfg = cfgTest;
  const stato = {
    capitaleIniziale: 100, avviatoIl: '2027-01-04T10:00:00Z', diario: [],
    azioni: { capitaleIniziale: 500, operazioni: [{ chiusaIl: '2027-01-05T16:30:00Z', risultato: 3, spese: 4 }] },
    storico: [{ t: '2027-01-09T08:00:00Z', azioni: 510, misto: 101, buyHold: 97 }],
  };
  const d = { cfg, telegram: tg };
  await valutazioneSettimanale(d, stato, Date.parse('2027-01-08T10:00:00Z')); // venerdì: niente
  assert.equal(stato.settimane, undefined);
  await valutazioneSettimanale(d, stato, Date.parse('2027-01-09T08:00:00Z')); // sabato 9:00 a Roma
  assert.equal(stato.settimane.length, 1);
  const v = stato.settimane[0];
  assert.equal(v.settimanaPct.azioni, 2);
  assert.equal(v.settimanaPct.buyHold, -3);
  assert.equal(v.operazioniAzioni, 1);
  assert.equal(v.costiAzioni, 4);
  assert.ok(tg.inviati.some((m) => m.testo.includes('Valutazione settimanale') && m.testo.includes('meglio del buy & hold')));
  await valutazioneSettimanale(d, stato, Date.parse('2027-01-09T12:00:00Z'));
  assert.equal(stato.settimane.length, 1);
  stato.storico.push({ t: '2027-01-16T08:00:00Z', azioni: 505, misto: 102, buyHold: 100 });
  await valutazioneSettimanale(d, stato, Date.parse('2027-01-16T08:00:00Z'));
  assert.equal(stato.settimane[1].settimanaPct.azioni, -0.98);
  assert.equal(stato.settimane[1].totalePct.azioni, 1);
});

test('buy & hold: registra l\'acquisto iniziale e lo ricostruisce negli stati vecchi', async () => {
  const { completaBuyHold, statoIniziale } = await import('../src/motore.js');
  const s = statoIniziale(cfgTest, { ask: 50000, bid: 49990, ultimo: 50000 }, Date.parse('2026-12-08T15:23:00Z'));
  assert.equal(s.buyHold.operazioni.length, 1);
  const op = s.buyHold.operazioni[0];
  assert.equal(op.tipo, 'acquisto');
  assert.equal(op.importo, cfgTest.capitaleIniziale);
  assert.equal(op.btc, s.buyHold.btc);
  delete s.buyHold.operazioni;
  completaBuyHold(s, cfgTest);
  assert.equal(s.buyHold.operazioni.length, 1);
  assert.equal(s.buyHold.operazioni[0].t, '2026-12-08T15:23:00.000Z');
  completaBuyHold(s, cfgTest);
  assert.equal(s.buyHold.operazioni.length, 1);
});

test('misto: capitale portato da 100 a 3.000 €, fase precedente in archivio e ripartenza al 70/30', async () => {
  const a = deps({ candele: serieSenzaSegnale() });
  a.d.prezzoEtf = async () => ({ simbolo: 'XGLE.MI', prezzo: 200 });
  const s = await eseguiCiclo(a.d);
  delete s.misto.capitaleIniziale; // stato salvato prima che il Misto registrasse il proprio capitale
  const b = deps({ candele: serieSenzaSegnale(), stato: s, adesso: a.d.adesso + 3600e3 });
  b.d.cfg = { ...cfgTest, mistoCapitale: 3000 };
  b.d.prezzoEtf = async () => ({ simbolo: 'XGLE.MI', prezzo: 200 });
  const s2 = await eseguiCiclo(b.d);
  assert.equal(s2.archivio.misto.length, 1);
  assert.equal(s2.archivio.misto[0].capitaleIniziale, 100);
  assert.ok(s2.archivio.misto[0].valoreFinale > 97 && s2.archivio.misto[0].valoreFinale < 100);
  assert.equal(s2.misto.capitaleIniziale, 3000);
  const v = s2.storico.at(-1).misto;
  assert.ok(v > 2985 && v < 3000, String(v)); // riparte subito al 70/30: pochi euro di costi
  assert.equal(s2.storico.at(-2).misto, undefined); // i valori sul vecchio capitale non entrano nel grafico
  assert.ok(b.tg.inviati.some((m) => m.testo.includes('nuovo capitale') && m.testo.includes('3000')));
  // al giro dopo non ricapitalizza di nuovo
  const c = deps({ candele: serieSenzaSegnale(), stato: s2, adesso: b.d.adesso + 3600e3 });
  c.d.cfg = b.d.cfg;
  c.d.prezzoEtf = b.d.prezzoEtf;
  const s3 = await eseguiCiclo(c.d);
  assert.equal(s3.archivio.misto.length, 1);
});

test('misto 35/35/30: avvio con titoli di Stato, azioni MinVol e BTC', async () => {
  const { ribilancia, nuovoMisto, valoreMisto } = await import('../src/misto.js');
  const cfg = { ...cfgTest, mistoCapitale: 3000, mistoQuotaObbligazioni: 0.35, mistoQuotaAzioni: 0.35 };
  const m = nuovoMisto(cfg);
  ribilancia(m, { prezzoEtf: 200, prezzoEtfAzioni: 70, askBtc: 50000, bidBtc: 50000 }, cfg, '2027-01-01T00:00:00Z');
  const tot = valoreMisto(m, 50000, cfg);
  assert.ok(Math.abs((m.etf.quote * 200) / tot - 0.35) < 0.01);
  assert.ok(Math.abs((m.etfAzioni.quote * 70) / tot - 0.35) < 0.01);
  assert.ok(Math.abs((m.btc * 50000) / tot - 0.30) < 0.01);
  assert.ok(tot > 2980 && tot < 3000, String(tot));
  assert.throws(() => ribilancia(nuovoMisto(cfg), { prezzoEtf: 200, askBtc: 50000, bidBtc: 50000 }, cfg, '2027-01-01T00:00:00Z'), /azionario/);
});

test('misto: passaggio da 70/30 a 35/35/30 ribilancia subito anche dentro la soglia, poi torna alle regole normali', async () => {
  const { ribilancia, ribilanciamentoDovuto, nuovoMisto, valoreMisto } = await import('../src/misto.js');
  const vecchio = { ...cfgTest, mistoCapitale: 3000 };
  const m = nuovoMisto(vecchio);
  delete m.etfAzioni; delete m.quotaAzioni; // stato salvato prima della modifica
  ribilancia(m, { prezzoEtf: 200, askBtc: 50000, bidBtc: 50000 }, vecchio, '2027-01-01T00:00:00Z');
  const nuovo = { ...vecchio, mistoQuotaObbligazioni: 0.35, mistoQuotaAzioni: 0.35 };
  assert.equal(ribilanciamentoDovuto(m, Date.parse('2027-01-01T01:00:00Z'), nuovo), true);
  const ops = ribilancia(m, { prezzoEtf: 200, prezzoEtfAzioni: 70, askBtc: 50000, bidBtc: 50000 }, nuovo, '2027-01-01T01:00:00Z');
  assert.ok(ops.some((o) => /vendute .* titoli di Stato/.test(o)) && ops.some((o) => /comprate .* MinVol/.test(o)), ops.join());
  assert.match(m.movimenti.at(-1).testo, /nuova composizione/);
  const tot = valoreMisto(m, 50000, nuovo);
  assert.ok(Math.abs((m.etfAzioni.quote * 70) / tot - 0.35) < 0.01);
  assert.equal(ribilanciamentoDovuto(m, Date.parse('2027-01-10T00:00:00Z'), nuovo), false);
});

test('misto 35/35/30 nel ciclo: legge entrambi gli ETF', async () => {
  const { d } = deps({ candele: serieSenzaSegnale() });
  d.cfg = { ...cfgTest, mistoQuotaObbligazioni: 0.35, mistoQuotaAzioni: 0.35 };
  d.prezzoEtf = async () => ({ simbolo: 'XGLE.MI', prezzo: 200 });
  d.prezzoEtfAzioni = async () => ({ simbolo: 'MVOL.MI', prezzo: 70 });
  const s = await eseguiCiclo(d);
  assert.ok(s.misto.avviatoIl);
  assert.equal(s.misto.etfAzioni.simbolo, 'MVOL.MI');
  assert.ok(s.misto.etfAzioni.quote > 0);
});
