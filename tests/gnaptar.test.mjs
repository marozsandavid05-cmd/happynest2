// Google Naptár szinkron: létrehozás, átalakítás, törlés, lezárás, átmeneti hiba utáni várakozás.
// A Google-t egy memóriabeli utánzat helyettesíti (globalThis.fetch cseréje); valódi hívás nincs.
// A szolgáltatásfiók kulcsa a teszt futásakor generált RSA-kulcs; az utánzat ellenőrzi a JWT aláírását.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { d1Utanzat, hetvegiSzabalyNelkul } from './d1-utanzat.mjs';
import { onRequest as foglalasKeres } from '../functions/api/foglalas-keres.js';
import { onRequest as adminKapu } from '../functions/api/admin/_middleware.js';
import { onRequest as admin } from '../functions/api/admin/[[ut]].js';
import { naptarSzinkron, esemenyAzonosito, naptarUjraVaras, _gyorsitotarTorles, SZIN } from '../functions/_lib/gnaptar.js';
import { budapestiMa, napHozzaad } from '../functions/_lib/datum.js';

const ORIGIN = 'http://localhost:8788';
const NAPTAR = 'csillag.teszt@group.calendar.google.com';
const nap = (n) => napHozzaad(budapestiMa(), n);

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA_KEY = JSON.stringify({
  type: 'service_account',
  client_email: 'happynest-naptar@projekt.iam.gserviceaccount.com',
  private_key_id: 'tesztkulcs1',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
});

// ---------------------------------------------------------------- Google-utánzat

let google;
let eredetiFetch;

function googleUtanzat() {
  const g = { esemenyek: new Map(), hivasok: [], hibak: [] };
  g.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = (init.method || 'GET').toUpperCase();
    g.hivasok.push({ method, path: u.pathname });
    // a beállított hibákat a Calendar API adja (a bejelentkezés sikerül)
    if (g.hibak.length && u.hostname !== 'oauth2.googleapis.com') {
      const status = g.hibak.shift();
      return new Response(JSON.stringify({ error: { code: status, errors: [{ reason: 'backendError' }] } }), { status });
    }
    if (u.hostname === 'oauth2.googleapis.com') {
      const assertion = new URLSearchParams(init.body).get('assertion');
      const [fej, claim, sig] = assertion.split('.');
      const v = createVerify('RSA-SHA256');
      v.update(`${fej}.${claim}`);
      assert.ok(v.verify(publicKey, Buffer.from(sig, 'base64url')), 'a JWT aláírása érvényes');
      const c = JSON.parse(Buffer.from(claim, 'base64url').toString());
      assert.equal(c.scope, 'https://www.googleapis.com/auth/calendar.events');
      return Response.json({ access_token: 'teszt-token', expires_in: 3600 });
    }
    assert.equal(init.headers.Authorization, 'Bearer teszt-token');
    const m = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(u.pathname);
    assert.ok(m, `ismeretlen út: ${u.pathname}`);
    assert.equal(decodeURIComponent(m[1]), NAPTAR);
    const id = m[2] && decodeURIComponent(m[2]);
    if (method === 'POST') {
      const body = JSON.parse(init.body);
      if (g.esemenyek.has(body.id)) return new Response('{}', { status: 409 });
      g.esemenyek.set(body.id, body);
      return Response.json(body);
    }
    if (method === 'PATCH') {
      if (!g.esemenyek.has(id)) return new Response('{}', { status: 404 });
      const uj = { ...g.esemenyek.get(id), ...JSON.parse(init.body) };
      g.esemenyek.set(id, uj);
      return Response.json(uj);
    }
    if (method === 'DELETE') {
      if (!g.esemenyek.delete(id)) return new Response('{}', { status: 410 });
      return new Response(null, { status: 204 });
    }
    return new Response('{}', { status: 400 });
  };
  return g;
}

beforeEach(() => {
  _gyorsitotarTorles();
  google = googleUtanzat();
  eredetiFetch = globalThis.fetch;
  globalThis.fetch = (...a) => google.fetch(...a);
});
afterEach(() => {
  globalThis.fetch = eredetiFetch;
});

// ---------------------------------------------------------------- segédek

const kornyezet = (extra = {}) => ({
  DB: hetvegiSzabalyNelkul(d1Utanzat()), DEV_EMAIL: 'david.teszt@example.com', FOGLALAS_MOD: 'keres', GOOGLE_SA_KEY: SA_KEY, GOOGLE_NAPTAR_ID: NAPTAR, ...extra,
});

