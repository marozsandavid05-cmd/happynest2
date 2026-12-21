// Adatbázis-műveletek: beállítások, titkok, foglalt éjszakák, ütközés, gyakoriság-korlát.

import { HttpError } from './http.js';
import { napHozzaad } from './datum.js';
import { normalizalEmail } from './email-cim.js';
import { ALAP_ARAZAS, ARAZAS_KULCSOK, arazasEllenoriz } from './arazas.js';

// I, L, O, 0 és 1 nélkül: telefonban is egyértelmű, és az L a lezárások elem-azonosítójának előtagja
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function ujAzonosito(hossz = 8, elotag = '') {
  const b = crypto.getRandomValues(new Uint8Array(hossz));
  return elotag + [...b].map((x) => ABC[x % ABC.length]).join('');
}

export function veletlenTitok(bajt = 24) {
  return [...crypto.getRandomValues(new Uint8Array(bajt))].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------- beállítások

export const ALAP_BEALLITAS = { minEj: 1, ertesitesiCim: 'happynest.vendeghaz@gmail.com', icalImport: [] };

const BEALLITAS_KULCSOK = [...Object.keys(ALAP_BEALLITAS), ...ARAZAS_KULCSOK];

/** Az összes beállítás (az alapbeállítások és az ártábla), a hiányzó vagy hibás sor helyett az alapértékkel. */
export async function beallitasok(db) {
  const { results } = await db.prepare(`SELECT kulcs, ertek FROM beallitasok WHERE kulcs IN (${BEALLITAS_KULCSOK.map(() => '?').join(', ')})`)
    .bind(...BEALLITAS_KULCSOK).all();
  const b = structuredClone({ ...ALAP_BEALLITAS, ...ALAP_ARAZAS });
  for (const r of results || []) {
    let v;
    try { v = JSON.parse(r.ertek); } catch { continue; /* hibás sor: marad az alapérték */ }
    // csak azonos típusú érték írhatja felül az alapértéket (egy sérült sor ne törje el az árszámítást)
    const alap = b[r.kulcs];
    if (Array.isArray(alap) ? Array.isArray(v) : typeof v === typeof alap) b[r.kulcs] = v;
  }
  return b;
}

export const beallitasIr = (db, kulcs, ertek, most = Date.now()) => db.prepare(
  `INSERT INTO beallitasok (kulcs, ertek, modositva) VALUES (?, ?, ?) ON CONFLICT(kulcs) DO UPDATE SET ertek = excluded.ertek, modositva = excluded.modositva`,
).bind(kulcs, JSON.stringify(ertek), most);

// ---------------------------------------------------------------- kiemelt időszakok

const kiemeltSorbol = (r) => {
  let ar = [];
  try { ar = JSON.parse(r.ar); } catch { /* hibás sor: üres ár, az árszámítás ott hibát ad, nem kitalált árat */ }
  return { id: r.id, nev: r.nev, tol: r.tol, ig: r.ig, ar: Array.isArray(ar) ? ar : [], minEj: r.min_ej ?? null };
};

/** A nem törölt kiemelt időszakok a dátum szerint; `igTol` megadásakor csak azok, amelyek utolsó éjszakája nem korábbi. */
export async function kiemeltLista(db, { igTol } = {}) {
  const { results } = igTol
    ? await db.prepare(`SELECT * FROM kiemelt_idoszakok WHERE torolve_at IS NULL AND ig >= ? ORDER BY tol`).bind(igTol).all()
    : await db.prepare(`SELECT * FROM kiemelt_idoszakok WHERE torolve_at IS NULL ORDER BY tol`).all();
  return (results || []).map(kiemeltSorbol);
}

/** A naptár utolsó változásának jelzése (a nyilvános naptár `frissitve` mezője). */
export const valtozott = (db, most = Date.now()) => beallitasIr(db, 'naptarValtozott', new Date(most).toISOString(), most);

export async function naptarValtozott(db) {
  const v = await db.prepare(`SELECT ertek FROM beallitasok WHERE kulcs = 'naptarValtozott'`).first('ertek');
  try { return v ? JSON.parse(v) : null; } catch { return null; }
}

const PRIVAT_HOST_RE = /^(localhost|.*\.local|.*\.internal|\d{1,3}(\.\d{1,3}){3}|\[.*\])$/i;

/** Az iCal-import címe: csak https, nyilvános hosztnév (IP-cím és helyi név nem). */
export function icalUrlEllenoriz(v) {
  let u;
  try { u = new URL(String(v).trim()); } catch { throw new HttpError(400, 'Az iCal-cím nem érvényes webcím.', { mezo: 'icalImport' }); }
  if (u.protocol !== 'https:') throw new HttpError(400, 'Az iCal-cím https:// kezdetű legyen.', { mezo: 'icalImport' });
  if (PRIVAT_HOST_RE.test(u.hostname) || !u.hostname.includes('.')) throw new HttpError(400, 'Az iCal-cím egy nyilvános weboldal címe legyen.', { mezo: 'icalImport' });
  if (u.username || u.password) throw new HttpError(400, 'Az iCal-cím nem tartalmazhat felhasználónevet vagy jelszót.', { mezo: 'icalImport' });
  return u.toString();
}

export function beallitasEllenoriz(d) {
  const ki = {};
  if ('minEj' in d) {
    const n = Number(d.minEj);
    if (!Number.isInteger(n) || n < 1 || n > 30) throw new HttpError(400, 'A minimum éjszakaszám 1 és 30 közötti egész szám legyen.', { mezo: 'minEj' });
    ki.minEj = n;
  }
  if ('ertesitesiCim' in d) {
    ki.ertesitesiCim = normalizalEmail(d.ertesitesiCim, { kotelezo: true, hibaGyar: (s, m) => new HttpError(s, m, { mezo: 'ertesitesiCim' }) });
  }
  if ('icalImport' in d) {
    if (!Array.isArray(d.icalImport) || d.icalImport.length > 5) throw new HttpError(400, 'Legfeljebb 5 iCal-cím adható meg.', { mezo: 'icalImport' });
    ki.icalImport = [...new Set(d.icalImport.map((x) => String(x).trim()).filter(Boolean).map(icalUrlEllenoriz))];
  }
  return { ...ki, ...arazasEllenoriz(d) };
}

// ---------------------------------------------------------------- titkok

/** Egy titok (például az iCal-export kulcsa); ha még nincs, létrehozza. */
export async function titok(db, nev) {
  await db.prepare(`INSERT OR IGNORE INTO titkok (nev, ertek) VALUES (?, ?)`).bind(nev, veletlenTitok()).run();
  return db.prepare(`SELECT ertek FROM titkok WHERE nev = ?`).bind(nev).first('ertek');
}

export async function titokUj(db, nev) {
  const ertek = veletlenTitok();
  await db.prepare(`INSERT INTO titkok (nev, ertek) VALUES (?, ?) ON CONFLICT(nev) DO UPDATE SET ertek = excluded.ertek`).bind(nev, ertek).run();
  return ertek;
}

/** Időzítés-független összehasonlítás. */
export function egyezik(a, b) {
  const x = new TextEncoder().encode(String(a ?? ''));
  const y = new TextEncoder().encode(String(b ?? ''));
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}

// ---------------------------------------------------------------- foglalt éjszakák

/** A [tol, igKizarva) időszakot érintő foglalások, lezárások és importált foglalások. */
export async function foglaltLista(db, tol, igKizarva) {
  const [f, l, i] = await Promise.all([
    db.prepare(`SELECT id, erkezes, tavozas FROM foglalasok WHERE torolve_at IS NULL AND tavozas > ? AND erkezes < ? ORDER BY erkezes`).bind(tol, igKizarva).all(),
    db.prepare(`SELECT id, tol, ig FROM lezarasok WHERE torolve_at IS NULL AND ig >= ? AND tol < ? ORDER BY tol`).bind(tol, igKizarva).all(),
    db.prepare(`SELECT forras || ':' || uid AS uid, erkezes, tavozas FROM import_esemenyek WHERE tavozas > ? AND erkezes < ? ORDER BY erkezes`).bind(tol, igKizarva).all(),
  ]);
  return { foglalasok: f.results || [], lezarasok: l.results || [], importok: i.results || [] };
}

/**
 * Ütközik-e az [erkezes, tavozas) időszak egy visszaigazolt foglalással, lezárással vagy importált foglalással.
 * `kiveve`: a saját forrás (módosításnál a foglalás saját éjszakái nem ütköznek). `csakSajat`: az importált
 * foglalásokat nem nézi (admin).
 */
export async function utkozesVizsgal(db, erkezes, tavozas, { kiveve = null, csakSajat = false, uzenet } = {}) {
  const sajat = await db.prepare(`SELECT ejszaka FROM ejszakak WHERE ejszaka >= ? AND ejszaka < ? AND forras IS NOT ? LIMIT 1`)
    .bind(erkezes, tavozas, kiveve).first();
  // a kézi foglalás és a lezárás nem ütközik az importált foglalással: a szallas.hu-s vendéget a tulajdonos
  // kézzel is felveheti, és ugyanaz a foglalás ne akadályozza saját magát
  const kulso = csakSajat ? null : await db.prepare(`SELECT erkezes FROM import_esemenyek WHERE tavozas > ? AND erkezes < ? LIMIT 1`).bind(erkezes, tavozas).first();
  if (sajat || kulso) {
    throw new HttpError(409, uzenet || 'A kiválasztott időszakban a ház már foglalt. Kérjük, válassz másik időpontot, vagy hívj minket: +36 20 372 6984.', { mezo: 'erkezes' });
  }
}

/** Az [erkezes, tavozasKizarva) éjszakák lefoglalása egy utasításban (az elsődleges kulcs véd az ütközés ellen). */
export const ejszakaFoglal = (db, erkezes, tavozasKizarva, forras) => db.prepare(
  `INSERT INTO ejszakak (ejszaka, forras)
   WITH RECURSIVE n(d) AS (SELECT ? UNION ALL SELECT date(d, '+1 day') FROM n WHERE date(d, '+1 day') < ?)
   SELECT d, ? FROM n`,
).bind(erkezes, tavozasKizarva, forras);

export const ejszakaFelszabadit = (db, forras) => db.prepare(`DELETE FROM ejszakak WHERE forras = ?`).bind(forras);

/** Batch futtatása; ha egy éjszaka már foglalt (egyedi kulcs), 409. */
export async function batchUtkozessel(db, utasitasok, uzenet) {
  try {
    return await db.batch(utasitasok);
  } catch (e) {
    if (/UNIQUE constraint failed: ejszakak/i.test(String(e && e.message))) {
      throw new HttpError(409, uzenet || 'Az időszak egy része közben foglalt lett, ezért nem mentettük.', { mezo: 'erkezes' });
    }
    throw e;
  }
}

export const lezarasTavozas = (l) => napHozzaad(l.ig, 1);

// ---------------------------------------------------------------- gyakoriság-korlát

export const KERES_PER_ORA = 5;

async function sha256Hex(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Az IP-cím sózott lenyomata (a nyers cím nem kerül az adatbázisba). */
export async function ipLenyomat(db, ip) {
  return (await sha256Hex(`${await titok(db, 'ip-so')}|${ip}`)).slice(0, 32);
}

/** Számol egyet; false, ha az IP ebben az órában már elérte a korlátot. */
export async function korlatLep(db, iph, most = Date.now()) {
  const ora = new Date(most).toISOString().slice(0, 13);
  const r = await db.prepare(
    `INSERT INTO korlat (iph, ora, n) VALUES (?, ?, 1) ON CONFLICT(iph, ora) DO UPDATE SET n = n + 1 WHERE n < ? RETURNING n`,
  ).bind(iph, ora, KERES_PER_ORA).first();
  return r != null;
}

export const korlatTakarit = (db, most = Date.now()) => db.prepare(`DELETE FROM korlat WHERE ora < ?`)
  .bind(new Date(most - 3 * 3600e3).toISOString().slice(0, 13));
