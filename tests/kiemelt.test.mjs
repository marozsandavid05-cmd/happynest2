// Kiemelt időszakok (ünnepek, szünetek) saját árral, a legkevesebb éjszaka és a hétvégi szabály (a péntek és a szombat
// éjszaka csak együtt foglalható). Előbb a tiszta függvények, utána a végpontok valódi SQLite-on (a D1 utánzatán át).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { d1Utanzat } from './d1-utanzat.mjs';
import { ALAP_ARAZAS, arSzamol, szabalyEllenoriz, kiemeltEllenoriz, kiemeltAtfedes } from '../functions/_lib/arazas.js';
import { arSorok } from '../functions/_lib/levelek.js';
import { onRequest as arVegpont } from '../functions/api/ar.js';
import { onRequest as arlistaVegpont } from '../functions/api/arlista.js';
import { onRequest as foglalasVegpont } from '../functions/api/foglalas.js';
import { onRequest as adminKapu } from '../functions/api/admin/_middleware.js';
import { onRequest as admin } from '../functions/api/admin/[[ut]].js';
import { budapestiMa, napHozzaad } from '../functions/_lib/datum.js';

const B = { ...structuredClone(ALAP_ARAZAS), minEj: 1 };
// 2 főre 70 000 Ft/éj, 1-7 főre kitöltve
const KAR_AR = [70000, 70000, 80000, 90000, 100000, 110000, 120000, null];
// 2027-12-23 csütörtök, 2027-12-26 vasárnap: a 23., 24., 25. és 26. éjszaka kiemelt
const KARACSONY = { id: 'KTESZT001', nev: 'Karácsony', tol: '2027-12-23', ig: '2027-12-26', ar: KAR_AR, minEj: null };
const szamol = (erkezes, tavozas, kiemelt = [KARACSONY], valt = {}) =>
  arSzamol({ erkezes, tavozas, felnott: 2, gyerekek: [], ...valt }, B, kiemelt);

// ---------------------------------------------------------------- árszámítás

test('kiemelt: az időszakba eső éjszaka az időszak árát kapja a létszám szerint, a hétvégi ár helyett', () => {
  const a = szamol('2027-12-24', '2027-12-26');
  assert.deepEqual(a.ejszakak, [
    { datum: '2027-12-24', tipus: 'kiemelt', ar: 70000, idoszak: 'Karácsony' },
    { datum: '2027-12-25', tipus: 'kiemelt', ar: 70000, idoszak: 'Karácsony' },
  ]);
  assert.equal(a.osszesen, 140000);
  assert.equal(szamol('2027-12-24', '2027-12-26', [KARACSONY], { felnott: 5 }).osszesen, 200000);
});

test('kiemelt: az időszak szélén (az első és az utolsó éjszaka benne van, az előtte és utána lévő nem)', () => {
  const a = szamol('2027-12-22', '2027-12-28');
  assert.deepEqual(a.ejszakak.map((e) => [e.datum, e.tipus, e.ar]), [
    ['2027-12-22', 'hetkoznap', 45000],
    ['2027-12-23', 'kiemelt', 70000],
    ['2027-12-24', 'kiemelt', 70000],
    ['2027-12-25', 'kiemelt', 70000],
    ['2027-12-26', 'kiemelt', 70000],
    ['2027-12-27', 'hetkoznap', 45000],
  ]);
  assert.equal(a.osszesen, 45000 + 4 * 70000 + 45000);
});

test('kiemelt: vegyes foglalás (részben kiemelt, részben normál, hétvégével), a gyerek-felár és az előleg változatlan', () => {
  // 2027-12-17 péntek: pén, szo (hétvége), vas, hét, kedd, sze (hétköznap), 23-26 kiemelt
  const a = szamol('2027-12-17', '2027-12-27', [KARACSONY], { gyerekek: [7] });
  const tipusok = a.ejszakak.map((e) => e.tipus);
  assert.deepEqual(tipusok, ['hetvege', 'hetvege', 'hetkoznap', 'hetkoznap', 'hetkoznap', 'hetkoznap', 'kiemelt', 'kiemelt', 'kiemelt', 'kiemelt']);
  const ejAr = 2 * 50000 + 4 * 45000 + 4 * 70000;
  assert.equal(a.gyerekFelar, 10 * 8000);
  assert.equal(a.osszesen, ejAr + 80000);
  assert.equal(a.eloleg, Math.round(a.osszesen / 2));
  assert.equal(a.maradek, a.osszesen - a.eloleg);
});

