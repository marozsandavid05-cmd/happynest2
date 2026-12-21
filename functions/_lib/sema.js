// Adatbázis-séma. Ugyanez a szöveg a migrations/0001_alap.sql fájlban (a tests/sema.test.mjs összeveti).
// A sema() minden isolate-ban egyszer lefuttatja (CREATE ... IF NOT EXISTS, a meglévő adatot nem bántja),
// így a helyi és az új éles adatbázis a migráció kézi futtatása nélkül is működik.
//
// Az `ejszakak` tábla védi a fő szabályt az adatbázis szintjén: egy éjszakát csak egy visszaigazolt
// foglalás vagy egy lezárás foglalhat (elsődleges kulcs), így két admin-művelet sem foglalhatja kétszer
// ugyanazt az éjszakát. A foglalás és a hozzá tartozó éjszaka-sorok egy batch-ben (tranzakcióban) íródnak.

import { ALAP_ARAZAS } from './arazas.js';

export const SEMA = [
  `CREATE TABLE IF NOT EXISTS beallitasok (kulcs TEXT PRIMARY KEY, ertek TEXT NOT NULL, modositva INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS titkok (nev TEXT PRIMARY KEY, ertek TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS keresek (id TEXT PRIMARY KEY, nev TEXT NOT NULL, email TEXT NOT NULL, telefon TEXT NOT NULL, erkezes TEXT NOT NULL, tavozas TEXT NOT NULL, felnott INTEGER NOT NULL CHECK (felnott BETWEEN 1 AND 8), gyerek INTEGER NOT NULL DEFAULT 0 CHECK (gyerek BETWEEN 0 AND 7), kutya INTEGER NOT NULL DEFAULT 0 CHECK (kutya IN (0, 1)), uzenet TEXT NOT NULL DEFAULT '', allapot TEXT NOT NULL DEFAULT 'fuggo' CHECK (allapot IN ('fuggo', 'visszaigazolt', 'elutasitott')), elutasitas_oka TEXT, letrehozva INTEGER NOT NULL, modositva INTEGER NOT NULL, torolve_at INTEGER, CHECK (erkezes < tavozas))`,
  `CREATE INDEX IF NOT EXISTS keresek_lista ON keresek (torolve_at, allapot, erkezes)`,
  `CREATE TABLE IF NOT EXISTS foglalasok (id TEXT PRIMARY KEY, nev TEXT NOT NULL, email TEXT NOT NULL DEFAULT '', telefon TEXT NOT NULL DEFAULT '', erkezes TEXT NOT NULL, tavozas TEXT NOT NULL, felnott INTEGER, gyerek INTEGER, kutya INTEGER NOT NULL DEFAULT 0, megjegyzes TEXT NOT NULL DEFAULT '', forras TEXT NOT NULL CHECK (forras IN ('keres', 'kezi')), keres_id TEXT, letrehozva INTEGER NOT NULL, modositva INTEGER NOT NULL, torolve_at INTEGER, CHECK (erkezes < tavozas))`,
  `CREATE INDEX IF NOT EXISTS foglalasok_idoszak ON foglalasok (torolve_at, tavozas, erkezes)`,
  `CREATE TABLE IF NOT EXISTS lezarasok (id TEXT PRIMARY KEY, tol TEXT NOT NULL, ig TEXT NOT NULL, ok TEXT NOT NULL DEFAULT '', letrehozva INTEGER NOT NULL, torolve_at INTEGER, CHECK (tol <= ig))`,
  `CREATE INDEX IF NOT EXISTS lezarasok_idoszak ON lezarasok (torolve_at, ig, tol)`,
  `CREATE TABLE IF NOT EXISTS ejszakak (ejszaka TEXT PRIMARY KEY, forras TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ejszakak_forras ON ejszakak (forras)`,
  `CREATE TABLE IF NOT EXISTS import_esemenyek (forras TEXT NOT NULL, uid TEXT NOT NULL, erkezes TEXT NOT NULL, tavozas TEXT NOT NULL, PRIMARY KEY (forras, uid), CHECK (erkezes < tavozas))`,
  `CREATE INDEX IF NOT EXISTS import_esemenyek_idoszak ON import_esemenyek (tavozas, erkezes)`,
  `CREATE TABLE IF NOT EXISTS import_allapot (forras TEXT PRIMARY KEY, url TEXT NOT NULL, allapot TEXT NOT NULL CHECK (allapot IN ('ok', 'hiba')), uzenet TEXT NOT NULL DEFAULT '', esemenyek INTEGER NOT NULL DEFAULT 0, utolso_proba INTEGER NOT NULL, utolso_siker INTEGER)`,
  `CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, keres_id TEXT, tipus TEXT NOT NULL, cimzett TEXT NOT NULL, targy TEXT NOT NULL, html TEXT NOT NULL, szoveg TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0, letrehozva INTEGER NOT NULL, hiba TEXT, probalkozas INTEGER NOT NULL DEFAULT 0, zarolva_at INTEGER, kuldve_at INTEGER, provider_id TEXT, kovetkezo_at INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS outbox_kuldendo ON outbox (sent, id)`,
  `CREATE TABLE IF NOT EXISTS korlat (iph TEXT NOT NULL, ora TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (iph, ora))`,
  `CREATE TABLE IF NOT EXISTS gcal_esemeny (elem_id TEXT PRIMARY KEY, naptar_id TEXT NOT NULL, esemeny_id TEXT NOT NULL, frissitve INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS gcal_sor (elem_id TEXT PRIMARY KEY, verzio INTEGER NOT NULL DEFAULT 1, probalkozas INTEGER NOT NULL DEFAULT 0, hiba TEXT, zarolva_at INTEGER, letrehozva INTEGER NOT NULL, frissitve INTEGER NOT NULL)`,
];

