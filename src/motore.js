import { valutaIngresso } from './strategia.js';
import { filtroNews } from './news.js';
import { unisciGiudizio } from './ai.js';
import { nuovoPortafoglio, equity, dimensionePosizione, compra, vendi, controllaUscite, valoreLiquidazione, arrot } from './portafoglio.js';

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
    buyHold: { btc: benchBtc, prezzoIngresso: prezzo.ask },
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
  const P = stato.portafogli;
  const ultima = candele[candele.length - 1];

  if (!d.stato) {
    annota(stato, adesso, `Avvio: due portafogli da ${eur(cfg.capitaleIniziale)}, buy & hold di confronto a ${eur(prezzo.ask)}/BTC.`);
    await tg.invia(cfg, `🚀 <b>MostTrade avviato</b>\nDue portafogli da ${eur(cfg.capitaleIniziale)} ciascuno, per ${cfg.durataGiorni} giorni.\nStop ${pct(-cfg.stopLoss)}, take profit ${pct(cfg.takeProfit)}, una posizione per volta, niente leva.\nComandi: /stato, /pausa, /riprendi`);
  }

  // 1. comandi arrivati da Telegram dall'ultimo giro
  await gestisciComandi(d, stato, prezzo);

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

  // 4. nuova candela chiusa? Solo allora si valuta un ingresso (una decisione per candela)
  const nuovaCandela = ultima && stato.ultimaCandela !== ultima.time;
  if (nuovaCandela) {
    stato.ultimaCandela = ultima.time;
    const valutazione = valutaIngresso(candele, cfg);
    stato.ultimoSegnale = { candela: ultima.time, ...valutazione, valutatoIl: new Date(adesso).toISOString() };

    let news = null;
    try {
      news = await d.news();
    } catch (e) {
      console.log(`[news] ${e.message}`);
    }
    const inPosizione = Object.values(P).some((p) => p.posizione);
    const serveAI = valutazione.segnale || (inPosizione && news && news.sentiment <= -1);
    if (serveAI && d.ai) {
      const ai = await d.ai({ news, contesto: valutazione.segnale ? `segnale tecnico di acquisto BTC a ${eur(prezzo.ask)}` : 'posizione aperta su BTC, news negative' });
      news = unisciGiudizio(news, ai);
    }
    if (news) stato.ultimeNews = { ...news, letteIl: new Date(adesso).toISOString() };

    // 4a. uscita d'emergenza per evitare una perdita importante (autonoma in entrambe le modalità)
    if (news && (news.sentiment <= -2 || news.rischioEvento)) {
      for (const p of Object.values(P)) {
        if (!p.posizione) continue;
        const ris = valoreLiquidazione(p.posizione.btc, prezzo.bid, cfg) / p.posizione.costo - 1;
        if (ris <= -cfg.newsUscitaEmergenza) {
          const op = vendi(p, prezzo.bid, cfg, 'uscita anticipata: news molto negative e posizione in perdita', new Date(adesso).toISOString());
          await notificaVendita(d, stato, p, op, news);
        }
      }
    }

    // 4b. ingresso
    if (valutazione.segnale) await gestisciIngresso(d, stato, valutazione, news, prezzo);
  }

  // 5. istantanea, riepilogo, report finale
  prezzo = await d.prezzo().catch(() => prezzo);
  const bh = valoreLiquidazione(stato.buyHold.btc, prezzo.bid, cfg);
  stato.storico.push({
    t: new Date(adesso).toISOString(),
    prezzo: arrot(prezzo.ultimo),
    conferma: arrot(equity(P.conferma, prezzo.bid, cfg)),
    autonomo: arrot(equity(P.autonomo, prezzo.bid, cfg)),
    buyHold: arrot(bh),
  });
  if (stato.storico.length > 2000) stato.storico.splice(0, stato.storico.length - 2000);

  if (oraLocale(adesso, cfg.timezone) >= cfg.oraRiepilogo && stato.ultimoRiepilogo !== oggi) {
    stato.ultimoRiepilogo = oggi;
    await tg.invia(cfg, await testoRiepilogo(d, stato, prezzo, 'Riepilogo del giorno'));
  }
  if (adesso >= Date.parse(stato.fineIl) && !stato.reportFinaleInviato) {
    stato.reportFinaleInviato = true;
    annota(stato, adesso, 'Fine del periodo di simulazione: niente nuovi acquisti, le posizioni aperte restano protette da stop e take profit.');
    await tg.invia(cfg, await testoRiepilogo(d, stato, prezzo, '🏁 Fine del mese di simulazione'));
  }
  stato.aggiornatoIl = new Date(adesso).toISOString();
  return stato;
}

function blocchi(p, stato, cfg, adesso) {
  if (adesso >= Date.parse(stato.fineIl)) return 'periodo di simulazione concluso';
  if (p.posizione) return 'posizione già aperta';
  if (p.pausaSicurezza) return 'pausa di sicurezza (drawdown o /pausa)';
  if (p.giorno?.bloccato) return 'limite di perdita giornaliera raggiunto';
  return null;
}

