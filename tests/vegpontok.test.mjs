// A nyilvános végpontok és az admin-folyamat végigjátszása valódi SQLite-on (a D1 utánzatán át).
// Levél nem megy ki: az alapértelmezett outbox-módban a levelek csak az outbox táblába kerülnek.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { d1Utanzat, hetvegiSzabalyNelkul } from './d1-utanzat.mjs';
import { onRequest as naptar } from '../functions/api/naptar.js';
import { onRequest as naptarIcs } from '../functions/api/naptar.ics.js';
import { onRequest as foglalasKeres } from '../functions/api/foglalas-keres.js';
import { onRequest as adminKapu } from '../functions/api/admin/_middleware.js';
import { onRequest as admin } from '../functions/api/admin/[[ut]].js';
import { budapestiMa, napHozzaad } from '../functions/_lib/datum.js';
import { sema } from '../functions/_lib/sema.js';

const ORIGIN = 'http://localhost:8788';
const MA = budapestiMa();
const nap = (n) => napHozzaad(MA, n);

function kornyezet(extra = {}) {
  // a kérés-mód (FOGLALAS_MOD=keres) folyamata; az azonnali foglalás tesztjei: azonnali.test.mjs
  return { DB: hetvegiSzabalyNelkul(d1Utanzat()), DEV_EMAIL: 'david.teszt@example.com', FOGLALAS_MOD: 'keres', ...extra };
}

function ctx(env, { method = 'GET', ut, body, fejlec = {}, params = {} }) {
  const headers = new Headers({ 'CF-Connecting-IP': '203.0.113.7', ...fejlec });
  let b;
  if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
    b = JSON.stringify(body);
  }
  const varakozo = [];
  return {
    request: new Request(`${ORIGIN}${ut}`, { method, headers, body: b }),
    env,
    params,
    data: {},
    waitUntil: (p) => varakozo.push(p),
    next: async () => new Response('statikus'),
  };
}

const kerTorzs = (valt = {}) => ({
  nev: 'David teszt', email: 'david.teszt@example.com', telefon: '06 20 123 4567',
  erkezes: nap(20), tavozas: nap(23), felnott: 2, gyerek: 0, kutya: true,
  uzenet: 'Kutyával jövünk.', adatkezeles: true, weboldal: '',
  erkezesIdo: '16:30', kozlekedes: 'auto', autok: 2, gyerekEletkor: '', kutyaInfo: '1 kis termetű kutya',
  alkalom: 'születésnap', szamlazasNev: '', szamlazasCim: '', ...valt,
});

const kuld = (env, body, fejlec = {}) => foglalasKeres(ctx(env, { method: 'POST', ut: '/api/foglalas-keres', body, fejlec }));
const naptarKer = (env, tol = MA, ig = nap(40)) => naptar(ctx(env, { ut: `/api/naptar?tol=${tol}&ig=${ig}` }));
const allapotok = async (env, tol, ig) => {
  const r = await naptarKer(env, tol, ig);
  const j = await r.json();
  return Object.fromEntries(j.napok.map((n) => [n.datum, n.allapot]));
};

async function adminHiv(env, method, ut, body) {
  const utReszek = ut.replace(/^\/api\/admin\/?/, '').split('/').filter(Boolean);
  const c = ctx(env, { method, ut, body, params: { ut: utReszek }, fejlec: { Origin: ORIGIN } });
  c.next = () => admin(c);
  return adminKapu(c);
}

const outbox = async (env) => (await env.DB.prepare('SELECT * FROM outbox ORDER BY id').all()).results;

