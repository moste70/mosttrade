// Prezzo di un ETF obbligazionario in euro (dati pubblici Yahoo Finance, nessuna chiave).
// Predefinito: Xtrackers II Eurozone Government Bond UCITS ETF 1C (ad accumulazione, titoli di Stato
// dell'area euro, nessun rischio di cambio). Borsa Italiana: XGLE; Xetra: DBXN.
export const SIMBOLI_PREDEFINITI = ['XGLE.MI', 'DBXN.DE'];

export async function prezzoEtf(simboli = SIMBOLI_PREDEFINITI, etichetta = 'ETF obbligazionario') {
  const errori = [];
  for (const s of simboli) {
    try {
      const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?interval=1d&range=5d`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (mosttrade-sim)' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      const m = j.chart?.result?.[0]?.meta;
      const prezzo = Number(m?.regularMarketPrice);
      if (!Number.isFinite(prezzo) || prezzo <= 0) throw new Error('prezzo assente');
      if (m.currency && m.currency !== 'EUR') throw new Error(`valuta ${m.currency}`);
      return { simbolo: s, prezzo, data: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString() : null };
    } catch (e) {
      errori.push(`${s}: ${e.message}`);
    }
  }
  throw new Error(`${etichetta} non disponibile (${errori.join('; ')})`);
}
