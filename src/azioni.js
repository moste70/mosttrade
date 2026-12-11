// Portafoglio azionario intraday: compra e vende nella stessa giornata, mai posizioni overnight.
// Dati: barre a 5 minuti di Yahoo Finance (gratuite, per le borse europee di solito ritardate di 15 minuti).
// Ogni acquisto "piazza" anche uno stop, un obiettivo e un ordine di vendita all'asta di chiusura:
// così la posizione si chiude al prezzo di chiusura anche se il giro delle 17 non dovesse partire.
import { arrot } from './portafoglio.js';
import { freniCalendario, freniTitolo } from './prudenza.js';

// Paniere: titoli molto scambiati di sei borse, così che ci sia una borsa aperta per gran parte
// delle 24 ore dei giorni feriali (ora italiana): Tokyo 01:00-07:30, Europa 09:00-17:30, New York 15:30-22:00.
// Scelti con l'analisi degli ultimi 3 mesi (analisi/azioni-3mesi.md): molto liquidi, escursione giornaliera
// intorno al 2-3% o più, volatilità annua non oltre il 55%, prezzo che permette di comprare azioni intere
// (a Tokyo lotti da 100) con il capitale del portafoglio (10.000 €; 500 € fino all'11/12/2026).
// Hong Kong (lotti da migliaia di euro, bollo dello 0,1% anche in giornata) e Sydney (commissione minima
// 6 AUD, oltre il 2% a giro sui 500 € iniziali) sono esclusi: i costi mangerebbero ogni possibile guadagno.
const MI = { borsa: 'Milano', valuta: 'EUR', apre: '09:00', chiude: '17:30', tz: 'Europe/Rome' };
const DE = { borsa: 'Francoforte', valuta: 'EUR', apre: '09:00', chiude: '17:30', tz: 'Europe/Berlin' };
const PA = { borsa: 'Parigi', valuta: 'EUR', apre: '09:00', chiude: '17:30', tz: 'Europe/Paris' };
const AS = { borsa: 'Amsterdam', valuta: 'EUR', apre: '09:00', chiude: '17:30', tz: 'Europe/Amsterdam' };
const MC = { borsa: 'Madrid', valuta: 'EUR', apre: '09:00', chiude: '17:30', tz: 'Europe/Madrid' };
const NY = { borsa: 'New York', valuta: 'USD', apre: '09:30', chiude: '16:00', tz: 'America/New_York' };
// Tokyo: seduta 09:00-15:30 con pausa pranzo 11:30-12:30, si comprano solo lotti da 100 azioni.
const TK = { borsa: 'Tokyo', valuta: 'JPY', apre: '09:00', chiude: '15:30', pausa: ['11:30', '12:30'], lotto: 100, tz: 'Asia/Tokyo' };
export const PANIERE = [
  { simbolo: 'ENI.MI', nome: 'Eni', ...MI },
  { simbolo: 'SPM.MI', nome: 'Saipem', ...MI },
  { simbolo: 'LDO.MI', nome: 'Leonardo', ...MI },
  { simbolo: 'UCG.MI', nome: 'UniCredit', ...MI },
  { simbolo: 'ISP.MI', nome: 'Intesa Sanpaolo', ...MI },
  { simbolo: 'STLAM.MI', nome: 'Stellantis', ...MI },
  { simbolo: 'TIT.MI', nome: 'Telecom Italia', ...MI },
  { simbolo: 'BAMI.MI', nome: 'Banco BPM', ...MI },
  { simbolo: 'BPE.MI', nome: 'BPER Banca', ...MI },
  { simbolo: 'MONC.MI', nome: 'Moncler', ...MI },
  { simbolo: 'UNI.MI', nome: 'Unipol', ...MI },
  { simbolo: 'DBK.DE', nome: 'Deutsche Bank', ...DE },
  { simbolo: 'CBK.DE', nome: 'Commerzbank', ...DE },
  { simbolo: 'BAYN.DE', nome: 'Bayer', ...DE },
  { simbolo: 'MBG.DE', nome: 'Mercedes-Benz', ...DE },
  { simbolo: 'LHA.DE', nome: 'Lufthansa', ...DE },
  { simbolo: 'RNO.PA', nome: 'Renault', ...PA },
  { simbolo: 'GLE.PA', nome: 'Société Générale', ...PA },
  { simbolo: 'BNP.PA', nome: 'BNP Paribas', ...PA },
  { simbolo: 'INGA.AS', nome: 'ING', ...AS },
  { simbolo: 'BBVA.MC', nome: 'BBVA', ...MC },
  { simbolo: 'SAN.MC', nome: 'Banco Santander', ...MC },
  { simbolo: 'F', nome: 'Ford', ...NY },
  { simbolo: 'UBER', nome: 'Uber', ...NY },
  { simbolo: 'BAC', nome: 'Bank of America', ...NY },
  { simbolo: 'CCL', nome: 'Carnival', ...NY },
  { simbolo: 'AAL', nome: 'American Airlines', ...NY },
  { simbolo: '9434.T', nome: 'SoftBank Corp', ...TK },
  { simbolo: '7201.T', nome: 'Nissan', ...TK },
  { simbolo: '4689.T', nome: 'LY Corporation', ...TK },
  { simbolo: '7211.T', nome: 'Mitsubishi Motors', ...TK },
  { simbolo: '4755.T', nome: 'Rakuten', ...TK },
];