test('naptár: üres adatbázison minden nap szabad, a fix szabályokkal, cache és CORS csak saját originre', async () => {
  const env = kornyezet();
  const r = await naptar(ctx(env, { ut: `/api/naptar?tol=${nap(-2)}&ig=${nap(2)}`, fejlec: { Origin: ORIGIN } }));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Cache-Control'), 'public, max-age=60');
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  const j = await r.json();
  assert.equal(j.erkezes, '14:00');
  assert.equal(j.tavozas, '10:00');
  assert.equal(j.minEj, 1);
  assert.equal(j.maxVendeg, 7);
  assert.equal(j.foglalasMod, 'keres');
  assert.ok(!Number.isNaN(Date.parse(j.frissitve)));
  assert.deepEqual(j.napok.map((n) => n.allapot), ['mult', 'mult', 'szabad', 'szabad', 'szabad']);

  const idegen = await naptar(ctx(env, { ut: `/api/naptar?tol=${MA}&ig=${nap(1)}`, fejlec: { Origin: 'https://masik.example' } }));
  assert.equal(idegen.headers.get('Access-Control-Allow-Origin'), null);
});

test('naptár: hibás vagy 400 napnál hosszabb időszakra 400', async () => {
  const env = kornyezet();
  assert.equal((await naptar(ctx(env, { ut: '/api/naptar?tol=2026-02-30&ig=2026-03-01' }))).status, 400);
  assert.equal((await naptar(ctx(env, { ut: `/api/naptar?tol=${nap(5)}&ig=${nap(1)}` }))).status, 400);
  assert.equal((await naptar(ctx(env, { ut: `/api/naptar?tol=${MA}&ig=${nap(400)}` }))).status, 400);
  assert.equal((await naptar(ctx(env, { ut: `/api/naptar?tol=${MA}&ig=${nap(399)}` }))).status, 200);
});

test('foglalási kérés: 201, a kérés függő, a naptárban nem látszik, az outboxban két levél', async () => {
  const env = kornyezet();
  const r = await kuld(env, kerTorzs({ email: ' David.Teszt@example.com. ' }));
  assert.equal(r.status, 201);
  const j = await r.json();
  assert.match(j.azonosito, /^[A-Z0-9]{8}$/);
  assert.match(j.uzenet, /megérkezett/);

  const k = await env.DB.prepare('SELECT * FROM keresek').first();
  assert.equal(k.allapot, 'fuggo');
  assert.equal(k.email, 'david.teszt@example.com');
  assert.equal(k.telefon, '+36201234567');
  assert.equal(k.kutya, 1);

  const a = await allapotok(env, nap(19), nap(24));
  assert.ok(Object.values(a).every((x) => x === 'szabad'), 'függő kérés nem foglal');

  const levelek = await outbox(env);
  assert.deepEqual(levelek.map((l) => [l.tipus, l.cimzett, l.sent]), [
    ['tulaj-uj-keres', 'happynest.vendeghaz@gmail.com', 0],
    ['vendeg-keres-megerkezett', 'david.teszt@example.com', 0],
  ]);
  assert.match(levelek[0].szoveg, /David teszt/);
  assert.match(levelek[0].szoveg, /\+36201234567/);
  assert.match(levelek[0].szoveg, /Kutyával jövünk/);
  assert.match(levelek[1].szoveg, /nem végleges/);
});

test('foglalási kérés: a honeypot mező kitöltve 200, de semmi nem mentődik', async () => {
  const env = kornyezet();
  const r = await kuld(env, kerTorzs({ weboldal: 'http://spam.example' }));
  assert.equal(r.status, 200);
  await sema(env.DB);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM keresek').first()).n, 0);
  assert.equal((await outbox(env)).length, 0);
});

test('foglalási kérés: hibás mező 400 a mező nevével, idegen originről 403', async () => {
  const env = kornyezet();
  const r = await kuld(env, kerTorzs({ email: 'david..teszt@example.com' }));
  assert.equal(r.status, 400);
  const j = await r.json();
  assert.equal(j.mezo, 'email');
  assert.ok(j.hiba.length > 10);
  const idegen = await kuld(env, kerTorzs(), { Origin: 'https://masik.example' });
  assert.equal(idegen.status, 403);
});

