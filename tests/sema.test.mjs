// A migrations/*.sql és a kódban lévő séma (functions/_lib/sema.js) egyezik, és a séma idempotens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SEMA, BOVITES, sema, bovitesFuttat } from '../functions/_lib/sema.js';
import { d1Utanzat } from './d1-utanzat.mjs';

const norm = (s) => s.replace(/\s+/g, ' ').trim();

test('a migráció pontosan a kódbeli séma utasításait tartalmazza', () => {
  const sql = readFileSync(new URL('../migrations/0001_alap.sql', import.meta.url), 'utf8')
    .split('\n').filter((s) => !s.trim().startsWith('--')).join('\n');
  const utasitasok = sql.split(';').map(norm).filter(Boolean);
  assert.deepEqual(utasitasok, SEMA.map(norm));
});

test('a 0002-es migráció pontosan a kódbeli bővítés utasításait tartalmazza', () => {
  const sql = readFileSync(new URL('../migrations/0002_foglalasi_reszletek.sql', import.meta.url), 'utf8')
    .split('\n').filter((s) => !s.trim().startsWith('--')).join('\n');
  const utasitasok = sql.split(';').map(norm).filter(Boolean);
  assert.deepEqual(utasitasok, BOVITES.map(norm));
  assert.equal(BOVITES.length, 16, 'nyolc új oszlop a keresek és a foglalasok táblában');
});

const UJ_OSZLOPOK = ['erkezes_ido', 'kozlekedes', 'autok', 'gyerek_eletkor', 'kutya_info', 'alkalom', 'szamlazas_nev', 'szamlazas_cim'];
const oszlopok = async (db, tabla) => (await db.prepare(`SELECT name FROM pragma_table_info('${tabla}')`).all()).results.map((r) => r.name);

test('régi (0001-es) adatbázis: a sema() hozzáadja az új oszlopokat, a meglévő sor megmarad, üres értékekkel', async () => {
  const db = d1Utanzat();
  await db.batch(SEMA.map((s) => db.prepare(s)));
  await db.prepare(`INSERT INTO keresek (id, nev, email, telefon, erkezes, tavozas, felnott, letrehozva, modositva)
    VALUES ('REGI0001', 'David teszt', 'david.teszt@example.com', '+36201234567', '2027-01-05', '2027-01-07', 2, 1, 1)`).run();
  await db.prepare(`INSERT INTO foglalasok (id, nev, erkezes, tavozas, forras, letrehozva, modositva)
    VALUES ('REGI0002', 'David teszt', '2027-02-05', '2027-02-07', 'kezi', 1, 1)`).run();
  await sema(db);
  for (const t of ['keresek', 'foglalasok']) {
    const o = await oszlopok(db, t);
    for (const uj of UJ_OSZLOPOK) assert.ok(o.includes(uj), `${t}.${uj}`);
  }
  const k = await db.prepare(`SELECT * FROM keresek WHERE id = 'REGI0001'`).first();
  assert.equal(k.nev, 'David teszt');
  assert.equal(k.erkezes_ido, null);
  assert.equal(k.kozlekedes, null);
  assert.equal(k.autok, null);
  assert.equal(k.gyerek_eletkor, '');
  assert.equal(k.szamlazas_cim, '');
  assert.equal((await db.prepare(`SELECT nev FROM foglalasok WHERE id = 'REGI0002'`).first()).nev, 'David teszt');
});

test('a bővítés ismételten futtatva sem hibázik (két isolate egyszerre is futtathatja)', async () => {
  const db = d1Utanzat();
  await sema(db);
  await bovitesFuttat(db);
  const o = await oszlopok(db, 'keresek');
  assert.equal(o.filter((x) => x === 'erkezes_ido').length, 1);
  // ha a részleges állapotban csak néhány oszlop van meg, a hiányzók akkor is létrejönnek
  const db2 = d1Utanzat();
  await db2.batch(SEMA.map((s) => db2.prepare(s)));
  await db2.prepare(BOVITES[0]).run();
  await bovitesFuttat(db2);
  for (const uj of UJ_OSZLOPOK) assert.ok((await oszlopok(db2, 'keresek')).includes(uj), uj);
});