const SIMBOLO_VALUTA = { EUR: '€', USD: '$', JPY: '¥' };
export const simboloValuta = (v) => SIMBOLO_VALUTA[v] ?? v;

// Cambi: quante unità di valuta per 1 €. Accetta anche il vecchio formato (solo il numero EUR/USD).
export function tasso(cambi, valuta) {
  if (valuta === 'EUR') return 1;
  if (typeof cambi === 'number') return valuta === 'USD' ? cambi : undefined;
  return cambi?.[valuta];
}
const PREDEFINITI = { USD: 1.1, JPY: 165 };
const tassoSicuro = (cambi, valuta) => tasso(cambi, valuta) || PREDEFINITI[valuta] || 1;

// Limiti rigidi: la revisione settimanale può muovere le regole solo dentro questi intervalli.
export const LIMITI = {
  stopPct: [0.008, 0.02],
  obiettivoPct: [0.012, 0.04],
  fiduciaMinima: [65, 90],
  operazioniMaxGiorno: [1, 3],
  perditaMaxGiornoPct: [0.01, 0.03], // perdita massima di una giornata italiana, sul capitale di inizio giornata
  quotaMax: [0.5, 1],
  minutiStopIngressi: [45, 120], // niente nuovi acquisti negli ultimi N minuti di seduta
};

export const REGOLE_PREDEFINITE = {
  versione: 3,
  stopPct: 0.018,
  obiettivoPct: 0.03,
  fiduciaMinima: 70,
  operazioniMaxGiorno: 3,
  perditaMaxGiornoPct: 0.03,
  quotaMax: 1,
  minutiStopIngressi: 60,
  paniere: PANIERE.map((t) => t.simbolo),
};

export function regoleValide(r) {
  const out = { ...REGOLE_PREDEFINITE, ...(r || {}) };
  for (const [k, [a, b]] of Object.entries(LIMITI)) out[k] = Math.max(a, Math.min(b, Number(out[k]) || REGOLE_PREDEFINITE[k]));
  out.operazioniMaxGiorno = Math.round(out.operazioniMaxGiorno);
  const ammessi = new Set(PANIERE.map((t) => t.simbolo));
  out.paniere = (Array.isArray(out.paniere) ? out.paniere : REGOLE_PREDEFINITE.paniere).filter((s) => ammessi.has(s));
  if (!out.paniere.length) out.paniere = REGOLE_PREDEFINITE.paniere;
  return out;
}

export function nuovoPortafoglioAzioni(cfg) {
  return { nome: 'Azioni intraday', capitaleIniziale: cfg.azioniCapitale, cassa: cfg.azioniCapitale, posizione: null, operazioni: [], commissioniTotali: 0, giorno: null, avviatoIl: null };
}