test('foglalási kérés: óránként és IP-nként legfeljebb 5, a hatodik 429, másik IP-ről mehet', async () => {
  const env = kornyezet();
  for (let i = 0; i < 5; i++) assert.equal((await kuld(env, kerTorzs())).status, 201);
  const hatodik = await kuld(env, kerTorzs());
  assert.equal(hatodik.status, 429);
  assert.match((await hatodik.json()).hiba, /hívj minket/);
  assert.equal((await kuld(env, kerTorzs(), { 'CF-Connecting-IP': '198.51.100.9' })).status, 201);
  const sorok = (await env.DB.prepare('SELECT iph FROM korlat').all()).results;
  assert.ok(sorok.every((s) => !s.iph.includes('203.0.113.7')), 'az IP-cím nyersen nem tárolódik');
});

test('admin: Access nélkül, nem helyi hoston 500, rossz tokennel 401; idegen originről 403', async () => {
  const env = { DB: d1Utanzat() };
  const c = ctx(env, { ut: '/api/admin/attekintes' });
  c.request = new Request('https://happynest.example/api/admin/attekintes');
  assert.equal((await adminKapu(c)).status, 500);
  const env2 = { DB: d1Utanzat(), ACCESS_TEAM_DOMAIN: 'happynest.cloudflareaccess.com', ACCESS_AUD: 'aud' };
  const c2 = ctx(env2, { ut: '/api/admin/attekintes' });
  c2.request = new Request('https://happynest.example/api/admin/attekintes', { headers: { 'Cf-Access-Jwt-Assertion': 'nem.jo.token' } });
  assert.equal((await adminKapu(c2)).status, 401);
  // a DEV_EMAIL nem helyi hoston nem kapcsol be
  const env3 = { DB: d1Utanzat(), DEV_EMAIL: 'david.teszt@example.com', ACCESS_TEAM_DOMAIN: 'x.cloudflareaccess.com', ACCESS_AUD: 'a' };
  const c3 = ctx(env3, { ut: '/api/admin/attekintes' });
  c3.request = new Request('https://happynest.example/api/admin/attekintes');
  assert.equal((await adminKapu(c3)).status, 401);
  const c4 = ctx(kornyezet(), { method: 'POST', ut: '/api/admin/lezaras', body: {}, fejlec: { Origin: 'https://masik.example' } });
  assert.equal((await adminKapu(c4)).status, 403);
});

test('admin-folyamat: kérés, visszaigazolás, a naptár piros, a vendég levelet kap; ütköző kérés 409', async () => {
  const env = kornyezet();
  const { azonosito } = await (await kuld(env, kerTorzs())).json();

  const att = await (await adminHiv(env, 'GET', '/api/admin/attekintes')).json();
  assert.equal(att.keresek.length, 1);
  assert.equal(att.keresek[0].id, azonosito);
  assert.equal(att.keresek[0].allapot, 'fuggo');

  const v = await adminHiv(env, 'POST', `/api/admin/keres/${azonosito}/visszaigazol`, {});
  assert.equal(v.status, 200);
  const a = await allapotok(env, nap(19), nap(24));
  assert.deepEqual(Object.values(a), ['szabad', 'erkezes', 'foglalt', 'foglalt', 'tavozas', 'szabad']);

  const levelek = await outbox(env);
  assert.deepEqual(levelek.map((l) => l.tipus), ['tulaj-uj-keres', 'vendeg-keres-megerkezett', 'vendeg-visszaigazolva']);
  assert.match(levelek[2].szoveg, /14:00/);

  // ugyanarra az időszakra új kérés: 409
  const utk = await kuld(env, kerTorzs({ erkezes: nap(22), tavozas: nap(25) }));
  assert.equal(utk.status, 409);
  assert.equal((await utk.json()).mezo, 'erkezes');
  // a távozás napján érkezés (csere) mehet
  assert.equal((await kuld(env, kerTorzs({ erkezes: nap(23), tavozas: nap(24) }))).status, 201);
  // másodszori visszaigazolás nem lehetséges
  assert.equal((await adminHiv(env, 'POST', `/api/admin/keres/${azonosito}/visszaigazol`, {})).status, 409);
});