test('kiemelt: ha az időszakban nincs ár a létszámra, nem adunk árat (nem esik vissza a normál árra)', () => {
  const hianyos = { ...KARACSONY, ar: [70000, 70000, null, null, null, null, null, null] };
  assert.throws(() => szamol('2027-12-24', '2027-12-26', [hianyos], { felnott: 3 }), (e) => e.extra.mezo === 'felnott');
  assert.equal(szamol('2027-12-24', '2027-12-26', [hianyos]).osszesen, 140000);
});

test('kiemelt: a levél árrészletezése az időszak nevével csoportosít', () => {
  const sorok = arSorok({ ...szamol('2027-12-22', '2027-12-28'), elolegSzazalek: 50 });
  assert.deepEqual(sorok[0], ['2 hétköznapi éjszaka', '2 × 45\u00a0000\u00a0Ft = 90\u00a0000\u00a0Ft']);
  assert.deepEqual(sorok[1], ['4 éjszaka (Karácsony)', '4 × 70\u00a0000\u00a0Ft = 280\u00a0000\u00a0Ft']);
});

// ---------------------------------------------------------------- legkevesebb éjszaka (min_ej)

test('min_ej: a kiemelt időszakot érintő foglalás legalább ennyi éjszakás legyen, a hibaüzenet az időszak nevével', () => {
  const k = [{ ...KARACSONY, minEj: 3 }];
  const hiba = (erkezes, tavozas) => {
    try { szabalyEllenoriz({ erkezes, tavozas }, { ...B, hetvegeEgyutt: false }, k); return null; } catch (e) { return [e.message, e.extra.mezo]; }
  };
  assert.deepEqual(hiba('2027-12-24', '2027-12-26'), ['Ebben az időszakban (Karácsony) legalább 3 éjszakára lehet foglalni.', 'tavozas']);
  assert.deepEqual(hiba('2027-12-21', '2027-12-24'), null, 'három éjszaka, ebből egy kiemelt');
  assert.deepEqual(hiba('2027-12-22', '2027-12-24'), ['Ebben az időszakban (Karácsony) legalább 3 éjszakára lehet foglalni.', 'tavozas']);
  assert.deepEqual(hiba('2027-12-26', '2027-12-27'), ['Ebben az időszakban (Karácsony) legalább 3 éjszakára lehet foglalni.', 'tavozas'], 'az utolsó éjszaka is érinti');
  assert.deepEqual(hiba('2027-12-27', '2027-12-28'), null, 'a távozás napja után nem érinti');
  assert.deepEqual(hiba('2027-12-20', '2027-12-23'), null, 'a 23-i távozás előtti éjszakák még nem kiemeltek');
  assert.deepEqual(hiba('2027-12-23', '2027-12-26'), null);
  assert.deepEqual(hiba('2027-12-24', '2027-12-25'), ['Ebben az időszakban (Karácsony) legalább 3 éjszakára lehet foglalni.', 'tavozas']);
});

// ---------------------------------------------------------------- hétvégi szabály

test('hétvége: a péntek és a szombat éjszaka csak együtt foglalható (2027-11-05 péntek)', () => {
  const UZ = 'Hétvégén a péntek és a szombat éjszaka csak együtt foglalható.';
  const hiba = (erkezes, tavozas, b = B, k = []) => {
    try { szabalyEllenoriz({ erkezes, tavozas }, b, k); return null; } catch (e) { return [e.message, e.extra.mezo]; }
  };
  assert.equal(B.hetvegeEgyutt, true, 'az alapérték BE');
  assert.deepEqual(hiba('2027-11-05', '2027-11-06'), [UZ, 'tavozas'], 'csak péntek');
  assert.deepEqual(hiba('2027-11-06', '2027-11-07'), [UZ, 'tavozas'], 'csak szombat');
  assert.equal(hiba('2027-11-05', '2027-11-07'), null, 'péntek és szombat');
  assert.deepEqual(hiba('2027-11-04', '2027-11-06'), [UZ, 'tavozas'], 'csütörtök és péntek');
  assert.equal(hiba('2027-11-05', '2027-11-08'), null, 'péntektől hétfőig');
  assert.equal(hiba('2027-11-04', '2027-11-07'), null, 'csütörtöktől vasárnapig');
  assert.deepEqual(hiba('2027-11-06', '2027-11-09'), [UZ, 'tavozas'], 'szombattól keddig');
  assert.equal(hiba('2027-11-01', '2027-11-05'), null, 'hétköznapok, a pénteki távozás rendben');
  assert.equal(hiba('2027-11-05', '2027-11-06', { ...B, hetvegeEgyutt: false }), null, 'kikapcsolva csak a péntek is rendben');
  // kiemelt időszakban is érvényes, a min_ej mellett
  const k = [{ ...KARACSONY, minEj: 1 }];
  assert.deepEqual(hiba('2027-12-24', '2027-12-25', B, k), [UZ, 'tavozas']);
  assert.equal(hiba('2027-12-24', '2027-12-26', B, k), null);
});

