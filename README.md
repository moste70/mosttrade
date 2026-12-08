# MostTrade · simulazione BTC/EUR

Un mese di simulazione su prezzi reali di Kraken, con 100 € fittizi in due portafogli paralleli. Il sistema ha tre parti:

1. **Raccolta** (`src/kraken.js`, `src/news.js`): candele orarie e giornaliere BTC/EUR da Kraken, news da CoinDesk, Cointelegraph, Decrypt e Yahoo Finance, indice Fear & Greed.
2. **Analisi**: un'**attività pianificata di Claude** (usa l'abbonamento di Moreno, nessuna chiave API né costi aggiuntivi) gira ogni ora, legge `docs/mercato.json`, segue [`analista/ISTRUZIONI.md`](analista/ISTRUZIONI.md) e scrive `docs/decisione.json`: comprare o attendere (con fiducia da 0 a 100 e quota di capitale), tenere o vendere. Riceve anche il segnale tecnico della guida TradingLab come riferimento.
3. **Esecuzione** (`src/motore.js`): esegue le decisioni di Claude **solo entro le regole di rischio**, che restano vincoli rigidi e non possono essere scavalcate.

| Portafoglio | Acquisti | Vendite |
|---|---|---|
| **Con conferma** | Ti arriva la proposta su Telegram con la motivazione di Claude e tre pulsanti (importo pieno, solo 10%, no). Se non rispondi entro **5 minuti**, compra **al massimo il 10% del capitale**. | Le proposte di vendita di Claude arrivano con due pulsanti. Senza risposta in 5 minuti vende **solo se serve a evitare una perdita** (posizione in perdita o evento di rischio nelle news). Stop loss, take profit, uscita a tempo e uscita d'emergenza scattano sempre da sole. |
| **Autonomo** | Esegue subito gli acquisti di Claude. | Esegue subito le vendite di Claude, più le uscite automatiche. |

C'è poi un terzo portafoglio, **Misto 70/30**, senza trading: 70% in un ETF di titoli di Stato dell'area euro (Xtrackers II Eurozone Government Bond 1C, ad accumulazione, in euro: Borsa Italiana `XGLE`, prezzi pubblici Yahoo Finance) e 30% in BTC. Si compra all'inizio e si ribilancia ogni 30 giorni riportando le quote al 70/30; i guadagni restano investiti. Costi: 1 € di commissione fissa per ordine ETF (come i broker economici) più lo 0,10% fra denaro e lettera, costi Kraken per la parte BTC. Con importi così piccoli la commissione fissa pesa (1 € su 70 € è l'1,4%): con soldi veri conviene un broker a commissioni minime o un piano di accumulo. Simbolo e costi si cambiano con le variabili `ETF_SIMBOLI`, `ETF_COMMISSIONE`, `MISTO_QUOTA_OBBLIGAZIONI`.

Accanto c'è un **buy & hold** di confronto: 100 € comprati il primo giorno e mai toccati. Se a fine mese il sistema non batte il buy & hold, non sta aggiungendo valore.

Se Claude non scrive la decisione entro i 50 minuti dell'ora, decide la regola tecnica della guida: il sistema non si ferma mai.

## Come gira ogni ora

| Minuto | Chi | Cosa |
|---|---|---|
| :07 | GitHub Actions (`raccolta`) | Legge Kraken e news, controlla stop e take profit, scrive `docs/mercato.json` |
| :20 | Attività pianificata di Claude | Legge `docs/mercato.json`, scrive e pubblica `docs/decisione.json` |
| subito dopo | GitHub Actions (`esecuzione`) | Parte da solo quando arriva la decisione: esegue (autonomo) o propone su Telegram (con conferma) |
| :50 | GitHub Actions (`riserva`) | Se per quest'ora Claude non ha deciso, decide la regola tecnica |

- Lo stato si salva in `docs/state.json` con un commit. Ogni modo si può lanciare a mano da *Actions → Ciclo MostTrade → Run workflow*.
- Quando c'è una proposta, il giro resta acceso fino a 5 minuti ad aspettare la tua risposta su Telegram (lettura con `getUpdates`, niente server né webhook).
- **Dashboard**: `docs/index.html` legge `docs/state.json`. Con GitHub Pages attivo (Settings → Pages → Branch `main`, cartella `/docs`) la vedi su `https://moste70.github.io/mosttrade/`.
- GitHub può ritardare i lanci programmati anche di 10–20 minuti nelle ore di punta: se la raccolta arriva tardi, quell'ora decide la riserva.
- L'attività pianificata consuma l'uso del tuo abbonamento Claude (24 brevi analisi al giorno).

## Regole (vincoli rigidi)