test('admin: két átfedő függő kérés közül csak az első igazolható vissza', async () => {
  const env = kornyezet();
  const a = (await (await kuld(env, kerTorzs())).json()).azonosito;
  const b = (await (await kuld(env, kerTorzs({ erkezes: nap(21), tavozas: nap(22) }))).json()).azonosito;
  assert.equal((await adminHiv(env, 'POST', `/api/admin/keres/${a}/visszaigazol`, {})).status, 200);
  const r = await adminHiv(env, 'POST', `/api/admin/keres/${b}/visszaigazol`, {});
  assert.equal(r.status, 409);
  assert.equal((await env.DB.prepare('SELECT allapot FROM keresek WHERE id = ?').bind(b).first()).allapot, 'fuggo');
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM foglalasok').first()).n, 1);
});

test('admin: elutasítás indokkal (indok nélkül 400), a vendég levelet kap; törlés', async () => {
  const env = kornyezet();
  const id = (await (await kuld(env, kerTorzs())).json()).azonosito;
  assert.equal((await adminHiv(env, 'POST', `/api/admin/keres/${id}/elutasit`, { indok: ' ' })).status, 400);
  assert.equal((await adminHiv(env, 'POST', `/api/admin/keres/${id}/elutasit`, { indok: 'Erre a hétvégére már van vendégünk.' })).status, 200);
  const l = (await outbox(env)).at(-1);
  assert.equal(l.tipus, 'vendeg-elutasitva');
  assert.match(l.szoveg, /már van vendégünk/);
  assert.equal((await adminHiv(env, 'DELETE', `/api/admin/keres/${id}`)).status, 200);
  const att = await (await adminHiv(env, 'GET', '/api/admin/attekintes')).json();
  assert.equal(att.keresek.length, 0);
});

test('admin: kézi foglalás felvétele, módosítása, törlése; ütközésnél 409', async () => {
  const env = kornyezet();
  const r = await adminHiv(env, 'POST', '/api/admin/foglalas', { nev: 'David teszt', erkezes: nap(5), tavozas: nap(7), megjegyzes: 'szallas.hu' });
  assert.equal(r.status, 201);
  const { id } = await r.json();
  assert.deepEqual(Object.values(await allapotok(env, nap(5), nap(7))), ['erkezes', 'foglalt', 'tavozas']);

  assert.equal((await adminHiv(env, 'POST', '/api/admin/foglalas', { nev: 'David teszt', erkezes: nap(6), tavozas: nap(8) })).status, 409);

  assert.equal((await adminHiv(env, 'PUT', `/api/admin/foglalas/${id}`, { nev: 'David teszt', erkezes: nap(6), tavozas: nap(9), megjegyzes: '' })).status, 200);
  assert.deepEqual(Object.values(await allapotok(env, nap(5), nap(9))), ['szabad', 'erkezes', 'foglalt', 'foglalt', 'tavozas']);

  // hibás e-mail a kézi foglalásnál is 400
  assert.equal((await adminHiv(env, 'PUT', `/api/admin/foglalas/${id}`, { nev: 'David teszt', email: 'a@b.hu.', erkezes: nap(6), tavozas: nap(9) })).status, 200);
  assert.equal((await env.DB.prepare('SELECT email FROM foglalasok WHERE id = ?').bind(id).first()).email, 'a@b.hu');
  assert.equal((await adminHiv(env, 'PUT', `/api/admin/foglalas/${id}`, { nev: 'David teszt', email: 'a..b@c.hu', erkezes: nap(6), tavozas: nap(9) })).status, 400);

  assert.equal((await adminHiv(env, 'DELETE', `/api/admin/foglalas/${id}`)).status, 200);
  assert.ok(Object.values(await allapotok(env, nap(5), nap(9))).every((x) => x === 'szabad'));
});

test('admin: nap lezárása foglaltnak számít és ütközik; a lezárás törölhető', async () => {
  const env = kornyezet();
  const r = await adminHiv(env, 'POST', '/api/admin/lezaras', { tol: nap(10), ig: nap(11), ok: 'karbantartás' });
  assert.equal(r.status, 201);
  const { id } = await r.json();
  assert.deepEqual(Object.values(await allapotok(env, nap(10), nap(12))), ['erkezes', 'foglalt', 'tavozas']);
  assert.equal((await kuld(env, kerTorzs({ erkezes: nap(11), tavozas: nap(13) }))).status, 409);
  assert.equal((await adminHiv(env, 'POST', '/api/admin/lezaras', { tol: nap(11), ig: nap(11) })).status, 409);
  assert.equal((await adminHiv(env, 'DELETE', `/api/admin/lezaras/${id}`)).status, 200);
  assert.equal((await kuld(env, kerTorzs({ erkezes: nap(11), tavozas: nap(13) }))).status, 201);
});

