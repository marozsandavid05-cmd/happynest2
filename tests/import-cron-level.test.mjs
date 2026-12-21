// iCal-import (szallas.hu, Booking), az óránkénti ütemező végpontja és a levél-outbox.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { d1Utanzat, hetvegiSzabalyNelkul } from './d1-utanzat.mjs';
import { icsBeolvas, icsKeszit } from '../functions/_lib/ical.js';
import { importFuttat } from '../functions/_lib/ical-import.js';
import { onRequest as foglalasKeres } from '../functions/api/foglalas-keres.js';
import { onRequest as naptar } from '../functions/api/naptar.js';
import { onRequest as cron } from '../functions/api/cron/orankent.js';
import { sema } from '../functions/_lib/sema.js';
import { beallitasIr } from '../functions/_lib/tarolo.js';
import { outboxKuld, mailMod } from '../functions/_lib/mailer.js';
import { budapestiMa, napHozzaad } from '../functions/_lib/datum.js';
import cronWorker, { futtat as cronFuttat } from '../workers/ical-cron/src/index.js';

const ORIGIN = 'http://localhost:8788';
const nap = (n) => napHozzaad(budapestiMa(), n);
const d = (s) => s.replaceAll('-', '');
const SZALLAS = 'https://szallas.example.hu/ical/teszt.ics';

const ics = (esemenyek) => [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//szallas//HU',
  ...esemenyek.flatMap((e) => ['BEGIN:VEVENT', `UID:${e.uid}`, `DTSTART;VALUE=DATE:${d(e.tol)}`, ...(e.ig ? [`DTEND;VALUE=DATE:${d(e.ig)}`] : []), ...(e.status ? [`STATUS:${e.status}`] : []), 'SUMMARY:Foglalt', 'END:VEVENT']),
  'END:VCALENDAR',
].join('\r\n');

let eredetiFetch;
let kulsoValasz;
beforeEach(() => {
  eredetiFetch = globalThis.fetch;
  kulsoValasz = null;
});
afterEach(() => { globalThis.fetch = eredetiFetch; });

async function kornyezet(extra = {}) {
  const env = { DB: hetvegiSzabalyNelkul(d1Utanzat()), DEV_EMAIL: 'david.teszt@example.com', FOGLALAS_MOD: 'keres', ...extra };
  await sema(env.DB);
  return env;
}

