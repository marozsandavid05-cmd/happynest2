// Az azonnali, végleges foglalás végig: POST /api/ar, POST /api/foglalas (és a régi /api/foglalas-keres a mód szerint),
// ütközés, levelek, Google Naptár-esemény, admin: előleg, lemondás, ártábla. Valódi SQLite-on (a D1 utánzatán át).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { d1Utanzat } from './d1-utanzat.mjs';
import { onRequest as arVegpont } from '../functions/api/ar.js';
import { onRequest as arlistaVegpont } from '../functions/api/arlista.js';
import { sema } from '../functions/_lib/sema.js';
import { onRequest as foglalasVegpont } from '../functions/api/foglalas.js';
import { onRequest as foglalasKeres } from '../functions/api/foglalas-keres.js';
import { onRequest as naptar } from '../functions/api/naptar.js';
import { onRequest as adminKapu } from '../functions/api/admin/_middleware.js';
import { onRequest as admin } from '../functions/api/admin/[[ut]].js';
import { budapestiMa, napHozzaad } from '../functions/_lib/datum.js';
import { kivantEsemeny } from '../functions/_lib/gnaptar.js';
import { elolegHatarido } from '../functions/_lib/arazas.js';

const ORIGIN = 'http://localhost:8788';
const MA = budapestiMa();
const nap = (n) => napHozzaad(MA, n);
const hetNapja = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
// az első csütörtök legalább 40 nap múlva: csüt, pén, szo, vas éjszakája = 45 + 50 + 50 + 45 ezer Ft 2 főre
const CSUT = (() => { let d = nap(40); while (hetNapja(d) !== 4) d = napHozzaad(d, 1); return d; })();
const csut = (n) => napHozzaad(CSUT, n);

const kornyezet = (extra = {}) => ({ DB: d1Utanzat(), DEV_EMAIL: 'david.teszt@example.com', ...extra });

function ctx(env, { method = 'GET', ut, body, fejlec = {}, params = {}, ip = '203.0.113.7' }) {
  const headers = new Headers({ 'CF-Connecting-IP': ip, ...fejlec });
  let b;
  if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
    b = JSON.stringify(body);
  }
  return {
    request: new Request(`${ORIGIN}${ut}`, { method, headers, body: b }),
    env, params, data: {}, waitUntil: () => {}, next: async () => new Response('statikus'),
  };
}

const torzs = (valt = {}) => ({
  nev: 'David teszt', email: 'david.teszt@example.com', telefon: '06 20 123 4567',
  erkezes: CSUT, tavozas: csut(4), felnott: 2, gyerekek: [], kutya: false,
  uzenet: '', adatkezeles: true, aszf: true, weboldal: '',
  erkezesIdo: '16:30', kozlekedes: 'auto', autok: 1, kutyaInfo: '', alkalom: '', szamlazasNev: '', szamlazasCim: '', ...valt,
});

const ar = (env, body, fejlec = {}) => arVegpont(ctx(env, { method: 'POST', ut: '/api/ar', body, fejlec }));
const foglal = (env, body, opts = {}) => foglalasVegpont(ctx(env, { method: 'POST', ut: '/api/foglalas', body, ...opts }));
const outbox = async (env) => (await env.DB.prepare('SELECT * FROM outbox ORDER BY id').all()).results;
const allapotok = async (env, tol, ig) => {
  const j = await (await naptar(ctx(env, { ut: `/api/naptar?tol=${tol}&ig=${ig}` }))).json();
  return j.napok.map((n) => n.allapot);
};

async function adminHiv(env, method, ut, body) {
  const utReszek = ut.replace(/^\/api\/admin\/?/, '').split('/').filter(Boolean);
  const c = ctx(env, { method, ut, body, params: { ut: utReszek }, fejlec: { Origin: ORIGIN } });
  c.next = () => admin(c);
  return adminKapu(c);
}

// ---------------------------------------------------------------- POST /api/ar