| Regola | Valore | Perché |
|---|---|---|
| Ingresso | Decisione di Claude con fiducia ≥ 60 | Sotto 60 non si compra. |
| Regola tecnica (riferimento e riserva) | EMA9 incrocia al rialzo EMA21, RSI(14) sotto 32 almeno una volta nelle ultime 12 ore, volume ≥ 1,25× la media delle 6 ore | Nel backtest 2023–2026 la versione della guida (tutto sulla stessa candela) non scatta mai; con la finestra di 12 ore: 32 operazioni, 47% vincenti, 100 € → 101,6 €, drawdown massimo −13%. |
| Stop loss | −4% dal prezzo d'ingresso | Perdita massima per operazione. |
| Take profit | +8% | Rapporto guadagno/rischio 2:1. |
| Uscita a tempo | dopo 48 ore | Non restare bloccati in un trade che non va da nessuna parte. |
| Taglia | la quota proposta da Claude, ma mai oltre il tetto di rischio: 1% del capitale per operazione → circa il 20% del capitale investito | Una perdita piena costa circa 1 € su 100 €. |
| Compounding | la taglia si calcola sul capitale attuale | I guadagni rientrano nel capitale investibile. |
| Una posizione per volta, niente leva | | |
| Limite giornaliero | −3% nel giorno (ora italiana) → niente nuovi acquisti fino a domani | |
| Pausa di sicurezza | −15% dal massimo → niente nuovi acquisti finché non scrivi `/riprendi` | |
| Costi | 0,40% commissione + 0,05% slippage per lato (≈ 0,9% a giro); si compra all'ask e si vende al bid | Costi reali di Kraken Pro per volumi piccoli: "come soldi veri". |
| Prezzo scappato | se durante l'attesa della conferma il prezzo sale oltre l'1%, l'acquisto si annulla | Non inseguire il prezzo. |

Gli stop e i take profit si controllano su minimi e massimi di ogni candela oraria, come farebbero ordini piazzati sull'exchange: se il prezzo apre già sotto lo stop, si esce all'apertura (peggio dello stop, come succederebbe davvero). Se nella stessa candela si toccano sia stop che obiettivo, si assume lo stop.

## News

Fonti lette a ogni giro (RSS pubblici, nessuna chiave):

- **CoinDesk** e **Cointelegraph (tag bitcoin)**: le fonti più seguite e più rapide sulle crypto. Sono migliori di Yahoo per questo uso.
- **Decrypt**: buona copertura di regolamentazione e hack.
- **Yahoo Finance (BTC-USD)**: tenuto perché l'hai chiesto, utile per il contesto macro (tassi, Fed, borse).
- **Indice Fear & Greed** (alternative.me): misura sintetica dell'umore del mercato.

Un'alternativa a pagamento ma più completa è CryptoPanic, che aggrega decine di fonti con voti di sentiment: serve una chiave API, si può aggiungere in seguito.

Come pesano le news:

- Claude le legge e le usa nella sua valutazione;
- in più, un controllo fisso per parole chiave può solo frenare: news molto negative o un evento di rischio (hack di un exchange, divieti, insolvenze) bloccano gli acquisti; news negative o euforia estrema (Fear & Greed ≥ 80) dimezzano la taglia; news molto negative con una posizione in perdita oltre il 2% fanno vendere subito, in autonomia. Fra il giudizio di Claude e quello per parole chiave vale sempre il più prudente.

## Cosa serve da te

1. **Bot Telegram** (necessario per le conferme):
   - su Telegram scrivi a `@BotFather` → `/newbot` → scegli un nome → ti dà il **token**;
   - scrivi a `@userinfobot` → ti dà il tuo **chat id** numerico;
   - scrivi un messaggio qualsiasi al tuo nuovo bot (finché non gli scrivi tu, non può scriverti).
2. Nel repository: *Settings → Secrets and variables → Actions → New repository secret*:
   - `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID`;
   - nessuna chiave Anthropic: l'analista usa l'abbonamento tramite l'attività pianificata.
3. Facoltativo: GitHub Pages su `/docs` per la dashboard.

Senza Telegram il sistema gira lo stesso, ma nel portafoglio con conferma ogni proposta finisce come "nessuna risposta" (acquisto al 10%).

Comandi Telegram (letti al giro orario successivo): `/stato`, `/pausa` (sospende i nuovi acquisti), `/riprendi`.

## Attenzione

- Il repository è **pubblico**: chiunque può vedere lo stato della simulazione (non contiene dati personali né chiavi, che stanno nei secret).
- Un mese è poco: ci si aspettano poche operazioni. Il risultato dice se il sistema si comporta come previsto (rispetta stop, costi, conferme), non se farà guadagnare in futuro.
- Questa è una simulazione e non è consulenza finanziaria.

## Sviluppo

```bash
npm ci
npm test          # test su dati costruiti a mano, nessuna rete
npm run ciclo     # un giro reale (serve rete verso Kraken)
```

Tutti i parametri sono in `src/config.js` e si possono cambiare con variabili d'ambiente.
