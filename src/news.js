// News: fonti RSS pubbliche + indice Fear & Greed. Nessuna chiave richiesta.
// Le news NON decidono gli acquisti: possono solo rendere il sistema più prudente
// (ridurre la taglia, bloccare un ingresso, anticipare un'uscita per evitare una perdita).

export const FONTI = [
  { nome: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
  { nome: 'Cointelegraph', url: 'https://cointelegraph.com/rss/tag/bitcoin' },
  { nome: 'Decrypt', url: 'https://decrypt.co/feed' },
  { nome: 'Yahoo Finance', url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=BTC-USD&region=US&lang=en-US' },
];

const NEGATIVE_FORTI = [
  'hack', 'hacked', 'exploit', 'stolen', 'bankrupt', 'insolvency', 'insolvent', 'collapse', 'ban ', 'bans ',
  'banned', 'crackdown', 'lawsuit', 'sues', 'fraud', 'halt', 'halts withdrawals', 'depeg', 'liquidation cascade',
  'emergency', 'seized', 'arrested',
];
const NEGATIVE = [
  'crash', 'plunge', 'plunges', 'tumble', 'sell-off', 'selloff', 'slump', 'drop', 'drops', 'falls', 'fear',
  'outflows', 'bearish', 'liquidations', 'recession', 'rate hike', 'hawkish', 'warning', 'risk-off', 'dump',
];
const POSITIVE = [
  'rally', 'surge', 'surges', 'soar', 'record high', 'all-time high', 'inflows', 'bullish', 'approval', 'approved',
  'adoption', 'rate cut', 'dovish', 'rebound', 'gains', 'jumps', 'climbs',
];
const BTC = ['bitcoin', 'btc', 'crypto', 'etf', 'fed', 'inflation', 'stablecoin', 'binance', 'coinbase', 'sec'];

export function parseRss(xml, fonte) {
  const items = [];
  const re = /<item[\s>][\s\S]*?<\/item>/g;
  for (const blocco of xml.match(re) || []) {
    const prendi = (tag) => {
      const m = blocco.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`));
      if (!m) return '';
      return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"').replace(/&#39;|&#039;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
    };
    const titolo = prendi('title');
    if (!titolo) continue;
    const data = Date.parse(prendi('pubDate')) || null;
    items.push({ fonte, titolo, link: prendi('link'), data, sommario: prendi('description').slice(0, 300) });
  }
  return items;
}

export function punteggioTitolo(testo) {
  const t = ` ${testo.toLowerCase()} `;
  let p = 0;
  let forte = false;
  for (const w of NEGATIVE_FORTI) if (t.includes(w)) { p -= 2; forte = true; }
  for (const w of NEGATIVE) if (t.includes(w)) p -= 1;
  for (const w of POSITIVE) if (t.includes(w)) p += 1;
  const rilevante = BTC.some((w) => t.includes(w));
  return { punteggio: Math.max(-3, Math.min(3, p)), forte, rilevante };
}

// Sintesi deterministica: da -2 (molto negativo) a +2 (molto positivo).
export function sintesiNews(items, fearGreed, adesso = Date.now()) {
  const recenti = items.filter((i) => !i.data || adesso - i.data < 24 * 3600e3);
  const valutati = recenti.map((i) => ({ ...i, ...punteggioTitolo(`${i.titolo} ${i.sommario}`) })).filter((i) => i.rilevante);
  const somma = valutati.reduce((a, i) => a + i.punteggio, 0);
  const media = valutati.length ? somma / valutati.length : 0;
  const forti = valutati.filter((i) => i.forte);
  let sentiment = 0;
  if (media <= -0.6 || forti.length >= 3) sentiment = -2;
  else if (media <= -0.25 || forti.length >= 1) sentiment = -1;
  else if (media >= 0.6) sentiment = 2;
  else if (media >= 0.25) sentiment = 1;
  return {
    sentiment,
    rischioEvento: forti.length >= 2,
    fearGreed,
    numeroNews: valutati.length,
    titoliNegativi: valutati.filter((i) => i.punteggio < 0).slice(0, 5).map((i) => `${i.fonte}: ${i.titolo}`),
    titoliPositivi: valutati.filter((i) => i.punteggio > 0).slice(0, 5).map((i) => `${i.fonte}: ${i.titolo}`),
    titoli: valutati.slice(0, 25).map((i) => `${i.fonte}: ${i.titolo}`),
  };
}

async function testo(url) {
  const ctrl = AbortSignal.timeout(10000);
  const res = await fetch(url, { signal: ctrl, headers: { 'User-Agent': 'Mozilla/5.0 (mosttrade-sim)' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

export async function leggiNews() {
  const items = [];
  const errori = [];
  await Promise.all(
    FONTI.map(async (f) => {
      try {
        items.push(...parseRss(await testo(f.url), f.nome));
      } catch (e) {
        errori.push(`${f.nome}: ${e.message}`);
      }
    }),
  );
  let fearGreed = null;
  try {
    const j = JSON.parse(await testo('https://api.alternative.me/fng/?limit=1'));
    fearGreed = { valore: Number(j.data[0].value), etichetta: j.data[0].value_classification };
  } catch (e) {
    errori.push(`Fear&Greed: ${e.message}`);
  }
  return { ...sintesiNews(items, fearGreed), errori };
}

// Effetto delle news sulle regole: solo in direzione prudente.
export function filtroNews(news) {
  if (!news) return { blocca: false, fattoreTaglia: 1, motivo: 'news non disponibili' };
  if (news.sentiment <= -2 || news.rischioEvento) {
    return { blocca: true, fattoreTaglia: 0, motivo: 'news molto negative o evento di rischio' };
  }
  let fattore = 1;
  const motivi = [];
  if (news.sentiment === -1) { fattore *= 0.5; motivi.push('news negative: taglia dimezzata'); }
  if (news.fearGreed && news.fearGreed.valore >= 80) { fattore *= 0.5; motivi.push('euforia estrema (Fear&Greed ≥ 80): taglia dimezzata'); }
  return { blocca: false, fattoreTaglia: fattore, motivo: motivi.join('; ') || 'news neutre' };
}