// Cambio del capitale iniziale (es. da 500 a 10.000 €): la simulazione intraday riparte da zero
// con il nuovo capitale, ma solo a posizione chiusa. Il risultato precedente va in stato.archivio.azioni.
// Le regole di rischio restano le stesse: cresce solo la taglia, perché cresce il capitale.
export function ricapitalizzaAzioni(stato, cfg, quando) {
  const A = stato.azioni;
  if (!A || A.capitaleIniziale === cfg.azioniCapitale || A.posizione) return null;
  const chiuso = {
    nome: A.nome, capitaleIniziale: A.capitaleIniziale, valoreFinale: Math.round(A.cassa * 100) / 100,
    operazioni: A.operazioni, commissioniTotali: Math.round(A.commissioniTotali * 100) / 100,
    avviatoIl: A.avviatoIl, chiusoIl: quando, motivo: `capitale portato da ${A.capitaleIniziale} € a ${cfg.azioniCapitale} €`,
  };
  stato.archivio ??= {};
  stato.archivio.azioni = [...(stato.archivio.azioni ?? []), chiuso];
  // il grafico confronta le variazioni percentuali dal capitale iniziale: i valori sul vecchio capitale non sono confrontabili
  for (const s of stato.storico ?? []) delete s.azioni;
  stato.azioni = { ...nuovoPortafoglioAzioni(cfg), eurusd: A.eurusd, ...(A.cambi ? { cambi: A.cambi } : {}), ricapitalizzatoIl: quando };
  return chiuso;
}

const fmtData = (ms, tz) => new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(ms);
const fmtOra = (ms, tz) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);
const minuti = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

// Stato della borsa di un titolo in un dato momento, ricavato dall'orario e dalle barre del giorno.
export function statoBorsa(titolo, barre, adesso) {
  const oggi = fmtData(adesso, titolo.tz);
  const ora = minuti(fmtOra(adesso, titolo.tz));
  const barreOggi = barre.filter((b) => fmtData(b.t * 1000, titolo.tz) === oggi);
  const inPausa = titolo.pausa ? ora >= minuti(titolo.pausa[0]) && ora < minuti(titolo.pausa[1]) : false;
  const aperta = barreOggi.length > 0 && ora >= minuti(titolo.apre) && ora < minuti(titolo.chiude) && !inPausa;
  return { oggi, aperta, minutiAllaChiusura: minuti(titolo.chiude) - ora, barreOggi };
}

async function scaricaUno(s) {
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?interval=5m&range=5d&events=div%7Cearn`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (mosttrade-sim)' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const r = (await res.json()).chart.result[0];
  const q = r.indicators.quote[0];
  return {
    prezzo: r.meta.regularMarketPrice,
    barre: (r.timestamp || []).map((t, i) => ({ t, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] })).filter((b) => b.o && b.c),
    // stacchi di dividendo e trimestrali che Yahoo conosce nel periodo (secondi Unix)
    eventi: {
      dividendi: Object.values(r.events?.dividends ?? {}).map((e) => e.date).filter(Boolean),
      trimestrali: Object.values(r.events?.earnings ?? {}).map((e) => e.date).filter(Boolean),
    },
  };
}

// Scarica a gruppi di 6 per non tempestare Yahoo di richieste tutte insieme.
export async function scaricaAzioni(simboli) {
  const out = {};
  for (let i = 0; i < simboli.length; i += 6) {
    await Promise.all(
      simboli.slice(i, i + 6).map(async (s) => {
        try {
          out[s] = await scaricaUno(s);
        } catch (e) {
          console.log(`[azioni] ${s}: ${e.message}`);
        }
      }),
    );
  }
  const valute = new Set(simboli.map((s) => PANIERE.find((t) => t.simbolo === s)?.valuta).filter((v) => v && v !== 'EUR'));
  if (valute.has('JPY')) valute.add('USD'); // il costo del cambio è in dollari
  for (const v of valute) {
    try {
      const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/EUR${v}=X?interval=1d&range=5d`, { headers: { 'User-Agent': 'Mozilla/5.0 (mosttrade-sim)' }, signal: AbortSignal.timeout(10000) });
      out[`EUR${v}`] = (await res.json()).chart.result[0].meta.regularMarketPrice;
    } catch (e) {
      console.log(`[azioni] cambio EUR/${v}: ${e.message}`);
    }
  }
  // indice della paura VIX (freno di prudenza: sopra 30 metà capitale)
  try {
    const res = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/%5EVIX?interval=1d&range=5d', { headers: { 'User-Agent': 'Mozilla/5.0 (mosttrade-sim)' }, signal: AbortSignal.timeout(10000) });
    out.VIX = (await res.json()).chart.result[0].meta.regularMarketPrice;
  } catch (e) {
    console.log(`[azioni] VIX: ${e.message}`);
  }
  return out;
}

