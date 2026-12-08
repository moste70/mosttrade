// Un giro del ciclo: lo lancia GitHub Actions ogni ora (o tu a mano con `npm run ciclo`).
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { candeleChiuse, prezzoAttuale } from './kraken.js';
import { leggiNews } from './news.js';
import { analisiAI } from './ai.js';
import * as telegram from './telegram.js';
import { eseguiCiclo } from './motore.js';

function leggiStato(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

// Scrittura atomica: file temporaneo e poi rinomina, così lo stato non resta mai a metà.
function scriviStato(p, stato) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(stato, null, 1)}\n`);
  fs.renameSync(tmp, p);
}

const cfg = config;
const stato = leggiStato(cfg.statoPath);
const nuovo = await eseguiCiclo({
  cfg,
  adesso: Date.now(),
  stato,
  candele: () => candeleChiuse(cfg),
  prezzo: () => prezzoAttuale(cfg),
  news: () => leggiNews(),
  ai: (args) => analisiAI(cfg, args),
  telegram,
});
scriviStato(cfg.statoPath, nuovo);
const s = nuovo.ultimoSegnale;
console.log(`[ciclo] fatto. Candela ${s?.candela} → ${s?.motivo}`);
