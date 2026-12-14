// A beállított külső naptárak (szallas.hu, Booking iCal-címe) óránkénti beolvasása. Az importált foglalás a
// nyilvános naptárban foglaltnak számít, és új kérés nem ütközhet vele. Sikertelen letöltésnél a korábbi
// adat megmarad, az admin látja a hibát.

import { beallitasok, valtozott, icalUrlEllenoriz } from './tarolo.js';
import { icsBeolvas } from './ical.js';
import { budapestiMa, napHozzaad } from './datum.js';

const IDOKORLAT = 15e3;
const MAX_BAJT = 2 * 1024 * 1024;
const MAX_ESEMENY = 2000;

export async function forrasKulcs(url) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
  return `i${[...new Uint8Array(d)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** A cím vége nélkül (a szallas.hu és a Booking címében a kulcs a lekérdezésben vagy az út végén van). */
export function cimRovid(url) {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.pathname.length > 12 ? `${u.pathname.slice(0, 12)}…` : u.pathname}`;
  } catch { return '?'; }
}

async function letolt(url, fetchFn) {
  const r = await fetchFn(url, { headers: { Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1' }, redirect: 'follow', signal: AbortSignal.timeout(IDOKORLAT) });
  if (!r.ok) throw new Error(`A naptár nem tölthető le (HTTP ${r.status}).`);
  const szoveg = await r.text();
  if (szoveg.length > MAX_BAJT) throw new Error('A naptárfájl túl nagy.');
  return szoveg;
}

/** Egy futás: minden beállított cím beolvasása. A fetch önálló függvényként hívva (workerd). */
export async function importFuttat(env, db, { fetchFn = (...a) => fetch(...a), most = Date.now() } = {}) {
  const kuldo = (...a) => fetchFn(...a);
  const { icalImport } = await beallitasok(db);
  const ma = budapestiMa(most);
  const ki = [];
  const aktiv = [];
  for (const url of icalImport) {
    const forras = await forrasKulcs(url);
    aktiv.push(forras);
    try {
      icalUrlEllenoriz(url);
      const esemenyek = icsBeolvas(await letolt(url, kuldo))
        .filter((e) => e.tavozas >= napHozzaad(ma, -1) && e.erkezes <= napHozzaad(ma, 800))
        .slice(0, MAX_ESEMENY);
      await db.batch([
        db.prepare(`DELETE FROM import_esemenyek WHERE forras = ?`).bind(forras),
        ...esemenyek.map((e) => db.prepare(`INSERT OR IGNORE INTO import_esemenyek (forras, uid, erkezes, tavozas) VALUES (?, ?, ?, ?)`).bind(forras, e.uid, e.erkezes, e.tavozas)),
        db.prepare(`INSERT INTO import_allapot (forras, url, allapot, uzenet, esemenyek, utolso_proba, utolso_siker) VALUES (?, ?, 'ok', '', ?, ?, ?)
          ON CONFLICT(forras) DO UPDATE SET url = excluded.url, allapot = 'ok', uzenet = '', esemenyek = excluded.esemenyek, utolso_proba = excluded.utolso_proba, utolso_siker = excluded.utolso_siker`)
          .bind(forras, url, esemenyek.length, most, most),
        valtozott(db, most),
      ]);
      ki.push({ forras: cimRovid(url), ok: true, esemenyek: esemenyek.length });
    } catch (e) {
      const uzenet = String((e && e.name === 'TimeoutError' ? 'A naptár letöltése időtúllépés miatt megszakadt.' : e && e.message) || 'ismeretlen hiba').slice(0, 300);
      await db.prepare(`INSERT INTO import_allapot (forras, url, allapot, uzenet, esemenyek, utolso_proba) VALUES (?, ?, 'hiba', ?, 0, ?)
        ON CONFLICT(forras) DO UPDATE SET url = excluded.url, allapot = 'hiba', uzenet = excluded.uzenet, utolso_proba = excluded.utolso_proba`)
        .bind(forras, url, uzenet, most).run();
      console.warn(`[ical-import] ${cimRovid(url)}: ${uzenet}`);
      ki.push({ forras: cimRovid(url), ok: false, hiba: uzenet });
    }
  }
  // a beállításból kivett címek adata törlődik
  const lista = JSON.stringify(aktiv);
  await db.batch([
    db.prepare(`DELETE FROM import_esemenyek WHERE forras NOT IN (SELECT value FROM json_each(?))`).bind(lista),
    db.prepare(`DELETE FROM import_allapot WHERE forras NOT IN (SELECT value FROM json_each(?))`).bind(lista),
  ]);
  return ki;
}
