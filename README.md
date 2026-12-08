# MostTrade · simulazione BTC/EUR

Un mese di simulazione su prezzi reali di Kraken, con 100 € fittizi in due portafogli paralleli:

| Portafoglio | Acquisti | Vendite |
|---|---|---|
| **Con conferma** | Ti arriva una proposta su Telegram con tre pulsanti (compra l'importo pieno, compra solo il 10%, no). Se non rispondi entro **5 minuti**, compra in autonomia **al massimo il 10% del capitale**. | Stop loss, take profit, uscita a tempo e uscita d'emergenza per news sono **autonome**: servono a evitare perdite o a incassare secondo regole già decise. |
| **Autonomo** | Compra da solo appena c'è un segnale. | Come sopra. |

Accanto c'è un **buy & hold** di confronto: 100 € comprati il primo giorno e mai toccati. Se a fine mese il sistema non batte il buy & hold, la strategia non sta aggiungendo valore.

Il codice segue la guida TradingLab v2.0 (stato in un file JSON, decisioni solo a candela chiusa, dati pubblici Kraken, l'AI non decide i trade), adattata per girare senza un PC acceso.

## Come gira

- **GitHub Actions ogni ora** (7 minuti dopo l'ora, quando la candela oraria è chiusa): `.github/workflows/ciclo.yml` esegue un giro e salva lo stato in `docs/state.json` con un commit. Puoi lanciarlo anche a mano da *Actions → Ciclo orario MostTrade → Run workflow*.
- Quando c'è una proposta, il giro resta acceso fino a 5 minuti ad aspettare la tua risposta su Telegram (lettura con `getUpdates`, niente server né webhook).
- **Dashboard**: `docs/index.html` legge `docs/state.json`. Con GitHub Pages attivo (Settings → Pages → Branch `main`, cartella `/docs`) la vedi su `https://moste70.github.io/mosttrade/`.
- GitHub può ritardare i lanci programmati anche di 10–20 minuti nelle ore di punta. Con candele orarie e stop gestiti sulle candele (vedi sotto) non cambia nulla di sostanziale.

## Regole (vincoli rigidi)

| Regola | Valore | Perché |
|---|---|---|
| Ingresso | EMA9 incrocia al rialzo EMA21 sull'ultima candela oraria chiusa, RSI(14) sotto 35 almeno una volta nelle ultime 12 ore, volume ≥ 1,25× la media delle 6 ore precedenti | Rimbalzo da ipervenduto confermato. La guida usa RSI < 32 nello stesso istante dell'incrocio: quasi mai vero insieme, in un mese rischieremmo zero operazioni. |
| Stop loss | −4% dal prezzo d'ingresso | Perdita massima per operazione. |
| Take profit | +8% | Rapporto guadagno/rischio 2:1. |
| Uscita a tempo | dopo 48 ore | Non restare bloccati in un trade che non va da nessuna parte. |
| Taglia | rischio 1% del capitale per operazione → circa il 20% del capitale investito, mai oltre il 25% | Una perdita piena costa circa 1 € su 100 €. |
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

Come pesano le news: **possono solo rendere il sistema più prudente**, mai spingerlo a comprare.

- news molto negative o un evento di rischio (hack di un exchange, divieti, insolvenze) → l'acquisto si blocca;
- news negative → taglia dimezzata; euforia estrema (Fear & Greed ≥ 80) → taglia dimezzata;
- news molto negative con una posizione già in perdita oltre il 2% → vendita anticipata, in autonomia.

Il giudizio si fa per parole chiave. Se aggiungi una chiave Anthropic (`ANTHROPIC_API_KEY`), Claude legge anche i titoli quando c'è un segnale o una posizione aperta con news negative, dà un giudizio di rischio (si tiene sempre il più prudente dei due) e scrive un breve commento in italiano nei messaggi Telegram. Modello predefinito: `claude-opus-5-5`, cambiabile con la variabile `ANTHROPIC_MODEL`.

## Cosa serve da te

1. **Bot Telegram** (necessario per le conferme):
   - su Telegram scrivi a `@BotFather` → `/newbot` → scegli un nome → ti dà il **token**;
   - scrivi a `@userinfobot` → ti dà il tuo **chat id** numerico;
   - scrivi un messaggio qualsiasi al tuo nuovo bot (finché non gli scrivi tu, non può scriverti).
2. Nel repository: *Settings → Secrets and variables → Actions → New repository secret*:
   - `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID`;
   - facoltativo `ANTHROPIC_API_KEY` (con un limite di spesa mensile impostato sul pannello Anthropic).
3. Facoltativo: GitHub Pages su `/docs` per la dashboard.

Senza Telegram il sistema gira lo stesso, ma nel portafoglio con conferma ogni proposta finisce come "nessuna risposta" (acquisto al 10%).

Comandi Telegram (letti al giro orario successivo): `/stato`, `/pausa` (sospende i nuovi acquisti), `/riprendi`.

## Attenzione

- Il repository è **pubblico**: chiunque può vedere lo stato della simulazione (non contiene dati personali né chiavi, che stanno nei secret).
- Un mese è poco: con queste regole ci si aspettano poche operazioni. Il risultato dice se il sistema si comporta come previsto (rispetta stop, costi, conferme), non se farà guadagnare in futuro.
- Questa è una simulazione e non è consulenza finanziaria.

## Sviluppo

```bash
npm ci
npm test          # test su dati costruiti a mano, nessuna rete
npm run ciclo     # un giro reale (serve rete verso Kraken)
```

Tutti i parametri sono in `src/config.js` e si possono cambiare con variabili d'ambiente.
