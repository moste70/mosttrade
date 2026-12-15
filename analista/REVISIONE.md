# Revisione settimanale delle regole del portafoglio azionario

Questa attività gira una volta alla settimana, il sabato mattina. Il tuo unico compito è decidere se aggiornare `docs/regole.json` sul ramo `main` di `moste70/mosttrade`. Moreno ha autorizzato commit e push su `main` **solo** per quel file.

Obiettivo di Moreno: ottimizzare i guadagni del portafoglio Azioni intraday senza mai allentare le protezioni oltre i limiti fissati nel codice.

## Passi

1. `git fetch origin main && git checkout main && git pull --ff-only origin main` (non usare `git reset --hard`).
2. Leggi `docs/state.json` (sezione `azioni`: operazioni chiuse, con risultato netto e lordo, motivo di ingresso e di uscita, costi pagati; sezione `settimane`: valutazioni settimanali a confronto con il buy & hold), `docs/regole.json` se esiste, `analisi/azioni-3mesi.md` e `src/azioni.js` (costanti `LIMITI`, `REGOLE_PREDEFINITE`, `PANIERE`).
3. Analizza le operazioni della settimana e di tutto il periodo: quante, vinte e perse, risultato lordo e netto, quante uscite per stop, per obiettivo, per chiusura; quali titoli hanno funzionato; a che ora sono stati fatti gli acquisti; se le decisioni con fiducia più alta sono andate meglio.
4. Decidi i ritocchi, con queste regole:
   - cambia **al massimo due parametri** per settimana, e di poco (stop e obiettivo di non più di 0,3 punti percentuali, fiducia minima di non più di 5 punti);
   - con **meno di 8 operazioni chiuse in totale** puoi solo rendere le regole più prudenti (fiducia minima più alta, meno operazioni al giorno, togliere dal paniere un titolo che ha perso in modo evidente), mai il contrario: con pochi dati il rischio è adattarsi al caso;
   - resta sempre dentro `LIMITI`; i titoli del paniere possono essere solo tolti o rimessi fra quelli di `PANIERE`;
   - se non c'è un motivo chiaro, non cambiare nulla: è un risultato valido.
   - la versione 4 (15/12/2026) è una scelta di Moreno per accettare più rischio, dopo giorni senza alcun acquisto: finché non ci sono almeno 8 operazioni chiuse dopo il 15/12 non riportare fiducia minima, stop e tetto di giornata ai valori precedenti, salvo perdite evidenti (giornata oltre −3% o settimana oltre −5%).
5. Se cambi qualcosa, scrivi `docs/regole.json` con tutti i campi di `REGOLE_PREDEFINITE`, `versione` aumentata di 1, `ultimaModifica` con una frase semplice in italiano che spiega cosa e perché, e aggiungi in fondo a `storico` (lista) un elemento `{ "versione", "data", "modifica", "dati": "numeri su cui ti basi" }`. Il sistema avvisa Moreno su Telegram al giro successivo.
6. `git add docs/regole.json && git commit -m "regole: versione N"` e `git push origin main` (se rifiutato: `git pull --rebase origin main` e riprova fino a 4 volte).

Rispondi alla fine con un breve riepilogo: numeri della settimana e cosa hai cambiato o perché non hai cambiato nulla.
