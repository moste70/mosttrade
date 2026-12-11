// Terzo portafoglio: misto 70% obbligazioni (ETF titoli di Stato area euro) e 30% BTC.
// Nessun trading: si compra all'inizio e ogni 30 giorni si controlla; si ribilancia solo se la quota BTC
// si è allontanata dall'obiettivo di oltre la soglia (10 punti), così i costi fissi non mangiano il capitale. I guadagni restano investiti.
import { arrot } from './portafoglio.js';

export function nuovoMisto(cfg) {
  return {
    nome: 'Misto 70/30',
    capitaleIniziale: cfg.mistoCapitale ?? cfg.capitaleIniziale,
    quotaObbligazioni: cfg.mistoQuotaObbligazioni,
    cassa: cfg.mistoCapitale ?? cfg.capitaleIniziale,
    etf: { simbolo: null, quote: 0, ultimoPrezzo: null, aggiornatoIl: null },
    btc: 0,
    commissioniTotali: 0,
    avviatoIl: null,
    ultimoRibilanciamento: null,
    movimenti: [],
  };
}

export function valoreMisto(m, bidBtc, cfg) {
  const etf = m.etf.ultimoPrezzo ? m.etf.quote * m.etf.ultimoPrezzo * (1 - cfg.etfSlippage) : 0;
  const btc = m.btc * bidBtc * (1 - cfg.slippage) * (1 - cfg.commissione);
  return m.cassa + etf + btc;
}

// Porta il portafoglio alle quote obiettivo. Ogni ordine ETF paga la commissione fissa del broker,
// ogni ordine BTC i costi Kraken. Sotto 1 € di scostamento non si fa nulla.
export function ribilancia(m, { prezzoEtf, askBtc, bidBtc }, cfg, quando) {
  const totale = valoreMisto({ ...m, etf: { ...m.etf, ultimoPrezzo: prezzoEtf } }, bidBtc, cfg);
  const obiettivoEtf = totale * m.quotaObbligazioni;
  const obiettivoBtc = totale - obiettivoEtf;
  const valEtf = m.etf.quote * prezzoEtf * (1 - cfg.etfSlippage);
  const valBtc = m.btc * bidBtc * (1 - cfg.slippage) * (1 - cfg.commissione);
  const ops = [];
  const quotaBtc = totale > 0 ? valBtc / totale : 0;
  const soglia = cfg.mistoSogliaRibilanciamento ?? 0;
  m.ultimaQuotaBtc = Math.round(quotaBtc * 1000) / 10;

  // dopo l'avvio: dentro la soglia non si muove nulla, si ricontrolla fra 30 giorni
  if (m.avviatoIl && Math.abs(quotaBtc - (1 - m.quotaObbligazioni)) <= soglia) {
    m.etf.ultimoPrezzo = prezzoEtf;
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
  if (valEtf - obiettivoEtf > 1) {
    const quote = Math.min(m.etf.quote, (valEtf - obiettivoEtf) / (prezzoEtf * (1 - cfg.etfSlippage)));
    const lordo = quote * prezzoEtf * (1 - cfg.etfSlippage);
    m.etf.quote -= quote; m.cassa += lordo - cfg.etfCommissioneFissa; m.commissioniTotali += cfg.etfCommissioneFissa;
    ops.push(`vendute ${arrot(lordo)} € di ETF`);
  }
  const compraEtf = obiettivoEtf - valEtf;
  if (compraEtf > 1) {
    const euro = Math.min(compraEtf, m.cassa) - cfg.etfCommissioneFissa;
    if (euro > 0) {
      m.etf.quote += euro / (prezzoEtf * (1 + cfg.etfSlippage));
      m.cassa -= euro + cfg.etfCommissioneFissa; m.commissioniTotali += cfg.etfCommissioneFissa;
      ops.push(`comprate ${arrot(euro)} € di ETF`);
    }
  }
  const compraBtc = Math.min(obiettivoBtc - valBtc, m.cassa);
  if (compraBtc > 1) {
    const comm = compraBtc * cfg.commissione;
    m.btc += (compraBtc - comm) / (askBtc * (1 + cfg.slippage));
    m.cassa -= compraBtc; m.commissioniTotali += comm;
    ops.push(`comprati ${arrot(compraBtc)} € di BTC`);
  }
  m.etf.ultimoPrezzo = prezzoEtf;
  m.ultimoRibilanciamento = quando;
  if (!m.avviatoIl) m.avviatoIl = quando;
  m.movimenti.push({ t: quando, testo: ops.join(', ') || 'nessun movimento necessario' });
  return ops;
}

export function ribilanciamentoDovuto(m, adesso, cfg) {
  if (!m.ultimoRibilanciamento) return true;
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
