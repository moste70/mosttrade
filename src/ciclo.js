// Un giro del ciclo. Lo lancia GitHub Actions (vedi .github/workflows/ciclo.yml) con MODO=raccolta|esecuzione|riserva.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { candeleChiuse, candeleGiornaliere, prezzoAttuale } from './kraken.js';
import { leggiNews } from './news.js';
import { prezzoEtf } from './obbligazioni.js';
import { scaricaAzioni } from './azioni.js';
import { leggiDecisione } from './analista.js';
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

// Scrittura atomica: file temporaneo e poi rinomina, così un file non resta mai a metà.
function scriviJson(p, dati) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(dati, null, 1)}\n`);
  fs.renameSync(tmp, p);
}

const cfg = config;
const modo = process.env.MODO || 'completo';
const stato = leggiStato(cfg.statoPath);
const nuovo = await eseguiCiclo({
  cfg,
  modo,
  adesso: Date.now(),
  stato,
  candele: () => candeleChiuse(cfg),
  candeleGiorno: () => candeleGiornaliere(cfg),
  prezzo: () => prezzoAttuale(cfg),
  news: () => leggiNews(),
  prezzoEtf: () => prezzoEtf(cfg.etfSimboli),
  prezzoEtfAzioni: () => prezzoEtf(cfg.etfAzioniSimboli, 'ETF azionario MinVol'),
  azioni: (simboli) => scaricaAzioni(simboli),
  regole: () => leggiStato(cfg.regolePath),
  analista: async (candela) => leggiDecisione(cfg.decisionePath, candela, cfg.candleMinutes * 60),
  salvaMercato: (dati) => scriviJson(cfg.mercatoPath, dati),
  telegram,
});
scriviJson(cfg.statoPath, nuovo);
const s = nuovo.ultimoSegnale;
const v = nuovo.ultimaValutazione;
console.log(`[ciclo ${modo}] candela ${s?.candela} · tecnico: ${s?.motivo} · ultima decisione ${v?.candela} (${v?.fonte}): ${v?.senzaPosizione?.azione}/${v?.inPosizione?.azione}`);