// Cambi del giro, da salvare nel portafoglio.
export function cambiDaDati(dati, precedenti) {
  const out = { ...(typeof precedenti === 'number' ? { USD: precedenti } : precedenti || {}) };
  for (const v of ['USD', 'JPY']) if (dati?.[`EUR${v}`]) out[v] = dati[`EUR${v}`];
  return out;
}

// Quante azioni si comprerebbero col capitale attuale e quanto costerebbe in % un giro completo
// (acquisto e vendita nella stessa seduta, prezzo fermo): serve all'analista per la soglia di movimento.
export function stimaGiro(t, prezzoLocale, capitale, cambi, cfg) {
  const lotto = t.lotto ?? 1;
  const cambio = tassoSicuro(cambi, t.valuta);
  const quote = Math.floor(capitale / ((prezzoLocale * lotto) / cambio)) * lotto;
  if (quote < lotto) return { acquistabile: false, quote_acquistabili: 0, costo_giro_stimato_pct: null };
  const controvaloreEur = (quote * prezzoLocale) / cambio;
  const spese = costoOrdine(t, quote, prezzoLocale, cambi, 'compra') + costoOrdine(t, quote, prezzoLocale, cambi, 'vendi');
  return { acquistabile: true, quote_acquistabili: quote, costo_giro_stimato_pct: arrot((spese / controvaloreEur + 2 * costoLato(cfg)) * 100) };
}

// Riassunto per l'analista Claude.
export function riassuntoAzioni(dati, regole, adesso, capitale = null, cambi = null, cfg = null) {
  const out = [];
  for (const t of PANIERE.filter((x) => regole.paniere.includes(x.simbolo))) {
    const d = dati?.[t.simbolo];
    if (!d || !d.barre.length) { out.push({ simbolo: t.simbolo, nome: t.nome, borsa: t.borsa, dati: 'non disponibili' }); continue; }
    const sb = statoBorsa(t, d.barre, adesso);
    const giorni = {};
    for (const b of d.barre) (giorni[fmtData(b.t * 1000, t.tz)] ||= []).push(b);
    const elenco = Object.entries(giorni).sort(([a], [b]) => a.localeCompare(b));
    const chiusuraIeri = elenco.filter(([g]) => g < sb.oggi).at(-1)?.[1].at(-1)?.c;
    const oggi = sb.barreOggi;
    const ap = oggi[0]?.o;
    const ultimo = oggi.at(-1)?.c ?? d.barre.at(-1).c;
    const escursioni = elenco.filter(([g]) => g < sb.oggi).map(([, bb]) => (Math.max(...bb.map((b) => b.h)) - Math.min(...bb.map((b) => b.l))) / bb[0].o);
    out.push({
      simbolo: t.simbolo, nome: t.nome, borsa: t.borsa, valuta: t.valuta,
      orario_locale: `${t.apre}-${t.chiude}${t.pausa ? ` (pausa ${t.pausa[0]}-${t.pausa[1]})` : ''} (${t.tz})`,
      lotto_minimo: t.lotto ?? 1,
      aperta: sb.aperta, minuti_alla_chiusura: sb.aperta ? sb.minutiAllaChiusura : null,
      prezzo: arrot(ultimo, 3),
      var_da_ieri_pct: chiusuraIeri ? arrot((ultimo / chiusuraIeri - 1) * 100) : null,
      var_da_apertura_pct: ap ? arrot((ultimo / ap - 1) * 100) : null,
      max_oggi: oggi.length ? arrot(Math.max(...oggi.map((b) => b.h)), 3) : null,
      min_oggi: oggi.length ? arrot(Math.min(...oggi.map((b) => b.l)), 3) : null,
      escursione_media_giorni_prec_pct: escursioni.length ? arrot((escursioni.reduce((a, b) => a + b, 0) / escursioni.length) * 100) : null,
      ultime_barre_30min: sb.aperta || sb.minutiAllaChiusura > -120 ? oggi.filter((_, i) => i % 6 === 5 || i === oggi.length - 1).slice(-8).map((b) => [fmtOra(b.t * 1000, t.tz), arrot(b.c, 3)]) : [],
      ...(capitale && cfg ? stimaGiro(t, ultimo, capitale, cambi, cfg) : {}),
    });
  }
  return out;
}

