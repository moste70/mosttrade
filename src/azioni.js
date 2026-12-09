// Portafoglio azionario intraday: compra e vende nella stessa giornata, mai posizioni overnight.
// Dati: barre a 5 minuti di Yahoo Finance (gratuite, per le borse europee di solito ritardate di 15 minuti).
// Ogni acquisto "piazza" anche uno stop, un obiettivo e un ordine di vendita all'asta di chiusura:
// così la posizione si chiude al prezzo di chiusura anche se il giro delle 17 non dovesse partire.
import { arrot } from './portafoglio.js';

// Paniere scelto con l'analisi degli ultimi 3 mesi (analisi/azioni-3mesi.md): molto liquide,
// escursione giornaliera intorno al 2-3%, volatilità non estrema, prezzo che permette di comprare
// azioni intere con il capitale del portafoglio (500 €).
export const PANIERE = [
  { simbolo: 'ENI.MI', nome: 'Eni', borsa: 'Milano', valuta: 'EUR', apre: '09:00', chiude: '17:30', tz: 'Europe/Rome' },
  { simbolo: 'SPM.MI', nome: 'Saipem', borsa: 'Milano', valuta: 'EUR', apre: '09:00', chiude: '17:30', tz: 'Europe/Rome' },
  { simbolo: 'LDO.MI', nome: 'Leonardo', borsa: 'Milano', valuta: 'EUR', apre: '09:00', chiude: '17:30', tz: 'Europe/Rome' },
  { simbolo: 'RNO.PA', nome: 'Renault', borsa: 'Parigi', valuta: 'EUR', apre: '09:00', chiude: '17:30', tz: 'Europe/Paris' },
  { simbolo: 'BBVA.MC', nome: 'BBVA', borsa: 'Madrid', valuta: 'EUR', apre: '09:00', chiude: '17:30', tz: 'Europe/Madrid' },
  { simbolo: 'F', nome: 'Ford', borsa: 'New York', valuta: 'USD', apre: '09:30', chiude: '16:00', tz: 'America/New_York' },
];

// Limiti rigidi: la revisione settimanale può muovere le regole solo dentro questi intervalli.
export const LIMITI = {
  stopPct: [0.008, 0.02],
  obiettivoPct: [0.012, 0.04],
  fiduciaMinima: [65, 90],
  operazioniMaxGiorno: [1, 2],
  quotaMax: [0.5, 1],
  minutiStopIngressi: [45, 120], // niente nuovi acquisti negli ultimi N minuti di seduta
};

export const REGOLE_PREDEFINITE = {
  versione: 1,
  stopPct: 0.015,
  obiettivoPct: 0.025,
  fiduciaMinima: 70,
  operazioniMaxGiorno: 1,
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

const fmtData = (ms, tz) => new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(ms);
const fmtOra = (ms, tz) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);
const minuti = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

// Stato della borsa di un titolo in un dato momento, ricavato dall'orario e dalle barre del giorno.
export function statoBorsa(titolo, barre, adesso) {
  const oggi = fmtData(adesso, titolo.tz);
  const ora = minuti(fmtOra(adesso, titolo.tz));
  const barreOggi = barre.filter((b) => fmtData(b.t * 1000, titolo.tz) === oggi);
  const aperta = barreOggi.length > 0 && ora >= minuti(titolo.apre) && ora < minuti(titolo.chiude);
  return { oggi, aperta, minutiAllaChiusura: minuti(titolo.chiude) - ora, barreOggi };
}

