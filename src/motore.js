import { valutaIngresso } from './strategia.js';
import { filtroNews } from './news.js';
import { valutazioneTecnica, datiPerAnalista } from './analista.js';
import { nuovoMisto, valoreMisto, ribilancia, ribilanciamentoDovuto, ricapitalizzaMisto, capitaleMisto, composizioneCambiata } from './misto.js';
import { freniVix, freniCalendario, freniTitolo } from './prudenza.js';
import { PANIERE, COSTI, simboloValuta, cambiDaDati, regoleValide, nuovoPortafoglioAzioni, riassuntoAzioni, compraAzioni, controllaUsciteAzioni, valoreAzioni, bloccoIngressoAzioni, ricapitalizzaAzioni } from './azioni.js';
import { nuovoPortafoglio, equity, dimensionePosizione, compra, vendi, controllaUscite, valoreLiquidazione, arrot } from './portafoglio.js';

// Operazione di acquisto del buy & hold: tutto il capitale in BTC al primo giro, poi nessun'altra mossa.
export function acquistoBuyHold(capitale, ask, btc, cfg, quando) {
  const prezzoEseguito = ask * (1 + cfg.slippage);
  return {
    t: quando,
    tipo: 'acquisto',
    importo: arrot(capitale),
    prezzoMercato: ask,
    prezzoEseguito: arrot(prezzoEseguito),
    btc,
    commissione: arrot(capitale * cfg.commissione),
    nota: 'acquisto iniziale di tutto il capitale, poi tenuto fino alla fine',
  };
}

// Stati creati prima che il buy & hold registrasse le operazioni: ricostruisce l'acquisto iniziale.
export function completaBuyHold(stato, cfg) {
  const bh = stato.buyHold;
  if (!bh || Array.isArray(bh.operazioni)) return;
  bh.operazioni = [acquistoBuyHold(stato.capitaleIniziale, bh.prezzoIngresso, bh.btc, { ...cfg, ...stato.parametri }, stato.avviatoIl)];
}

export function statoIniziale(cfg, prezzo, adesso) {
  const benchBtc = (cfg.capitaleIniziale * (1 - cfg.commissione)) / (prezzo.ask * (1 + cfg.slippage));
  return {
    versione: 1,
    avviatoIl: new Date(adesso).toISOString(),
    fineIl: new Date(adesso + cfg.durataGiorni * 86400e3).toISOString(),
    capitaleIniziale: cfg.capitaleIniziale,
    parametri: {
      takeProfit: cfg.takeProfit, stopLoss: cfg.stopLoss, maxCandele: cfg.maxCandele,
      rischioPerTrade: cfg.rischioPerTrade, maxEsposizione: cfg.maxEsposizione,
      limitePerditaGiornaliera: cfg.limitePerditaGiornaliera, limiteDrawdown: cfg.limiteDrawdown,
      commissione: cfg.commissione, slippage: cfg.slippage, sogliaAutonomia: cfg.sogliaAutonomia,
    },
    portafogli: {
      conferma: nuovoPortafoglio('Con conferma', 'conferma', cfg.capitaleIniziale),
      autonomo: nuovoPortafoglio('Autonomo', 'autonomo', cfg.capitaleIniziale),
    },
    buyHold: {
      btc: benchBtc,
      prezzoIngresso: prezzo.ask,
      operazioni: [acquistoBuyHold(cfg.capitaleIniziale, prezzo.ask, benchBtc, cfg, new Date(adesso).toISOString())],
    },
    ultimaCandela: null,
    ultimoSegnale: null,
    ultimeNews: null,
    proposte: [],
    storico: [],
    diario: [],
    telegramOffset: 0,
    ultimoRiepilogo: null,
    reportFinaleInviato: false,
    aggiornatoIl: null,
  };
}

