// PARTE 2 · L'analista. Claude gira come attività pianificata oraria (abbonamento di Moreno, nessuna chiave API):
// legge docs/mercato.json preparato dalla parte 1, segue analista/ISTRUZIONI.md e scrive docs/decisione.json.
// Qui ci sono gli strumenti per preparare i dati e leggere la decisione. La parte 3 (motore.js) la esegue
// SOLO entro le regole di rischio, che restano vincoli rigidi.
import fs from 'node:fs';
import { ema, rsi, mediaSemplice } from './indicatori.js';

const r = (x, d = 0) => (x === null || x === undefined ? null : Math.round(x * 10 ** d) / 10 ** d);

// Riassunto compatto dei dati di mercato da passare a Claude.
export function fotografiaMercato(candele) {
  const ch = candele.map((c) => c.close);
  const n = ch.length;
  const i = n - 1;
  const var_ = (k) => (n > k ? r((ch[i] / ch[i - k] - 1) * 100, 2) : null);
  const e9 = ema(ch, 9), e21 = ema(ch, 21), e50 = ema(ch, 50);
  const rs = rsi(ch, 14);
  const vol = candele.map((c) => c.volume);
  const ultimi30 = candele.slice(-720);
  return {
    prezzo: ch[i],
    variazione_pct: { '1h': var_(1), '24h': var_(24), '7g': var_(168), '30g': var_(n - 1) },
    massimo_periodo: Math.max(...ultimi30.map((c) => c.high)),
    minimo_periodo: Math.min(...ultimi30.map((c) => c.low)),
    rsi14: r(rs[i], 1),
    ema9: r(e9[i]), ema21: r(e21[i]), ema50: r(e50[i]),
    volume_su_media6: r(vol[i] / (mediaSemplice(vol, 6, i - 1) || 1), 2),
    ultime_24_candele: candele.slice(-24).map((c) => [new Date(c.time * 1000).toISOString().slice(5, 16), r(c.open), r(c.high), r(c.low), r(c.close), r(c.volume, 2)]),
    chiusure_giornaliere: candele.filter((_, k) => (n - 1 - k) % 24 === 0).map((c) => r(c.close)),
  };
}

export function quadroLungo(giornaliere) {
  if (!giornaliere || giornaliere.length < 200) return null;
  const ch = giornaliere.map((c) => c.close);
  const i = ch.length - 1;
  const sma = (k) => ch.slice(-k).reduce((a, b) => a + b, 0) / k;
  return {
    sma50g: r(sma(50)),
    sma200g: r(sma(200)),
    distanza_da_sma200_pct: r((ch[i] / sma(200) - 1) * 100, 1),
    variazione_90g_pct: r((ch[i] / ch[i - 90] - 1) * 100, 1),
    variazione_365g_pct: ch.length > 365 ? r((ch[i] / ch[i - 365] - 1) * 100, 1) : null,
    chiusure_settimanali_ultimo_anno: ch.slice(-364).filter((_, k) => k % 7 === 6).map((x) => r(x)),
  };
}

// Dati che l'analista legge ogni ora (docs/mercato.json).
export function datiPerAnalista({ candele, giornaliere, news, portafogli, segnaleTecnico, cfg, adesso }) {
  const ultima = candele[candele.length - 1];
  return {
    candela: ultima.time,
    candela_chiusa_alle: new Date((ultima.time + cfg.candleMinutes * 60) * 1000).toISOString(),
    preparatoIl: new Date(adesso).toISOString(),
    mercato: fotografiaMercato(candele),
    quadro_lungo_periodo: quadroLungo(giornaliere),
    segnale_tecnico: segnaleTecnico,
    news: news ? { fear_greed: news.fearGreed, punteggio_parole_chiave: news.sentiment, rischio_evento_parole_chiave: news.rischioEvento, titoli: news.titoli } : 'non disponibili',
    portafogli,
  };
}

// Legge la decisione scritta da Claude. Vale per questa candela o per quella subito prima
// (se il cron di GitHub ha saltato la raccolta, Claude ha lavorato sui dati dell'ora precedente).
export function leggiDecisione(percorso, candela, durataSec = 3600) {
  let v;
  try {
    v = JSON.parse(fs.readFileSync(percorso, 'utf8'));
  } catch {
    return null;
  }
  const eta = Number(candela) - Number(v.candela);
  if (!(eta === 0 || eta === durataSec)) return null;
  return normalizza(v, 'attività pianificata');
}

export function normalizza(v, modello = '') {
  const clamp = (x, a, b) => Math.max(a, Math.min(b, Number(x) || 0));
  return {
    fonte: modello ? `Claude (${modello})` : 'Claude',
    analisi: String(v.analisi_mercato || ''),
    motivazione: String(v.motivazione || ''),
    sentimentNews: clamp(v.sentiment_news, -2, 2),
    rischioEvento: Boolean(v.rischio_evento),
    senzaPosizione: {
      azione: v.senza_posizione?.azione === 'compra' ? 'compra' : 'attendi',
      fiducia: clamp(v.senza_posizione?.fiducia, 0, 100),
      quota: clamp(v.senza_posizione?.quota_capitale, 0, 0.25),
    },
    inPosizione: {
      azione: v.in_posizione?.azione === 'vendi' ? 'vendi' : 'tieni',
      fiducia: clamp(v.in_posizione?.fiducia, 0, 100),
    },
    azioni: v.azioni
      ? { azione: v.azioni.azione === 'compra' ? 'compra' : 'attendi', simbolo: String(v.azioni.simbolo || ''), fiducia: clamp(v.azioni.fiducia, 0, 100), motivazione: String(v.azioni.motivazione || '') }
      : null,
  };
}

// Senza chiave Anthropic (o se Claude non risponde) decide la regola tecnica della guida.
export function valutazioneTecnica(segnale) {
  return {
    fonte: 'regola tecnica (Claude non disponibile)',
    analisi: segnale.motivo,
    motivazione: segnale.segnale ? 'Rimbalzo da ipervenduto confermato da incrocio EMA e volume.' : segnale.motivo,
    sentimentNews: 0,
    rischioEvento: false,
    senzaPosizione: { azione: segnale.segnale ? 'compra' : 'attendi', fiducia: segnale.segnale ? 70 : 0, quota: 0.25 },
    inPosizione: { azione: 'tieni', fiducia: 50 },
  };
}