// Costi reali per borsa (tariffe verificate a dicembre 2026, da ricontrollare ogni tanto):
// - Milano: Directa, profilo variabile 0,19% del controvalore, minimo 1,50 €, massimo 18 €.
//   Directa è sostituto d'imposta (regime amministrato), comodo per un risparmiatore italiano.
// - Parigi, Madrid, Francoforte (Xetra), Amsterdam: Interactive Brokers, tariffa fissa 0,05%, minimo 3 €,
//   senza costi di borsa extra.
// - Tokyo: Interactive Brokers, tariffa fissa 0,08% minimo 80 ¥; cambio EUR/JPY come per i dollari
//   (0,002% con minimo 2 $). Lotti da 100 azioni. Nessuna tassa sulle transazioni.
// - New York: Interactive Brokers, tariffa fissa 0,005 $ ad azione, minimo 1 $, massimo 1% del controvalore;
//   conversione EUR/USD a ogni operazione 0,002% con minimo 2 $; alla vendita la tassa FINRA TAF
//   (0,000166 $ ad azione, massimo 8,30 $).
// - Tassa sulle transazioni finanziarie sul saldo netto acquistato a fine giornata: Italia 0,2% (dal 2026),
//   Francia 0,4%, Spagna 0,2%; Germania, Paesi Bassi, Stati Uniti e Giappone non la prevedono. Se compri e rivendi nella stessa seduta il saldo è zero e non si paga:
//   la simulazione la addebita solo se una posizione resta aperta oltre la giornata.
// In più, per lato: metà dello spread denaro/lettera e un piccolo slippage, perché i prezzi gratuiti
// delle borse europee arrivano in ritardo e un ordine reale non esce mai esattamente all'ultimo prezzo.
export const COSTI = {
  Milano: { broker: 'Directa (variabile)', pct: 0.0019, min: 1.5, max: 18, tassaTransazioni: 0.002 },
  Parigi: { broker: 'Interactive Brokers (fisso)', pct: 0.0005, min: 3, max: Infinity, tassaTransazioni: 0.004 },
  Madrid: { broker: 'Interactive Brokers (fisso)', pct: 0.0005, min: 3, max: Infinity, tassaTransazioni: 0.002 },
  Francoforte: { broker: 'Interactive Brokers (fisso)', pct: 0.0005, min: 3, max: 29, tassaTransazioni: 0 },
  Amsterdam: { broker: 'Interactive Brokers (fisso)', pct: 0.0005, min: 3, max: 29, tassaTransazioni: 0 },
  Tokyo: { broker: 'Interactive Brokers (fisso)', pct: 0.0008, minJpy: 80, cambioPct: 0.00002, cambioMinUsd: 2, tassaTransazioni: 0 },
  'New York': { broker: 'Interactive Brokers (fisso)', perAzioneUsd: 0.005, minUsd: 1, maxPct: 0.01, cambioPct: 0.00002, cambioMinUsd: 2, tafPerAzioneUsd: 0.000166, tafMaxUsd: 8.3, tassaTransazioni: 0 },
};

// Costo in euro di un ordine: commissione, cambio e tasse di borsa. lato = 'compra' | 'vendi'.
export function costoOrdine(t, quote, prezzoLocale, cambi, lato) {
  const c = COSTI[t.borsa];
  const controvalore = quote * prezzoLocale;
  if (t.valuta === 'USD') {
    const eurusd = tassoSicuro(cambi, 'USD');
    const commissione = Math.min(Math.max(quote * c.perAzioneUsd, c.minUsd), controvalore * c.maxPct);
    const cambio = Math.max(controvalore * c.cambioPct, c.cambioMinUsd);
    const taf = lato === 'vendi' ? Math.min(quote * c.tafPerAzioneUsd, c.tafMaxUsd) : 0;
    return (commissione + cambio + taf) / eurusd;
  }
  if (t.valuta === 'JPY') {
    const eurjpy = tassoSicuro(cambi, 'JPY');
    const eurusd = tassoSicuro(cambi, 'USD');
    const commissione = Math.max(controvalore * c.pct, c.minJpy) / eurjpy;
    const cambio = Math.max((controvalore / eurjpy) * eurusd * c.cambioPct, c.cambioMinUsd) / eurusd;
    return commissione + cambio;
  }
  return Math.min(Math.max(controvalore * c.pct, c.min), c.max);
}

