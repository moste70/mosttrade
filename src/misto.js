// Terzo portafoglio "Misto": parte ETF + 30% BTC. Dall'11/12/2026 la parte ETF è divisa in 35% titoli di Stato
// area euro (XGLE) e 35% azioni mondiali a bassa volatilità (MSCI World Minimum Volatility, MVOL): nel backtest
// 2023–2026 +7,2%/anno contro +5,3% con solo titoli di Stato, calo massimo −19% contro −21%.
// Nessun trading: si compra all'inizio e ogni 30 giorni si controlla; si ribilancia solo se la quota BTC
// si è allontanata dall'obiettivo di oltre la soglia (10 punti), così i costi fissi non mangiano il capitale. I guadagni restano investiti.
// Se cambia la composizione obiettivo (es. da 70/0/30 a 35/35/30) il controllo successivo ribilancia comunque, una volta.
import { arrot } from './portafoglio.js';

const nuovoEtf = () => ({ simbolo: null, quote: 0, ultimoPrezzo: null, aggiornatoIl: null });

export function nuovoMisto(cfg) {
  return {
    nome: 'Misto 70/30',
    capitaleIniziale: cfg.mistoCapitale ?? cfg.capitaleIniziale,
    quotaObbligazioni: cfg.mistoQuotaObbligazioni,
    quotaAzioni: cfg.mistoQuotaAzioni ?? 0,
    cassa: cfg.mistoCapitale ?? cfg.capitaleIniziale,
    etf: nuovoEtf(),
    etfAzioni: nuovoEtf(),
    btc: 0,
    commissioniTotali: 0,
    avviatoIl: null,
    ultimoRibilanciamento: null,
    movimenti: [],
  };
}

// La composizione salvata nello stato è diversa da quella in configurazione: serve un ribilanciamento.
export function composizioneCambiata(m, cfg) {
  return m.quotaObbligazioni !== cfg.mistoQuotaObbligazioni || (m.quotaAzioni ?? 0) !== (cfg.mistoQuotaAzioni ?? 0);
}

const valoreEtf = (e, cfg, prezzo = e?.ultimoPrezzo) => (e && prezzo ? e.quote * prezzo * (1 - cfg.etfSlippage) : 0);

export function valoreMisto(m, bidBtc, cfg) {
  const btc = m.btc * bidBtc * (1 - cfg.slippage) * (1 - cfg.commissione);
  return m.cassa + valoreEtf(m.etf, cfg) + valoreEtf(m.etfAzioni, cfg) + btc;
}

