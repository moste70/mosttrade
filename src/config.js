// Tutti i parametri in un posto solo. I valori si possono cambiare con variabili d'ambiente
// (nel workflow GitHub: Settings > Secrets and variables > Actions > Variables).
const num = (name, def) => {
  const v = process.env[name];
  if (v === undefined || v === '') return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
};
const str = (name, def) => (process.env[name] && process.env[name] !== '' ? process.env[name] : def);

export const config = {
  // Mercato
  pair: str('EXCHANGE_PAIR', 'XBTEUR'),
  krakenBase: str('EXCHANGE_BASE_URL', 'https://api.kraken.com'),
  candleMinutes: num('CANDLE_INTERVAL', 60),
  timezone: str('USER_TIMEZONE', 'Europe/Rome'),

  // Esperimento
  capitaleIniziale: num('CAPITALE_INIZIALE', 100),
  durataGiorni: num('DURATA_GIORNI', 30),

  // Costi "come soldi veri": commissione taker Kraken Pro sotto i 10k€/mese + slippage
  commissione: num('COMMISSIONE', 0.004), // 0,40% per lato
  slippage: num('SLIPPAGE', 0.0005), // 0,05% per lato

  // Regola tecnica (base TradingLab con finestra RSI di 12 candele, verificata sul backtest a 3 anni: vedi README)
  rsiPeriodo: 14,
  rsiSoglia: num('RSI_SOGLIA', 32),
  rsiFinestra: num('RSI_FINESTRA', 12), // l'RSI deve essere stato sotto soglia nelle ultime N candele
  emaVeloce: 9,
  emaLenta: 21,
  volumeMolt: num('VOLUME_MOLT', 1.25),
  volumeMedia: 6,

  // Uscite (vincoli rigidi)
  takeProfit: num('TAKE_PROFIT', 0.08),
  stopLoss: num('STOP_LOSS', 0.04),
  maxCandele: num('MAX_CANDELE', 48),

  // Gestione del rischio (vincoli rigidi, le news possono solo renderli più prudenti)
  rischioPerTrade: num('RISCHIO_PER_TRADE', 0.01), // perdita massima attesa per trade = 1% del capitale
  maxEsposizione: num('MAX_ESPOSIZIONE', 0.25), // mai più del 25% del capitale in una posizione
  limitePerditaGiornaliera: num('LIMITE_PERDITA_GIORNALIERA', 0.03), // -3% nel giorno: stop ingressi fino a domani
  limiteDrawdown: num('LIMITE_DRAWDOWN', 0.15), // -15% dal massimo: pausa di sicurezza
  ordineMinimoEur: num('ORDINE_MINIMO_EUR', 5),

  // Modalità con conferma
  attesaConfermaMinuti: num('ATTESA_CONFERMA_MINUTI', 5),
  sogliaAutonomia: num('SOGLIA_AUTONOMIA', 0.10), // senza risposta si esegue al massimo il 10% del capitale

  // Portafogli BTC con trading (Con conferma, Autonomo): dismessi su richiesta di Moreno il 2026-12-08
  tradingBtc: process.env.TRADING_BTC === '1',

  // Portafoglio azioni intraday
  azioniCapitale: num('AZIONI_CAPITALE', 10000), // capitale iniziale del portafoglio azioni intraday (10.000 € dall'11/12/2026, prima 500 €)
  // commissioni, cambio e tasse per borsa: COSTI in src/azioni.js
  azioniSpread: num('AZIONI_SPREAD', 0.0005), // metà spread denaro/lettera per lato
  azioniSlippage: num('AZIONI_SLIPPAGE', 0.0005), // scostamento dal prezzo per lato (dati ritardati, ordini a mercato)

  // Portafoglio misto 70/30
  mistoCapitale: num('MISTO_CAPITALE', 3000), // 3.000 € dall'11/12/2026 (prima 100 €): l'1 € fisso a ordine ETF diventa trascurabile
  // Dall'11/12/2026 (scelta di Moreno dopo il backtest 3 anni): 35% titoli di Stato + 35% azioni mondiali MinVol + 30% BTC
  mistoQuotaObbligazioni: num('MISTO_QUOTA_OBBLIGAZIONI', 0.35),
  mistoQuotaAzioni: num('MISTO_QUOTA_AZIONI', 0.35),
  mistoGiorniRibilanciamento: num('MISTO_GIORNI_RIBILANCIAMENTO', 30), // ogni quanto si controlla
  // Si ribilancia solo se la quota BTC si scosta dal 30% di oltre 10 punti (es. sopra 40% o sotto 20%).
  // Backtest 12/2023–12/2026 su 100 €: ogni 30 giorni sempre = −11% (costi), con questa soglia = +12%.
  mistoSogliaRibilanciamento: num('MISTO_SOGLIA_RIBILANCIAMENTO', 0.10),
  etfSimboli: str('ETF_SIMBOLI', 'XGLE.MI,DBXN.DE').split(','),
  // iShares Edge MSCI World Minimum Volatility (acc., quotato in euro): Borsa Italiana MVOL, Xetra IQQ0
  etfAzioniSimboli: str('ETF_AZIONI_SIMBOLI', 'MVOL.MI,IQQ0.DE').split(','),
  etfCommissioneFissa: num('ETF_COMMISSIONE', 1), // 1 € a ordine, come i broker economici
  etfSlippage: num('ETF_SLIPPAGE', 0.001), // 0,10% fra denaro e lettera

  // News
  newsUscitaEmergenza: num('NEWS_USCITA_PERDITA', 0.02), // news molto negative + posizione in perdita oltre il 2%: si vende

  // Riepilogo giornaliero (ora locale)
  oraRiepilogo: num('ORA_RIEPILOGO', 20),

  // Telegram (facoltativo ma necessario per le conferme)
  telegramToken: str('TELEGRAM_BOT_TOKEN', ''),
  telegramChatId: str('TELEGRAM_CHAT_ID', ''),

  // Analista Claude (parte 2): attività pianificata che scrive docs/decisione.json
  fiduciaMinima: num('FIDUCIA_MINIMA', 60), // sotto questa fiducia le decisioni di Claude non si eseguono

  statoPath: str('STATO_PATH', 'docs/state.json'),
  mercatoPath: str('MERCATO_PATH', 'docs/mercato.json'),
  decisionePath: str('DECISIONE_PATH', 'docs/decisione.json'),
  regolePath: str('REGOLE_PATH', 'docs/regole.json'),
};