function costoLato(cfg) {
  return cfg.azioniSpread + (cfg.azioniSlippage ?? 0);
}

export function compraAzioni(p, t, prezzoLocale, cambi, regole, cfg, quando, motivo) {
  const cambio = 1 / tassoSicuro(cambi, t.valuta);
  const lotto = t.lotto ?? 1;
  const ingressoLocale = prezzoLocale * (1 + costoLato(cfg));
  const prezzoEur = ingressoLocale * cambio;
  const budget = Math.min(p.cassa, p.cassa * regole.quotaMax);
  let quote = Math.floor(budget / (prezzoEur * lotto)) * lotto;
  while (quote >= lotto && quote * prezzoEur + costoOrdine(t, quote, ingressoLocale, cambi, 'compra') > budget) quote -= lotto;
  if (quote < lotto) return null;
  const spese = costoOrdine(t, quote, ingressoLocale, cambi, 'compra');
  const costo = quote * prezzoEur + spese;
  p.cassa -= costo;
  p.commissioniTotali += spese;
  p.posizione = {
    simbolo: t.simbolo, nome: t.nome, borsa: t.borsa, valuta: t.valuta, quote, costo, speseIngresso: spese,
    prezzoIngresso: ingressoLocale, stop: ingressoLocale * (1 - regole.stopPct), obiettivo: ingressoLocale * (1 + regole.obiettivoPct),
    giorno: fmtData(Date.parse(quando), t.tz), apertaIl: quando, motivo,
  };
  return p.posizione;
}

export function vendiAzioni(p, prezzoLocale, cambi, cfg, quando, motivo) {
  const pos = p.posizione;
  const t = PANIERE.find((x) => x.simbolo === pos.simbolo);
  const cambio = 1 / tassoSicuro(cambi, pos.valuta);
  const uscitaLocale = prezzoLocale * (1 - costoLato(cfg));
  const spese = costoOrdine(t, pos.quote, uscitaLocale, cambi, 'vendi');
  // Tassa sulle transazioni: solo se la posizione non è stata chiusa nella seduta dell'acquisto.
  const overnight = fmtData(Date.parse(quando), t.tz) !== pos.giorno;
  const tassa = overnight ? COSTI[t.borsa].tassaTransazioni * (pos.costo - (pos.speseIngresso ?? 0)) : 0;
  const incasso = pos.quote * uscitaLocale * cambio - spese - tassa;
  p.cassa += incasso;
  p.commissioniTotali += spese;
  if (tassa) p.tasseTotali = (p.tasseTotali ?? 0) + tassa;
  const op = {
    simbolo: pos.simbolo, nome: pos.nome, quote: pos.quote, apertaIl: pos.apertaIl, chiusaIl: quando,
    prezzoIngresso: arrot(pos.prezzoIngresso, 3), prezzoUscita: arrot(uscitaLocale, 3), valuta: pos.valuta,
    investito: arrot(pos.costo), incassato: arrot(incasso), risultato: arrot(incasso - pos.costo),
    risultatoPct: arrot(((incasso - pos.costo) / pos.costo) * 100),
    lordoPct: arrot((uscitaLocale / pos.prezzoIngresso - 1) * 100),
    borsa: pos.borsa, speseIngresso: arrot(pos.speseIngresso ?? 0), speseUscita: arrot(spese),
    spese: arrot((pos.speseIngresso ?? 0) + spese), tassaTransazioni: arrot(tassa),
    motivoIngresso: pos.motivo, motivoUscita: motivo,
  };
  p.operazioni.push(op);
  p.posizione = null;
  return op;
}