export function dataLocale(ms, tz) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
}
export function oraLocale(ms, tz) {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(ms));
}
const eur = (x) => `${x.toFixed(2).replace('.', ',')} €`;
const pct = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2).replace('.', ',')}%`;

function annota(stato, adesso, testo) {
  stato.diario.push({ t: new Date(adesso).toISOString(), testo });
  if (stato.diario.length > 500) stato.diario.splice(0, stato.diario.length - 500);
}

// Un giro completo. Tutte le dipendenze esterne arrivano da `d`, così i test possono simularle.
export async function eseguiCiclo(d) {
  const { cfg, adesso } = d;
  const tg = d.telegram;
  const candele = await d.candele();
  let prezzo = await d.prezzo();
  const stato = d.stato ?? statoIniziale(cfg, prezzo, adesso);
  if (!cfg.tradingBtc && Object.keys(stato.portafogli).length) await dismettiPortafogliBtc(d, stato, prezzo);
  const P = stato.portafogli;
  const ultima = candele[candele.length - 1];
  completaBuyHold(stato, cfg);

  if (!d.stato) {
    annota(stato, adesso, `Avvio: due portafogli da ${eur(cfg.capitaleIniziale)}, buy & hold di confronto a ${eur(prezzo.ask)}/BTC.`);
    await tg.invia(cfg, `🚀 <b>MostTrade avviato</b>\nDue portafogli da ${eur(cfg.capitaleIniziale)} ciascuno, per ${cfg.durataGiorni} giorni.\nStop ${pct(-cfg.stopLoss)}, take profit ${pct(cfg.takeProfit)}, una posizione per volta, niente leva.\nComandi: /stato, /pausa, /riprendi`);
  }

  // 1. comandi arrivati da Telegram dall'ultimo giro
  await gestisciComandi(d, stato, prezzo);

  // 1b. azioni intraday: regole in vigore, dati, uscite (stop, obiettivo, chiusura di fine giornata)
  const regoleNuove = regoleValide(d.regole ? d.regole() : stato.regole);
  if (stato.regole && regoleNuove.versione !== stato.regole.versione) {
    annota(stato, adesso, `Regole azioni aggiornate alla versione ${regoleNuove.versione}: ${regoleNuove.ultimaModifica || ''}`);
    await tg.invia(cfg, `🛠 <b>Regole azioni aggiornate</b> (versione ${regoleNuove.versione})\n${regoleNuove.ultimaModifica || ''}\nStop ${pct(-regoleNuove.stopPct)}, obiettivo ${pct(regoleNuove.obiettivoPct)}, fiducia minima ${regoleNuove.fiduciaMinima}, massimo ${regoleNuove.operazioniMaxGiorno} operazioni al giorno, perdita massima di giornata ${pct(-regoleNuove.perditaMaxGiornoPct)}.`);
  }
  stato.regole = regoleNuove;
  if (!stato.azioni) stato.azioni = nuovoPortafoglioAzioni(cfg);
  const chiuso = ricapitalizzaAzioni(stato, cfg, new Date(adesso).toISOString());
  if (chiuso) {
    const ris = chiuso.valoreFinale - chiuso.capitaleIniziale;
    annota(stato, adesso, `${chiuso.nome}: simulazione su ${eur(chiuso.capitaleIniziale)} chiusa a ${eur(chiuso.valoreFinale)} (${chiuso.operazioni.length} operazioni, risultato ${eur(ris)}). Riparte con ${eur(cfg.azioniCapitale)}, regole di rischio invariate.`);
    await tg.invia(cfg, `🔄 <b>${chiuso.nome}: nuovo capitale</b>\nSimulazione su ${eur(chiuso.capitaleIniziale)} chiusa a ${eur(chiuso.valoreFinale)} (${chiuso.operazioni.length} operazioni, costi ${eur(chiuso.commissioniTotali)}).\nRiparte con ${eur(cfg.azioniCapitale)}: stesse regole di rischio, cresce solo la taglia degli ordini.`);
  }
  const A = stato.azioni;
  let datiAzioni = null;
  if (d.azioni) {
    const simboli = [...new Set([...stato.regole.paniere, ...(A.posizione ? [A.posizione.simbolo] : [])])];
    datiAzioni = await d.azioni(simboli).catch((e) => { console.log(`[azioni] ${e.message}`); return null; });
    if (datiAzioni) {
      A.cambi = cambiDaDati(datiAzioni, A.cambi ?? A.eurusd);
      if (A.cambi.USD) A.eurusd = A.cambi.USD;
    }
  }
  if (!A.avviatoIl && datiAzioni) {
    A.avviatoIl = new Date(adesso).toISOString();
    annota(stato, adesso, `${A.nome}: avvio con ${eur(A.cassa)}.`);
    await tg.invia(cfg, `📈 <b>${A.nome} avviato</b> con ${eur(A.cassa)}\nPaniere: ${PANIERE.filter((t) => stato.regole.paniere.includes(t.simbolo)).map((t) => `${t.nome} (${t.borsa})`).join(', ')}\nCompra e vende in giornata, stop ${pct(-stato.regole.stopPct)}, obiettivo ${pct(stato.regole.obiettivoPct)}, tutto venduto all'asta di chiusura.`);
  }
  if (A.posizione && datiAzioni) {
    const op = controllaUsciteAzioni(A, datiAzioni, A.cambi ?? A.eurusd, cfg, adesso);
    if (op) await notificaVenditaAzioni(d, stato, op);
  }

  // 2. uscite: stop e take profit come ordini sull'exchange (sono vendite autonome in entrambe le modalità)
  for (const p of Object.values(P)) {
    const op = controllaUscite(p, candele, cfg);
    if (op) await notificaVendita(d, stato, p, op);
    if (p.posizione && prezzo.bid <= p.posizione.stop) {
      const op2 = vendi(p, prezzo.bid, cfg, 'stop loss (prezzo attuale sotto lo stop)', new Date(adesso).toISOString());
      await notificaVendita(d, stato, p, op2);
    }
  }

  // 3. limiti di rischio giornalieri e drawdown
  const oggi = dataLocale(adesso, cfg.timezone);
  for (const p of Object.values(P)) {
    const eq = equity(p, prezzo.bid, cfg);
    if (!p.giorno || p.giorno.data !== oggi) p.giorno = { data: oggi, equityInizio: eq, bloccato: false };
    if (!p.giorno.bloccato && eq <= p.giorno.equityInizio * (1 - cfg.limitePerditaGiornaliera)) {
      p.giorno.bloccato = true;
      annota(stato, adesso, `${p.nome}: limite di perdita giornaliera raggiunto, niente nuovi acquisti fino a domani.`);
      await tg.invia(cfg, `⛔ <b>${p.nome}</b>: perdita giornaliera oltre ${pct(-cfg.limitePerditaGiornaliera)}. Niente nuovi acquisti fino a domani.`);
    }
    p.picco = Math.max(p.picco, eq);
    if (!p.pausaSicurezza && eq <= p.picco * (1 - cfg.limiteDrawdown)) {
      p.pausaSicurezza = true;
      annota(stato, adesso, `${p.nome}: drawdown oltre il limite, pausa di sicurezza.`);
      await tg.invia(cfg, `🛑 <b>${p.nome}</b>: il capitale è sceso di oltre ${pct(-cfg.limiteDrawdown)} dal massimo. Pausa di sicurezza: nessun nuovo acquisto finché non scrivi /riprendi.`);
    }
  }

  // 4. Modi del giro:
  //  - raccolta (ogni ora, :07): prepara i dati per l'analista, nessuna decisione
  //  - esecuzione (appena Claude scrive la decisione): esegue la decisione della candela, se c'è
  //  - riserva (ogni ora, :50): se Claude non ha deciso, decide la regola tecnica
  //  - completo (test e uso manuale): tutto insieme
  const modo = d.modo ?? 'completo';
  const nuovaCandela = ultima && stato.ultimaCandela !== ultima.time;
  // La raccolta gira anche negli altri modi quando può salvare i dati: se il cron di GitHub
  // salta un giro, i dati per l'analista restano comunque freschi.
  if (modo === 'raccolta' || d.salvaMercato || (modo === 'completo' && nuovaCandela)) {
    const tecnico = valutaIngresso(candele, cfg);
    stato.ultimoSegnale = { candela: ultima.time, ...tecnico, valutatoIl: new Date(adesso).toISOString() };
    try {
      const news = await d.news();
      stato.ultimeNews = { ...news, candela: ultima.time, letteIl: new Date(adesso).toISOString() };
    } catch (e) {
      console.log(`[news] ${e.message}`);
    }
    if (d.salvaMercato) {
      const giornaliere = d.candeleGiorno ? await d.candeleGiorno().catch(() => null) : null;
      const dati = datiPerAnalista({ candele, giornaliere, news: stato.ultimeNews, segnaleTecnico: tecnico, portafogli: riassuntoPortafogli(stato, prezzo, cfg), cfg, adesso });
      const titoli = riassuntoAzioni(datiAzioni, stato.regole, adesso, A.posizione ? null : A.cassa, A.cambi ?? A.eurusd, cfg);
      dati.azioni = {
        borse_aperte_ora: [...new Set(titoli.filter((x) => x.aperta).map((x) => x.borsa))],
        regole: { stop_pct: stato.regole.stopPct * 100, obiettivo_pct: stato.regole.obiettivoPct * 100, fiducia_minima: stato.regole.fiduciaMinima, operazioni_max_giorno: stato.regole.operazioniMaxGiorno, perdita_max_giorno_pct: stato.regole.perditaMaxGiornoPct * 100, minuti_stop_ingressi: stato.regole.minutiStopIngressi },
        portafoglio: { capitale_eur: arrot(valoreAzioni(A, datiAzioni, A.cambi ?? A.eurusd, cfg)), posizione: A.posizione, ultime_operazioni: A.operazioni.slice(-5), in_pausa: Boolean(A.pausa) },
        titoli: titoli.map((x) => {
          const tt = PANIERE.find((p) => p.simbolo === x.simbolo);
          const freno = tt ? freniCalendario(tt, adesso) || freniTitolo(tt, datiAzioni?.[tt.simbolo], adesso) : null;
          return freno ? { ...x, bloccato_oggi: freno } : x;
        }),
        prudenza: { vix: datiAzioni?.VIX ?? null, nota_vix: freniVix(datiAzioni?.VIX, stato.regole).nota },
      };
      d.salvaMercato(dati);
    }
  }
  if (nuovaCandela && modo !== 'raccolta') {
    if (!stato.ultimoSegnale || stato.ultimoSegnale.candela !== ultima.time) {
      stato.ultimoSegnale = { candela: ultima.time, ...valutaIngresso(candele, cfg), valutatoIl: new Date(adesso).toISOString() };
    }
    const tecnico = stato.ultimoSegnale;
    let news = stato.ultimeNews && stato.ultimeNews.candela === ultima.time ? stato.ultimeNews : null;
    if (!news) {
      try {
        news = await d.news();
        stato.ultimeNews = { ...news, candela: ultima.time, letteIl: new Date(adesso).toISOString() };
      } catch (e) {
        console.log(`[news] ${e.message}`);
      }
    }

    // PARTE 2: decisione di Claude per questa candela (o regola tecnica di riserva)
    let val = d.analista ? await d.analista(ultima.time) : null;
    if (!val && modo === 'esecuzione') {
      console.log('[ciclo] nessuna decisione di Claude per questa candela: aspetto il giro di riserva');
    } else {
    if (!val) val = valutazioneTecnica(tecnico);
    stato.ultimaCandela = ultima.time;
    stato.ultimaValutazione = { ...val, candela: ultima.time, valutataIl: new Date(adesso).toISOString() };
    if (news) {
      news = { ...news, sentiment: Math.min(news.sentiment, val.sentimentNews), rischioEvento: news.rischioEvento || val.rischioEvento };
      stato.ultimeNews = { ...news, candela: ultima.time, letteIl: stato.ultimeNews?.letteIl };
    }
    annota(stato, adesso, `Valutazione (${val.fonte}): senza posizione → ${val.senzaPosizione.azione} (fiducia ${val.senzaPosizione.fiducia}); in posizione → ${val.inPosizione.azione} (fiducia ${val.inPosizione.fiducia}).`);

    // PARTE 3: esecuzione entro le regole di rischio
    // 3a. uscita d'emergenza per evitare una perdita importante (regola rigida, autonoma ovunque)
    if (news && (news.sentiment <= -2 || news.rischioEvento)) {
      for (const p of Object.values(P)) {
        if (!p.posizione) continue;
        const ris = valoreLiquidazione(p.posizione.btc, prezzo.bid, cfg) / p.posizione.costo - 1;
        if (ris <= -cfg.newsUscitaEmergenza) {
          const op = vendi(p, prezzo.bid, cfg, 'uscita anticipata: news molto negative e posizione in perdita', new Date(adesso).toISOString());
          await notificaVendita(d, stato, p, op, val);
        }
      }
    }
    // 3b. vendite decise dall'analista
    if (val.inPosizione.azione === 'vendi' && val.inPosizione.fiducia >= cfg.fiduciaMinima) {
      for (const p of [P.autonomo, P.conferma].filter(Boolean)) if (p.posizione) await gestisciVendita(d, stato, p, val, news);
    }
    // 3c. acquisti decisi dall'analista
    if (val.senzaPosizione.azione === 'compra' && val.senzaPosizione.fiducia >= cfg.fiduciaMinima) {
      await gestisciIngresso(d, stato, val, news, prezzo);
    }
    // 3d. azioni intraday decise dall'analista
    if (val.azioni?.azione === 'compra') await ingressoAzioni(d, stato, val, datiAzioni, news);
    }
  }

  // 5. portafoglio misto: ETF titoli di Stato + ETF azioni MinVol + BTC, controllato ogni 30 giorni, ribilanciato solo oltre la soglia
  prezzo = await d.prezzo().catch(() => prezzo);
  if (!stato.misto) stato.misto = nuovoMisto(cfg);
  const chiusoMisto = ricapitalizzaMisto(stato, cfg, prezzo.bid, new Date(adesso).toISOString());
  if (chiusoMisto) {
    const ris = chiusoMisto.valoreFinale - chiusoMisto.capitaleIniziale;
    annota(stato, adesso, `${chiusoMisto.nome}: fase su ${eur(chiusoMisto.capitaleIniziale)} chiusa a ${eur(chiusoMisto.valoreFinale)} (risultato ${eur(ris)}, costi ${eur(chiusoMisto.commissioniTotali)}). Riparte con ${eur(stato.misto.capitaleIniziale)} alle quote obiettivo, regole invariate.`);
    await tg.invia(cfg, `🔄 <b>${chiusoMisto.nome}: nuovo capitale</b>\nFase su ${eur(chiusoMisto.capitaleIniziale)} chiusa a ${eur(chiusoMisto.valoreFinale)} (costi ${eur(chiusoMisto.commissioniTotali)}).\nRiparte con ${eur(stato.misto.capitaleIniziale)}: ${descriviQuote(cfg)}, controllo ogni 30 giorni, ribilancio solo se il BTC esce dalla fascia 20–40%. Con più capitale l'1 € fisso a ordine ETF diventa trascurabile.`);
  }
  const M = stato.misto;
  if (d.prezzoEtf) {
    try {
      const etf = await d.prezzoEtf();
      const quando = new Date(adesso).toISOString();
      M.etf.simbolo = etf.simbolo;
      M.etf.ultimoPrezzo = etf.prezzo;
      M.etf.aggiornatoIl = quando;
      let az = null;
      if ((cfg.mistoQuotaAzioni ?? 0) > 0 || M.etfAzioni?.quote > 0) {
        if (!d.prezzoEtfAzioni) throw new Error('prezzo ETF azionario non configurato');
        az = await d.prezzoEtfAzioni();
        M.etfAzioni ??= { simbolo: null, quote: 0, ultimoPrezzo: null, aggiornatoIl: null };
        M.etfAzioni.simbolo = az.simbolo;
        M.etfAzioni.ultimoPrezzo = az.prezzo;
        M.etfAzioni.aggiornatoIl = quando;
      }
      if (adesso < Date.parse(stato.fineIl) && ribilanciamentoDovuto(M, adesso, cfg)) {
        const primo = !M.avviatoIl;
        const cambio = !primo && composizioneCambiata(M, cfg);
        const ops = ribilancia(M, { prezzoEtf: etf.prezzo, prezzoEtfAzioni: az?.prezzo, askBtc: prezzo.ask, bidBtc: prezzo.bid }, cfg, quando);
        const tipo = primo ? 'avvio' : cambio ? 'nuova composizione' : ops.length ? 'ribilanciamento' : 'controllo mensile';
        annota(stato, adesso, `${M.nome}: ${tipo} (${ops.join(', ') || `BTC al ${M.ultimaQuotaBtc}%, nessun movimento`}).`);
        const titolo = primo ? 'portafoglio avviato' : cambio ? `nuova composizione: ${descriviQuote(cfg)}` : ops.length ? `ribilanciamento (BTC era al ${M.ultimaQuotaBtc}%)` : 'controllo mensile';
        await tg.invia(cfg, `⚖️ <b>${M.nome}</b>: ${titolo}\n${ops.join('\n') || `BTC al ${M.ultimaQuotaBtc}% (obiettivo 30%, si interviene sotto il 20% o sopra il 40%): nessun movimento, nessun costo`}\nETF ${etf.simbolo} a ${eur(etf.prezzo)}${az ? `, ETF ${az.simbolo} a ${eur(az.prezzo)}` : ''}, BTC a ${eur(prezzo.ask)}`);
      }
    } catch (e) {
      console.log(`[misto] ${e.message}`);
    }
  }

  // 6. istantanea, riepilogo, report finale
  const bh = valoreLiquidazione(stato.buyHold.btc, prezzo.bid, cfg);
  stato.storico.push({
    t: new Date(adesso).toISOString(),
    prezzo: arrot(prezzo.ultimo),
    ...(P.conferma ? { conferma: arrot(equity(P.conferma, prezzo.bid, cfg)) } : {}),
    ...(P.autonomo ? { autonomo: arrot(equity(P.autonomo, prezzo.bid, cfg)) } : {}),
    azioni: arrot(valoreAzioni(A, datiAzioni, A.cambi ?? A.eurusd, cfg)),
    buyHold: arrot(bh),
    misto: M.avviatoIl ? arrot(valoreMisto(M, prezzo.bid, cfg)) : capitaleMisto(stato),
  });
  if (stato.storico.length > 2000) stato.storico.splice(0, stato.storico.length - 2000);

  const valA = valoreAzioni(A, datiAzioni, A.cambi ?? A.eurusd, cfg);
  A.picco = Math.max(A.picco ?? A.capitaleIniziale ?? cfg.azioniCapitale, valA);
  if (!A.pausa && valA <= A.picco * (1 - cfg.limiteDrawdown)) {
    A.pausa = true;
    annota(stato, adesso, `${A.nome}: drawdown oltre il limite, pausa di sicurezza.`);
    await tg.invia(cfg, `🛑 <b>${A.nome}</b>: il capitale è sceso di oltre ${pct(-cfg.limiteDrawdown)} dal massimo. Nessun nuovo acquisto finché non scrivi /riprendi.`);
  }
    if (oraLocale(adesso, cfg.timezone) >= cfg.oraRiepilogo && stato.ultimoRiepilogo !== oggi) {
    stato.ultimoRiepilogo = oggi;
    await tg.invia(cfg, await testoRiepilogo(d, stato, prezzo, 'Riepilogo del giorno'));
  }
  await valutazioneSettimanale(d, stato, adesso);
  if (adesso >= Date.parse(stato.fineIl) && !stato.reportFinaleInviato) {
    stato.reportFinaleInviato = true;
    annota(stato, adesso, 'Fine del periodo di simulazione: niente nuovi acquisti, le posizioni aperte restano protette da stop e take profit.');
    await tg.invia(cfg, await testoRiepilogo(d, stato, prezzo, '🏁 Fine del mese di simulazione'));
  }
  stato.aggiornatoIl = new Date(adesso).toISOString();
  return stato;
}

