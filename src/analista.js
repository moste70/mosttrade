// PARTE 2 · L'analista: Claude legge i dati di mercato e le news raccolti dalla parte 1
// e produce una valutazione con una decisione (comprare, attendere, tenere, vendere).
// La parte 3 (motore.js) esegue la decisione SOLO entro le regole di rischio, che restano vincoli rigidi.
import Anthropic from '@anthropic-ai/sdk';
import { ema, rsi, mediaSemplice } from './indicatori.js';

const SCHEMA = {
  type: 'object',
  properties: {
    analisi_mercato: { type: 'string', description: 'Lettura del mercato in 2-4 frasi semplici in italiano' },
    sentiment_news: { type: 'integer', enum: [-2, -1, 0, 1, 2] },
    rischio_evento: { type: 'boolean', description: 'true solo per un evento concreto che può far crollare il prezzo a breve' },
    senza_posizione: {
      type: 'object',
      properties: {
        azione: { type: 'string', enum: ['compra', 'attendi'] },
        fiducia: { type: 'integer', description: 'da 0 a 100' },
        quota_capitale: { type: 'number', description: 'frazione del capitale da investire, da 0 a 0.25' },
      },
      required: ['azione', 'fiducia', 'quota_capitale'],
      additionalProperties: false,
    },
    in_posizione: {
      type: 'object',
      properties: {
        azione: { type: 'string', enum: ['tieni', 'vendi'] },
        fiducia: { type: 'integer', description: 'da 0 a 100' },
      },
      required: ['azione', 'fiducia'],
      additionalProperties: false,
    },
    motivazione: { type: 'string', description: 'Perché questa decisione, in 2-3 frasi per Moreno' },
  },
  required: ['analisi_mercato', 'sentiment_news', 'rischio_evento', 'senza_posizione', 'in_posizione', 'motivazione'],
  additionalProperties: false,
};

const SISTEMA = `Sei l'analista di MostTrade e decidi le operazioni su BTC/EUR per Moreno, 56 anni, lavoratore dipendente, che costruisce con prudenza un capitale per arrivare alla pensione con le sue forze. Ragiona come se fossero soldi veri.

Ogni ora ricevi: dati di mercato (candele orarie chiuse e indicatori), news delle ultime 24 ore, indice Fear & Greed, stato dei portafogli e un segnale tecnico di riferimento.
Dai due decisioni:
- senza_posizione: cosa fare se non si possiede BTC (compra o attendi, con fiducia 0-100 e quota del capitale 0-0.25);
- in_posizione: cosa fare se si possiede BTC (tieni o vendi, con fiducia 0-100).

Regole che il sistema applica comunque, sopra le tue decisioni: una posizione per volta, niente leva, stop loss -4%, take profit +8%, uscita dopo 48 ore, perdita massima per operazione circa 1% del capitale (quindi investimento massimo circa 20%), stop agli acquisti dopo -3% nel giorno o -15% dal massimo. Gli acquisti si eseguono solo con fiducia almeno 60. Ogni operazione completa costa circa lo 0,9% fra commissioni e slippage: compra solo se il potenziale giustifica il costo.

Cosa dice lo storico (backtest orario dic 2023 - dic 2026 con costi): la regola tecnica di riferimento ha fatto 32 operazioni in 3 anni, 47% vincenti, risultato quasi piatto (+1,6%), drawdown massimo -13%; il 75% delle operazioni chiude per tempo, cioè senza raggiungere né stop né obiettivo. Le ore italiane 15-18 e la notte (1-8) sono le più volatili. Quindi il vantaggio va cercato nella selezione: pochi ingressi, solo quando trend di lungo periodo, momento e news sono coerenti.

Stile: preferisci perdere un'occasione piuttosto che soldi. "attendi" è la risposta giusta nella maggior parte delle ore. Non inseguire i rialzi, non comprare contro news molto negative, vendi se il quadro peggiora davvero. Scrivi in italiano semplice, senza gergo e senza promettere guadagni.`;

const r = (x, d = 0) => (x === null || x === undefined ? null : Math.round(x * 10 ** d) / 10 ** d);