test('ár: hétköznap és hétvége vegyesen, 2 felnőtt és két gyerek (3 és 7 év), érvényes', async () => {
  const env = kornyezet();
  const r = await ar(env, { erkezes: CSUT, tavozas: csut(4), felnott: 2, gyerekek: [3, 7] });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.deepEqual(j.ejszakak, [
    { datum: CSUT, tipus: 'hetkoznap', ar: 45000 },
    { datum: csut(1), tipus: 'hetvege', ar: 50000 },
    { datum: csut(2), tipus: 'hetvege', ar: 50000 },
    { datum: csut(3), tipus: 'hetkoznap', ar: 45000 },
  ]);
  assert.equal(j.gyerekFelar, 32000);
  assert.equal(j.osszesen, 222000);
  assert.equal(j.eloleg, 111000);
  assert.equal(j.maradek, 111000);
  assert.equal(j.ervenyes, true);
  assert.equal(j.hiba, undefined);
  assert.equal(j.elolegHatarido, elolegHatarido(MA, CSUT));
});

test('ár: 8 fő nem foglalható (ervenyes: false, a mező nevével), idegen originről 403, hibás JSON 400', async () => {
  const env = kornyezet();
  const j = await (await ar(env, { erkezes: CSUT, tavozas: csut(1), felnott: 8, gyerekek: [] })).json();
  assert.equal(j.ervenyes, false);
  assert.equal(j.mezo, 'felnott');
  assert.equal(j.hiba, 'Legfeljebb 7 fő foglalhat online. Nagyobb létszámnál hívj minket: +36 20 372 6984.');
  assert.equal(j.osszesen, 0);
  assert.equal((await ar(env, { erkezes: CSUT, tavozas: csut(1), felnott: 2 }, { Origin: 'https://masik.example' })).status, 403);
  const rossz = await arVegpont({ ...ctx(env, { method: 'POST', ut: '/api/ar' }), request: new Request(`${ORIGIN}/api/ar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' }) });
  assert.equal(rossz.status, 400);
  assert.equal((await arVegpont(ctx(env, { ut: '/api/ar' }))).status, 405);
});

test('ár: foglalt vagy múltbeli időszakra az ár látszik, de nem érvényes; a minimum éjszaka is érvényesül', async () => {
  const env = kornyezet();
  assert.equal((await foglal(env, torzs())).status, 201);
  const j = await (await ar(env, { erkezes: csut(1), tavozas: csut(6), felnott: 2 })).json();
  assert.equal(j.ervenyes, false);
  assert.equal(j.osszesen > 0, true);
  assert.match(j.hiba, /foglalt/);
  const mult = await (await ar(env, { erkezes: nap(-3), tavozas: nap(-1), felnott: 2 })).json();
  assert.equal(mult.ervenyes, false);
  assert.equal(mult.mezo, 'erkezes');
  await adminHiv(env, 'PUT', '/api/admin/beallitasok', { minEj: 2 });
  const egy = await (await ar(env, { erkezes: csut(10), tavozas: csut(11), felnott: 2 })).json();
  assert.equal(egy.ervenyes, false);
  assert.equal(egy.mezo, 'tavozas');
});

// ---------------------------------------------------------------- POST /api/foglalas

test('foglalás: 201, azonnal végleges, a napok foglaltak, a kliens által küldött árat nem fogadjuk el', async () => {
  const env = kornyezet();
  const r = await foglal(env, torzs({ gyerekek: [3, 7], osszesen: 1, eloleg: 1, ar: 1 }));
  assert.equal(r.status, 201);
  const j = await r.json();
  assert.match(j.azonosito, /^[A-Z0-9]{8}$/);
  assert.equal(j.osszesen, 222000);
  assert.equal(j.eloleg, 111000);
  assert.equal(j.elolegHatarido, elolegHatarido(MA, CSUT));
  assert.match(j.elolegHatarido, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(j.uzenet, /végleges/);

  const f = await env.DB.prepare('SELECT * FROM foglalasok WHERE id = ?').bind(j.azonosito).first();
  assert.equal(f.forras, 'keres');
  assert.equal(f.osszesen, 222000);
  assert.equal(f.eloleg, 111000);
  assert.equal(f.eloleg_megerkezett, null);
  assert.equal(f.gyerek, 2);
  assert.equal(f.gyerek_eletkor, '3 és 7 év');
  assert.ok(f.aszf_elfogadva > 0);
  assert.deepEqual(JSON.parse(f.ar_reszletek).gyerekek, [3, 7]);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM keresek').first()).n, 0, 'nem kérés, hanem foglalás');
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM ejszakak').first()).n, 4);
  assert.deepEqual(await allapotok(env, csut(-1), csut(4)), ['szabad', 'erkezes', 'foglalt', 'foglalt', 'foglalt', 'tavozas']);
});

test('foglalás: dupla foglalás 409; átfedő, lezárt és importált napra is 409; a szomszédos időszak foglalható', async () => {
  const env = kornyezet();
  assert.equal((await foglal(env, torzs())).status, 201);
  const dupla = await foglal(env, torzs());
  assert.equal(dupla.status, 409);
  assert.ok((await dupla.json()).hiba);
  assert.equal((await foglal(env, torzs({ erkezes: csut(3), tavozas: csut(5) }))).status, 409);
  assert.equal((await foglal(env, torzs({ erkezes: csut(4), tavozas: csut(6) }))).status, 201, 'a távozás napján érkezhet a következő vendég');

  await adminHiv(env, 'POST', '/api/admin/lezaras', { tol: csut(10), ig: csut(10), ok: 'saját használat' });
  assert.equal((await foglal(env, torzs({ erkezes: csut(8), tavozas: csut(11) }))).status, 409);
  await env.DB.prepare(`INSERT INTO import_esemenyek (forras, uid, erkezes, tavozas) VALUES ('szallas', 'x1', ?, ?)`).bind(csut(20), csut(22)).run();
  const imp = await foglal(env, torzs({ erkezes: csut(21), tavozas: csut(24) }), { ip: '203.0.113.8' });
  assert.equal(imp.status, 409);
  assert.equal((await imp.json()).mezo, 'erkezes');
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM foglalasok').first()).n, 2);
  assert.equal((await outbox(env)).length, 4, 'csak a két sikeres foglalás levelei');
});

test('foglalás: két egyidejű foglalás ugyanarra a napra, csak az egyik sikerül', async () => {
  const env = kornyezet();
  const [a, b] = await Promise.all([foglal(env, torzs(), { ip: '203.0.113.20' }), foglal(env, torzs(), { ip: '203.0.113.21' })]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM foglalasok').first()).n, 1);
});

test('foglalás: 8 fő, hiányzó ÁSZF-elfogadás, hibás életkor 400 a mező nevével, és semmi nem mentődik', async () => {
  const env = kornyezet();
  for (const [valt, mezo] of [
    [{ felnott: 8 }, 'felnott'], [{ felnott: 6, gyerekek: [1, 2] }, 'gyerekek'], [{ aszf: false }, 'aszf'],
    [{ gyerekek: [20] }, 'gyerekek'], [{ gyerekek: ['hat'] }, 'gyerekek'], [{ adatkezeles: false }, 'adatkezeles'],
  ]) {
    const r = await foglal(env, torzs(valt));
    assert.equal(r.status, 400, JSON.stringify(valt));
    assert.equal((await r.json()).mezo, mezo, JSON.stringify(valt));
  }
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM foglalasok').first()).n, 0);
  assert.equal((await outbox(env)).length, 0);
});

test('foglalás: 8 fő 400, a hibaüzenet a telefonszámmal; 7 fő (6 felnőtt és egy 7 éves) foglalható', async () => {
  const env = kornyezet();
  for (const valt of [{ felnott: 8 }, { felnott: 7, gyerekek: [7] }, { felnott: 2, gyerekek: [1, 2, 3, 4, 5, 6] }]) {
    const r = await foglal(env, torzs(valt));
    assert.equal(r.status, 400, JSON.stringify(valt));
    assert.equal((await r.json()).hiba, 'Legfeljebb 7 fő foglalhat online. Nagyobb létszámnál hívj minket: +36 20 372 6984.', JSON.stringify(valt));
  }
  const het = await foglal(env, torzs({ felnott: 6, gyerekek: [7] }));
  assert.equal(het.status, 201);
  assert.equal((await het.json()).osszesen, 85000 + 90000 + 90000 + 85000 + 4 * 8000, '6 fős ár, plusz a gyerek 8 000 Ft/éj');
});

test('foglalás: a régi gyerek-darabszám és életkor-szöveg is elfogadott, ha egyezik; különben 400', async () => {
  const env = kornyezet();
  const regi = { ...torzs(), gyerekek: undefined, gyerek: 2, gyerekEletkor: '3 és 7 éves' };
  const r = await foglal(env, regi);
  assert.equal(r.status, 201);
  assert.equal((await r.json()).osszesen, 222000);
  const rossz = await foglal(env, { ...regi, erkezes: csut(10), tavozas: csut(12), gyerekEletkor: 'kicsik' });
  assert.equal(rossz.status, 400);
  assert.equal((await rossz.json()).mezo, 'gyerekek');
});

test('foglalás: a honeypot kitöltve 200, semmi nem mentődik; idegen originről 403', async () => {
  const env = kornyezet();
  assert.equal((await foglal(env, torzs({ weboldal: 'http://spam.example' }))).status, 200);
  assert.equal((await foglal(env, torzs(), { fejlec: { Origin: 'https://masik.example' } })).status, 403);
  await sema(env.DB);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM foglalasok').first()).n, 0);
});

test('árlista: GET /api/arlista az admin ártáblájából, 5 perces gyorsítótárral; az ármódosítás látszik benne', async () => {
  const env = kornyezet();
  const r = await arlistaVegpont(ctx(env, { ut: '/api/arlista', fejlec: { Origin: ORIGIN } }));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Cache-Control'), 'public, max-age=300');
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.deepEqual(await r.json(), {
    hetkoznap: { 1: 45000, 2: 45000, 3: 60000, 4: 70000, 5: 78000, 6: 85000, 7: 90000 },
    hetvege: { 1: 50000, 2: 50000, 3: 65000, 4: 75000, 5: 84000, 6: 90000, 7: 95000 },
    gyerek: { ingyenesIg: 4, felarIg: 11, felar: 8000, egyseg: 'ej', fonekSzamit: false },
    elolegSzazalek: 50,
    maxVendeg: 7,
    kutyaFelar: 0,
    hetvegeEgyutt: true,
    kiemelt: [],
  });
  await adminHiv(env, 'PUT', '/api/admin/beallitasok', {
    maxVendeg: 6, arHetvege: [52000, 52000, 65000, 75000, 84000, 90000, 95000, null], gyerekEgyseg: 'tartozkodas', gyerekFonek: true, elolegSzazalek: 40,
  });
  const j = await (await arlistaVegpont(ctx(env, { ut: '/api/arlista' }))).json();
  assert.deepEqual(Object.keys(j.hetkoznap), ['1', '2', '3', '4', '5', '6']);
  assert.equal(j.hetvege['1'], 52000);
  assert.deepEqual(j.gyerek, { ingyenesIg: 4, felarIg: 11, felar: 8000, egyseg: 'tartozkodas', fonekSzamit: true });
  assert.equal(j.elolegSzazalek, 40);
  assert.equal(j.maxVendeg, 6);
  assert.equal((await arlistaVegpont(ctx(env, { method: 'POST', ut: '/api/arlista', body: {} }))).status, 405);
});

test('levelek: a vendég „rögzítettük” levele árrészletezéssel, előleggel, határidővel, fizetéssel, lemondással és ÁSZF-linkkel', async () => {
  const env = kornyezet({ PUBLIC_ORIGIN: 'https://happynest.example' });
  const j = await (await foglal(env, torzs({ gyerekek: [3, 7] }))).json();
  const [tulaj, vendeg] = await outbox(env);
  assert.equal(tulaj.tipus, 'tulaj-uj-foglalas');
  assert.equal(tulaj.cimzett, 'happynest.vendeghaz@gmail.com');
  assert.match(tulaj.targy, /^Új foglalás: David teszt/);
  for (const resz of ['222\u00a0000\u00a0Ft', '111\u00a0000\u00a0Ft', 'Előleg', 'https://happynest.example/admin/#foglalas/']) assert.ok(tulaj.szoveg.includes(resz), `tulaj: ${resz}`);

  assert.equal(vendeg.tipus, 'vendeg-foglalas-rogzitve');
  assert.equal(vendeg.cimzett, 'david.teszt@example.com');
  assert.match(vendeg.targy, /^Foglalásodat rögzítettük/);
  const sz = vendeg.szoveg;
  for (const resz of [
    'Kedves David teszt!', 'véglegessé', j.azonosito,
    '2 hétköznapi éjszaka', '2 × 45\u00a0000\u00a0Ft', '2 hétvégi éjszaka', '2 × 50\u00a0000\u00a0Ft',
    'Gyerek', '32\u00a0000\u00a0Ft', 'Összesen', '222\u00a0000\u00a0Ft', 'Előleg (50%)', '111\u00a0000\u00a0Ft',
    'Érkezéskor fizetendő', '30 nappal', 'https://happynest.example/aszf',
  ]) assert.ok(sz.includes(resz), `vendég: ${resz}`);
  assert.ok(vendeg.html.includes('href="https://happynest.example/aszf"'));
  assert.ok(vendeg.html.includes('K&amp;H'));
  assert.ok(/\d{4}\. \S+ \d{1,2}\./.test(sz), 'a határidő magyar dátummal');
  assert.ok(!sz.includes('külön tájékoztatunk'), 'az alapbeállításban van bankszámla');
});

test('levelek: alapbeállítással a vendég levelében az átutalás adatai, a SZÉP-kártyás és a készpénzes fizetés, és a 14 napos lemondási szabály', async () => {
  const env = kornyezet();
  const j = await (await foglal(env, torzs())).json();
  const vendeg = (await outbox(env)).find((l) => l.tipus === 'vendeg-foglalas-rogzitve');
  const sz = vendeg.szoveg;
  for (const resz of [
    'Átutalással: a közleménybe írd be a foglalás azonosítóját',
    'Kedvezményezett: Rákosa Péter', 'Bank: Raiffeisen Bank', 'Számlaszám: 12072552-02028841-00100000', `Közlemény: ${j.azonosito}`,
    'SZÉP-kártyával (OTP, K&H, MBH): a kártyát kiadó bank SZÉP-kártyás honlapján keresd meg a HappyNest Vendégházat, és ott fizesd be az előleget.',
    'Készpénzzel: a fennmaradó összeget érkezéskor, a helyszínen is kifizetheted.',
    'Az érkezés előtt 15-29 nappal történő lemondásnál a befizetett előleg nem jár vissza.',
    'Az érkezés előtti 14 napon belül történő lemondásnál a befizetett előleg nem jár vissza, és a teljes szállásdíjat kiszámlázzuk.',
    'Meg nem jelenés esetén a teljes szállásdíj fizetendő.',
  ]) assert.ok(sz.includes(resz), `vendég: ${resz}`);
  assert.ok(vendeg.html.includes('Raiffeisen Bank'));
  assert.ok(vendeg.html.includes('SZÉP-kártyával (OTP, K&amp;H, MBH)'));
});

test('levelek: beállított bankszámlával a levél tartalmazza a kedvezményezettet, a számlaszámot és a közleményt', async () => {
  const env = kornyezet();
  assert.equal((await adminHiv(env, 'PUT', '/api/admin/beallitasok', { bankszamla: '1177301611111018', kedvezmenyezett: 'David teszt', bank: 'OTP Bank' })).status, 200);
  const j = await (await foglal(env, torzs())).json();
  const vendeg = (await outbox(env)).find((l) => l.tipus === 'vendeg-foglalas-rogzitve');
  assert.ok(vendeg.szoveg.includes('Számlaszám: 11773016-11111018'));
  assert.ok(vendeg.szoveg.includes('Kedvezményezett: David teszt'));
  assert.ok(vendeg.szoveg.includes('Bank: OTP Bank'));
  assert.ok(vendeg.szoveg.includes(`Közlemény: ${j.azonosito}`));
  assert.ok(!vendeg.szoveg.includes('külön tájékoztatunk'));
  assert.ok(!vendeg.szoveg.includes('Raiffeisen'));

  // üres bankszámlával az átutalás adatai helyett „külön tájékoztatunk”, a SZÉP-kártya és a készpénz marad
  assert.equal((await adminHiv(env, 'PUT', '/api/admin/beallitasok', { bankszamla: '' })).status, 200);
  await foglal(env, torzs({ erkezes: csut(10), tavozas: csut(12) }));
  const ures = (await outbox(env)).filter((l) => l.tipus === 'vendeg-foglalas-rogzitve').at(-1);
  assert.ok(ures.szoveg.includes('Átutalással: az átutalás adatairól külön tájékoztatunk.'));
  assert.ok(!ures.szoveg.includes('Számlaszám'));
  assert.ok(ures.szoveg.includes('SZÉP-kártyával (OTP, K&H, MBH)'));
  assert.ok(ures.szoveg.includes('Készpénzzel'));
});

test('Google Naptár: „Foglalás · név” esemény a foglalás színével, a leírásban ár, előleg és előleg-állapot', async () => {
  const env = kornyezet();
  const j = await (await foglal(env, torzs())).json();
  assert.ok(await env.DB.prepare('SELECT 1 FROM gcal_sor WHERE elem_id = ?').bind(j.azonosito).first(), 'sorba került');
  const e = await kivantEsemeny(env.DB, j.azonosito);
  assert.equal(e.summary, 'Foglalás · David teszt');
  assert.equal(e.colorId, '10');
  for (const resz of ['Ár: 190\u00a0000\u00a0Ft', 'Előleg: 95\u00a0000\u00a0Ft', 'Előleg állapota: várjuk']) assert.ok(e.description.includes(resz), resz);
  await adminHiv(env, 'POST', `/api/admin/foglalas/${j.azonosito}/eloleg`, { megerkezett: true });
  assert.match((await kivantEsemeny(env.DB, j.azonosito)).description, /Előleg állapota: megérkezett/);
});

// ---------------------------------------------------------------- mód-kapcsoló

test('FOGLALAS_MOD=keres: a foglalás kérés lesz, a napok szabadok maradnak; a régi végpont azonnali módban foglal', async () => {
  const env = kornyezet({ FOGLALAS_MOD: 'keres' });
  const r = await foglal(env, torzs({ gyerekek: [3] }));
  assert.equal(r.status, 201);
  assert.match((await r.json()).uzenet, /megérkezett/);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM keresek').first()).n, 1);
  assert.equal((await env.DB.prepare('SELECT gyerek, gyerek_eletkor FROM keresek').first()).gyerek_eletkor, '3 év');
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM foglalasok').first()).n, 0);
  assert.ok((await allapotok(env, CSUT, csut(3))).every((x) => x === 'szabad'));

  const env2 = kornyezet();
  const regi = await foglalasKeres(ctx(env2, { method: 'POST', ut: '/api/foglalas-keres', body: torzs() }));
  assert.equal(regi.status, 201);
  assert.equal((await env2.DB.prepare('SELECT COUNT(*) AS n FROM foglalasok').first()).n, 1);
  const n = await (await naptar(ctx(env2, { ut: `/api/naptar?tol=${MA}&ig=${nap(1)}` }))).json();
  assert.equal(n.foglalasMod, 'azonnali');
  assert.equal(n.maxVendeg, 7);
});

// ---------------------------------------------------------------- admin

test('admin: a foglalás listában ár és előleg-állapot; előleg megérkezett jelölés és visszavonás', async () => {
  const env = kornyezet();
  const j = await (await foglal(env, torzs())).json();
  let f = (await (await adminHiv(env, 'GET', '/api/admin/attekintes')).json()).foglalasok.find((x) => x.id === j.azonosito);
  assert.equal(f.osszesen, 190000);
  assert.equal(f.eloleg, 95000);
  assert.equal(f.eloleg_hatarido, j.elolegHatarido);
  assert.equal(f.eloleg_megerkezett, null);
  assert.equal((await adminHiv(env, 'POST', `/api/admin/foglalas/${j.azonosito}/eloleg`, { megerkezett: true })).status, 200);
  f = (await (await adminHiv(env, 'GET', '/api/admin/attekintes')).json()).foglalasok.find((x) => x.id === j.azonosito);
  assert.ok(f.eloleg_megerkezett > 0);
  assert.equal((await adminHiv(env, 'POST', `/api/admin/foglalas/${j.azonosito}/eloleg`, { megerkezett: false })).status, 200);
  assert.equal((await env.DB.prepare('SELECT eloleg_megerkezett FROM foglalasok WHERE id = ?').bind(j.azonosito).first()).eloleg_megerkezett, null);
  assert.equal((await adminHiv(env, 'POST', `/api/admin/foglalas/${j.azonosito}/eloleg`, { megerkezett: 'igen' })).status, 400);
  assert.equal((await adminHiv(env, 'POST', '/api/admin/foglalas/NINCSILY/eloleg', { megerkezett: true })).status, 404);
});

test('admin: lemondás felszabadítja a napokat, a vendég levelet kap, kétszer nem mondható le', async () => {
  const env = kornyezet();
  const j = await (await foglal(env, torzs())).json();
  const r = await adminHiv(env, 'POST', `/api/admin/foglalas/${j.azonosito}/lemond`, { indok: 'A vendég telefonon kérte.' });
  assert.equal(r.status, 200);
  assert.ok((await allapotok(env, CSUT, csut(3))).every((x) => x === 'szabad'));
  const f = await env.DB.prepare('SELECT * FROM foglalasok WHERE id = ?').bind(j.azonosito).first();
  assert.ok(f.lemondva_at > 0);
  assert.ok(f.torolve_at > 0);
  assert.equal(f.lemondas_oka, 'A vendég telefonon kérte.');
  const level = (await outbox(env)).at(-1);
  assert.equal(level.tipus, 'vendeg-foglalas-lemondva');
  assert.equal(level.cimzett, 'david.teszt@example.com');
  assert.match(level.targy, /lemondva/);
  assert.ok(level.szoveg.includes('A vendég telefonon kérte.'));
  assert.ok(level.szoveg.includes(j.azonosito));
  assert.equal(await kivantEsemeny(env.DB, j.azonosito), null, 'a naptár-esemény törlődik');
  const lista = (await (await adminHiv(env, 'GET', '/api/admin/attekintes')).json()).foglalasok;
  assert.ok(lista.find((x) => x.id === j.azonosito && x.lemondva_at), 'a lemondott foglalás látszik az adminban');
  assert.equal((await adminHiv(env, 'POST', `/api/admin/foglalas/${j.azonosito}/lemond`, {})).status, 404);
  assert.equal((await foglal(env, torzs())).status, 201, 'a felszabadult napok újra foglalhatók');
});

test('admin: ártábla szerkesztése; az új ár azonnal érvényes, a hiányos táblát 400-zal elutasítja', async () => {
  const env = kornyezet();
  const b0 = (await (await adminHiv(env, 'GET', '/api/admin/attekintes')).json()).beallitasok;
  assert.deepEqual(b0.arHetkoznap.slice(0, 7), [45000, 45000, 60000, 70000, 78000, 85000, 90000]);
  assert.equal(b0.maxVendeg, 7);
  assert.equal(b0.gyerekEgyseg, 'ej');
  assert.equal(b0.gyerekDij, 8000);
  assert.equal(b0.gyerekFonek, false);
  assert.equal(b0.bank, 'Raiffeisen Bank');
  assert.equal(b0.kedvezmenyezett, 'Rákosa Péter');
  assert.equal(b0.bankszamla, '12072552-02028841-00100000');
  assert.match(b0.lemondasiFeltetelek, /14 napon belül/);

  const ujHk = [46000, 46000, 61000, 71000, 79000, 86000, 91000, null];
  const r = await adminHiv(env, 'PUT', '/api/admin/beallitasok', { arHetkoznap: ujHk, gyerekEgyseg: 'tartozkodas', gyerekFonek: true, elolegSzazalek: 30 });
  assert.equal(r.status, 200);
  const j = await (await ar(env, { erkezes: CSUT, tavozas: csut(1), felnott: 2, gyerekek: [7] })).json();
  assert.equal(j.osszesen, 61000 + 8000, 'a gyerek főnek számít, és tartózkodásonként fizet');
  assert.equal(j.eloleg, Math.round(69000 * 0.3));

  const hiany = await adminHiv(env, 'PUT', '/api/admin/beallitasok', { maxVendeg: 8 });
  assert.equal(hiany.status, 400);
  assert.equal((await hiany.json()).mezo, 'maxVendeg');
  const rossz = await adminHiv(env, 'PUT', '/api/admin/beallitasok', { bankszamla: '12' });
  assert.equal((await rossz.json()).mezo, 'bankszamla');
  assert.equal((await adminHiv(env, 'PUT', '/api/admin/beallitasok', { lemondasiFeltetelek: '  ' })).status, 400);
  const b1 = (await (await adminHiv(env, 'GET', '/api/admin/attekintes')).json()).beallitasok;
  assert.equal(b1.maxVendeg, 7, 'a hibás mentés semmit nem írt');
  assert.equal(b1.arHetkoznap[0], 46000);
});