// Valutazione settimanale: il sabato mattina confronta la settimana dei portafogli con il buy & hold BTC,
// la salva in stato.settimane (dashboard) e la manda su Telegram.
export async function valutazioneSettimanale(d, stato, adesso) {
  const { cfg } = d;
  const tz = cfg.timezone;
  const giornoSett = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short' }).format(adesso);
  const oggi = dataLocale(adesso, tz);
  if (giornoSett !== 'Sat' || oraLocale(adesso, tz) < (cfg.oraValutazioneSettimanale ?? 8)) return;
  stato.settimane ??= [];
  if (stato.settimane.at(-1)?.settimana === oggi) return;
  const ultimo = stato.storico.at(-1);
  if (!ultimo) return;
  const A = stato.azioni;
  const prec = stato.settimane.at(-1);
  const basi = { ...(prec?.valori ?? { azioni: A?.capitaleIniziale ?? cfg.azioniCapitale, misto: capitaleMisto(stato), buyHold: stato.capitaleIniziale }) };
  // capitale intraday cambiato dopo l'ultima valutazione: la settimana si misura dal nuovo capitale
  if (A?.ricapitalizzatoIl && prec && dataLocale(Date.parse(A.ricapitalizzatoIl), tz) >= prec.settimana) basi.azioni = A.capitaleIniziale;
  if (stato.misto?.ricapitalizzatoIl && prec && dataLocale(Date.parse(stato.misto.ricapitalizzatoIl), tz) >= prec.settimana) basi.misto = capitaleMisto(stato);
  const iniziali = { azioni: A?.capitaleIniziale ?? cfg.azioniCapitale, misto: capitaleMisto(stato), buyHold: stato.capitaleIniziale };
  const dal = prec?.settimana ?? dataLocale(Date.parse(stato.avviatoIl), tz);
  const valori = {}, settimanaPct = {}, totalePct = {};
  for (const k of ['azioni', 'misto', 'buyHold']) {
    if (ultimo[k] === undefined) continue;
    valori[k] = ultimo[k];
    settimanaPct[k] = arrot((ultimo[k] / basi[k] - 1) * 100);
    totalePct[k] = arrot((ultimo[k] / iniziali[k] - 1) * 100);
  }
  const daMs = prec ? Date.parse(prec.t) : 0;
  const opsSett = (A?.operazioni ?? []).filter((o) => Date.parse(o.chiusaIl) > daMs);
  const voce = {
    settimana: oggi, dal, t: new Date(adesso).toISOString(), valori, settimanaPct, totalePct,
    operazioniAzioni: opsSett.length,
    vinteAzioni: opsSett.filter((o) => o.risultato > 0).length,
    costiAzioni: arrot(opsSett.reduce((s, o) => s + (o.spese ?? 0) + (o.tassaTransazioni ?? 0), 0)),
  };
  stato.settimane.push(voce);
  const nomi = { azioni: 'Azioni intraday', misto: 'Misto 70/30', buyHold: 'Buy & hold BTC' };
  const p2 = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(2).replace('.', ',')}%`;
  const righe = Object.keys(valori).map((k) => `<b>${nomi[k]}</b>: ${eur(valori[k])} · settimana ${p2(settimanaPct[k])} · dall'inizio ${p2(totalePct[k])}`);
  const conf = ['azioni', 'misto'].filter((k) => settimanaPct[k] !== undefined && settimanaPct.buyHold !== undefined)
    .map((k) => `${nomi[k]} ${settimanaPct[k] >= settimanaPct.buyHold ? 'meglio' : 'peggio'} del buy & hold di ${Math.abs(settimanaPct[k] - settimanaPct.buyHold).toFixed(2).replace('.', ',')} punti`);
  annota(stato, adesso, `Valutazione settimanale (${dal} → ${oggi}): ${Object.keys(valori).map((k) => `${nomi[k]} ${p2(settimanaPct[k])}`).join(', ')}.`);
  await d.telegram.invia(cfg, `📅 <b>Valutazione settimanale</b> (${dal} → ${oggi})\n${righe.join('\n')}\n\nAzioni intraday: ${voce.operazioniAzioni} operazioni (${voce.vinteAzioni} in guadagno), costi pagati ${eur(voce.costiAzioni)}.\n${conf.join('\n')}`);
}