// Riassunto compatto dei dati di mercato da passare a Claude.
export function fotografiaMercato(candele) {
  const ch = candele.map((c) => c.close);
  const n = ch.length;
  const i = n - 1;
  const var_ = (k) => (n > k ? r((ch[i] / ch[i - k] - 1) * 100, 2) : null);
  const e9 = ema(ch, 9), e21 = ema(ch, 21), e50 = ema(ch, 50);
  const rs = rsi(ch, 14);
  const vol = candele.map((c) => c.volume);
  const ultimi30 = candele.slice(-720);
  return {
    prezzo: ch[i],
    variazione_pct: { '1h': var_(1), '24h': var_(24), '7g': var_(168), '30g': var_(n - 1) },
    massimo_periodo: Math.max(...ultimi30.map((c) => c.high)),
    minimo_periodo: Math.min(...ultimi30.map((c) => c.low)),
    rsi14: r(rs[i], 1),
    ema9: r(e9[i]), ema21: r(e21[i]), ema50: r(e50[i]),
    volume_su_media6: r(vol[i] / (mediaSemplice(vol, 6, i - 1) || 1), 2),
    ultime_24_candele: candele.slice(-24).map((c) => [new Date(c.time * 1000).toISOString().slice(5, 16), r(c.open), r(c.high), r(c.low), r(c.close), r(c.volume, 2)]),
    chiusure_giornaliere: candele.filter((_, k) => (n - 1 - k) % 24 === 0).map((c) => r(c.close)),
  };
}

export function quadroLungo(giornaliere) {
  if (!giornaliere || giornaliere.length < 200) return null;
  const ch = giornaliere.map((c) => c.close);
  const i = ch.length - 1;
  const sma = (k) => ch.slice(-k).reduce((a, b) => a + b, 0) / k;
  return {
    sma50g: r(sma(50)),
    sma200g: r(sma(200)),
    distanza_da_sma200_pct: r((ch[i] / sma(200) - 1) * 100, 1),
    variazione_90g_pct: r((ch[i] / ch[i - 90] - 1) * 100, 1),
    variazione_365g_pct: ch.length > 365 ? r((ch[i] / ch[i - 365] - 1) * 100, 1) : null,
    chiusure_settimanali_ultimo_anno: ch.slice(-364).filter((_, k) => k % 7 === 6).map((x) => r(x)),
  };
}

export async function analizzaMercato(cfg, { candele, giornaliere, news, portafogli, segnaleTecnico }) {
  if (!cfg.aiAttiva) return null;
  const dati = {
    mercato: fotografiaMercato(candele),
    quadro_lungo_periodo: quadroLungo(giornaliere),
    segnale_tecnico: segnaleTecnico,
    news: news ? { fear_greed: news.fearGreed, punteggio_parole_chiave: news.sentiment, titoli: news.titoli } : 'non disponibili',
    portafogli,
  };
  try {
    const client = new Anthropic();
    const res = await client.beta.messages.create({
      model: cfg.anthropicModel,
      max_tokens: 8000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: cfg.anthropicEffort, format: { type: 'json_schema', schema: SCHEMA } },
      system: SISTEMA,
      messages: [{ role: 'user', content: `Dati dell'ora (formato candele: [data UTC, apertura, massimo, minimo, chiusura, volume]):\n${JSON.stringify(dati)}` }],
    });
    if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') {
      console.log(`[analista] risposta non utilizzabile: ${res.stop_reason}`);
      return null;
    }
    const testo = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    return normalizza(JSON.parse(testo), res.model);
  } catch (e) {
    console.log(`[analista] Claude non disponibile: ${e.message}`);
    return null;
  }
}

export function normalizza(v, modello = '') {
  const clamp = (x, a, b) => Math.max(a, Math.min(b, Number(x) || 0));
  return {
    fonte: `Claude (${modello})`,
    analisi: String(v.analisi_mercato || ''),
    motivazione: String(v.motivazione || ''),
    sentimentNews: clamp(v.sentiment_news, -2, 2),
    rischioEvento: Boolean(v.rischio_evento),
    senzaPosizione: {
      azione: v.senza_posizione?.azione === 'compra' ? 'compra' : 'attendi',
      fiducia: clamp(v.senza_posizione?.fiducia, 0, 100),
      quota: clamp(v.senza_posizione?.quota_capitale, 0, 0.25),
    },
    inPosizione: {
      azione: v.in_posizione?.azione === 'vendi' ? 'vendi' : 'tieni',
      fiducia: clamp(v.in_posizione?.fiducia, 0, 100),
    },
  };
}

// Senza chiave Anthropic (o se Claude non risponde) decide la regola tecnica della guida.
export function valutazioneTecnica(segnale) {
  return {
    fonte: 'regola tecnica (Claude non disponibile)',
    analisi: segnale.motivo,
    motivazione: segnale.segnale ? 'Rimbalzo da ipervenduto confermato da incrocio EMA e volume.' : segnale.motivo,
    sentimentNews: 0,
    rischioEvento: false,
    senzaPosizione: { azione: segnale.segnale ? 'compra' : 'attendi', fiducia: segnale.segnale ? 70 : 0, quota: 0.25 },
    inPosizione: { azione: 'tieni', fiducia: 50 },
  };
}