test('admin: beállítások, minimum éjszaka érvényesül, az iCal-URL csak https, az értesítési cím normalizálva', async () => {
  const env = kornyezet();
  assert.equal((await adminHiv(env, 'PUT', '/api/admin/beallitasok', { minEj: 0 })).status, 400);
  assert.equal((await adminHiv(env, 'PUT', '/api/admin/beallitasok', { icalImport: ['http://szallas.example/a.ics'] })).status, 400);
  assert.equal((await adminHiv(env, 'PUT', '/api/admin/beallitasok', { icalImport: ['https://127.0.0.1/a.ics'] })).status, 400);
  const r = await adminHiv(env, 'PUT', '/api/admin/beallitasok', { minEj: 2, ertesitesiCim: 'David.Teszt@example.com.', icalImport: [] });
  assert.equal(r.status, 200);
  const b = (await (await adminHiv(env, 'GET', '/api/admin/attekintes')).json()).beallitasok;
  assert.equal(b.minEj, 2);
  assert.equal(b.ertesitesiCim, 'david.teszt@example.com');
  assert.deepEqual(b.icalImport, []);
  assert.equal((await (await naptarKer(env)).json()).minEj, 2);
  const egyEj = await kuld(env, kerTorzs({ erkezes: nap(3), tavozas: nap(4) }));
  assert.equal(egyEj.status, 400);
  assert.equal((await egyEj.json()).mezo, 'tavozas');
  assert.equal((await kuld(env, kerTorzs({ erkezes: nap(3), tavozas: nap(5) }))).status, 201);
  assert.equal((await outbox(env)).at(-2).cimzett, 'david.teszt@example.com');
});

test('iCal-export: csak érvényes kulccsal, a foglalás és a lezárás benne van, személyes adat nincs', async () => {
  const env = kornyezet();
  await adminHiv(env, 'POST', '/api/admin/foglalas', { nev: 'David teszt', erkezes: nap(5), tavozas: nap(7), telefon: '+36201234567' });
  await adminHiv(env, 'POST', '/api/admin/lezaras', { tol: nap(10), ig: nap(10), ok: 'saját használat' });
  const { url } = await (await adminHiv(env, 'GET', '/api/admin/ical-link')).json();
  const kulcs = new URL(url).searchParams.get('kulcs');
  assert.ok(kulcs.length >= 32);
  assert.equal((await naptarIcs(ctx(env, { ut: '/api/naptar.ics?kulcs=rossz' }))).status, 404);
  const r = await naptarIcs(ctx(env, { ut: `/api/naptar.ics?kulcs=${kulcs}` }));
  assert.equal(r.status, 200);
  assert.match(r.headers.get('Content-Type'), /text\/calendar/);
  const ics = await r.text();
  assert.match(ics, /BEGIN:VCALENDAR\r\n/);
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 2);
  assert.match(ics, new RegExp(`DTSTART;VALUE=DATE:${nap(5).replaceAll('-', '')}`));
  assert.match(ics, new RegExp(`DTEND;VALUE=DATE:${nap(11).replaceAll('-', '')}`));
  assert.ok(!/David teszt|201234567/.test(ics), 'név és telefon nem kerül a kifelé adott naptárba');
});

// ---------------------------------------------------------------- bővített foglalási adatok