// A foglalás bővített adatai (migrations/0002_foglalasi_reszletek.sql, ugyanez a szöveg). A keresek és a foglalasok
// tábla ugyanazokat az oszlopokat kapja, mert visszaigazoláskor a kérés adatai a foglalásba másolódnak.
// A régi sorokban az időpont, a közlekedés és az autószám NULL, a szöveges mezők üresek.
const RESZLET_OSZLOPOK = [
  `erkezes_ido TEXT`,
  `kozlekedes TEXT CHECK (kozlekedes IN ('auto', 'tomegkozlekedes', 'egyeb'))`,
  `autok INTEGER CHECK (autok BETWEEN 0 AND 4)`,
  `gyerek_eletkor TEXT NOT NULL DEFAULT ''`,
  `kutya_info TEXT NOT NULL DEFAULT ''`,
  `alkalom TEXT NOT NULL DEFAULT ''`,
  `szamlazas_nev TEXT NOT NULL DEFAULT ''`,
  `szamlazas_cim TEXT NOT NULL DEFAULT ''`,
];

export const BOVITES = ['keresek', 'foglalasok'].flatMap((tabla) => RESZLET_OSZLOPOK.map((o) => `ALTER TABLE ${tabla} ADD COLUMN ${o}`));

// Az azonnali, végleges foglalás (migrations/0003_azonnali_foglalas.sql, ugyanez a szöveg): a foglalás ára, előlege,
// előleg-határideje és -állapota, az árszámítás részletei (JSON), az ÁSZF elfogadásának ideje és a lemondás.
// A lemondott foglalás torolve_at-et is kap (a napok felszabadulnak), a lemondva_at különbözteti meg a törléstől.
// A régi (kézi vagy kérésből lett) foglalásnál az ár és az előleg NULL.
export const BOVITES_0003 = [
  `ALTER TABLE foglalasok ADD COLUMN osszesen INTEGER`,
  `ALTER TABLE foglalasok ADD COLUMN eloleg INTEGER`,
  `ALTER TABLE foglalasok ADD COLUMN eloleg_hatarido TEXT`,
  `ALTER TABLE foglalasok ADD COLUMN eloleg_megerkezett INTEGER`,
  `ALTER TABLE foglalasok ADD COLUMN ar_reszletek TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE foglalasok ADD COLUMN aszf_elfogadva INTEGER`,
  `ALTER TABLE foglalasok ADD COLUMN lemondva_at INTEGER`,
  `ALTER TABLE foglalasok ADD COLUMN lemondas_oka TEXT NOT NULL DEFAULT ''`,
];

