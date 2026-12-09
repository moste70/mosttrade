// Analisi degli ultimi 3 mesi per scegliere le azioni adatte all'intraday (Milano, Europa, USA).
// Uso: node strumenti/scegli-azioni.mjs  → scrive analisi/azioni-3mesi.json e analisi/azioni-3mesi.md
import fs from 'node:fs';

const CANDIDATE = ['UCG.MI', 'ISP.MI', 'ENEL.MI', 'ENI.MI', 'STLAM.MI', 'RACE.MI', 'STMMI.MI', 'LDO.MI', 'G.MI', 'BAMI.MI', 'BPE.MI', 'MB.MI', 'PST.MI', 'TIT.MI', 'SPM.MI', 'PRY.MI', 'MONC.MI', 'TEN.MI', 'IVG.MI', 'NEXI.MI', 'A2A.MI', 'SRG.MI', 'TRN.MI', 'AMP.MI', 'CPR.MI', 'FBK.MI', 'BMED.MI', 'HER.MI', 'MPS.MI', 'BC.MI', 'AZM.MI', 'UNI.MI', 'REC.MI', 'INW.MI', 'DIA.MI', 'BZU.MI', 'ERG.MI', 'IP.MI', 'PIRC.MI', 'AVIO.MI',
  'DTE.DE', 'IFX.DE', 'CBK.DE', 'DBK.DE', 'EOAN.DE', 'BAYN.DE', 'LHA.DE', 'RWE.DE', 'BAS.DE', 'MBG.DE',
  'BNP.PA', 'GLE.PA', 'ORA.PA', 'ACA.PA', 'ENGI.PA', 'RNO.PA', 'AF.PA', 'CA.PA', 'STLAP.PA',
  'INGA.AS', 'PHIA.AS', 'NOKIA.HE', 'SAN.MC', 'BBVA.MC', 'IBE.MC', 'TEF.MC',
  'F', 'INTC', 'BAC', 'T', 'PFE', 'AAL', 'SOFI', 'CCL', 'WBD', 'SNAP', 'NIO', 'RIVN', 'PLTR', 'AMD', 'NVDA', 'AAPL', 'TSLA', 'UBER', 'KO', 'VZ'];
const COMM = 1; // € a ordine
const SPREAD = 0.0005; // metà spread per lato, titoli molto liquidi
const CAP = 100;

const giornoLocale = (t, tz) => new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(t * 1000);

async function barre(simbolo, intervallo, range) {
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${simbolo}?interval=${intervallo}&range=${range}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = await res.json();
  const r = j.chart.result[0];
  const q = r.indicators.quote[0];
  return {
    nome: r.meta.longName || r.meta.shortName || simbolo,
    valuta: r.meta.currency,
    borsa: r.meta.fullExchangeName || r.meta.exchangeName,
    tz: r.meta.exchangeTimezoneName,
    barre: r.timestamp.map((t, i) => ({ t, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] })).filter((b) => b.o && b.c && b.h && b.l),
  };
}

// Strategia di prova sulle barre orarie: dopo la prima ora (10:00), se il titolo sale più dello 0,4%
// dall'apertura e la seconda barra conferma, compra; stop -1,5%, obiettivo +2,5%, altrimenti chiusura a fine giornata.
function backtest(perGiorno, costoCambio = 0) {
  const esiti = [];
  for (const barreG of Object.values(perGiorno)) {
    if (barreG.length < 5) continue;
    const apertura = barreG[0].o;
    const b1 = barreG[0];
    const mom = b1.c / apertura - 1;
    if (mom <= 0.004) continue;
    const ingresso = b1.c * (1 + SPREAD);
    const stop = ingresso * 0.985, tp = ingresso * 1.025;
    let uscita = null;
    for (const b of barreG.slice(1)) {
      if (b.l <= stop) { uscita = Math.min(b.o, stop); break; }
      if (b.h >= tp) { uscita = Math.max(b.o, tp); break; }
    }
    if (uscita === null) uscita = barreG.at(-1).c;
    uscita *= 1 - SPREAD;
    const lordo = uscita / ingresso - 1;
    esiti.push({ lordo, netto: lordo - (2 * COMM) / CAP - 2 * costoCambio });
  }
  const n = esiti.length;
  const somma = (k) => esiti.reduce((a, e) => a + e[k], 0);
  return { operazioni: n, vincentiLorde: esiti.filter((e) => e.lordo > 0).length, mediaLordaPct: n ? (somma('lordo') / n) * 100 : 0, totaleLordoPct: somma('lordo') * 100, totaleNettoPct: somma('netto') * 100 };
}