test('az új oszlopok korlátai: közlekedés csak a három érték, autó 0 és 4 között', async () => {
  const db = d1Utanzat();
  await sema(db);
  const beszur = (kozl, autok) => db.prepare(`INSERT INTO keresek (id, nev, email, telefon, erkezes, tavozas, felnott, kozlekedes, autok, letrehozva, modositva)
    VALUES (?, 'David teszt', 'd@example.com', '+36201234567', '2027-01-05', '2027-01-07', 2, ?, ?, 1, 1)`).bind(`K${Math.random().toString(36).slice(2, 9).toUpperCase()}`, kozl, autok).run();
  await beszur('auto', 4);
  await beszur(null, null);
  await assert.rejects(beszur('busz', 0), /CHECK/);
  await assert.rejects(beszur('auto', 5), /CHECK/);
});

test('a séma kétszer futtatva sem hibázik, és a meglévő adat megmarad', async () => {
  const db = d1Utanzat();
  await sema(db);
  await db.prepare(`INSERT INTO beallitasok (kulcs, ertek, modositva) VALUES ('minEj', '2', 1)`).run();
  await db.batch(SEMA.map((s) => db.prepare(s)));
  assert.equal(await db.prepare(`SELECT ertek FROM beallitasok WHERE kulcs = 'minEj'`).first('ertek'), '2');
});

test('az ejszakak tábla elsődleges kulcsa megakadályozza a kettős foglalást', async () => {
  const db = d1Utanzat();
  await sema(db);
  await db.prepare(`INSERT INTO ejszakak (ejszaka, forras) VALUES ('2027-01-05', 'f:A')`).run();
  await assert.rejects(db.prepare(`INSERT INTO ejszakak (ejszaka, forras) VALUES ('2027-01-05', 'f:B')`).run(), /UNIQUE/);
});

const BELSO_UTAK = ['/tests/vegpontok.test.mjs', '/functions/_lib/sema.js', '/migrations/0001_alap.sql', '/migrations/0002_foglalasi_reszletek.sql', '/workers/ical-cron/wrangler.toml',
  '/package.json', '/package-lock.json', '/wrangler.toml', '/.dev.vars', '/.gitignore', '/README-FOGLALO.md', '/ekezet-jelentes.json',
  '/.git/config', '/.wrangler/cache/cf.json', '/node_modules/x/index.js'];

test('belső fájlok 404-et kapnak, a statikus oldal és az API átmegy', async () => {
  const { onRequest } = await import('../functions/_middleware.js');
  const hiv = (ut) => onRequest({ request: new Request(`http://localhost:8788${ut}`), next: async () => new Response('ok') });
  for (const ut of [...BELSO_UTAK, '/%2E%64ev.vars']) {
    assert.equal((await hiv(ut)).status, 404, ut);
  }
  for (const ut of ['/', '/foglaltsag.html', '/api/naptar', '/admin/', '/css/hn.css']) {
    assert.equal((await hiv(ut)).status, 200, ut);
  }
});

// A Pages a statikus fájlt a Functions nélkül szolgálja ki, ha az útja nincs az _routes.json include-listáján:
// ilyenkor a fenti middleware le sem fut. Minden belső útnak benne kell lennie.
test('az _routes.json minden belső utat a Functions alá küld, a statikus mappákat nem', () => {
  const { include, exclude } = JSON.parse(readFileSync(new URL('../_routes.json', import.meta.url), 'utf8'));
  // a Pages-minta: a csillag bármilyen karaktersort jelent (perjelet is), minden más betű szerint értendő
  const illik = (minta, ut) => {
    const darabok = minta.split('*');
    if (darabok.length === 1) return minta === ut;
    let poz = 0;
    for (const [i, d] of darabok.entries()) {
      if (i === 0) { if (!ut.startsWith(d)) return false; poz = d.length; continue; }
      if (i === darabok.length - 1) return ut.length - d.length >= poz && ut.endsWith(d);
      const talalat = ut.indexOf(d, poz);
      if (talalat < 0) return false;
      poz = talalat + d.length;
    }
    return false;
  };
  const funkcio = (ut) => include.some((m) => illik(m, ut)) && !exclude.some((m) => illik(m, ut));
  for (const ut of BELSO_UTAK) assert.ok(funkcio(ut), `${ut} nincs az _routes.json include-listáján`);
  // az oldalak is a kapun mennek át (www → apex, HSTS, noindex a pages.dev címen)
  for (const ut of ['/', '/foglaltsag', '/foglaltsag.html', '/robots.txt', '/nincs-ilyen']) assert.ok(funkcio(ut), ut);
  for (const ut of ['/css/hn.css', '/js/hn.js', '/media/x.jpg', '/fonts/x.woff2', '/admin', '/admin/', '/admin/admin.js']) assert.ok(!funkcio(ut), ut);
  assert.ok(funkcio('/api/naptar'));
});