// Az ártábla és a foglalási szabályok alapértékei a beallitasok táblában (a meglévő értéket nem írja felül).
const sqlSzoveg = (s) => `'${String(s).replace(/'/g, "''")}'`;
const alapSorok = (o) => Object.entries(o).map(([k, v]) =>
  `INSERT OR IGNORE INTO beallitasok (kulcs, ertek, modositva) VALUES (${sqlSzoveg(k)}, ${sqlSzoveg(JSON.stringify(v))}, 0)`);
export const ARAZAS_ALAP_SOROK = alapSorok(ALAP_ARAZAS);

// A 0003-as migráció a 2026-12-17-i alapértékekkel készült, és a már lefutott migráció szövege nem változhat. Ezek az
// akkori értékek; a 0004 írja át őket az ügyfél 2026-12-18-i válaszai szerint.
const ALAP_0003 = {
  lemondasiFeltetelek: 'Az érkezés előtt legalább 30 nappal a lemondás díjmentes, a befizetett előleg teljes összege visszajár. '
    + 'Az érkezés előtt 15-29 nappal történő lemondásnál a szállásdíj vagy a foglaló 50%-át kell kötbérként megfizetni. '
    + 'Meg nem jelenés esetén a teljes szállásdíj fizetendő.',
  bankszamla: '',
  kedvezmenyezett: '',
};
export const ARAZAS_SOROK_0003 = alapSorok(Object.fromEntries(
  Object.keys(ALAP_ARAZAS).filter((k) => !['bank', 'hetvegeEgyutt'].includes(k)).map((k) => [k, k in ALAP_0003 ? ALAP_0003[k] : ALAP_ARAZAS[k]])));

// Az ügyfél 2026-12-18-i válaszai (migrations/0004_ugyfel_alapertekek.sql, ugyanez a szöveg): a lemondási feltételek a
// 14 napon belüli szabállyal, és az átutalás adatai. Csak azt az értéket írja át, ami még a 0003-as alapérték, és amit
// az admin nem módosított (modositva = 0); az új `bank` kulcsot beírja, ha még nincs.
const ALAP_0004 = {
  ...ALAP_0003,
  lemondasiFeltetelek: 'Az érkezés előtt legalább 30 nappal a lemondás díjmentes, a befizetett előleg teljes összege visszajár. '
    + 'Az érkezés előtt 15-29 nappal történő lemondásnál a szállásdíj 50%-át kell kötbérként megfizetni. '
    + 'Az érkezés előtti 14 napon belül történő lemondásnál a befizetett előleg (foglaló) nem jár vissza, és a teljes szállásdíj 100%-át kiszámlázzuk. '
    + 'Meg nem jelenés esetén a teljes szállásdíj (100%) fizetendő.',
};
const atiras = (k, uj, regi) =>
  `UPDATE beallitasok SET ertek = ${sqlSzoveg(JSON.stringify(uj))} WHERE kulcs = ${sqlSzoveg(k)} AND modositva = 0 AND ertek = ${sqlSzoveg(JSON.stringify(regi))}`;

export const FRISSITES_0004 = [
  ...Object.entries(ALAP_0003).map(([k, regi]) => atiras(k, k === 'lemondasiFeltetelek' ? ALAP_0004[k] : ALAP_ARAZAS[k], regi)),
  ...alapSorok({ bank: ALAP_ARAZAS.bank }),
];

