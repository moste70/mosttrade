import { ema } from '../src/indicatori.js';

export const cfgTest = {
  pair: 'XBTEUR', candleMinutes: 60, timezone: 'Europe/Rome', capitaleIniziale: 100, durataGiorni: 30,
  commissione: 0.004, slippage: 0.0005, rsiPeriodo: 14, rsiSoglia: 32, rsiFinestra: 12, emaVeloce: 9, emaLenta: 21,
  volumeMolt: 1.25, volumeMedia: 6, takeProfit: 0.08, stopLoss: 0.04, maxCandele: 48, rischioPerTrade: 0.01,
  maxEsposizione: 0.25, limitePerditaGiornaliera: 0.03, limiteDrawdown: 0.15, ordineMinimoEur: 5,
  attesaConfermaMinuti: 5, sogliaAutonomia: 0.1, newsUscitaEmergenza: 0.02, oraRiepilogo: 20,
  telegramToken: '', telegramChatId: '', fiduciaMinima: 60, tradingBtc: true, azioniCapitale: 500, azioniSpread: 0.0005, azioniSlippage: 0.0005, mistoCapitale: 100, mistoQuotaObbligazioni: 0.7, mistoGiorniRibilanciamento: 30, mistoSogliaRibilanciamento: 0.10, etfSimboli: ['XGLE.MI'], etfCommissioneFissa: 1, etfSlippage: 0.001,
};

const T0 = 1_800_000_000 - (1_800_000_000 % 3600);
const c = (i, close, prev, volume = 10) => ({
  time: T0 + i * 3600, open: prev, high: Math.max(prev, close) * 1.001, low: Math.min(prev, close) * 0.999, close, volume,
});

// Discesa (RSI basso) seguita da risalita: l'ultima candela è quella dell'incrocio EMA9/21, con volume alto.
export function serieConSegnale() {
  const out = [];
  let p = 90000;
  for (let i = 0; i < 60; i++) { const n = p * 0.993; out.push(c(i, n, p)); p = n; }
  let i = 60;
  for (;;) {
    const n = p * 1.006;
    const prova = [...out, c(i, n, p, 40)];
    const cl = prova.map((x) => x.close);
    const f = ema(cl, 9); const s = ema(cl, 21); const k = cl.length - 1;
    if (f[k - 1] <= s[k - 1] && f[k] > s[k]) return prova;
    out.push(c(i, n, p)); p = n; i++;
    if (i > 200) throw new Error('nessun incrocio');
  }
}

export function serieSenzaSegnale() {
  const out = [];
  let p = 90000;
  for (let i = 0; i < 80; i++) { const n = p * (i % 2 ? 1.002 : 0.998); out.push(c(i, n, p)); p = n; }
  return out;
}

export function candelaDopo(candele, { open, high, low, close }) {
  const u = candele[candele.length - 1];
  return [...candele, { time: u.time + 3600, open, high, low, close, volume: 10 }];
}

export function telegramFinto(risposta = null) {
  const inviati = [];
  return {
    inviati,
    invia: async (_cfg, testo, pulsanti) => { inviati.push({ testo, pulsanti }); return {}; },
    aggiornamenti: async () => [],
    rispondiPulsante: async () => {},
    attendiRisposta: async () => risposta,
  };
}