function blocchi(p, stato, cfg, adesso) {
  if (adesso >= Date.parse(stato.fineIl)) return 'periodo di simulazione concluso';
  if (p.posizione) return 'posizione già aperta';
  if (p.pausaSicurezza) return 'pausa di sicurezza (drawdown o /pausa)';
  if (p.giorno?.bloccato) return 'limite di perdita giornaliera raggiunto';
  return null;
}

async function gestisciIngresso(d, stato, val, news, prezzo) {
  const { cfg, adesso } = d;
  const tg = d.telegram;
  const filtro = filtroNews(news);
  const descr = `${val.fonte}, fiducia ${val.senzaPosizione.fiducia}: ${val.motivazione}`;
  const P = stato.portafogli;

  for (const p of [P.autonomo, P.conferma].filter(Boolean)) {
    const blocco = blocchi(p, stato, cfg, adesso);
    if (blocco) { annota(stato, adesso, `${p.nome}: segnale ignorato (${blocco}).`); continue; }
    if (filtro.blocca) {
      annota(stato, adesso, `${p.nome}: segnale bloccato dalle news (${filtro.motivo}).`);
      if (p === P.autonomo) await tg.invia(cfg, `🟡 Acquisto a ${eur(prezzo.ask)} <b>non eseguito</b>: ${filtro.motivo}.\n\n🧠 ${val.motivazione}`);
      continue;
    }
    const capitale = equity(p, prezzo.bid, cfg);
    const tetto = dimensionePosizione(capitale, cfg, filtro.fattoreTaglia);
    const importo = Math.floor(Math.min(tetto, capitale * val.senzaPosizione.quota * filtro.fattoreTaglia, p.cassa) * 100) / 100;
    if (importo < cfg.ordineMinimoEur) { annota(stato, adesso, `${p.nome}: importo ${eur(importo)} sotto l'ordine minimo.`); continue; }

    if (p.modalita === 'autonomo') {
      compra(p, importo, prezzo.ask, cfg, { candela: stato.ultimaCandela, quando: new Date(adesso).toISOString(), motivo: descr });
      await notificaAcquisto(d, stato, p, filtro, val);
      continue;
    }

    // modalità con conferma
    const id = `p${Math.floor(adesso / 1000)}`;
    const autonomo = Math.min(importo, Math.floor(capitale * cfg.sogliaAutonomia * 100) / 100);
    const pulsanti = [{ testo: `✅ Compra ${eur(importo)}`, dato: `${id}:piena` }];
    if (autonomo < importo && autonomo >= cfg.ordineMinimoEur) pulsanti.push({ testo: `½ Solo ${eur(autonomo)}`, dato: `${id}:ridotta` });
    pulsanti.push({ testo: '❌ No', dato: `${id}:no` });
    const proposta = { id, creataIl: new Date(adesso).toISOString(), prezzo: prezzo.ask, importo, importoAutonomo: autonomo, esito: null };
    stato.proposte.push(proposta);
    await tg.invia(
      cfg,
      `🔔 <b>Proposta di acquisto</b> (portafoglio con conferma)\nBTC a ${eur(prezzo.ask)} · importo ${eur(importo)} (${pct(importo / capitale)} del capitale)\nStop ${eur(prezzo.ask * (1 - cfg.stopLoss))} · Obiettivo ${eur(prezzo.ask * (1 + cfg.takeProfit))}\nNews: ${filtro.motivo}.\n\n🧠 ${val.motivazione}\n<i>${val.fonte}, fiducia ${val.senzaPosizione.fiducia}/100</i>\n\nSe non rispondi entro ${cfg.attesaConfermaMinuti} minuti compro ${autonomo >= cfg.ordineMinimoEur ? eur(autonomo) : 'nulla'} (massimo ${pct(cfg.sogliaAutonomia)} del capitale).`,
      pulsanti,
    );
    const risposta = await tg.attendiRisposta(cfg, stato, id, cfg.attesaConfermaMinuti);
    let euro = 0;
    if (risposta === 'piena') { euro = importo; proposta.esito = 'confermata'; }
    else if (risposta === 'ridotta') { euro = autonomo; proposta.esito = 'confermata ridotta'; }
    else if (risposta === 'no') { proposta.esito = 'rifiutata'; }
    else { euro = autonomo >= cfg.ordineMinimoEur ? autonomo : 0; proposta.esito = euro ? 'nessuna risposta: eseguita in autonomia al 10%' : 'nessuna risposta: non eseguita'; }

    if (euro > 0) {
      const ora = await d.prezzo().catch(() => prezzo);
      if (ora.ask > proposta.prezzo * 1.01) {
        proposta.esito += ' — annullata: prezzo salito oltre l\'1% durante l\'attesa';
        euro = 0;
      } else {
        compra(p, euro, ora.ask, cfg, { candela: stato.ultimaCandela, quando: new Date(d.adesso).toISOString(), motivo: `${descr} (${proposta.esito})` });
        await notificaAcquisto(d, stato, p, filtro, val);
      }
    }
    annota(stato, adesso, `Proposta ${id}: ${proposta.esito}.`);
    if (!euro) await tg.invia(cfg, `ℹ️ Proposta ${eur(importo)}: ${proposta.esito}.`);
    if (stato.proposte.length > 100) stato.proposte.splice(0, stato.proposte.length - 100);
  }
}