test('a 0003-as migráció pontosan a kódbeli árazás-bővítés utasításait tartalmazza, az akkori alapárakkal', async () => {
  const { BOVITES_0003, ARAZAS_SOROK_0003 } = await import('../functions/_lib/sema.js');
  const sql = readFileSync(new URL('../migrations/0003_azonnali_foglalas.sql', import.meta.url), 'utf8')
    .split('\n').filter((s) => !s.trim().startsWith('--')).join('\n');
  const utasitasok = sql.split(';').map(norm).filter(Boolean);
  assert.deepEqual(utasitasok, [...BOVITES_0003, ...ARAZAS_SOROK_0003].map(norm));
  assert.ok(utasitasok.some((s) => s.includes(`'arHetkoznap', '[45000,45000,60000,70000,78000,85000,90000,null]'`)));
});

test('régi (0002-es) adatbázis: a sema() hozzáadja az árazás oszlopait és az alapárakat, a meglévő beállítást nem írja felül', async () => {
  const { BOVITES_0003 } = await import('../functions/_lib/sema.js');
  const db = d1Utanzat();
  await db.batch(SEMA.map((s) => db.prepare(s)));
  await db.batch(BOVITES.map((s) => db.prepare(s)));
  await db.prepare(`INSERT INTO beallitasok (kulcs, ertek, modositva) VALUES ('elolegSzazalek', '30', 1)`).run();
  await db.prepare(`INSERT INTO foglalasok (id, nev, erkezes, tavozas, forras, letrehozva, modositva)
    VALUES ('REGI0003', 'David teszt', '2027-02-05', '2027-02-07', 'kezi', 1, 1)`).run();
  await sema(db);
  const o = await oszlopok(db, 'foglalasok');
  for (const s of BOVITES_0003) assert.ok(o.includes(/ADD COLUMN (\w+)/.exec(s)[1]), s);
  const f = await db.prepare(`SELECT * FROM foglalasok WHERE id = 'REGI0003'`).first();
  assert.equal(f.osszesen, null);
  assert.equal(f.lemondva_at, null);
  assert.equal(f.ar_reszletek, '');
  assert.equal(await db.prepare(`SELECT ertek FROM beallitasok WHERE kulcs = 'elolegSzazalek'`).first('ertek'), '30');
  assert.equal(await db.prepare(`SELECT ertek FROM beallitasok WHERE kulcs = 'maxVendeg'`).first('ertek'), '7');
});

// ---------------------------------------------------------------- 0004: az ügyfél 2026-12-18-i válaszai

const sqlUtasitasok = (fajl) => readFileSync(new URL(`../migrations/${fajl}`, import.meta.url), 'utf8')
  .split('\n').filter((s) => !s.trim().startsWith('--')).join('\n').split(';').map(norm).filter(Boolean);

test('a 0004-es migráció pontosan a kódbeli frissítés utasításait tartalmazza, és csak az érintetlen alapértéket írja át', async () => {
  const { FRISSITES_0004 } = await import('../functions/_lib/sema.js');
  const utasitasok = sqlUtasitasok('0004_ugyfel_alapertekek.sql');
  assert.deepEqual(utasitasok, FRISSITES_0004.map(norm));
  for (const s of utasitasok) assert.match(s, /^(UPDATE beallitasok SET ertek = .* WHERE kulcs = '\w+' AND modositva = 0 AND ertek = .*|INSERT OR IGNORE INTO beallitasok .*)$/, s);
});

