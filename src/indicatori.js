// Indicatori tecnici calcolati solo su candele chiuse.

export function ema(valori, periodo) {
  const k = 2 / (periodo + 1);
  const out = new Array(valori.length).fill(null);
  if (valori.length < periodo) return out;
  let prev = valori.slice(0, periodo).reduce((a, b) => a + b, 0) / periodo;
  out[periodo - 1] = prev;
  for (let i = periodo; i < valori.length; i++) {
    prev = valori[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

// RSI con media di Wilder (come sui grafici di Kraken/TradingView).
export function rsi(chiusure, periodo = 14) {
  const out = new Array(chiusure.length).fill(null);
  if (chiusure.length <= periodo) return out;
  let guad = 0;
  let perd = 0;
  for (let i = 1; i <= periodo; i++) {
    const d = chiusure[i] - chiusure[i - 1];
    if (d >= 0) guad += d;
    else perd -= d;
  }
  let mg = guad / periodo;
  let mp = perd / periodo;
  out[periodo] = mp === 0 ? 100 : 100 - 100 / (1 + mg / mp);
  for (let i = periodo + 1; i < chiusure.length; i++) {
    const d = chiusure[i] - chiusure[i - 1];
    mg = (mg * (periodo - 1) + Math.max(d, 0)) / periodo;
    mp = (mp * (periodo - 1) + Math.max(-d, 0)) / periodo;
    out[i] = mp === 0 ? 100 : 100 - 100 / (1 + mg / mp);
  }
  return out;
}

export function mediaSemplice(valori, periodo, finoA) {
  if (finoA - periodo + 1 < 0) return null;
  let s = 0;
  for (let i = finoA - periodo + 1; i <= finoA; i++) s += valori[i];
  return s / periodo;
}