async function notificaAcquisto(d, stato, p, filtro, val) {
  const { cfg, adesso } = d;
  const pos = p.posizione;
  annota(stato, adesso, `${p.nome}: acquisto ${eur(pos.costo)} a ${eur(pos.prezzoIngresso)}.`);
  await d.telegram.invia(cfg, `🟢 <b>${p.nome}: comprato</b> ${eur(pos.costo)} di BTC a ${eur(pos.prezzoIngresso)}\nStop ${eur(pos.stop)} · Obiettivo ${eur(pos.takeProfit)} · uscita a tempo dopo ${cfg.maxCandele} ore\n${filtro.fattoreTaglia < 1 ? `Taglia ridotta: ${filtro.motivo}\n` : ''}${p.modalita === 'autonomo' && val ? `\n🧠 ${val.motivazione}` : ''}`);
}

async function notificaVendita(d, stato, p, op, val) {
  const { cfg, adesso } = d;
  annota(stato, adesso, `${p.nome}: venduto (${op.motivoUscita}) risultato ${eur(op.risultato)}.`);
  const icona = op.risultato >= 0 ? '✅' : '🔻';
  await d.telegram.invia(cfg, `${icona} <b>${p.nome}: venduto</b> per ${op.motivoUscita}\nIngresso ${eur(op.prezzoIngresso)} → uscita ${eur(op.prezzoUscita)}\nRisultato ${eur(op.risultato)} (${op.risultatoPct.toString().replace('.', ',')}%), costi inclusi.${val?.motivazione ? `\n\n🧠 ${val.motivazione}` : ''}`);
}