const ertek = async (db, kulcs) => JSON.parse(await db.prepare('SELECT ertek FROM beallitasok WHERE kulcs = ?').bind(kulcs).first('ertek'));

test('0003-as alapértékekkel futó adatbázis: a 0004 (a migrációs fájl) átírja a lemondást és a bankszámlát, az admin által módosítottat nem', async () => {
  const { BOVITES_0003, ARAZAS_SOROK_0003 } = await import('../functions/_lib/sema.js');
  const { ALAP_ARAZAS } = await import('../functions/_lib/arazas.js');
  const alap = async () => {
    const db = d1Utanzat();
    await db.batch([...SEMA, ...BOVITES, ...BOVITES_0003, ...ARAZAS_SOROK_0003].map((s) => db.prepare(s)));
    return db;
  };
  const futtat = (db) => db.batch(sqlUtasitasok('0004_ugyfel_alapertekek.sql').map((s) => db.prepare(s)));

  const db = await alap();
  assert.equal(await ertek(db, 'bankszamla'), '');
  await futtat(db);
  await futtat(db); // kétszer futtatva is ugyanaz
  assert.equal(await ertek(db, 'bankszamla'), '12072552-02028841-00100000');
  assert.equal(await ertek(db, 'kedvezmenyezett'), 'Rákosa Péter');
  assert.equal(await ertek(db, 'bank'), 'Raiffeisen Bank');
  // a 0004 a 2026-12-18 délutáni szöveget írja be; a mai alapértéket a 0005 állítja be (lásd lent)
  assert.match(await ertek(db, 'lemondasiFeltetelek'), /^Az érkezés előtt legalább 30 nappal .* 14 napon belül .* \(foglaló\) nem jár vissza/);
  assert.notEqual(await ertek(db, 'lemondasiFeltetelek'), ALAP_ARAZAS.lemondasiFeltetelek);

  const kezi = await alap();
  await kezi.prepare(`UPDATE beallitasok SET ertek = '"11773016-11111018-00000000"', modositva = 5 WHERE kulcs = 'bankszamla'`).run();
  await kezi.prepare(`UPDATE beallitasok SET ertek = '"Saját szöveg"', modositva = 5 WHERE kulcs = 'lemondasiFeltetelek'`).run();
  await kezi.prepare(`INSERT INTO beallitasok (kulcs, ertek, modositva) VALUES ('bank', '"OTP Bank"', 5)`).run();
  await futtat(kezi);
  assert.equal(await ertek(kezi, 'bankszamla'), '11773016-11111018-00000000');
  assert.equal(await ertek(kezi, 'lemondasiFeltetelek'), 'Saját szöveg');
  assert.equal(await ertek(kezi, 'bank'), 'OTP Bank');
  assert.equal(await ertek(kezi, 'kedvezmenyezett'), 'Rákosa Péter', 'az érintetlen kedvezményezett frissül');
});

test('0003-as alapértékekkel futó adatbázis: a sema() is elvégzi a 0004-es frissítést; új adatbázisban rögtön az új alapértékek', async () => {
  const { BOVITES_0003, ARAZAS_SOROK_0003 } = await import('../functions/_lib/sema.js');
  const { ALAP_ARAZAS } = await import('../functions/_lib/arazas.js');
  const db = d1Utanzat();
  await db.batch([...SEMA, ...BOVITES, ...BOVITES_0003, ...ARAZAS_SOROK_0003].map((s) => db.prepare(s)));
  await sema(db);
  assert.equal(await ertek(db, 'bankszamla'), '12072552-02028841-00100000');
  assert.equal(await ertek(db, 'lemondasiFeltetelek'), ALAP_ARAZAS.lemondasiFeltetelek);

  const uj = d1Utanzat();
  await sema(uj);
  for (const k of ['bank', 'kedvezmenyezett', 'bankszamla', 'lemondasiFeltetelek', 'gyerekDij', 'gyerekFonek', 'maxVendeg']) {
    assert.deepEqual(await ertek(uj, k), ALAP_ARAZAS[k], k);
  }
});

