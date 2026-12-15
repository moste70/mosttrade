# MostTrade · simulazione

Simulazione con soldi finti ma regole e costi da soldi veri. Due portafogli più un riferimento:

| Portafoglio | Cosa fa |
|---|---|
| **Azioni intraday** (10.000 €, prima 500 €) | Claude sceglie se e quale titolo comprare fra un piccolo paniere (Milano, Parigi, Madrid, New York). Compra e vende nella stessa giornata, fino a 3 operazioni al giorno con tetto di perdita giornaliera del 3%, azioni intere, stop e obiettivo; tutto viene venduto all'asta di chiusura della borsa del titolo. Notifica Telegram a ogni acquisto e vendita. |
| **Misto 70/30** (3.000 €, 100 € fino all'11/12/2026) | Dall'11/12/2026: 35% ETF titoli di Stato area euro (XGLE), 35% ETF azioni mondiali a bassa volatilità (MSCI World Min Volatility, MVOL) e 30% BTC, nessun trading. Backtest 2023–2026: +7,2%/anno contro +5,3% della vecchia versione 70/30, calo massimo −19% contro −21%. Controllo ogni 30 giorni, ribilanciamento solo se il BTC esce dalla fascia 20–40%. |
| Buy & hold BTC | Riferimento: 100 € di BTC comprati il primo giorno e tenuti. |

I portafogli BTC "Con conferma" e "Autonomo" sono stati chiusi l'8 dicembre 2026 su richiesta di Moreno: i loro risultati sono archiviati in `docs/state.json` (`archivio`). Il codice resta e si riattiva con la variabile `TRADING_BTC=1`.

Il sistema ha tre parti:

1. **Raccolta** (`src/kraken.js`, `src/news.js`, `src/azioni.js`, `src/obbligazioni.js`): prezzi BTC da Kraken, barre a 5 minuti delle azioni e prezzo dell'ETF da Yahoo Finance, news crypto e Fear & Greed.
2. **Analisi**: un'**attività pianificata di Claude** (abbonamento di Moreno, nessuna chiave API) gira ogni ora, legge `docs/mercato.json`, segue [`analista/ISTRUZIONI.md`](analista/ISTRUZIONI.md) e scrive `docs/decisione.json`.
3. **Esecuzione** (`src/motore.js`): esegue le decisioni **solo entro le regole**, che restano vincoli rigidi.

Ogni sabato mattina il sistema fa anche la **valutazione settimanale**: rendimento della settimana e dall'inizio di Azioni intraday e Misto 70/30 a confronto con il buy & hold BTC, su Telegram e nella dashboard.

Una seconda attività pianificata, il sabato mattina, rilegge le operazioni e può ritoccare le regole del portafoglio azioni ([`analista/REVISIONE.md`](analista/REVISIONE.md)): al massimo due parametri a settimana, di poco, sempre dentro i limiti fissati nel codice (`LIMITI` in `src/azioni.js`), e con meno di 8 operazioni solo in senso più prudente. Ogni modifica finisce in `docs/regole.json` con il suo perché, in dashboard e su Telegram.

## Azioni intraday: paniere, regole, costi

Il paniere viene dall'analisi di 84 titoli negli ultimi 3 mesi ([`analisi/azioni-3mesi.md`](analisi/azioni-3mesi.md), rifatta con `node strumenti/scegli-azioni.mjs` o dal workflow *Analisi azioni*): titoli molto scambiati, escursione giornaliera del 2-3%, volatilità non estrema, prezzo che permette di comprare azioni intere. L'analisi è stata fatta con 100 € di capitale; con 10.000 € i costi minimi non pesano più e restano le commissioni percentuali e lo spread.

| Titolo | Borsa | Orario (ora italiana) |
|---|---|---|
| Eni, Saipem, Leonardo | Milano | 9:00–17:30 |
| Renault | Parigi | 9:00–17:30 |
| BBVA | Madrid | 9:00–17:30 |
| Ford | New York | 15:30–22:00 |

Regole iniziali (`docs/regole.json`): stop −1,5%, obiettivo +2,5%, fiducia minima di Claude 70, un'operazione al giorno, niente acquisti nell'ultima ora di seduta, pausa dopo −15% dal massimo.

Dall'11/12/2026 (versione 3, richiesta di Moreno): fino a 3 operazioni al giorno, stop −1,8%, obiettivo +3%. Tetto di giornata: un acquisto passa solo se, anche finendo allo stop più i costi (0,6% prudente), la giornata resta entro −3% del capitale di inizio giornata; in pratica dopo uno stop non si compra più fino a domani. Un titolo chiuso in perdita non si ricompra lo stesso giorno. La giornata peggiore resta intorno a −3% (prima circa −2%), salvo salti di prezzo oltre lo stop.

**Freni di prudenza** (`src/prudenza.js`, approvati da Moreno l'11/12/2026, dall'analisi delle ricorrenze 2021-2026): possono solo bloccare o ridurre, mai spingere a comprare.
1. Giorno dopo la decisione Fed: niente acquisti in Europa e a Tokyo.
2. Trimestrale del titolo: niente ingresso quel giorno (evento di Yahoo, oppure salto d'apertura oltre il 4% o volumi oltre 3 volte il normale).
3. VIX sopra 30: metà capitale; fra 20 e 30 serve la fiducia minima + 5 punti (dal 15/12/2026; prima 80).
4. Niente aperture nella mezz'ora prima di inflazione e dato lavoro USA (14:30 italiane), BCE (14:15) e Fed (20:00).
5. Stacco del dividendo: si salta il titolo quel giorno.

I calendari Fed, BLS e BCE sono scritti nel codice fino a fine 2027 e vanno aggiornati prima di allora.

Costi reali per borsa (tabella `COSTI` in `src/azioni.js`, tariffe verificate a dicembre 2026):

| Borsa | Broker di riferimento | Commissione a ordine | Altro |
|---|---|---|---|
| Milano | Directa, profilo variabile (sostituto d'imposta) | 0,19%, minimo 1,50 €, massimo 18 € | Tobin tax 0,2% solo se la posizione resta aperta oltre la giornata |
| Parigi | Interactive Brokers, tariffa fissa | 0,05%, minimo 3 € | tassa francese 0,4% solo oltre la giornata |
| Madrid | Interactive Brokers, tariffa fissa | 0,05%, minimo 3 € | tassa spagnola 0,2% solo oltre la giornata |
| New York | Interactive Brokers, tariffa fissa | 0,005 $ ad azione, minimo 1 $ | cambio EUR/USD 0,002% con minimo 2 $ a ogni conversione; tassa FINRA alla vendita |

In più, per lato, 0,05% di metà spread e 0,05% di slippage (i prezzi europei gratuiti arrivano in ritardo). Le tasse sulle transazioni di Italia, Francia e Spagna si pagano sul saldo netto acquistato a fine giornata: comprando e rivendendo nella stessa seduta non si pagano. Le tasse sui guadagni (26%) non sono simulate.

Costo di una compravendita completa su circa 10.000 € (spread e slippage compresi): Milano circa 56 € (0,56%, la commissione Directa tocca il massimo di 18 € a ordine), Parigi e Madrid circa 30 € (0,3%), Ford circa 32 € (0,32%). Con 500 € erano 0,8% a Milano, 1,4% a Parigi e Madrid, 1,3% su Ford.

**Cambio di capitale (11/12/2026).** La simulazione intraday è partita il 9/12 con 500 € ed è stata rifondata con 10.000 € perché i costi minimi a ordine pesavano troppo. Le regole di rischio non cambiano (stop, obiettivo, una operazione al giorno, tutto chiuso a fine giornata): cresce solo la taglia, perché cresce il capitale. Il risultato della fase a 500 € resta in `archivio.azioni` dello stato ed è mostrato in dashboard. Il cambio avviene da solo al primo giro con la posizione chiusa (`ricapitalizzaAzioni` in `src/azioni.js`).

**Da sapere, con onestà.** Su 10.000 € una compravendita costa fra lo 0,3% (Parigi, Madrid, New York) e lo 0,56% (Milano): molto meno dello 0,8-1,4% che costava con 500 €, ma pur sempre una parte importante dell'escursione media giornaliera di questi titoli (2-3%). Nell'analisi dei 3 mesi una regola semplice di momento è stata in pareggio prima dei costi e in perdita dopo, per tutti gli 84 titoli. L'intraday è la forma di investimento più rischiosa e costosa per un profilo prudente: questa simulazione serve a misurare se Claude riesce a scegliere così bene da battere i costi. I prezzi gratuiti delle borse europee arrivano con circa 15 minuti di ritardo, quindi i prezzi simulati sono approssimati.

## Come gira ogni ora

| Minuto | Chi | Cosa |
|---|---|---|
| :07 | GitHub Actions (`raccolta`) | Legge prezzi e news, controlla stop, obiettivi e chiusure, scrive `docs/mercato.json` |
| :20 | Attività pianificata di Claude | Legge `docs/mercato.json`, scrive e pubblica `docs/decisione.json` |
| subito dopo | GitHub Actions (`esecuzione`) | Parte da solo quando arriva la decisione e la esegue entro le regole |
| :50 | GitHub Actions (`riserva`) | Se per quest'ora Claude non ha deciso, decide la regola tecnica |

- Lo stato si salva in `docs/state.json` con un commit. Ogni modo si può lanciare a mano da *Actions → Ciclo MostTrade → Run workflow*.
- Quando c'è una proposta, il giro resta acceso fino a 5 minuti ad aspettare la tua risposta su Telegram (lettura con `getUpdates`, niente server né webhook).
- **Dashboard**: `docs/index.html` legge `docs/state.json`. Con GitHub Pages attivo (Settings → Pages → Branch `main`, cartella `/docs`) la vedi su `https://moste70.github.io/mosttrade/`.
- GitHub può ritardare i lanci programmati anche di 10–20 minuti nelle ore di punta: se la raccolta arriva tardi, quell'ora decide la riserva.
- L'attività pianificata consuma l'uso del tuo abbonamento Claude (24 brevi analisi al giorno).

## Regole dei portafogli BTC con trading (archiviati)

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
