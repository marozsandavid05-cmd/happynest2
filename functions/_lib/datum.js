// Dátum-segédek ÉÉÉÉ-HH-NN alakú naptári napokra (időzóna nélkül, UTC-ben számolva).

const DATUM_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const NAP_MS = 86400e3;

/** Valódi naptári nap-e (például a 2027-02-29 nem az). */
export function ervenyesDatum(s) {
  const m = DATUM_RE.exec(String(s ?? ''));
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

const msbe = (s) => Date.parse(`${s}T00:00:00Z`);
const szovegbe = (ms) => new Date(ms).toISOString().slice(0, 10);

export function napHozzaad(datum, n) {
  return szovegbe(msbe(datum) + n * NAP_MS);
}

/** A két nap közti különbség napokban (b - a). */
export function napKulonbseg(a, b) {
  return Math.round((msbe(b) - msbe(a)) / NAP_MS);
}

/** A mai nap a ház helyi ideje (Europe/Budapest) szerint. */
export function budapestiMa(most = Date.now()) {
  const reszek = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(most));
  const r = Object.fromEntries(reszek.map((p) => [p.type, p.value]));
  return `${r.year}-${r.month}-${r.day}`;
}

/** Az óra (0-23) a ház helyi ideje (Europe/Budapest) szerint. */
export function budapestiOra(most = Date.now()) {
  const ora = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Budapest', hour: '2-digit', hourCycle: 'h23' }).format(new Date(most));
  return Number(ora);
}

/** Magyar dátum a levelekhez: 2026. december 20. */
const HONAPOK = ['január', 'február', 'március', 'április', 'május', 'június', 'július', 'augusztus', 'szeptember', 'október', 'november', 'december'];
export function magyarDatum(datum) {
  const [e, h, n] = datum.split('-').map(Number);
  return `${e}. ${HONAPOK[h - 1]} ${n}.`;
}