// ---------------------------------------------------------------- az admin adatainak ellenőrzése

test('kiemelt ellenőrzés: név, dátumok, ár a legnagyobb létszámig, legkevesebb éjszaka', () => {
  const jo = { nev: '  Karácsony ', tol: '2027-12-23', ig: '2027-12-26', ar: [70000, '70000', 80000, 90000, 100000, 110000, 120000], minEj: '3' };
  assert.deepEqual(kiemeltEllenoriz(jo, { maxVendeg: 7 }), { nev: 'Karácsony', tol: '2027-12-23', ig: '2027-12-26', ar: KAR_AR, minEj: 3 });
  assert.equal(kiemeltEllenoriz({ ...jo, minEj: '' }, { maxVendeg: 7 }).minEj, null);
  const mezo = (valt) => { try { kiemeltEllenoriz({ ...jo, ...valt }, { maxVendeg: 7 }); return null; } catch (e) { return e.extra.mezo; } };
  assert.equal(mezo({ nev: ' ' }), 'nev');
  assert.equal(mezo({ tol: '2027-02-30' }), 'tol');
  assert.equal(mezo({ ig: '' }), 'ig');
  assert.equal(mezo({ ig: '2027-12-22' }), 'ig');
  assert.equal(mezo({ ar: [70000, 70000, 80000] }), 'ar');
  assert.equal(mezo({ ar: [70000, -1, 80000, 90000, 100000, 110000, 120000] }), 'ar');
  assert.equal(mezo({ minEj: 0 }), 'minEj');
  assert.equal(mezo({ minEj: 2.5 }), 'minEj');
});

test('kiemelt átfedés: közös éjszaka tiltott, a szomszédos (érintkező) időszak rendben, önmagát nem vizsgálja', () => {
  const lista = [KARACSONY];
  assert.equal(kiemeltAtfedes({ tol: '2027-12-26', ig: '2027-12-31' }, lista)?.nev, 'Karácsony');
  assert.equal(kiemeltAtfedes({ tol: '2027-12-20', ig: '2027-12-23' }, lista)?.nev, 'Karácsony');
  assert.equal(kiemeltAtfedes({ tol: '2027-12-24', ig: '2027-12-24' }, lista)?.nev, 'Karácsony');
  assert.equal(kiemeltAtfedes({ tol: '2027-12-27', ig: '2027-12-31' }, lista), null);
  assert.equal(kiemeltAtfedes({ tol: '2027-12-20', ig: '2027-12-22' }, lista), null);
  assert.equal(kiemeltAtfedes({ id: 'KTESZT001', tol: '2027-12-22', ig: '2027-12-27' }, lista), null);
});

// ---------------------------------------------------------------- migráció

test('a 0006-os migráció pontosan a kódbeli utasításokat tartalmazza', async () => {
  const { SEMA, SEMA_0006 } = await import('../functions/_lib/sema.js');
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const sql = readFileSync(new URL('../migrations/0006_kiemelt_idoszakok.sql', import.meta.url), 'utf8')
    .split('\n').filter((s) => !s.trim().startsWith('--')).join('\n').split(';').map(norm).filter(Boolean);
  assert.deepEqual(sql, SEMA_0006.map(norm));
  const db = d1Utanzat();
  for (const s of SEMA) await db.prepare(s).run();
  for (const s of SEMA_0006) await db.prepare(s).run();
  for (const s of SEMA_0006) await db.prepare(s).run();
  assert.equal(await db.prepare(`SELECT ertek FROM beallitasok WHERE kulcs = 'hetvegeEgyutt'`).first('ertek'), 'true');
});

// ---------------------------------------------------------------- végpontok

const ORIGIN = 'http://localhost:8788';
const MA = budapestiMa();
const hetNapja = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
// az első csütörtök legalább 40 nap múlva
const CSUT = (() => { let d = napHozzaad(MA, 40); while (hetNapja(d) !== 4) d = napHozzaad(d, 1); return d; })();
const csut = (n) => napHozzaad(CSUT, n);
const kornyezet = () => ({ DB: d1Utanzat(), DEV_EMAIL: 'david.teszt@example.com' });

