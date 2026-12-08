// Un giro del ciclo: lo lancia GitHub Actions ogni ora (o tu a mano con `npm run ciclo`).
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { candeleChiuse, candeleGiornaliere, prezzoAttuale } from './kraken.js';
import { leggiNews } from './news.js';
import { analizzaMercato } from './analista.js';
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
  candeleGiorno: () => candeleGiornaliere(cfg),
  prezzo: () => prezzoAttuale(cfg),
  news: () => leggiNews(),
  analista: (args) => analizzaMercato(cfg, args),
  telegram,
});
scriviStato(cfg.statoPath, nuovo);
const s = nuovo.ultimoSegnale;
const v = nuovo.ultimaValutazione;
console.log(`[ciclo] fatto. Candela ${s?.candela} · tecnico: ${s?.motivo} · ${v?.fonte}: ${v?.senzaPosizione?.azione}/${v?.inPosizione?.azione}`);
