// Dati pubblici Kraken: nessuna chiave, nessun conto necessario.
async function chiama(cfg, path) {
  const res = await fetch(`${cfg.krakenBase}${path}`, { headers: { 'User-Agent': 'mosttrade-sim' } });
  if (!res.ok) throw new Error(`Kraken HTTP ${res.status}`);
  const j = await res.json();
  if (j.error && j.error.length) throw new Error(`Kraken: ${j.error.join(', ')}`);
  return j.result;
}

// Restituisce solo le candele chiuse (Kraken include sempre in fondo quella in corso).
export async function candeleChiuse(cfg, adesso = Date.now()) {
  const r = await chiama(cfg, `/0/public/OHLC?pair=${cfg.pair}&interval=${cfg.candleMinutes}`);
  const chiave = Object.keys(r).find((k) => k !== 'last');
  const durata = cfg.candleMinutes * 60;
  return r[chiave]
    .map((c) => ({
      time: Number(c[0]),
      open: Number(c[1]),
      high: Number(c[2]),
      low: Number(c[3]),
      close: Number(c[4]),
      volume: Number(c[6]),
    }))
    .filter((c) => c.time + durata <= Math.floor(adesso / 1000));
}

// Prezzi eseguibili adesso: si compra all'ask e si vende al bid, come su un conto vero.
export async function prezzoAttuale(cfg) {
  const r = await chiama(cfg, `/0/public/Ticker?pair=${cfg.pair}`);
  const t = r[Object.keys(r)[0]];
  return { ask: Number(t.a[0]), bid: Number(t.b[0]), ultimo: Number(t.c[0]) };
}

// Candele giornaliere (circa 2 anni) per il quadro di lungo periodo dell'analista.
export async function candeleGiornaliere(cfg) {
  const r = await chiama(cfg, `/0/public/OHLC?pair=${cfg.pair}&interval=1440`);
  const chiave = Object.keys(r).find((k) => k !== 'last');
  return r[chiave].slice(0, -1).map((c) => ({ time: Number(c[0]), close: Number(c[4]) }));
}