// Az ügyfél második válasza, 2026-12-18 18:16 (migrations/0005_eloleg_levelek.sql, ugyanez a szöveg):
// - két új oszlop: eloleg_emlekezteto_at (az előleg-emlékeztető sorba került, egyszer foglalásonként) és
//   vegleges_level_at (a „Foglalásod végleges” levél sorba került, az első előleg-jelöléskor, egyszer);
// - a lemondási feltételek új szövege (csak előleg van), csak a 0004-es, érintetlen alapértéket írja át;
// - a már jelölt előlegű foglalás vegleges_level_at-et kap, hogy egy későbbi újrajelölés ne küldjön levelet.
export const BOVITES_0005 = [
  `ALTER TABLE foglalasok ADD COLUMN eloleg_emlekezteto_at INTEGER`,
  `ALTER TABLE foglalasok ADD COLUMN vegleges_level_at INTEGER`,
];
export const FRISSITES_0005 = [
  atiras('lemondasiFeltetelek', ALAP_ARAZAS.lemondasiFeltetelek, ALAP_0004.lemondasiFeltetelek),
  `UPDATE foglalasok SET vegleges_level_at = eloleg_megerkezett WHERE eloleg_megerkezett IS NOT NULL AND vegleges_level_at IS NULL`,
];

// Kiemelt időszakok (ünnepek, szünetek) saját árral, és a hétvégi szabály kapcsolója (migrations/0006_kiemelt_idoszakok.sql,
// ugyanez a szöveg). A tol és az ig az időszak első és utolsó éjszakája (mindkettő benne van). Az ar JSON-tömb 1-8 főre
// (index = létszám - 1, null: nincs ár), ugyanolyan formában, mint az arHetkoznap. A min_ej NULL, ha nincs legkevesebb
// éjszaka. A törlés puha (torolve_at). Az átfedést az admin végpont tiltja.
export const SEMA_0006 = [
  `CREATE TABLE IF NOT EXISTS kiemelt_idoszakok (id TEXT PRIMARY KEY, nev TEXT NOT NULL, tol TEXT NOT NULL, ig TEXT NOT NULL, ar TEXT NOT NULL, min_ej INTEGER CHECK (min_ej IS NULL OR min_ej BETWEEN 1 AND 30), letrehozva INTEGER NOT NULL, modositva INTEGER NOT NULL, torolve_at INTEGER, CHECK (tol <= ig))`,
  `CREATE INDEX IF NOT EXISTS kiemelt_idoszakok_idoszak ON kiemelt_idoszakok (torolve_at, ig, tol)`,
  ...alapSorok({ hetvegeEgyutt: true }),
];

const ALTER_RE = /^ALTER TABLE (\w+) ADD COLUMN (\w+)/;

/**
 * A bővítések (0002, 0003, 0005) oszlopainak hozzáadása, ha hiányoznak. Az SQLite-ban nincs ADD COLUMN IF NOT EXISTS, ezért
 * előbb megnézzük a meglévő oszlopokat. Ha egy másik isolate közben hozzáadta ugyanazt, a „duplicate column” hibát elnyeljük.
 */
export async function bovitesFuttat(db) {
  const osszes = [...BOVITES, ...BOVITES_0003, ...BOVITES_0005];
  const tablak = [...new Set(osszes.map((s) => ALTER_RE.exec(s)[1]))];
  const meglevo = new Map();
  for (const t of tablak) {
    const r = await db.prepare(`SELECT name FROM pragma_table_info(?)`).bind(t).all();
    meglevo.set(t, new Set((r.results || []).map((x) => x.name)));
  }
  for (const s of osszes) {
    const [, tabla, oszlop] = ALTER_RE.exec(s);
    if (meglevo.get(tabla).has(oszlop)) continue;
    try {
      await db.prepare(s).run();
    } catch (e) {
      if (!/duplicate column/i.test(String(e && e.message))) throw e;
    }
  }
}

const kesz = new WeakSet();

export async function sema(db) {
  if (kesz.has(db)) return;
  await db.batch([...SEMA, ...SEMA_0006].map((s) => db.prepare(s)));
  await bovitesFuttat(db);
  await db.batch([...ARAZAS_ALAP_SOROK, ...FRISSITES_0004, ...FRISSITES_0005].map((s) => db.prepare(s)));
  kesz.add(db);
}