// Porta il portafoglio alle quote obiettivo. Ogni ordine ETF paga la commissione fissa del broker,
// ogni ordine BTC i costi Kraken. Sotto 1 € di scostamento non si fa nulla.
// prezzi: { prezzoEtf (titoli di Stato), prezzoEtfAzioni (MinVol, serve solo se la quota azioni è > 0), askBtc, bidBtc }
export function ribilancia(m, { prezzoEtf, prezzoEtfAzioni, askBtc, bidBtc }, cfg, quando) {
  const cambio = m.avviatoIl && composizioneCambiata(m, cfg);
  m.quotaObbligazioni = cfg.mistoQuotaObbligazioni;
  m.quotaAzioni = cfg.mistoQuotaAzioni ?? 0;
  m.etfAzioni ??= nuovoEtf();
  if (m.quotaAzioni > 0 && !prezzoEtfAzioni) throw new Error('prezzo ETF azionario assente');
  const prezzi = { etf: prezzoEtf, etfAzioni: prezzoEtfAzioni ?? m.etfAzioni.ultimoPrezzo };
  const conPrezzi = { ...m, etf: { ...m.etf, ultimoPrezzo: prezzi.etf }, etfAzioni: { ...m.etfAzioni, ultimoPrezzo: prezzi.etfAzioni } };
  const totale = valoreMisto(conPrezzi, bidBtc, cfg);
  const parti = [
    { k: 'etf', nome: 'ETF titoli di Stato', quota: m.quotaObbligazioni },
    { k: 'etfAzioni', nome: 'ETF azioni MinVol', quota: m.quotaAzioni },
  ].map((p) => ({ ...p, prezzo: prezzi[p.k], obiettivo: totale * p.quota, valore: valoreEtf(m[p.k], cfg, prezzi[p.k]) }));
  const obiettivoBtc = totale * (1 - m.quotaObbligazioni - m.quotaAzioni);
  const valBtc = m.btc * bidBtc * (1 - cfg.slippage) * (1 - cfg.commissione);
  const ops = [];
  const quotaBtc = totale > 0 ? valBtc / totale : 0;
  const soglia = cfg.mistoSogliaRibilanciamento ?? 0;
  m.ultimaQuotaBtc = Math.round(quotaBtc * 1000) / 10;
  const aggiornaPrezzi = () => { for (const p of parti) if (p.prezzo) m[p.k].ultimoPrezzo = p.prezzo; };

  // dopo l'avvio: dentro la soglia non si muove nulla, si ricontrolla fra 30 giorni (salvo cambio di composizione)
  if (m.avviatoIl && !cambio && Math.abs(quotaBtc - obiettivoBtc / (totale || 1)) <= soglia) {
    aggiornaPrezzi();
    m.ultimoRibilanciamento = quando;
    m.movimenti.push({ t: quando, testo: `controllo: BTC al ${m.ultimaQuotaBtc}%, dentro la soglia, nessun movimento` });
    return ops;
  }

  // prima le vendite, così la cassa serve agli acquisti
  if (valBtc - obiettivoBtc > 1) {
    const btcDaVendere = Math.min(m.btc, (valBtc - obiettivoBtc) / (bidBtc * (1 - cfg.slippage) * (1 - cfg.commissione)));
    const lordo = btcDaVendere * bidBtc * (1 - cfg.slippage);
    const comm = lordo * cfg.commissione;
    m.btc -= btcDaVendere; m.cassa += lordo - comm; m.commissioniTotali += comm;
    ops.push(`venduti ${arrot(lordo - comm)} € di BTC`);
  }
  for (const p of parti) {
    if (p.valore - p.obiettivo > 1) {
      const e = m[p.k];
      const quote = Math.min(e.quote, (p.valore - p.obiettivo) / (p.prezzo * (1 - cfg.etfSlippage)));
      const lordo = quote * p.prezzo * (1 - cfg.etfSlippage);
      e.quote -= quote; m.cassa += lordo - cfg.etfCommissioneFissa; m.commissioniTotali += cfg.etfCommissioneFissa;
      ops.push(`vendute ${arrot(lordo)} € di ${p.nome}`);
    }
  }
  for (const p of parti) {
    const compra = p.obiettivo - p.valore;
    if (compra > 1) {
      const euro = Math.min(compra, m.cassa) - cfg.etfCommissioneFissa;
      if (euro > 0) {
        m[p.k].quote += euro / (p.prezzo * (1 + cfg.etfSlippage));
        m.cassa -= euro + cfg.etfCommissioneFissa; m.commissioniTotali += cfg.etfCommissioneFissa;
        ops.push(`comprate ${arrot(euro)} € di ${p.nome}`);
      }
    }
  }
  const compraBtc = Math.min(obiettivoBtc - valBtc, m.cassa);
  if (compraBtc > 1) {
    const comm = compraBtc * cfg.commissione;
    m.btc += (compraBtc - comm) / (askBtc * (1 + cfg.slippage));
    m.cassa -= compraBtc; m.commissioniTotali += comm;
    ops.push(`comprati ${arrot(compraBtc)} € di BTC`);
  }
  aggiornaPrezzi();
  m.ultimoRibilanciamento = quando;
  if (!m.avviatoIl) m.avviatoIl = quando;
  m.movimenti.push({ t: quando, testo: (cambio ? 'nuova composizione: ' : '') + (ops.join(', ') || 'nessun movimento necessario') });
  return ops;
}

export function ribilanciamentoDovuto(m, adesso, cfg) {
  if (!m.ultimoRibilanciamento || composizioneCambiata(m, cfg)) return true;
  return adesso - Date.parse(m.ultimoRibilanciamento) >= cfg.mistoGiorniRibilanciamento * 86400e3;
}

// Capitale iniziale del Misto (100 € fino all'11/12/2026; i primi stati non lo registravano).
export const capitaleMisto = (stato) => stato.misto?.capitaleIniziale ?? stato.capitaleIniziale;

// Cambio del capitale (es. da 100 a 3.000 €): la fase precedente va in stato.archivio.misto e il portafoglio
// riparte da zero al 70/30 con il nuovo capitale. Le regole (controllo ogni 30 giorni, soglia) restano uguali.
export function ricapitalizzaMisto(stato, cfg, bidBtc, quando) {
  const M = stato.misto;
  const nuovo = cfg.mistoCapitale ?? cfg.capitaleIniziale;
  if (!M || capitaleMisto(stato) === nuovo) return null;
  const chiuso = {
    nome: M.nome, capitaleIniziale: capitaleMisto(stato),
    valoreFinale: arrot(M.avviatoIl ? valoreMisto(M, bidBtc, cfg) : M.cassa),
    commissioniTotali: arrot(M.commissioniTotali), movimenti: M.movimenti,
    avviatoIl: M.avviatoIl, chiusoIl: quando, motivo: `capitale portato da ${capitaleMisto(stato)} € a ${nuovo} €`,
  };
  stato.archivio ??= {};
  stato.archivio.misto = [...(stato.archivio.misto ?? []), chiuso];
  // il grafico e le valutazioni misurano dal capitale iniziale: i valori sul vecchio capitale non sono confrontabili
  for (const s of stato.storico ?? []) delete s.misto;
  stato.misto = { ...nuovoMisto(cfg), ricapitalizzatoIl: quando };
  return chiuso;
}