const fx = await barre('EURUSD=X', '1d', '5d');
const eurusd = fx.barre.at(-1).c;
const risultati = [];
for (const s of CANDIDATE) {
  try {
    const g = await barre(s, '1d', '3mo');
    const h = await barre(s, '60m', '3mo');
    const cambio = g.valuta === 'EUR' ? 1 : g.valuta === 'USD' ? 1 / eurusd : null;
    if (!cambio) throw new Error(`valuta ${g.valuta}`);
    const giorni = g.barre;
    const range = giorni.map((b) => (b.h - b.l) / b.o);
    const corpo = giorni.map((b) => Math.abs(b.c - b.o) / b.o);
    const controvalore = giorni.map((b) => b.v * b.c * cambio);
    const media = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const perGiorno = {};
    for (const b of h.barre) (perGiorno[giornoLocale(b.t, h.tz)] ||= []).push(b);
    const ritorni = giorni.slice(1).map((b, i) => b.c / giorni[i].c - 1);
    const vol = Math.sqrt(media(ritorni.map((r) => r * r))) * Math.sqrt(252);
    risultati.push({
      simbolo: s, nome: g.nome, borsa: g.borsa, valuta: g.valuta, giorni: giorni.length, prezzo: giorni.at(-1).c, prezzoEur: giorni.at(-1).c * cambio,
      rangeMedioPct: media(range) * 100, corpoMedioPct: media(corpo) * 100,
      controvaloreMedioMilioni: media(controvalore) / 1e6, volatilitaAnnuaPct: vol * 100,
      variazione3mesiPct: (giorni.at(-1).c / giorni[0].c - 1) * 100,
      backtest: backtest(perGiorno, g.valuta === 'EUR' ? 0 : 0.0025),
    });
    console.log(`ok ${s}`);
  } catch (e) {
    console.log(`errore ${s}: ${e.message}`);
  }
}
// Punteggio: abbastanza movimento per coprire i costi, molta liquidità, volatilità non estrema.
for (const r of risultati) {
  const liquidita = Math.min(1, Math.log10(Math.max(r.controvaloreMedioMilioni, 1)) / 2.5);
  const movimento = Math.min(1, r.rangeMedioPct / 3);
  const eccesso = r.volatilitaAnnuaPct > 55 ? 0.5 : 1;
  r.punteggio = Math.round(100 * liquidita * movimento * eccesso);
}
risultati.sort((a, b) => b.punteggio - a.punteggio);
fs.mkdirSync('analisi', { recursive: true });
fs.writeFileSync('analisi/azioni-3mesi.json', JSON.stringify({ creatoIl: new Date().toISOString(), commissioneEuro: COMM, capitale: CAP, risultati }, null, 1));
const f = (x, d = 2) => x.toFixed(d).replace('.', ',');
const righe = risultati.map((r) => `| ${r.simbolo} | ${r.nome} | ${r.borsa} | ${f(r.prezzo)} ${r.valuta} | ${f(r.rangeMedioPct)}% | ${f(r.controvaloreMedioMilioni, 0)} | ${f(r.volatilitaAnnuaPct, 0)}% | ${f(r.variazione3mesiPct, 1)}% | ${r.backtest.operazioni} | ${f(r.backtest.totaleLordoPct, 1)}% | ${f(r.backtest.totaleNettoPct, 1)}% | ${r.punteggio} |`);
fs.writeFileSync('analisi/azioni-3mesi.md', `# Azioni Borsa Italiana: ultimi 3 mesi\n\nCreato il ${new Date().toISOString()}. Backtest di prova su barre orarie: ingresso alle 10 se la prima ora sale oltre lo 0,4%, stop −1,5%, obiettivo +2,5%, altrimenti chiusura a fine giornata. Netto con ${COMM} € a ordine su ${CAP} € e, per i titoli in dollari, 0,25% di cambio per lato. EUR/USD ${eurusd.toFixed(4)}.\n\n| Simbolo | Nome | Borsa | Prezzo | Escursione media giornaliera | Scambi medi (mln €/giorno) | Volatilità annua | 3 mesi | Operazioni prova | Lordo | Netto | Punteggio |\n|---|---|---|---|---|---|---|---|---|---|---|---|\n${righe.join('\n')}\n`);
console.log(righe.slice(0, 15).join('\n'));