function ctx(env, { method = 'GET', ut, body, params = {} }) {
  const headers = new Headers({ 'CF-Connecting-IP': '203.0.113.9', Origin: ORIGIN });
  let b;
  if (body !== undefined) { headers.set('Content-Type', 'application/json'); b = JSON.stringify(body); }
  return { request: new Request(`${ORIGIN}${ut}`, { method, headers, body: b }), env, params, data: {}, waitUntil: () => {}, next: async () => new Response('') };
}
async function adminHiv(env, method, ut, body) {
  const c = ctx(env, { method, ut, body, params: { ut: ut.replace(/^\/api\/admin\/?/, '').split('/').filter(Boolean) } });
  c.next = () => admin(c);
  return adminKapu(c);
}
const ar = async (env, body) => (await arVegpont(ctx(env, { method: 'POST', ut: '/api/ar', body }))).json();
const foglal = (env, valt) => foglalasVegpont(ctx(env, { method: 'POST', ut: '/api/foglalas', body: {
  nev: 'David teszt', email: 'david.teszt@example.com', telefon: '06 20 123 4567', felnott: 2, gyerekek: [], kutya: false,
  uzenet: '', adatkezeles: true, aszf: true, weboldal: '', erkezesIdo: '16:30', kozlekedes: 'auto', autok: 1,
  kutyaInfo: '', alkalom: '', szamlazasNev: '', szamlazasCim: '', ...valt,
} }));
const ujKiemelt = (env, valt = {}) => adminHiv(env, 'POST', '/api/admin/kiemelt', {
  nev: 'Őszi szünet', tol: csut(1), ig: csut(2), ar: [60000, 60000, 70000, 80000, 90000, 100000, 110000], minEj: '', ...valt,
});