async function hiv(fn, env, { method = 'GET', ut, body, params = {}, admin: adminE = false } = {}) {
  const headers = new Headers({ 'CF-Connecting-IP': '203.0.113.7', Origin: ORIGIN });
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  const varakozo = [];
  const c = {
    request: new Request(`${ORIGIN}${ut}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    env, params, data: {}, waitUntil: (p) => varakozo.push(p),
  };
  if (adminE) c.next = () => admin(c);
  const r = await fn(c);
  await Promise.all(varakozo);
  return r;
}

const kerTorzs = (valt = {}) => ({
  nev: 'David teszt', email: 'david.teszt@example.com', telefon: '+36 20 123 4567',
  erkezes: nap(20), tavozas: nap(23), felnott: 2, gyerek: 1, kutya: true,
  uzenet: 'Későn érkezünk.', adatkezeles: true, weboldal: '',
  erkezesIdo: '21:30', kozlekedes: 'auto', autok: 3, gyerekEletkor: '7 éves', kutyaInfo: 'két nagy kutya',
  alkalom: 'születésnap', szamlazasNev: '', szamlazasCim: '', ...valt,
});
const RESZLET_SOROK = ['Érkezés várható ideje: 21:30 körül', 'Közlekedés: autóval', 'Autók száma: 3', 'Gyerekek életkora: 7 éves',
  'Kutya: igen (két nagy kutya)', 'Alkalom: születésnap', 'Számlázás: a foglalást leadó nevére'];
const kuld = (env, valt) => hiv(foglalasKeres, env, { method: 'POST', ut: '/api/foglalas-keres', body: kerTorzs(valt) });
const adminHiv = (env, method, ut, body) => hiv(adminKapu, env, {
  method, ut, body, admin: true, params: { ut: ut.replace(/^\/api\/admin\/?/, '').split('/').filter(Boolean) },
});
const sor = async (env) => (await env.DB.prepare('SELECT * FROM gcal_sor').all()).results;

// ---------------------------------------------------------------- tesztek

test('új kérés: sárga „Foglalási kérés” esemény 14:00-tól 10:00-ig, minden adattal és admin-linkkel', async () => {
  const env = kornyezet();
  const r = await kuld(env);
  assert.equal(r.status, 201);
  const { azonosito } = await r.json();
  const e = google.esemenyek.get(esemenyAzonosito(azonosito));
  assert.ok(e, 'az esemény létrejött');
  assert.match(e.id, /^[a-v0-9]{5,1024}$/, 'base32hex azonosító');
  assert.equal(e.summary, 'Foglalási kérés · David teszt · 3 fő');
  assert.equal(e.colorId, SZIN.keres);
  assert.deepEqual(e.start, { dateTime: `${nap(20)}T14:00:00`, timeZone: 'Europe/Budapest' });
  assert.deepEqual(e.end, { dateTime: `${nap(23)}T10:00:00`, timeZone: 'Europe/Budapest' });
  for (const resz of ['+36201234567', 'david.teszt@example.com', 'Gyerek: 1', 'Kutya: igen', 'Későn érkezünk.', `${ORIGIN}/admin/#keres/${azonosito}`, ...RESZLET_SOROK]) {
    assert.ok(e.description.includes(resz), `a leírásban: ${resz}`);
  }
  assert.equal((await sor(env)).length, 0, 'a sikeres tétel kikerült a sorból');
});

test('visszaigazolás: ugyanaz az esemény alakul át zöld „Foglalás · <név>”-re', async () => {
  const env = kornyezet();
  const { azonosito } = await (await kuld(env)).json();
  assert.equal((await adminHiv(env, 'POST', `/api/admin/keres/${azonosito}/visszaigazol`, {})).status, 200);
  assert.equal(google.esemenyek.size, 1);
  const e = google.esemenyek.get(esemenyAzonosito(azonosito));
  assert.equal(e.summary, 'Foglalás · David teszt');
  assert.equal(e.colorId, SZIN.foglalas);
  assert.ok(google.hivasok.some((h) => h.method === 'PATCH'), 'frissítés, nem új esemény');
  for (const resz of RESZLET_SOROK) assert.ok(e.description.includes(resz), `a foglalás leírásában: ${resz}`);
});

test('kézi foglalás bővített adatokkal: a leírásban csak a megadottak, számlázási adattal', async () => {
  const env = kornyezet();
  const { id } = await (await adminHiv(env, 'POST', '/api/admin/foglalas', {
    nev: 'David teszt', erkezes: nap(5), tavozas: nap(7), erkezesIdo: '15:00', kozlekedes: 'tomegkozlekedes', szamlazasNev: 'David teszt Bt.',
  })).json();
  const d = google.esemenyek.get(esemenyAzonosito(id)).description;
  for (const resz of ['Érkezés várható ideje: 15:00 körül', 'Közlekedés: tömegközlekedéssel', 'Számlázás: David teszt Bt.']) assert.ok(d.includes(resz), resz);
  for (const nincs of ['Autók száma', 'Gyerekek életkora', 'Alkalom']) assert.ok(!d.includes(nincs), nincs);
});

test('elutasítás és törlés: az esemény törlődik a naptárból', async () => {
  const env = kornyezet();
  const a = (await (await kuld(env)).json()).azonosito;
  const b = (await (await kuld(env, { erkezes: nap(30), tavozas: nap(32) })).json()).azonosito;
  assert.equal(google.esemenyek.size, 2);
  await adminHiv(env, 'POST', `/api/admin/keres/${a}/elutasit`, { indok: 'Erre az időszakra nem tudunk fogadni.' });
  assert.ok(!google.esemenyek.has(esemenyAzonosito(a)));
  await adminHiv(env, 'DELETE', `/api/admin/keres/${b}`);
  assert.equal(google.esemenyek.size, 0);
});

