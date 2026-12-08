// Contabilità di un portafoglio, con i costi di un conto vero:
// si compra all'ask e si vende al bid, più slippage e commissione su ogni lato.

export function nuovoPortafoglio(nome, modalita, capitale) {
  return {
    nome,
    modalita,
    cassa: capitale,
    posizione: null,
    operazioni: [],
    commissioniTotali: 0,
    picco: capitale,
    giorno: null,
    pausaSicurezza: false,
  };
}

export function valoreLiquidazione(btc, bid, cfg) {
  return btc * bid * (1 - cfg.slippage) * (1 - cfg.commissione);
}

export function equity(p, bid, cfg) {
  return p.cassa + (p.posizione ? valoreLiquidazione(p.posizione.btc, bid, cfg) : 0);
}

// Quanto investire: rischio fisso per trade (compounding: si calcola sul capitale attuale),
// con tetto all'esposizione e fattore prudenziale delle news.
export function dimensionePosizione(capitaleAttuale, cfg, fattoreNews = 1) {
  const costiGiro = 2 * (cfg.commissione + cfg.slippage);
  const quotaRischio = cfg.rischioPerTrade / (cfg.stopLoss + costiGiro);
  const quota = Math.min(cfg.maxEsposizione, quotaRischio) * fattoreNews;
  return Math.floor(capitaleAttuale * quota * 100) / 100;
}

export function compra(p, euro, ask, cfg, info = {}) {
  if (p.posizione) throw new Error('posizione già aperta');
  euro = Math.min(euro, p.cassa);
  const prezzo = ask * (1 + cfg.slippage);
  const commissione = euro * cfg.commissione;
  const btc = (euro - commissione) / prezzo;
  p.cassa -= euro;
  p.commissioniTotali += commissione;
  p.posizione = {
    btc,
    prezzoIngresso: prezzo,
    costo: euro,
    stop: prezzo * (1 - cfg.stopLoss),
    takeProfit: prezzo * (1 + cfg.takeProfit),
    candelaIngresso: info.candela ?? null,
    controllatoFino: info.candela ?? null,
    candeleTenute: 0,
    apertaIl: info.quando ?? new Date().toISOString(),
    motivo: info.motivo ?? '',
  };
  return p.posizione;
}

export function vendi(p, prezzoLordo, cfg, motivo, quando = new Date().toISOString()) {
  const pos = p.posizione;
  if (!pos) throw new Error('nessuna posizione');
  const prezzo = prezzoLordo * (1 - cfg.slippage);
  const lordo = pos.btc * prezzo;
  const commissione = lordo * cfg.commissione;
  const netto = lordo - commissione;
  p.cassa += netto;
  p.commissioniTotali += commissione;
  const op = {
    apertaIl: pos.apertaIl,
    chiusaIl: quando,
    prezzoIngresso: arrot(pos.prezzoIngresso),
    prezzoUscita: arrot(prezzo),
    investito: arrot(pos.costo),
    incassato: arrot(netto),
    risultato: arrot(netto - pos.costo),
    risultatoPct: arrot(((netto - pos.costo) / pos.costo) * 100),
    motivoIngresso: pos.motivo,
    motivoUscita: motivo,
  };
  p.operazioni.push(op);
  p.posizione = null;
  return op;
}

// Controlla le candele chiuse dopo l'ingresso come farebbero ordini stop e take profit
// piazzati sull'exchange. Se nella stessa candela si toccano entrambi, si assume lo stop (prudente).
export function controllaUscite(p, candele, cfg) {
  const pos = p.posizione;
  if (!pos) return null;
  const durata = cfg.candleMinutes * 60;
  const nuove = candele.filter((c) => pos.controllatoFino === null || c.time > pos.controllatoFino);
  for (const c of nuove) {
    if (pos.candelaIngresso !== null && c.time <= pos.candelaIngresso) continue;
    pos.controllatoFino = c.time;
    pos.candeleTenute += 1;
    const quando = new Date((c.time + durata) * 1000).toISOString();
    if (c.low <= pos.stop) {
      // lo stop si trasforma in ordine a mercato: se il prezzo apre già sotto, si esce all'apertura
      return vendi(p, Math.min(c.open, pos.stop), cfg, 'stop loss', quando);
    }
    if (c.high >= pos.takeProfit) {
      return vendi(p, Math.max(c.open, pos.takeProfit), cfg, 'take profit', quando);
    }
    if (pos.candeleTenute >= cfg.maxCandele) {
      return vendi(p, c.close, cfg, `uscita a tempo (${cfg.maxCandele} ore)`, quando);
    }
  }
  return null;
}

export const arrot = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