// ---------------------------------------------------------------- 0005: az ügyfél második válasza (2026-12-18 18:16)

test('a 0005-ös migráció pontosan a kódbeli bővítés és frissítés utasításait tartalmazza', async () => {
  const { BOVITES_0005, FRISSITES_0005 } = await import('../functions/_lib/sema.js');
  const utasitasok = sqlUtasitasok('0005_eloleg_levelek.sql');
  assert.deepEqual(utasitasok, [...BOVITES_0005, ...FRISSITES_0005].map(norm));
  assert.deepEqual(BOVITES_0005.map((s) => /ADD COLUMN (\w+)/.exec(s)[1]), ['eloleg_emlekezteto_at', 'vegleges_level_at']);
  const lemondas = utasitasok.filter((s) => s.includes(`kulcs = 'lemondasiFeltetelek'`));
  assert.equal(lemondas.length, 1);
  assert.match(lemondas[0], /^UPDATE beallitasok SET ertek = .* WHERE kulcs = 'lemondasiFeltetelek' AND modositva = 0 AND ertek = .*$/);
});

test('0004-es alapértékkel futó adatbázis: a 0005 (a fájl és a sema() is) átírja a lemondást, az admin által módosítottat nem', async () => {
  const { BOVITES_0003, ARAZAS_SOROK_0003 } = await import('../functions/_lib/sema.js');
  const { ALAP_ARAZAS } = await import('../functions/_lib/arazas.js');
  const alap = async () => {
    const db = d1Utanzat();
    await db.batch([...SEMA, ...BOVITES, ...BOVITES_0003, ...ARAZAS_SOROK_0003, ...sqlUtasitasok('0004_ugyfel_alapertekek.sql')].map((s) => db.prepare(s)));
    return db;
  };
  const regi = await alap();
  assert.match(await ertek(regi, 'lemondasiFeltetelek'), /\(foglaló\)/, 'a 0004-es szöveg az alap');
  await regi.batch(sqlUtasitasok('0005_eloleg_levelek.sql').map((s) => regi.prepare(s)));
  assert.equal(await ertek(regi, 'lemondasiFeltetelek'), ALAP_ARAZAS.lemondasiFeltetelek);
  assert.ok(!/foglaló/i.test(ALAP_ARAZAS.lemondasiFeltetelek));
  for (const o of ['eloleg_emlekezteto_at', 'vegleges_level_at']) assert.ok((await oszlopok(regi, 'foglalasok')).includes(o), o);

  const sajat = await alap();
  await sajat.prepare(`UPDATE beallitasok SET ertek = '"Saját szöveg"', modositva = 5 WHERE kulcs = 'lemondasiFeltetelek'`).run();
  await sema(sajat);
  assert.equal(await ertek(sajat, 'lemondasiFeltetelek'), 'Saját szöveg');

  const semaval = await alap();
  await sema(semaval);
  assert.equal(await ertek(semaval, 'lemondasiFeltetelek'), ALAP_ARAZAS.lemondasiFeltetelek);
});

test('0005: a korábban jelölt előlegű foglalás vegleges_level_at-et kap (újrajelöléskor ne menjen levél), a jelöletlen nem', async () => {
  const db = d1Utanzat();
  await sema(db);
  await db.prepare(`INSERT INTO foglalasok (id, nev, erkezes, tavozas, forras, letrehozva, modositva, eloleg, eloleg_megerkezett)
    VALUES ('JELOLT01', 'David teszt', '2027-02-05', '2027-02-07', 'keres', 1, 1, 1000, 777), ('JELOLET2', 'David teszt', '2027-03-05', '2027-03-07', 'keres', 1, 1, 1000, NULL)`).run();
  const { FRISSITES_0005 } = await import('../functions/_lib/sema.js');
  await db.batch(FRISSITES_0005.map((s) => db.prepare(s)));
  assert.equal(await db.prepare(`SELECT vegleges_level_at FROM foglalasok WHERE id = 'JELOLT01'`).first('vegleges_level_at'), 777);
  assert.equal(await db.prepare(`SELECT vegleges_level_at FROM foglalasok WHERE id = 'JELOLET2'`).first('vegleges_level_at'), null);
});
