// Freni di prudenza dell'intraday (approvati da Moreno l'11/12/2026), dall'analisi delle ricorrenze
// 2021-2026 sui 32 titoli del paniere. Possono solo bloccare un acquisto o ridurne la taglia, mai spingere a comprare.
//  1. Giorno dopo la decisione Fed: niente acquisti su Europa e Tokyo (Milano −0,49% in media apertura→chiusura).
//  2. Trimestrale del titolo (o notizia societaria forte): niente ingresso su quel titolo quel giorno.
//  3. VIX sopra 30: metà capitale; fra 20 e 30 serve 5 punti di fiducia in più del minimo (prima: almeno 80;
//     allentato il 15/12/2026 su richiesta di Moreno, perché col VIX sopra 20 non si comprava mai).
//  4. Niente aperture nella mezz'ora prima di CPI e dato lavoro USA (8:30 New York), BCE (14:15), Fed (14:00 New York).
//  5. Stacco del dividendo: si salta il titolo quel giorno (il calo d'apertura è meccanico, non un'occasione).

// Calendari ufficiali (federalreserve.gov, bls.gov, ecb.europa.eu, letti l'11/12/2026). Da aggiornare entro fine 2027.
export const CALENDARIO = {
  validoFino: '2027-12-31',
  // giorno dell'annuncio Fed (secondo giorno della riunione), 14:00 New York
  fed: ['2026-12-09', '2027-01-27', '2027-03-17', '2027-04-28', '2027-06-09', '2027-07-28', '2027-09-15', '2027-10-27', '2027-11-17'],
  // inflazione USA (CPI), 8:30 New York
  cpi: ['2026-12-10', '2027-01-13', '2027-02-11', '2027-03-10', '2027-04-13', '2027-05-12', '2027-06-10', '2027-07-14', '2027-08-11', '2027-09-14', '2027-10-14', '2027-11-10', '2027-12-10'],
  // dato lavoro USA (Employment Situation), 8:30 New York
  lavoro: ['2026-12-04', '2027-01-08', '2027-02-05', '2027-03-05', '2027-04-02', '2027-05-07', '2027-06-04', '2027-07-02', '2027-08-06', '2027-09-03', '2027-10-08', '2027-11-05', '2027-12-03'],
  // decisione BCE, 14:15 Francoforte
  bce: ['2026-12-17', '2027-02-04', '2027-03-18', '2027-04-29', '2027-06-10', '2027-07-22', '2027-09-09', '2027-10-28', '2027-12-16'],
};

const data = (ms, tz) => new Intl.DateTimeFormat('sv-SE', { timeZone: tz }).format(ms);
const minutiDelGiorno = (ms, tz) => {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms).split(':').map(Number);
  return h * 60 + m;
};
const giornoPrima = (iso) => new Date(Date.parse(`${iso}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);

const ANNUNCI = [
  { chiave: 'cpi', nome: 'inflazione USA', tz: 'America/New_York', ora: 8 * 60 + 30 },
  { chiave: 'lavoro', nome: 'dato lavoro USA', tz: 'America/New_York', ora: 8 * 60 + 30 },
  { chiave: 'bce', nome: 'decisione BCE', tz: 'Europe/Berlin', ora: 14 * 60 + 15 },
  { chiave: 'fed', nome: 'decisione Fed', tz: 'America/New_York', ora: 14 * 60 },
];

// Freni di calendario per un titolo in un dato momento (1 e 4). Restituisce il motivo del blocco o null.
export function freniCalendario(t, adesso, cal = CALENDARIO) {
  const oggiIt = data(adesso, 'Europe/Rome');
  if (t.borsa !== 'New York' && cal.fed.some((f) => giornoPrima(oggiIt) === f)) return 'giorno dopo la decisione Fed: niente acquisti su Europa e Tokyo';
  for (const a of ANNUNCI) {
    if (!cal[a.chiave].includes(data(adesso, a.tz))) continue;
    const mancano = a.ora - minutiDelGiorno(adesso, a.tz);
    if (mancano > 0 && mancano <= 30) return `mezz'ora prima di: ${a.nome}`;
  }
  return null;
}

// Freni sul singolo titolo (2 e 5): eventi di Yahoo (trimestrale, stacco dividendo) nel giorno di borsa del titolo,
// più un controllo sui dati di oggi che riconosce una giornata di notizia anche senza calendario:
// salto d'apertura oltre il 4% o volumi oltre 3 volte il normale alla stessa ora.
export function freniTitolo(t, d, adesso) {
  if (!d) return null;
  const oggi = data(adesso, t.tz);
  if ((d.eventi?.trimestrali ?? []).some((s) => data(s * 1000, t.tz) === oggi)) return 'giorno della trimestrale del titolo';
  if ((d.eventi?.dividendi ?? []).some((s) => data(s * 1000, t.tz) === oggi)) return 'giorno di stacco del dividendo';
  const barre = d.barre ?? [];
  const perGiorno = new Map();
  for (const b of barre) {
    const g = data(b.t * 1000, t.tz);
    if (!perGiorno.has(g)) perGiorno.set(g, []);
    perGiorno.get(g).push(b);
  }
  const giorni = [...perGiorno.keys()].sort();
  const bOggi = perGiorno.get(oggi);
  const precedenti = giorni.filter((g) => g < oggi);
  if (!bOggi?.length || !precedenti.length) return null;
  const chiusuraIeri = perGiorno.get(precedenti.at(-1)).at(-1).c;
  const salto = bOggi[0].o / chiusuraIeri - 1;
  if (Math.abs(salto) > 0.04) return `salto d'apertura del ${(salto * 100).toFixed(1)}%: probabile notizia societaria (conti, dividendo)`;
  const n = bOggi.length;
  const volOggi = bOggi.reduce((s, b) => s + (b.v || 0), 0);
  const volNormali = precedenti.map((g) => perGiorno.get(g).slice(0, n).reduce((s, b) => s + (b.v || 0), 0)).filter((v) => v > 0);
  if (n >= 3 && volNormali.length) {
    const media = volNormali.reduce((s, v) => s + v, 0) / volNormali.length;
    if (volOggi > 3 * media) return 'volumi oltre 3 volte il normale: probabile notizia societaria (conti)';
  }
  return null;
}

// Freno 3: indice della paura VIX. Restituisce il fattore di capitale e la fiducia minima da usare.
export function freniVix(vix, regole) {
  if (!(vix > 0)) return { fattoreCapitale: 1, fiduciaMinima: regole.fiduciaMinima, nota: null };
  if (vix > 30) return { fattoreCapitale: 0.5, fiduciaMinima: regole.fiduciaMinima, nota: `VIX ${vix.toFixed(1)} sopra 30: metà capitale` };
  if (vix >= 20) {
    const minima = regole.fiduciaMinima + 5;
    return { fattoreCapitale: 1, fiduciaMinima: minima, nota: `VIX ${vix.toFixed(1)} fra 20 e 30: serve fiducia almeno ${minima}` };
  }
  return { fattoreCapitale: 1, fiduciaMinima: regole.fiduciaMinima, nota: null };
}