test('admin: kiemelt időszak felvétele, listája az áttekintésben, módosítása, átfedés 409, törlése', async () => {
  const env = kornyezet();
  const r = await ujKiemelt(env);
  assert.equal(r.status, 201);
  const { id } = await r.json();
  assert.match(id, /^K[A-Z0-9]{8}$/);
  let att = await (await adminHiv(env, 'GET', '/api/admin/attekintes')).json();
  assert.deepEqual(att.kiemelt, [{ id, nev: 'Őszi szünet', tol: csut(1), ig: csut(2), ar: [60000, 60000, 70000, 80000, 90000, 100000, 110000, null], minEj: null }]);

  const atfed = await ujKiemelt(env, { nev: 'Karácsony', tol: csut(2), ig: csut(5) });
  assert.equal(atfed.status, 409);
  assert.match((await atfed.json()).hiba, /^Ez az időszak átfedi ezt: Őszi szünet \(/);

  assert.equal((await ujKiemelt(env, { nev: 'Karácsony', tol: csut(3), ig: csut(5) })).status, 201, 'érintkező időszak rendben');
  const mod = await adminHiv(env, 'PUT', `/api/admin/kiemelt/${id}`, { nev: 'Őszi szünet', tol: csut(0), ig: csut(2), ar: [61000, 61000, 70000, 80000, 90000, 100000, 110000], minEj: 2 });
  assert.equal(mod.status, 200);
  assert.equal((await adminHiv(env, 'PUT', `/api/admin/kiemelt/${id}`, { nev: 'Őszi szünet', tol: csut(0), ig: csut(3), ar: [61000, 61000, 70000, 80000, 90000, 100000, 110000] })).status, 409);
  att = await (await adminHiv(env, 'GET', '/api/admin/attekintes')).json();
  assert.deepEqual(att.kiemelt.map((k) => [k.nev, k.tol, k.ar[0], k.minEj]), [['Őszi szünet', csut(0), 61000, 2], ['Karácsony', csut(3), 60000, null]]);

  assert.equal((await adminHiv(env, 'DELETE', `/api/admin/kiemelt/${id}`)).status, 200);
  assert.equal((await adminHiv(env, 'DELETE', `/api/admin/kiemelt/${id}`)).status, 404);
  att = await (await adminHiv(env, 'GET', '/api/admin/attekintes')).json();
  assert.deepEqual(att.kiemelt.map((k) => k.nev), ['Karácsony']);
  assert.equal((await adminHiv(env, 'POST', '/api/admin/kiemelt', { nev: 'X', tol: csut(9), ig: csut(9), ar: [1] })).status, 400);
});

test('/api/ar: vegyes foglalás (hétköznap, kiemelt, hétvége) helyes összeggel és az időszak nevével', async () => {
  const env = kornyezet();
  // csütörtök és péntek éjszakája kiemelt, a szombat hétvégi, a vasárnap hétköznapi
  await ujKiemelt(env, { tol: CSUT, ig: csut(1) });
  const j = await ar(env, { erkezes: CSUT, tavozas: csut(4), felnott: 2, gyerekek: [] });
  assert.equal(j.ervenyes, true);
  assert.deepEqual(j.ejszakak, [
    { datum: CSUT, tipus: 'kiemelt', ar: 60000, idoszak: 'Őszi szünet' },
    { datum: csut(1), tipus: 'kiemelt', ar: 60000, idoszak: 'Őszi szünet' },
    { datum: csut(2), tipus: 'hetvege', ar: 50000 },
    { datum: csut(3), tipus: 'hetkoznap', ar: 45000 },
  ]);
  assert.equal(j.osszesen, 215000);
  assert.equal(j.eloleg, 107500);
});

test('/api/ar és /api/foglalas: min_ej és a hétvégi szabály: az ár látszik, de nem foglalható; az admin kézi foglalása kivétel', async () => {
  const env = kornyezet();
  await ujKiemelt(env, { tol: csut(1), ig: csut(2), minEj: 3 });
  let j = await ar(env, { erkezes: csut(1), tavozas: csut(3), felnott: 2, gyerekek: [] });
  assert.equal(j.ervenyes, false);
  assert.equal(j.hiba, 'Ebben az időszakban (Őszi szünet) legalább 3 éjszakára lehet foglalni.');
  assert.equal(j.osszesen, 120000, 'az ár látszik');
  let f = await foglal(env, { erkezes: csut(1), tavozas: csut(3) });
  assert.equal(f.status, 400);
  assert.equal((await f.json()).hiba, 'Ebben az időszakban (Őszi szünet) legalább 3 éjszakára lehet foglalni.');
  assert.equal((await foglal(env, { erkezes: CSUT, tavozas: csut(3) })).status, 201);

  // csak péntek, kiemelt nélküli héten
  j = await ar(env, { erkezes: csut(8), tavozas: csut(9), felnott: 2, gyerekek: [] });
  assert.equal(j.ervenyes, false);
  assert.equal(j.hiba, 'Hétvégén a péntek és a szombat éjszaka csak együtt foglalható.');
  assert.equal(j.mezo, 'tavozas');
  f = await foglal(env, { erkezes: csut(8), tavozas: csut(9) });
  assert.equal(f.status, 400);
  assert.equal((await adminHiv(env, 'POST', '/api/admin/foglalas', { nev: 'David teszt', erkezes: csut(8), tavozas: csut(9) })).status, 201, 'telefonos kivétel');

  // a kapcsoló kikapcsolva: csak a szombat is foglalható
  assert.equal((await adminHiv(env, 'PUT', '/api/admin/beallitasok', { hetvegeEgyutt: false })).status, 200);
  j = await ar(env, { erkezes: csut(16), tavozas: csut(17), felnott: 2, gyerekek: [] });
  assert.equal(j.ervenyes, true);
  assert.equal((await foglal(env, { erkezes: csut(16), tavozas: csut(17) })).status, 201);
});

test('/api/arlista: a jövőbeli kiemelt időszakok (a múltbeli nem) és a hétvégi kapcsoló állása', async () => {
  const env = kornyezet();
  await ujKiemelt(env, { nev: 'Karácsony', tol: csut(10), ig: csut(12), minEj: 2 });
  await ujKiemelt(env, { nev: 'Húsvét', tol: csut(1), ig: csut(2) });
  await ujKiemelt(env, { nev: 'Tavaszi szünet', tol: napHozzaad(MA, -20), ig: napHozzaad(MA, -15) });
  const lista = async () => (await arlistaVegpont(ctx(env, { ut: '/api/arlista' }))).json();
  let j = await lista();
  assert.equal(j.hetvegeEgyutt, true);
  assert.deepEqual(j.kiemelt, [
    { nev: 'Húsvét', tol: csut(1), ig: csut(2), ar: { 1: 60000, 2: 60000, 3: 70000, 4: 80000, 5: 90000, 6: 100000, 7: 110000 }, minEj: null },
    { nev: 'Karácsony', tol: csut(10), ig: csut(12), ar: { 1: 60000, 2: 60000, 3: 70000, 4: 80000, 5: 90000, 6: 100000, 7: 110000 }, minEj: 2 },
  ]);
  await adminHiv(env, 'PUT', '/api/admin/beallitasok', { hetvegeEgyutt: false, maxVendeg: 6, arHetvege: [52000, 52000, 65000, 75000, 84000, 90000, null] });
  j = await lista();
  assert.equal(j.hetvegeEgyutt, false);
  assert.deepEqual(Object.keys(j.kiemelt[0].ar), ['1', '2', '3', '4', '5', '6']);
});