// Stop, obiettivo e chiusura di fine giornata, controllati sulle barre a 5 minuti dopo l'acquisto.
export function controllaUsciteAzioni(p, dati, cambi, cfg, adesso) {
  const pos = p.posizione;
  if (!pos) return null;
  const t = PANIERE.find((x) => x.simbolo === pos.simbolo);
  const d = dati?.[pos.simbolo];
  if (!d) return null;
  const ingresso = Date.parse(pos.apertaIl) / 1000;
  const delGiorno = d.barre.filter((b) => fmtData(b.t * 1000, t.tz) === pos.giorno);
  for (const b of delGiorno.filter((x) => x.t >= ingresso)) {
    const quando = new Date((b.t + 300) * 1000).toISOString();
    if (b.l <= pos.stop) return vendiAzioni(p, Math.min(b.o, pos.stop), cambi, cfg, quando, 'stop loss');
    if (b.h >= pos.obiettivo) return vendiAzioni(p, Math.max(b.o, pos.obiettivo), cambi, cfg, quando, 'obiettivo raggiunto');
  }
  const sb = statoBorsa(t, d.barre, adesso);
  const chiusa = sb.oggi > pos.giorno || sb.minutiAllaChiusura <= 0;
  if (chiusa && delGiorno.length) {
    return vendiAzioni(p, delGiorno.at(-1).c, cambi, cfg, new Date((delGiorno.at(-1).t + 300) * 1000).toISOString(), 'chiusura di fine giornata (asta di chiusura)');
  }
  return null;
}

export function valoreAzioni(p, dati, cambi, cfg) {
  if (!p.posizione) return p.cassa;
  const pos = p.posizione;
  const t = PANIERE.find((x) => x.simbolo === pos.simbolo);
  const prezzo = (dati?.[pos.simbolo]?.barre.at(-1)?.c ?? pos.prezzoIngresso) * (1 - costoLato(cfg));
  const cambio = 1 / tassoSicuro(cambi, pos.valuta);
  const speseUscita = t ? costoOrdine(t, pos.quote, prezzo, cambi, 'vendi') : 0;
  return p.cassa + pos.quote * prezzo * cambio - speseUscita;
}

// Valuta se si può comprare il titolo scelto da Claude. Restituisce il motivo del no, oppure null.
// Costo di un giro completo usato per il tetto di giornata: il più caro fra le borse del paniere (Milano ~0,56%).
export const COSTO_GIRO_PRUDENTE = 0.006;

export function bloccoIngressoAzioni(p, t, dati, regole, adesso) {
  if (p.posizione) return 'posizione già aperta';
  if (!regole.paniere.includes(t.simbolo)) return 'titolo fuori dal paniere';
  const d = dati?.[t.simbolo];
  if (!d || !d.barre.length) return 'dati del titolo non disponibili';
  const sb = statoBorsa(t, d.barre, adesso);
  if (!sb.aperta) return `borsa di ${t.borsa} chiusa`;
  if (sb.minutiAllaChiusura < regole.minutiStopIngressi) return 'troppo vicino alla chiusura';
  const freno = freniCalendario(t, adesso) || freniTitolo(t, d, adesso);
  if (freno) return freno;
  // Il limite di operazioni vale per la giornata italiana, su tutte le borse insieme.
  const oggiIt = fmtData(adesso, 'Europe/Rome');
  const oggi = p.operazioni.filter((o) => fmtData(Date.parse(o.apertaIl), 'Europe/Rome') === oggiIt);
  if (oggi.length >= regole.operazioniMaxGiorno) return 'numero massimo di operazioni di oggi raggiunto';
  // niente "rivincita": un titolo chiuso in perdita oggi non si ricompra fino a domani
  if (oggi.some((o) => o.simbolo === t.simbolo && o.risultato < 0)) return 'titolo già chiuso in perdita oggi';
  // tetto di perdita della giornata: si entra solo se, anche finendo allo stop (più i costi),
  // la giornata resta entro perditaMaxGiornoPct del capitale di inizio giornata
  const risultatoOggi = oggi.reduce((somma, o) => somma + (o.risultato ?? 0), 0);
  const inizioGiornata = p.cassa - risultatoOggi;
  const peggioreProssima = inizioGiornata * (regole.stopPct + COSTO_GIRO_PRUDENTE);
  if (-risultatoOggi + peggioreProssima > inizioGiornata * regole.perditaMaxGiornoPct) return 'tetto di perdita della giornata: nuovi acquisti da domani';
  return null;
}