function ctx(env, { method = 'GET', ut, body, fejlec = {} }) {
  const headers = new Headers({ 'CF-Connecting-IP': '203.0.113.7', ...fejlec });
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  return { request: new Request(`${ORIGIN}${ut}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env, params: {}, data: {}, waitUntil() {} };
}

test('iCal-beolvasás: egész napos és időpontos esemény, hiányzó DTEND, lemondott és saját visszaérkező kihagyva, tördelt sor', () => {
  const szoveg = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'UID:a1', 'DTSTART;VALUE=DATE:20270105', 'DTEND;VALUE=DATE:20270108', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:a2', 'DTSTART:20270110T140000Z', 'DTEND:20270112T100000Z', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:a3', 'DTSTART;VALUE=DATE:20270115', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:a4', 'DTSTART;VALUE=DATE:20270120', 'DTEND;VALUE=DATE:20270122', 'STATUS:CANCELLED', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:f-ABC@happynest-vendeghaz', 'DTSTART;VALUE=DATE:20270125', 'DTEND;VALUE=DATE:20270126', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:hosszu-azono', ' sito', 'DTSTART;VALUE=DATE:20270201', 'DTEND;VALUE=DATE:20270202', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:rossz', 'DTSTART;VALUE=DATE:20270231', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  assert.deepEqual(icsBeolvas(szoveg), [
    { uid: 'a1', erkezes: '2027-01-05', tavozas: '2027-01-08' },
    { uid: 'a2', erkezes: '2027-01-10', tavozas: '2027-01-12' },
    { uid: 'a3', erkezes: '2027-01-15', tavozas: '2027-01-16' },
    { uid: 'hosszu-azonosito', erkezes: '2027-02-01', tavozas: '2027-02-02' },
  ]);
  assert.throws(() => icsBeolvas('<html>bejelentkezés</html>'), /nem iCal/);
});

test('iCal-export és -import oda-vissza: a saját esemény nem jön vissza importként', () => {
  const ki = icsKeszit([{ uid: 'f-ABCDEFGH', erkezes: '2027-01-05', tavozas: '2027-01-08' }]);
  assert.ok(ki.split('\r\n').every((s) => new TextEncoder().encode(s).length <= 75));
  assert.deepEqual(icsBeolvas(ki), []);
});

test('import: a szallas.hu foglalása foglaltnak számít, ütközik; hibás letöltésnél a régi adat marad; törölt cím adata törlődik', async () => {
  const env = await kornyezet();
  await beallitasIr(env.DB, 'icalImport', [SZALLAS]).run();
  const hivott = [];
  const fetchFn = async (url) => {
    hivott.push(String(url));
    return kulsoValasz;
  };
  kulsoValasz = new Response(ics([{ uid: 'sz1', tol: nap(3), ig: nap(5) }, { uid: 'sz-regi', tol: nap(-30), ig: nap(-28) }]));
  const e1 = await importFuttat(env, env.DB, { fetchFn });
  assert.deepEqual(hivott, [SZALLAS]);
  assert.equal(e1[0].ok, true);
  assert.equal(e1[0].esemenyek, 1, 'a régi esemény kimarad');

  const r = await naptar(ctx(env, { ut: `/api/naptar?tol=${nap(3)}&ig=${nap(5)}` }));
  assert.deepEqual((await r.json()).napok.map((n) => n.allapot), ['erkezes', 'foglalt', 'tavozas']);
  const keres = await foglalasKeres(ctx(env, {
    method: 'POST', ut: '/api/foglalas-keres', fejlec: { Origin: ORIGIN },
    body: { nev: 'David teszt', email: 'david.teszt@example.com', telefon: '+36201234567', erkezes: nap(4), tavozas: nap(6), felnott: 2, gyerek: 0, kutya: false, uzenet: '', adatkezeles: true, weboldal: '', erkezesIdo: '15:00', kozlekedes: 'egyeb' },
  }));
  assert.equal(keres.status, 409);

  kulsoValasz = new Response('Szerverhiba', { status: 500 });
  const e2 = await importFuttat(env, env.DB, { fetchFn });
  assert.equal(e2[0].ok, false);
  assert.match(e2[0].hiba, /HTTP 500/);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM import_esemenyek').first()).n, 1, 'a régi adat megmaradt');
  assert.equal((await env.DB.prepare('SELECT allapot FROM import_allapot').first()).allapot, 'hiba');

  await beallitasIr(env.DB, 'icalImport', []).run();
  await importFuttat(env, env.DB, { fetchFn });
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM import_esemenyek').first()).n, 0);
});

test('import: üres beállításnál nincs külső hívás', async () => {
  const env = await kornyezet();
  let hivas = 0;
  assert.deepEqual(await importFuttat(env, env.DB, { fetchFn: async () => { hivas++; } }), []);
  assert.equal(hivas, 0);
});

test('ütemező-végpont: kulcs nélkül vagy rossz kulccsal 401/503, jó kulccsal fut', async () => {
  const env = await kornyezet({ CRON_SECRET: 'teszt-cron-kulcs-1234567890' });
  assert.equal((await cron(ctx(env, { method: 'POST', ut: '/api/cron/orankent' }))).status, 401);
  assert.equal((await cron(ctx(env, { method: 'POST', ut: '/api/cron/orankent', fejlec: { 'X-Cron-Kulcs': 'rossz' } }))).status, 401);
  const nincsBeallitva = await kornyezet();
  assert.equal((await cron(ctx(nincsBeallitva, { method: 'POST', ut: '/api/cron/orankent', fejlec: { 'X-Cron-Kulcs': 'x' } }))).status, 503);
  const r = await cron(ctx(env, { method: 'POST', ut: '/api/cron/orankent', fejlec: { 'X-Cron-Kulcs': 'teszt-cron-kulcs-1234567890' } }));
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.deepEqual(j.import, []);
  assert.equal(j.naptar.bekotve, false);
  assert.equal(j.levelek.mod, 'outbox');
});

test('ütemező Worker: a foglaló végpontját hívja a kulccsal, a fetch önálló függvényként', async () => {
  const hivasok = [];
  const ered = await cronFuttat({ FOGLALO_URL: 'https://happynest.example/', CRON_SECRET: 'k' }, async (url, init) => {
    hivasok.push([url, init.method, init.headers['X-Cron-Kulcs']]);
    return Response.json({ ok: true });
  });
  assert.equal(ered.ok, true);
  assert.deepEqual(hivasok, [['https://happynest.example/api/cron/orankent', 'POST', 'k']]);
  assert.equal((await cronFuttat({}, async () => assert.fail('nem hívhat'))).ok, false);
  assert.equal(typeof cronWorker.scheduled, 'function');
});

test('levél: alapból outbox-mód, nincs küldés; Resend-del a fetch önálló függvényként hívva megy ki', async () => {
  const env = await kornyezet();
  assert.equal(mailMod(env), 'outbox');
  assert.equal(mailMod({ MAIL_PROVIDER: 'resend' }), 'outbox', 'kulcs nélkül marad az outbox');
  await env.DB.prepare(`INSERT INTO outbox (tipus, cimzett, targy, html, szoveg, letrehozva) VALUES ('t', 'david.teszt@example.com', 'Tárgy', '<p>x</p>', 'x', ?)`).bind(Date.now()).run();
  globalThis.fetch = () => assert.fail('outbox-módban nincs küldés');
  assert.equal((await outboxKuld(env, env.DB)).kuldve, 0);

  const kuldoEnv = { ...env, MAIL_PROVIDER: 'resend', MAIL_API_KEY: 're_teszt', MAIL_FROM: 'HappyNest Vendégház <foglalas@example.com>' };
  const hivasok = [];
  // a fetch-et a workerd metódusként hívva „Illegal invocation”-nel dobja: az utánzat is ezt teszi
  const szigoru = function (url, init) {
    if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
    hivasok.push([url, JSON.parse(init.body).to[0]]);
    return Promise.resolve(Response.json({ id: 'r1' }));
  };
  const r = await outboxKuld(kuldoEnv, env.DB, { fetchFn: szigoru });
  assert.equal(r.kuldve, 1);
  assert.deepEqual(hivasok, [['https://api.resend.com/emails', 'david.teszt@example.com']]);
  assert.equal((await env.DB.prepare('SELECT sent FROM outbox').first()).sent, 1);
});
