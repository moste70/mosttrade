import { ema, rsi, mediaSemplice } from './indicatori.js';

// Valuta il segnale d'ingresso sull'ultima candela CHIUSA.
// Regola (base TradingLab): rimbalzo da ipervenduto confermato da incrocio EMA e volume.
//  1. EMA9 incrocia al rialzo EMA21 sull'ultima candela
//  2. l'RSI(14) è stato sotto la soglia almeno una volta nelle ultime N candele
//  3. volume dell'ultima candela >= 1,25 × media delle 6 precedenti
export function valutaIngresso(candele, cfg) {
  const n = candele.length;
  const minimo = Math.max(cfg.emaLenta + 2, cfg.rsiPeriodo + cfg.rsiFinestra + 1, cfg.volumeMedia + 1);
  if (n < minimo) return { segnale: false, motivo: 'storico insufficiente', dettagli: {} };

  const chiusure = candele.map((c) => c.close);
  const volumi = candele.map((c) => c.volume);
  const ev = ema(chiusure, cfg.emaVeloce);
  const el = ema(chiusure, cfg.emaLenta);
  const r = rsi(chiusure, cfg.rsiPeriodo);
  const i = n - 1;

  const incrocio = ev[i - 1] <= el[i - 1] && ev[i] > el[i];
  const rsiFin = r.slice(n - cfg.rsiFinestra).filter((x) => x !== null);
  const rsiMin = Math.min(...rsiFin);
  const ipervenduto = rsiMin < cfg.rsiSoglia;
  const volMedio = mediaSemplice(volumi, cfg.volumeMedia, i - 1);
  const volumeOk = volMedio > 0 && volumi[i] >= cfg.volumeMolt * volMedio;

  const dettagli = {
    prezzo: chiusure[i],
    ema9: round(ev[i]),
    ema21: round(el[i]),
    rsi: round(r[i]),
    rsiMinRecente: round(rsiMin),
    volume: round(volumi[i], 4),
    volumeMedio: round(volMedio, 4),
    incrocio,
    ipervenduto,
    volumeOk,
  };
  const segnale = incrocio && ipervenduto && volumeOk;
  const mancanti = [];
  if (!incrocio) mancanti.push('niente incrocio EMA9/21');
  if (!ipervenduto) mancanti.push(`RSI min ${round(rsiMin, 1)} ≥ ${cfg.rsiSoglia}`);
  if (!volumeOk) mancanti.push('volume debole');
  return { segnale, motivo: segnale ? 'segnale di ingresso' : mancanti.join(', '), dettagli };
}

const round = (x, d = 2) => (x === null || x === undefined ? null : Math.round(x * 10 ** d) / 10 ** d);