async function testoRiepilogo(d, stato, prezzo, titolo) {
  const { cfg } = d;
  const P = stato.portafogli;
  const bh = valoreLiquidazione(stato.buyHold.btc, prezzo.bid, cfg);
  const c0 = stato.capitaleIniziale;
  const riga = (p) => {
    const eq = equity(p, prezzo.bid, cfg);
    const chiuse = p.operazioni.length;
    const vinte = p.operazioni.filter((o) => o.risultato > 0).length;
    return `<b>${p.nome}</b>: ${eur(eq)} (${pct(eq / c0 - 1)}) · operazioni ${chiuse}${chiuse ? `, vinte ${vinte}` : ''}${p.posizione ? ' · posizione aperta' : ''}${p.pausaSicurezza ? ' · in pausa' : ''}`;
  };
  const n = stato.ultimeNews;
  const A = stato.azioni;
  const rigaAzioni = A ? `<b>${A.nome}</b>: ${eur(valoreAzioni(A, null, A.cambi ?? A.eurusd, cfg))} (${pct(valoreAzioni(A, null, A.cambi ?? A.eurusd, cfg) / (A.capitaleIniziale ?? cfg.azioniCapitale) - 1)}) · operazioni ${A.operazioni.length}${A.posizione ? ` · aperta su ${A.posizione.nome}` : ''}\n` : '';
  return `📊 <b>${titolo}</b>\nBTC ${eur(prezzo.ultimo)}\n${P.conferma ? `${riga(P.conferma)}\n` : ''}${P.autonomo ? `${riga(P.autonomo)}\n` : ''}${rigaAzioni}<b>Buy & hold</b>: ${eur(bh)} (${pct(bh / c0 - 1)})\n${stato.misto?.avviatoIl ? `<b>${stato.misto.nome}</b>: ${eur(valoreMisto(stato.misto, prezzo.bid, cfg))} (${pct(valoreMisto(stato.misto, prezzo.bid, cfg) / capitaleMisto(stato) - 1)})\n` : ''}${n ? `News: sentiment ${n.sentiment}${n.fearGreed ? `, Fear&Greed ${n.fearGreed.valore} (${n.fearGreed.etichetta})` : ''}` : ''}${stato.ultimaValutazione ? `\n\n🧠 ${stato.ultimaValutazione.analisi}` : ''}`;
}