test('bővített adatok: a kérés elmenti őket, és a tulajdonos és a vendég levelében is benne vannak', async () => {
  const env = kornyezet();
  const r = await kuld(env, kerTorzs({ gyerek: 2, gyerekEletkor: '3 és 8 éves', szamlazasNev: 'David teszt Kft.', szamlazasCim: '7668 Gyód, Fő utca 1.' }));
  assert.equal(r.status, 201);
  const k = await env.DB.prepare('SELECT * FROM keresek').first();
  assert.equal(k.erkezes_ido, '16:30');
  assert.equal(k.kozlekedes, 'auto');
  assert.equal(k.autok, 2);
  assert.equal(k.gyerek_eletkor, '3 és 8 éves');
  assert.equal(k.kutya_info, '1 kis termetű kutya');
  assert.equal(k.alkalom, 'születésnap');
  assert.equal(k.szamlazas_nev, 'David teszt Kft.');
  assert.equal(k.szamlazas_cim, '7668 Gyód, Fő utca 1.');

  const [tulaj, vendeg] = await outbox(env);
  for (const resz of ['Érkezés várható ideje: 16:30 körül', 'Közlekedés: autóval', 'Autók száma: 2', 'Gyerekek életkora: 3 és 8 éves',
    'Kutya: 1 kis termetű kutya', 'Alkalom: születésnap', 'Számlázás: David teszt Kft., 7668 Gyód, Fő utca 1.']) {
    assert.ok(tulaj.szoveg.includes(resz), `tulaj levél: ${resz}`);
    assert.ok(vendeg.szoveg.includes(resz), `vendég levél: ${resz}`);
  }
  assert.ok(tulaj.html.includes('Érkezés várható ideje') && tulaj.html.includes('16:30 körül'));
});

test('bővített adatok: tömegközlekedéssel 0 autó, számlázási adat nélkül „a foglalást leadó nevére”', async () => {
  const env = kornyezet();
  assert.equal((await kuld(env, kerTorzs({ kozlekedes: 'tomegkozlekedes', autok: 3, kutya: false, kutyaInfo: '', alkalom: '' }))).status, 201);
  const k = await env.DB.prepare('SELECT * FROM keresek').first();
  assert.equal(k.autok, 0);
  assert.equal(k.kutya_info, '');
  const [tulaj] = await outbox(env);
  assert.match(tulaj.szoveg, /Közlekedés: tömegközlekedéssel/);
  assert.match(tulaj.szoveg, /Számlázás: a foglalást leadó nevére/);
  assert.ok(!/Autók száma|Alkalom:/.test(tulaj.szoveg));
});

test('bővített adatok: hiányzó vagy hibás mező 400 a mező nevével, és semmi nem mentődik', async () => {
  const env = kornyezet();
  const esetek = [
    [{ erkezesIdo: undefined }, 'erkezesIdo'],
    [{ erkezesIdo: '13:00' }, 'erkezesIdo'],
    [{ erkezesIdo: '23:45' }, 'erkezesIdo'],
    [{ kozlekedes: undefined }, 'kozlekedes'],
    [{ kozlekedes: 'repulo' }, 'kozlekedes'],
    [{ autok: 0 }, 'autok'],
    [{ autok: 5 }, 'autok'],
    [{ gyerek: 1, gyerekEletkor: '' }, 'gyerekEletkor'],
    [{ kutyaInfo: ' ' }, 'kutyaInfo'],
    [{ alkalom: 'x'.repeat(101) }, 'alkalom'],
    [{ szamlazasNev: 'x'.repeat(201) }, 'szamlazasNev'],
    [{ szamlazasCim: 'x'.repeat(201) }, 'szamlazasCim'],
  ];
  for (const [valt, mezo] of esetek) {
    const r = await kuld(env, kerTorzs(valt));
    assert.equal(r.status, 400, JSON.stringify(valt));
    const j = await r.json();
    assert.equal(j.mezo, mezo, JSON.stringify(valt));
    assert.ok(j.hiba.length > 10 && /^[A-ZÁÉÍÓÖŐÚÜŰ]/.test(j.hiba), j.hiba);
  }
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM keresek').first()).n, 0);
});