export async function scaricaAzioni(simboli) {
  const out = {};
  await Promise.all(
    simboli.map(async (s) => {
      try {
        const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?interval=5m&range=5d`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (mosttrade-sim)' },
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const r = (await res.json()).chart.result[0];
        const q = r.indicators.quote[0];
        out[s] = {
          prezzo: r.meta.regularMarketPrice,
          barre: r.timestamp.map((t, i) => ({ t, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] })).filter((b) => b.o && b.c),
        };
      } catch (e) {
        console.log(`[azioni] ${s}: ${e.message}`);
      }
    }),
  );
  if (simboli.some((s) => PANIERE.find((t) => t.simbolo === s)?.valuta === 'USD')) {
    try {
      const res = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/EURUSD=X?interval=1d&range=5d', { headers: { 'User-Agent': 'Mozilla/5.0 (mosttrade-sim)' }, signal: AbortSignal.timeout(10000) });
      out.EURUSD = (await res.json()).chart.result[0].meta.regularMarketPrice;
    } catch (e) {
      console.log(`[azioni] cambio EUR/USD: ${e.message}`);
    }
  }
  return out;
}

// Riassunto per l'analista Claude.
export function riassuntoAzioni(dati, regole, adesso) {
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
      orario_locale: `${t.apre}-${t.chiude} (${t.tz})`,
      aperta: sb.aperta, minuti_alla_chiusura: sb.aperta ? sb.minutiAllaChiusura : null,
      prezzo: arrot(ultimo, 3),
      var_da_ieri_pct: chiusuraIeri ? arrot((ultimo / chiusuraIeri - 1) * 100) : null,
      var_da_apertura_pct: ap ? arrot((ultimo / ap - 1) * 100) : null,
      max_oggi: oggi.length ? arrot(Math.max(...oggi.map((b) => b.h)), 3) : null,
      min_oggi: oggi.length ? arrot(Math.min(...oggi.map((b) => b.l)), 3) : null,
      escursione_media_giorni_prec_pct: escursioni.length ? arrot((escursioni.reduce((a, b) => a + b, 0) / escursioni.length) * 100) : null,
      ultime_barre_30min: oggi.filter((_, i) => i % 6 === 5 || i === oggi.length - 1).slice(-8).map((b) => [fmtOra(b.t * 1000, t.tz), arrot(b.c, 3)]),
    });
  }
  return out;
}

// Costi reali per borsa (tariffe verificate a dicembre 2026, da ricontrollare ogni tanto):
// - Milano: Directa, profilo variabile 0,19% del controvalore, minimo 1,50 €, massimo 18 €.
//   Directa è sostituto d'imposta (regime amministrato), comodo per un risparmiatore italiano.
// - Parigi e Madrid: Interactive Brokers, tariffa fissa 0,05%, minimo 3 €, senza costi di borsa extra.
// - New York: Interactive Brokers, tariffa fissa 0,005 $ ad azione, minimo 1 $, massimo 1% del controvalore;
//   conversione EUR/USD a ogni operazione 0,002% con minimo 2 $; alla vendita la tassa FINRA TAF
//   (0,000166 $ ad azione, massimo 8,30 $).
// - Tassa sulle transazioni finanziarie sul saldo netto acquistato a fine giornata: Italia 0,2% (dal 2026),
//   Francia 0,4%, Spagna 0,2%. Se compri e rivendi nella stessa seduta il saldo è zero e non si paga:
//   la simulazione la addebita solo se una posizione resta aperta oltre la giornata.
// In più, per lato: metà dello spread denaro/lettera e un piccolo slippage, perché i prezzi gratuiti
// delle borse europee arrivano in ritardo e un ordine reale non esce mai esattamente all'ultimo prezzo.
export const COSTI = {
  Milano: { broker: 'Directa (variabile)', pct: 0.0019, min: 1.5, max: 18, tassaTransazioni: 0.002 },
  Parigi: { broker: 'Interactive Brokers (fisso)', pct: 0.0005, min: 3, max: Infinity, tassaTransazioni: 0.004 },
  Madrid: { broker: 'Interactive Brokers (fisso)', pct: 0.0005, min: 3, max: Infinity, tassaTransazioni: 0.002 },
  'New York': { broker: 'Interactive Brokers (fisso)', perAzioneUsd: 0.005, minUsd: 1, maxPct: 0.01, cambioPct: 0.00002, cambioMinUsd: 2, tafPerAzioneUsd: 0.000166, tafMaxUsd: 8.3, tassaTransazioni: 0 },
};

// Costo in euro di un ordine: commissione, cambio e tasse di borsa. lato = 'compra' | 'vendi'.
export function costoOrdine(t, quote, prezzoLocale, eurusd, lato) {
  const c = COSTI[t.borsa];
  const controvalore = quote * prezzoLocale;
  if (t.valuta === 'USD') {
    const commissione = Math.min(Math.max(quote * c.perAzioneUsd, c.minUsd), controvalore * c.maxPct);
    const cambio = Math.max(controvalore * c.cambioPct, c.cambioMinUsd);
    const taf = lato === 'vendi' ? Math.min(quote * c.tafPerAzioneUsd, c.tafMaxUsd) : 0;
    return (commissione + cambio + taf) / eurusd;
  }
  return Math.min(Math.max(controvalore * c.pct, c.min), c.max);
}

function costoLato(cfg) {
  return cfg.azioniSpread + (cfg.azioniSlippage ?? 0);
}

export function compraAzioni(p, t, prezzoLocale, eurusd, regole, cfg, quando, motivo) {
  const cambio = t.valuta === 'USD' ? 1 / eurusd : 1;
  const ingressoLocale = prezzoLocale * (1 + costoLato(cfg));
  const prezzoEur = ingressoLocale * cambio;
  const budget = Math.min(p.cassa, p.cassa * regole.quotaMax);
  let quote = Math.floor(budget / prezzoEur);
  while (quote >= 1 && quote * prezzoEur + costoOrdine(t, quote, ingressoLocale, eurusd, 'compra') > budget) quote -= 1;
  if (quote < 1) return null;
  const spese = costoOrdine(t, quote, ingressoLocale, eurusd, 'compra');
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

export function vendiAzioni(p, prezzoLocale, eurusd, cfg, quando, motivo) {
  const pos = p.posizione;
  const t = PANIERE.find((x) => x.simbolo === pos.simbolo);
  const cambio = pos.valuta === 'USD' ? 1 / eurusd : 1;
  const uscitaLocale = prezzoLocale * (1 - costoLato(cfg));
  const spese = costoOrdine(t, pos.quote, uscitaLocale, eurusd, 'vendi');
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
export function controllaUsciteAzioni(p, dati, eurusd, cfg, adesso) {
  const pos = p.posizione;
  if (!pos) return null;
  const t = PANIERE.find((x) => x.simbolo === pos.simbolo);
  const d = dati?.[pos.simbolo];
  if (!d) return null;
  const ingresso = Date.parse(pos.apertaIl) / 1000;
  const delGiorno = d.barre.filter((b) => fmtData(b.t * 1000, t.tz) === pos.giorno);
  for (const b of delGiorno.filter((x) => x.t >= ingresso)) {
    const quando = new Date((b.t + 300) * 1000).toISOString();
    if (b.l <= pos.stop) return vendiAzioni(p, Math.min(b.o, pos.stop), eurusd, cfg, quando, 'stop loss');
    if (b.h >= pos.obiettivo) return vendiAzioni(p, Math.max(b.o, pos.obiettivo), eurusd, cfg, quando, 'obiettivo raggiunto');
  }
  const sb = statoBorsa(t, d.barre, adesso);
  const chiusa = sb.oggi > pos.giorno || sb.minutiAllaChiusura <= 0;
  if (chiusa && delGiorno.length) {
    return vendiAzioni(p, delGiorno.at(-1).c, eurusd, cfg, new Date((delGiorno.at(-1).t + 300) * 1000).toISOString(), 'chiusura di fine giornata (asta di chiusura)');
  }
  return null;
}

export function valoreAzioni(p, dati, eurusd, cfg) {
  if (!p.posizione) return p.cassa;
  const pos = p.posizione;
  const prezzo = dati?.[pos.simbolo]?.barre.at(-1)?.c ?? pos.prezzoIngresso;
  const cambio = pos.valuta === 'USD' ? 1 / (eurusd || 1.1) : 1;
  return p.cassa + pos.quote * prezzo * (1 - cfg.azioniSpread) * cambio - cfg.azioniCommissione;
}

// Valuta se si può comprare il titolo scelto da Claude. Restituisce il motivo del no, oppure null.
export function bloccoIngressoAzioni(p, t, dati, regole, adesso) {
  if (p.posizione) return 'posizione già aperta';
  if (!regole.paniere.includes(t.simbolo)) return 'titolo fuori dal paniere';
  const d = dati?.[t.simbolo];
  if (!d || !d.barre.length) return 'dati del titolo non disponibili';
  const sb = statoBorsa(t, d.barre, adesso);
  if (!sb.aperta) return `borsa di ${t.borsa} chiusa`;
  if (sb.minutiAllaChiusura < regole.minutiStopIngressi) return 'troppo vicino alla chiusura';
  const oggi = sb.oggi;
  const fatteOggi = p.operazioni.filter((o) => fmtData(Date.parse(o.apertaIl), t.tz) === oggi).length;
  if (fatteOggi >= regole.operazioniMaxGiorno) return 'numero massimo di operazioni di oggi raggiunto';
  return null;
}