async function gestisciIngresso(d, stato, valutazione, news, prezzo) {
  const { cfg, adesso } = d;
  const tg = d.telegram;
  const filtro = filtroNews(news);
  const descr = `RSI min ${valutazione.dettagli.rsiMinRecente}, incrocio EMA9/21, volume ${(valutazione.dettagli.volume / valutazione.dettagli.volumeMedio).toFixed(2)}× la media`;
  const P = stato.portafogli;

  for (const p of [P.autonomo, P.conferma]) {
    const blocco = blocchi(p, stato, cfg, adesso);
    if (blocco) { annota(stato, adesso, `${p.nome}: segnale ignorato (${blocco}).`); continue; }
    if (filtro.blocca) {
      annota(stato, adesso, `${p.nome}: segnale bloccato dalle news (${filtro.motivo}).`);
      if (p === P.autonomo) await tg.invia(cfg, `🟡 Segnale di acquisto a ${eur(prezzo.ask)} <b>non eseguito</b>: ${filtro.motivo}.${news?.commentoAI ? `\n\n🧠 ${news.commentoAI}` : ''}`);
      continue;
    }
    const capitale = equity(p, prezzo.bid, cfg);
    const importo = Math.min(dimensionePosizione(capitale, cfg, filtro.fattoreTaglia), p.cassa);
    if (importo < cfg.ordineMinimoEur) { annota(stato, adesso, `${p.nome}: importo ${eur(importo)} sotto l'ordine minimo.`); continue; }

    if (p.modalita === 'autonomo') {
      compra(p, importo, prezzo.ask, cfg, { candela: stato.ultimaCandela, quando: new Date(adesso).toISOString(), motivo: descr });
      await notificaAcquisto(d, stato, p, filtro, news);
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
      `🔔 <b>Proposta di acquisto</b> (portafoglio con conferma)\nBTC a ${eur(prezzo.ask)} · importo ${eur(importo)} (${pct(importo / capitale)} del capitale)\nStop ${eur(prezzo.ask * (1 - cfg.stopLoss))} · Obiettivo ${eur(prezzo.ask * (1 + cfg.takeProfit))}\nPerché: ${descr}. News: ${filtro.motivo}.${news?.commentoAI ? `\n\n🧠 ${news.commentoAI}` : ''}\n\nSe non rispondi entro ${cfg.attesaConfermaMinuti} minuti compro ${autonomo >= cfg.ordineMinimoEur ? eur(autonomo) : 'nulla'} (massimo ${pct(cfg.sogliaAutonomia)} del capitale).`,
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
        await notificaAcquisto(d, stato, p, filtro, null);
      }
    }
    annota(stato, adesso, `Proposta ${id}: ${proposta.esito}.`);
    if (!euro) await tg.invia(cfg, `ℹ️ Proposta ${eur(importo)}: ${proposta.esito}.`);
    if (stato.proposte.length > 100) stato.proposte.splice(0, stato.proposte.length - 100);
  }
}

async function notificaAcquisto(d, stato, p, filtro, news) {
  const { cfg, adesso } = d;
  const pos = p.posizione;
  annota(stato, adesso, `${p.nome}: acquisto ${eur(pos.costo)} a ${eur(pos.prezzoIngresso)}.`);
  await d.telegram.invia(cfg, `🟢 <b>${p.nome}: comprato</b> ${eur(pos.costo)} di BTC a ${eur(pos.prezzoIngresso)}\nStop ${eur(pos.stop)} · Obiettivo ${eur(pos.takeProfit)} · uscita a tempo dopo ${cfg.maxCandele} ore\n${filtro.fattoreTaglia < 1 ? `Taglia ridotta: ${filtro.motivo}\n` : ''}${news?.commentoAI ? `\n🧠 ${news.commentoAI}` : ''}`);
}

async function notificaVendita(d, stato, p, op, news) {
  const { cfg, adesso } = d;
  annota(stato, adesso, `${p.nome}: venduto (${op.motivoUscita}) risultato ${eur(op.risultato)}.`);
  const icona = op.risultato >= 0 ? '✅' : '🔻';
  await d.telegram.invia(cfg, `${icona} <b>${p.nome}: venduto</b> per ${op.motivoUscita}\nIngresso ${eur(op.prezzoIngresso)} → uscita ${eur(op.prezzoUscita)}\nRisultato ${eur(op.risultato)} (${op.risultatoPct.toString().replace('.', ',')}%), costi inclusi.${news?.commentoAI ? `\n\n🧠 ${news.commentoAI}` : ''}`);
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
  return `📊 <b>${titolo}</b>\nBTC ${eur(prezzo.ultimo)}\n${riga(P.conferma)}\n${riga(P.autonomo)}\n<b>Buy & hold</b>: ${eur(bh)} (${pct(bh / c0 - 1)})\n${n ? `News: sentiment ${n.sentiment}${n.fearGreed ? `, Fear&Greed ${n.fearGreed.valore} (${n.fearGreed.etichetta})` : ''}` : ''}`;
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
      await tg.invia(cfg, '⏸ Nuovi acquisti sospesi in entrambi i portafogli. Stop e take profit restano attivi. /riprendi per ripartire.');
    } else if (testo.startsWith('/riprendi')) {
      for (const p of Object.values(stato.portafogli)) { p.pausaSicurezza = false; p.picco = equity(p, prezzo.bid, cfg); }
      await tg.invia(cfg, '▶️ Acquisti di nuovo consentiti.');
    }
  }
}