test('bővített adatok: az admin látja őket, és visszaigazoláskor a foglalásba és a vendég levelébe is átkerülnek', async () => {
  const env = kornyezet();
  const { azonosito } = await (await kuld(env, kerTorzs({ szamlazasNev: 'David teszt Kft.' }))).json();
  const att = await (await adminHiv(env, 'GET', '/api/admin/attekintes')).json();
  const k = att.keresek[0];
  assert.deepEqual(
    [k.erkezes_ido, k.kozlekedes, k.autok, k.gyerek_eletkor, k.kutya_info, k.alkalom, k.szamlazas_nev, k.szamlazas_cim],
    ['16:30', 'auto', 2, '', '1 kis termetű kutya', 'születésnap', 'David teszt Kft.', ''],
  );
  assert.equal((await adminHiv(env, 'POST', `/api/admin/keres/${azonosito}/visszaigazol`, {})).status, 200);
  const f = (await (await adminHiv(env, 'GET', '/api/admin/attekintes')).json()).foglalasok[0];
  assert.deepEqual(
    [f.erkezes_ido, f.kozlekedes, f.autok, f.kutya_info, f.alkalom, f.szamlazas_nev],
    ['16:30', 'auto', 2, '1 kis termetű kutya', 'születésnap', 'David teszt Kft.'],
  );
  const l = (await outbox(env)).at(-1);
  assert.equal(l.tipus, 'vendeg-visszaigazolva');
  for (const resz of ['Érkezés várható ideje: 16:30 körül', 'Közlekedés: autóval', 'Autók száma: 2', 'Kutya: 1 kis termetű kutya', 'Számlázás: David teszt Kft.']) {
    assert.ok(l.szoveg.includes(resz), resz);
  }
});

test('kézi foglalás: a bővített adatok elhagyhatók, de ha megvannak, ellenőrizve mentődnek és módosíthatók', async () => {
  const env = kornyezet();
  const alapF = { nev: 'David teszt', erkezes: nap(5), tavozas: nap(7) };
  const r = await adminHiv(env, 'POST', '/api/admin/foglalas', {
    ...alapF, gyerek: 1, kutya: true, erkezesIdo: '18:00', kozlekedes: 'auto', autok: '1', gyerekEletkor: '5 éves', kutyaInfo: 'egy tacskó',
    alkalom: 'évforduló', szamlazasNev: 'David teszt', szamlazasCim: '1111 Budapest, Teszt utca 1.',
  });
  assert.equal(r.status, 201);
  const { id } = await r.json();
  let f = await env.DB.prepare('SELECT * FROM foglalasok WHERE id = ?').bind(id).first();
  assert.deepEqual([f.erkezes_ido, f.kozlekedes, f.autok, f.gyerek_eletkor, f.kutya_info, f.alkalom, f.szamlazas_cim],
    ['18:00', 'auto', 1, '5 éves', 'egy tacskó', 'évforduló', '1111 Budapest, Teszt utca 1.']);

  assert.equal((await adminHiv(env, 'PUT', `/api/admin/foglalas/${id}`, { ...alapF, kozlekedes: 'egyeb', erkezesIdo: '' })).status, 200);
  f = await env.DB.prepare('SELECT * FROM foglalasok WHERE id = ?').bind(id).first();
  assert.deepEqual([f.erkezes_ido, f.kozlekedes, f.autok, f.gyerek_eletkor, f.kutya_info, f.alkalom], [null, 'egyeb', 0, '', '', '']);

  for (const [valt, mezo] of [[{ erkezesIdo: '10:00' }, 'erkezesIdo'], [{ kozlekedes: 'hajo' }, 'kozlekedes'], [{ kozlekedes: 'auto', autok: 7 }, 'autok'], [{ szamlazasCim: 'x'.repeat(201) }, 'szamlazasCim']]) {
    const h = await adminHiv(env, 'POST', '/api/admin/foglalas', { nev: 'David teszt', erkezes: nap(20), tavozas: nap(21), ...valt });
    assert.equal(h.status, 400, JSON.stringify(valt));
    assert.equal((await h.json()).mezo, mezo);
  }
  // adat nélkül is felvehető (telefonos vendég)
  assert.equal((await adminHiv(env, 'POST', '/api/admin/foglalas', { nev: 'David teszt', erkezes: nap(30), tavozas: nap(31) })).status, 201);
});