async function gestisciComandi(d, stato, prezzo) {
  const { cfg } = d;
  const tg = d.telegram;
  const upd = await tg.aggiornamenti(cfg, stato.telegramOffset, 0);
  for (const u of upd) {
    stato.telegramOffset = u.update_id + 1;
    if (u.callback_query) { await tg.rispondiPulsante(cfg, u.callback_query.id, 'Proposta scaduta'); continue; }
    const m = u.message;
    if (!m || String(m.chat?.id) !== String(cfg.telegramChatId)) continue;
    const testo = (m.text || '').trim().toLowerCase();
    if (testo.startsWith('/stato')) await tg.invia(cfg, await testoRiepilogo(d, stato, prezzo, 'Stato attuale'));
    else if (testo.startsWith('/pausa')) {
      for (const p of Object.values(stato.portafogli)) p.pausaSicurezza = true;
      if (stato.azioni) stato.azioni.pausa = true;
      await tg.invia(cfg, '⏸ Nuovi acquisti sospesi in entrambi i portafogli. Stop e take profit restano attivi. /riprendi per ripartire.');
    } else if (testo.startsWith('/riprendi')) {
      for (const p of Object.values(stato.portafogli)) { p.pausaSicurezza = false; p.picco = equity(p, prezzo.bid, cfg); }
      if (stato.azioni) { stato.azioni.pausa = false; stato.azioni.picco = valoreAzioni(stato.azioni, null, stato.azioni.cambi ?? stato.azioni.eurusd, cfg); }
      await tg.invia(cfg, '▶️ Acquisti di nuovo consentiti.');
    }
  }
}

function riassuntoPortafogli(stato, prezzo, cfg) {
  const out = {};
  for (const [k, p] of Object.entries(stato.portafogli)) {
    const eq = equity(p, prezzo.bid, cfg);
    out[k] = {
      capitale_eur: arrot(eq),
      risultato_pct: arrot((eq / stato.capitaleIniziale - 1) * 100),
      posizione: p.posizione
        ? { investito_eur: arrot(p.posizione.costo), prezzo_ingresso: arrot(p.posizione.prezzoIngresso), risultato_attuale_pct: arrot((valoreLiquidazione(p.posizione.btc, prezzo.bid, cfg) / p.posizione.costo - 1) * 100), ore_tenuta: p.posizione.candeleTenute, stop: arrot(p.posizione.stop), obiettivo: arrot(p.posizione.takeProfit) }
        : null,
      ultime_operazioni: p.operazioni.slice(-3).map((o) => ({ risultato_pct: o.risultatoPct, uscita: o.motivoUscita })),
      acquisti_bloccati: Boolean(p.pausaSicurezza || p.giorno?.bloccato),
    };
  }
  return out;
}

// Vendita decisa dall'analista. Autonomo: vende subito. Con conferma: propone; senza risposta
// in 5 minuti vende solo se serve a evitare una perdita (posizione in perdita o evento di rischio).
async function gestisciVendita(d, stato, p, val, news) {
  const { cfg, adesso } = d;
  const tg = d.telegram;
  const prezzo = await d.prezzo();
  const ris = valoreLiquidazione(p.posizione.btc, prezzo.bid, cfg) / p.posizione.costo - 1;
  const motivo = `decisione dell'analista (fiducia ${val.inPosizione.fiducia})`;
  if (p.modalita === 'autonomo') {
    const op = vendi(p, prezzo.bid, cfg, motivo, new Date(adesso).toISOString());
    await notificaVendita(d, stato, p, op, val);
    return;
  }
  const id = `v${Math.floor(adesso / 1000)}`;
  const evitaPerdita = ris < 0 || Boolean(news?.rischioEvento);
  const proposta = { id, tipo: 'vendita', creataIl: new Date(adesso).toISOString(), prezzo: prezzo.bid, esito: null };
  stato.proposte.push(proposta);
  await tg.invia(
    cfg,
    `🔔 <b>Proposta di vendita</b> (portafoglio con conferma)\nBTC a ${eur(prezzo.bid)} · posizione ${pct(ris)} costi inclusi\n\n🧠 ${val.motivazione}\n\nSe non rispondi entro ${cfg.attesaConfermaMinuti} minuti ${evitaPerdita ? 'vendo comunque, per evitare una perdita maggiore' : 'tengo la posizione (stop e obiettivo restano attivi)'}.`,
    [{ testo: '✅ Vendi', dato: `${id}:vendi` }, { testo: '✋ Tieni', dato: `${id}:tieni` }],
  );
  const risposta = await tg.attendiRisposta(cfg, stato, id, cfg.attesaConfermaMinuti);
  let vende = false;
  if (risposta === 'vendi') { vende = true; proposta.esito = 'confermata'; }
  else if (risposta === 'tieni') proposta.esito = 'rifiutata';
  else { vende = evitaPerdita; proposta.esito = vende ? 'nessuna risposta: venduta in autonomia per evitare una perdita' : 'nessuna risposta: posizione tenuta'; }
  annota(stato, adesso, `Proposta ${id}: ${proposta.esito}.`);
  if (vende && p.posizione) {
    const ora = await d.prezzo().catch(() => prezzo);
    const op = vendi(p, ora.bid, cfg, `${motivo}, ${proposta.esito}`, new Date(adesso).toISOString());
    await notificaVendita(d, stato, p, op, null);
  } else {
    await tg.invia(cfg, `ℹ️ Proposta di vendita: ${proposta.esito}.`);
  }
}