test('kézi foglalás: bekerül, módosításkor frissül, törléskor eltűnik', async () => {
  const env = kornyezet();
  const { id } = await (await adminHiv(env, 'POST', '/api/admin/foglalas', { nev: 'David teszt', erkezes: nap(5), tavozas: nap(7), megjegyzes: 'szallas.hu' })).json();
  const eid = esemenyAzonosito(id);
  assert.equal(google.esemenyek.get(eid).summary, 'Foglalás · David teszt');
  assert.match(google.esemenyek.get(eid).description, /Megjegyzés: szallas\.hu/);
  await adminHiv(env, 'PUT', `/api/admin/foglalas/${id}`, { nev: 'David teszt', erkezes: nap(6), tavozas: nap(9) });
  assert.equal(google.esemenyek.get(eid).end.dateTime, `${nap(9)}T10:00:00`);
  await adminHiv(env, 'DELETE', `/api/admin/foglalas/${id}`);
  assert.equal(google.esemenyek.size, 0);
});

test('lezárt nap: egész napos szürke esemény, a lezárás utolsó napját is lefedi; törléskor eltűnik', async () => {
  const env = kornyezet();
  const { id } = await (await adminHiv(env, 'POST', '/api/admin/lezaras', { tol: nap(10), ig: nap(11), ok: 'karbantartás' })).json();
  const e = google.esemenyek.get(esemenyAzonosito(id));
  assert.equal(e.summary, 'Lezárva · karbantartás');
  assert.deepEqual(e.start, { date: nap(10) });
  assert.deepEqual(e.end, { date: nap(12) });
  assert.equal(e.colorId, SZIN.lezaras);
  await adminHiv(env, 'DELETE', `/api/admin/lezaras/${id}`);
  assert.equal(google.esemenyek.size, 0);
});

test('átmeneti Google-hiba: a kérés így is 201, a tétel a sorban vár, és a várakozás után bekerül', async () => {
  const env = kornyezet();
  google.hibak.push(503);
  const r = await kuld(env);
  assert.equal(r.status, 201, 'a kérés sikere nem függ a Google-tól');
  const { azonosito } = await r.json();
  assert.equal(google.esemenyek.size, 0);
  let s = await sor(env);
  assert.equal(s.length, 1);
  assert.equal(s[0].probalkozas, 1);
  assert.match(s[0].hiba, /átmenetileg/);

  // a várakozási idő előtt az ütemező nem próbálja újra
  const hivasokElotte = google.hivasok.length;
  const korai = await naptarSzinkron(env, env.DB, { sorbol: true, csakRegi: true, most: s[0].frissitve + 60e3 });
  assert.equal(korai.sikeres, 0);
  assert.equal(google.hivasok.length, hivasokElotte, 'nem hívta a Google-t');

  // második hiba: a várakozás nő
  google.hibak.push(500);
  await naptarSzinkron(env, env.DB, { sorbol: true, csakRegi: true, most: s[0].frissitve + naptarUjraVaras(1) });
  s = await sor(env);
  assert.equal(s[0].probalkozas, 2);
  assert.equal(naptarUjraVaras(1), 5 * 60e3);
  assert.equal(naptarUjraVaras(2), 10 * 60e3);
  assert.equal(naptarUjraVaras(20), 6 * 3600e3);

  const kesobb = await naptarSzinkron(env, env.DB, { sorbol: true, csakRegi: true, most: s[0].frissitve + naptarUjraVaras(2) });
  assert.equal(kesobb.sikeres, 1);
  assert.ok(google.esemenyek.has(esemenyAzonosito(azonosito)));
  assert.equal((await sor(env)).length, 0);
});

test('végleges hiba (403, nincs megosztva): a tétel a sorban marad, az admin látja a magyar hibát', async () => {
  const env = kornyezet();
  google.hibak.push(403);
  await adminHiv(env, 'POST', '/api/admin/lezaras', { tol: nap(10), ig: nap(10) });
  const att = await (await adminHiv(env, 'GET', '/api/admin/attekintes')).json();
  assert.equal(att.googleNaptar.bekotve, true);
  assert.equal(att.googleNaptar.varakozik, 1);
  assert.match(att.googleNaptar.utolsoHiba.uzenet, /Események módosítása/);
  assert.equal(att.googleNaptar.szolgaltatasFiok, 'happynest-naptar@projekt.iam.gserviceaccount.com');
  assert.ok(!JSON.stringify(att).includes('PRIVATE KEY'), 'titok nem kerül ki');
});

test('bekötés nélkül (nincs kulcs vagy naptár-ID) nincs Google-hívás, minden más működik', async () => {
  for (const env of [kornyezet({ GOOGLE_SA_KEY: '' }), kornyezet({ GOOGLE_NAPTAR_ID: '' })]) {
    google.hivasok.length = 0;
    assert.equal((await kuld(env)).status, 201);
    assert.equal(google.hivasok.length, 0);
  }
});
