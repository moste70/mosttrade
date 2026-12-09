// Controlla che docs/decisione.json sia nel formato atteso. Uso: node src/verifica-decisione.js [file]
import fs from 'node:fs';

const file = process.argv[2] || 'docs/decisione.json';
const errori = [];
let d;
try {
  d = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (e) {
  console.error(`File non leggibile o JSON non valido: ${e.message}`);
  process.exit(1);
}
let m = null;
try {
  m = JSON.parse(fs.readFileSync('docs/mercato.json', 'utf8'));
} catch {
  /* mercato.json può mancare nei test */
}
const intero = (x, a, b) => Number.isInteger(x) && x >= a && x <= b;
if (!Number.isInteger(d.candela)) errori.push('candela deve essere un intero');
if (m && d.candela !== m.candela) errori.push(`candela ${d.candela} diversa da quella di mercato.json (${m.candela})`);
if (typeof d.analisi_mercato !== 'string' || !d.analisi_mercato) errori.push('analisi_mercato mancante');
if (typeof d.motivazione !== 'string' || !d.motivazione) errori.push('motivazione mancante');
if (!intero(d.sentiment_news, -2, 2)) errori.push('sentiment_news deve essere un intero da -2 a 2');
if (typeof d.rischio_evento !== 'boolean') errori.push('rischio_evento deve essere true o false');
const sp = d.senza_posizione || {};
if (!['compra', 'attendi'].includes(sp.azione)) errori.push('senza_posizione.azione deve essere "compra" o "attendi"');
if (!intero(sp.fiducia, 0, 100)) errori.push('senza_posizione.fiducia deve essere un intero da 0 a 100');
if (typeof sp.quota_capitale !== 'number' || sp.quota_capitale < 0 || sp.quota_capitale > 0.25) errori.push('senza_posizione.quota_capitale deve essere fra 0 e 0.25');
const ip = d.in_posizione || {};
if (!['tieni', 'vendi'].includes(ip.azione)) errori.push('in_posizione.azione deve essere "tieni" o "vendi"');
if (!intero(ip.fiducia, 0, 100)) errori.push('in_posizione.fiducia deve essere un intero da 0 a 100');

const az = d.azioni;
if (!az || typeof az !== 'object') errori.push('azioni mancante');
else {
  if (!['compra', 'attendi'].includes(az.azione)) errori.push('azioni.azione deve essere "compra" o "attendi"');
  if (!intero(az.fiducia, 0, 100)) errori.push('azioni.fiducia deve essere un intero da 0 a 100');
  if (typeof az.motivazione !== 'string') errori.push('azioni.motivazione mancante');
  const paniere = m?.azioni?.titoli?.map((t) => t.simbolo);
  if (az.azione === 'compra' && paniere && !paniere.includes(az.simbolo)) errori.push(`azioni.simbolo ${az.simbolo} non è nel paniere (${paniere.join(', ')})`);
}

if (errori.length) {
  console.error(`Decisione NON valida:\n- ${errori.join('\n- ')}`);
  process.exit(1);
}
console.log('Decisione valida.');