async function dismettiPortafogliBtc(d, stato, prezzo) {
  const { cfg, adesso } = d;
  const quando = new Date(adesso).toISOString();
  const archivio = {};
  for (const [k, p] of Object.entries(stato.portafogli)) {
    if (p.posizione) vendi(p, prezzo.bid, cfg, 'portafoglio dismesso', quando);
    archivio[k] = { nome: p.nome, valoreFinale: arrot(p.cassa), operazioni: p.operazioni };
  }
  stato.archivio = { ...(stato.archivio || {}), portafogliBtc: { chiusoIl: quando, portafogli: archivio } };
  stato.portafogli = {};
  const riepilogo = Object.values(archivio).map((p) => `${p.nome} ${eur(p.valoreFinale)}`).join(', ');
  annota(stato, adesso, `Portafogli BTC con trading dismessi (${riepilogo}). Restano Misto 70/30 e Azioni intraday.`);
  await d.telegram.invia(cfg, `🔁 Portafogli "Con conferma" e "Autonomo" chiusi: ${riepilogo}.\nDa ora restano <b>Misto 70/30</b> e <b>Azioni intraday</b>, con il buy & hold BTC come riferimento.`);
}

async function ingressoAzioni(d, stato, val, dati, news) {
  const { cfg, adesso } = d;
  const A = stato.azioni;
  const r = stato.regole;
  const sc = val.azioni;
  const t = PANIERE.find((x) => x.simbolo === sc.simbolo);
  let blocco = null;
  const vix = freniVix(dati?.VIX, r);
  if (!t) blocco = `titolo ${sc.simbolo} sconosciuto`;
  else if (sc.fiducia < vix.fiduciaMinima) blocco = `fiducia ${sc.fiducia} sotto ${vix.fiduciaMinima}${vix.nota ? ` (${vix.nota})` : ''}`;
  else if (A.pausa) blocco = 'pausa di sicurezza';
  if (!blocco) blocco = bloccoIngressoAzioni(A, t, dati, r, adesso);
  if (blocco) {
    annota(stato, adesso, `${A.nome}: acquisto ${sc.simbolo} non eseguito (${blocco}).`);
    return;
  }
  const prezzoLocale = dati[t.simbolo].barre.at(-1).c;
  const quando = new Date(adesso).toISOString();
  const pos = compraAzioni(A, t, prezzoLocale, A.cambi ?? A.eurusd, { ...r, quotaMax: r.quotaMax * vix.fattoreCapitale }, cfg, quando, `Claude, fiducia ${sc.fiducia}: ${sc.motivazione || val.motivazione}${vix.fattoreCapitale < 1 ? ` · ${vix.nota}` : ''}`);
  if (!pos) {
    annota(stato, adesso, `${A.nome}: capitale insufficiente per un'azione intera di ${t.nome}.`);
    return;
  }
  const v = simboloValuta(t.valuta);
  annota(stato, adesso, `${A.nome}: comprate ${pos.quote} ${t.nome} a ${pos.prezzoIngresso.toFixed(3)} ${v}.`);
  await d.telegram.invia(cfg, `🟢 <b>${A.nome}: comprate ${pos.quote} ${t.nome}</b> (${t.borsa}) a ${pos.prezzoIngresso.toFixed(3)} ${v}\nSpesa ${eur(pos.costo)}, di cui costi ${eur(pos.speseIngresso ?? 0)} (${COSTI[t.borsa]?.broker ?? ''}) · stop ${pos.stop.toFixed(3)} ${v} · obiettivo ${pos.obiettivo.toFixed(3)} ${v} · vendita comunque all'asta di chiusura\n\n🧠 ${sc.motivazione || val.motivazione}\n<i>Fiducia ${sc.fiducia}/100</i>`);
}

async function notificaVenditaAzioni(d, stato, op) {
  const A = stato.azioni;
  const v = simboloValuta(op.valuta);
  annota(stato, d.adesso, `${A.nome}: vendute ${op.quote} ${op.nome} (${op.motivoUscita}), risultato ${eur(op.risultato)}.`);
  await d.telegram.invia(d.cfg, `${op.risultato >= 0 ? '✅' : '🔻'} <b>${A.nome}: vendute ${op.quote} ${op.nome}</b> per ${op.motivoUscita}\n${op.prezzoIngresso} → ${op.prezzoUscita} ${v} (${op.lordoPct >= 0 ? '+' : ''}${op.lordoPct}% prima dei costi)\nCosti dell'operazione ${eur(op.spese ?? 0)}${op.tassaTransazioni ? ` + tassa sulle transazioni ${eur(op.tassaTransazioni)}` : ''}\nRisultato ${eur(op.risultato)} costi inclusi · capitale ${eur(A.cassa)}`);
}

// "35% titoli di Stato, 35% azioni mondiali MinVol e 30% BTC" (oppure "70% ETF e 30% BTC" senza parte azionaria)
function descriviQuote(cfg) {
  const ob = Math.round(cfg.mistoQuotaObbligazioni * 100), az = Math.round((cfg.mistoQuotaAzioni ?? 0) * 100);
  return az > 0 ? `${ob}% titoli di Stato, ${az}% azioni mondiali MinVol e ${100 - ob - az}% BTC` : `${ob}% ETF e ${100 - ob}% BTC`;
}
