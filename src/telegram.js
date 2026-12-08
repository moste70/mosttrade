// Telegram: messaggi in uscita + lettura risposte con getUpdates (nessun webhook, nessun server).
export function telegramAttivo(cfg) {
  return Boolean(cfg.telegramToken && cfg.telegramChatId);
}

async function api(cfg, metodo, corpo) {
  const res = await fetch(`https://api.telegram.org/bot${cfg.telegramToken}/${metodo}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(70000),
  });
  const j = await res.json();
  if (!j.ok) throw new Error(`Telegram ${metodo}: ${j.description}`);
  return j.result;
}

// Non fa mai fallire il ciclo: se Telegram tace, si scrive nel log e si va avanti.
export async function invia(cfg, testo, pulsanti) {
  console.log(`[telegram] ${testo.replace(/\n/g, ' | ')}`);
  if (!telegramAttivo(cfg)) return null;
  try {
    const corpo = { chat_id: cfg.telegramChatId, text: testo, parse_mode: 'HTML', disable_web_page_preview: true };
    if (pulsanti) corpo.reply_markup = { inline_keyboard: [pulsanti.map((p) => ({ text: p.testo, callback_data: p.dato }))] };
    return await api(cfg, 'sendMessage', corpo);
  } catch (e) {
    console.log(`[telegram] invio fallito: ${e.message}`);
    return null;
  }
}

export async function aggiornamenti(cfg, offset, attesaSec = 0) {
  if (!telegramAttivo(cfg)) return [];
  try {
    return await api(cfg, 'getUpdates', { offset, timeout: attesaSec, allowed_updates: ['message', 'callback_query'] });
  } catch (e) {
    console.log(`[telegram] lettura fallita: ${e.message}`);
    return [];
  }
}

export async function rispondiPulsante(cfg, id, testo) {
  if (!telegramAttivo(cfg)) return;
  try {
    await api(cfg, 'answerCallbackQuery', { callback_query_id: id, text: testo });
  } catch {
    /* non importante */
  }
}

// Aspetta la risposta a una proposta per al massimo `minuti`. Restituisce il dato del pulsante o null.
export async function attendiRisposta(cfg, stato, idProposta, minuti, ora = () => Date.now()) {
  if (!telegramAttivo(cfg)) return null;
  const scadenza = ora() + minuti * 60e3;
  while (ora() < scadenza) {
    const resto = Math.max(1, Math.min(50, Math.floor((scadenza - ora()) / 1000)));
    const inizio = ora();
    const upd = await aggiornamenti(cfg, stato.telegramOffset, resto);
    if (!upd.length && ora() - inizio < 1000) await new Promise((r) => setTimeout(r, 3000));
    for (const u of upd) {
      stato.telegramOffset = u.update_id + 1;
      const cb = u.callback_query;
      if (cb && String(cb.message?.chat?.id) === String(cfg.telegramChatId) && cb.data?.startsWith(`${idProposta}:`)) {
        await rispondiPulsante(cfg, cb.id, 'Ricevuto');
        return cb.data.split(':')[1];
      }
      if (cb) await rispondiPulsante(cfg, cb.id, 'Proposta scaduta');
    }
  }
  return null;
}
