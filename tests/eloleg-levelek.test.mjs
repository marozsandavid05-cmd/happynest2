// Az ügyfél 2026-12-18-i válaszai: foglaláskor a vendég „rögzítettük” levelet kap (a napok azonnal foglaltak, a foglalás
// az előleg beérkezésével végleges), az admin első előleg-jelölésekor egyszer a „végleges” levelet, és az előleg
// határidejének napján 9:00 után egyszer egy emlékeztetőt, ha az előleg még nincs jelölve. Valódi SQLite-on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { d1Utanzat } from './d1-utanzat.mjs';
import { onRequest as foglalasVegpont } from '../functions/api/foglalas.js';
import { onRequest as adminKapu } from '../functions/api/admin/_middleware.js';
import { onRequest as admin } from '../functions/api/admin/[[ut]].js';
import { onRequest as cron } from '../functions/api/cron/orankent.js';
import { budapestiMa, napHozzaad } from '../functions/_lib/datum.js';
import { elolegEmlekeztetok } from '../functions/_lib/emlekezteto.js';

const ORIGIN = 'http://localhost:8788';
const MA = budapestiMa();
const nap = (n) => napHozzaad(MA, n);
const hetNapja = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
const CSUT = (() => { let d = nap(40); while (hetNapja(d) !== 4) d = napHozzaad(d, 1); return d; })();
const csut = (n) => napHozzaad(CSUT, n);

const kornyezet = (extra = {}) => ({ DB: d1Utanzat(), DEV_EMAIL: 'david.teszt@example.com', ...extra });

function ctx(env, { method = 'GET', ut, body, fejlec = {}, params = {} }) {
  const headers = new Headers({ 'CF-Connecting-IP': '203.0.113.7', ...fejlec });
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  return {
    request: new Request(`${ORIGIN}${ut}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    env, params, data: {}, waitUntil: () => {}, next: async () => new Response('statikus'),
  };
}

const torzs = (valt = {}) => ({
  nev: 'David teszt', email: 'david.teszt@example.com', telefon: '06 20 123 4567',
  erkezes: CSUT, tavozas: csut(4), felnott: 2, gyerekek: [], kutya: false,
  uzenet: '', adatkezeles: true, aszf: true, weboldal: '',
  erkezesIdo: '16:30', kozlekedes: 'auto', autok: 1, kutyaInfo: '', alkalom: '', szamlazasNev: '', szamlazasCim: '', ...valt,
});

const foglal = async (env, body) => (await foglalasVegpont(ctx(env, { method: 'POST', ut: '/api/foglalas', body }))).json();
const outbox = async (env) => (await env.DB.prepare('SELECT * FROM outbox ORDER BY id').all()).results;
const tipusu = async (env, tipus) => (await outbox(env)).filter((l) => l.tipus === tipus);
const sor = (env, id) => env.DB.prepare('SELECT * FROM foglalasok WHERE id = ?').bind(id).first();

async function adminHiv(env, method, ut, body) {
  const utReszek = ut.replace(/^\/api\/admin\/?/, '').split('/').filter(Boolean);
  const c = ctx(env, { method, ut, body, params: { ut: utReszek }, fejlec: { Origin: ORIGIN } });
  c.next = () => admin(c);
  return adminKapu(c);
}
const elolegJelol = (env, id, megerkezett) => adminHiv(env, 'POST', `/api/admin/foglalas/${id}/eloleg`, { megerkezett });

// 2 felnőtt, csütörtöktől 4 éjszaka: 45 + 50 + 50 + 45 = 190 000 Ft, előleg 95 000 Ft
const OSSZ = '190\u00a0000\u00a0Ft';
const ELOLEG = '95\u00a0000\u00a0Ft';

// ---------------------------------------------------------------- foglaláskor: „rögzítettük”

test('foglalás: a 201 válasz szövege és a vendég „rögzítettük” levele (nem végleges, az előleggel válik véglegessé)', async () => {
  const env = kornyezet({ PUBLIC_ORIGIN: 'https://happynest.example' });
  const j = await foglal(env, torzs());
  assert.equal(j.uzenet, 'A napokat lefoglaltuk. A foglalásod az előleg beérkezésével válik véglegessé. A részleteket és a fizetés módját e-mailben is elküldjük.');
  const levelek = await outbox(env);
  assert.deepEqual(levelek.map((l) => l.tipus), ['tulaj-uj-foglalas', 'vendeg-foglalas-rogzitve']);
  const v = levelek[1];
  assert.equal(v.targy, 'Foglalásodat rögzítettük (HappyNest Vendégház)');
  assert.equal(v.cimzett, 'david.teszt@example.com');
  for (const resz of [
    'Kedves David teszt!', 'A napokat lefoglaltuk.', 'A foglalásod az előleg beérkezésével válik véglegessé',
    `Azonosító: ${j.azonosito}`, `Összesen: ${OSSZ}`, `Előleg (50%): ${ELOLEG}`, `Kérjük, az előleget (${ELOLEG})`,
    'Fizetési módok: átutalás, SZÉP-kártya (OTP, K&H, MBH), készpénz.', 'Számlaszám: 12072552-02028841-00100000', `Közlemény: ${j.azonosito}`,
    'Lemondási feltételek', 'https://happynest.example/aszf',
  ]) assert.ok(v.szoveg.includes(resz), `vendég: ${resz}`);
  assert.ok(!v.szoveg.includes('A foglalásod végleges'), 'a foglaláskor még nem végleges');
  assert.ok(!/foglaló/i.test(v.szoveg), 'a „foglaló” szó nem szerepel a vendég levelében');
  const tulaj = levelek[0].szoveg;
  assert.ok(!tulaj.includes('A foglalás végleges'), 'a tulajdonos levele sem állítja véglegesnek');
  assert.ok(tulaj.includes('Ha az előleg megérkezett, az adminban jelöld'));
});

// ---------------------------------------------------------------- az első előleg-jelöléskor: „végleges”

test('előleg megérkezett: a vendég egyszer kapja meg a „végleges” levelet, visszavonás és újrajelölés után sem másodszor', async () => {
  const env = kornyezet();
  const j = await foglal(env, torzs());
  assert.deepEqual(await tipusu(env, 'vendeg-foglalas-vegleges'), []);

  assert.equal((await elolegJelol(env, j.azonosito, true)).status, 200);
  const [v, ...tobb] = await tipusu(env, 'vendeg-foglalas-vegleges');
  assert.equal(tobb.length, 0);
  assert.equal(v.cimzett, 'david.teszt@example.com');
  assert.equal(v.targy, 'Foglalásod végleges (HappyNest Vendégház)');
  for (const resz of [
    'Kedves David teszt!', `Megkaptuk az előleget (${ELOLEG})`, 'a foglalásod végleges',
    'Érkezés 14:00 és 24:00 között, önállóan, a kulcsdobozzal. Távozás 10:00-ig.',
    `Azonosító: ${j.azonosito}`, 'Cím: 7668 Gyód, Hrsz. 612/2', `Érkezéskor fizetendő: ${ELOLEG}`, '(4 éjszaka)',
  ]) assert.ok(v.szoveg.includes(resz), `végleges: ${resz}`);
  assert.ok((await sor(env, j.azonosito)).vegleges_level_at > 0);

  // ismételt jelölés, visszavonás, újrajelölés: nincs több levél
  assert.equal((await elolegJelol(env, j.azonosito, true)).status, 200);
  assert.equal((await elolegJelol(env, j.azonosito, false)).status, 200);
  assert.equal((await tipusu(env, 'vendeg-foglalas-vegleges')).length, 1, 'visszavonáskor nem megy levél');
  assert.equal((await elolegJelol(env, j.azonosito, true)).status, 200);
  assert.equal((await tipusu(env, 'vendeg-foglalas-vegleges')).length, 1, 'újrajelöléskor sem megy ki másodszor');
});

test('előleg-jelölés visszavonása elsőként (jelölés nélkül): nem megy levél', async () => {
  const env = kornyezet();
  const j = await foglal(env, torzs());
  assert.equal((await elolegJelol(env, j.azonosito, false)).status, 200);
  assert.deepEqual(await tipusu(env, 'vendeg-foglalas-vegleges'), []);
  assert.equal((await sor(env, j.azonosito)).vegleges_level_at, null);
});

test('kézi foglalás (nincs előleg, ár) előleg-jelölésekor nem megy „végleges” levél', async () => {
  const env = kornyezet();
  const r = await adminHiv(env, 'POST', '/api/admin/foglalas', { nev: 'David teszt', email: 'david.teszt@example.com', erkezes: nap(5), tavozas: nap(7) });
  assert.equal(r.status, 201);
  const { id } = await r.json();
  assert.equal((await elolegJelol(env, id, true)).status, 200);
  assert.deepEqual(await tipusu(env, 'vendeg-foglalas-vegleges'), []);
});

test('a régebben már jelölt előleg (a 0005 előtti foglalás) újrajelölésekor nem megy „végleges” levél', async () => {
  const env = kornyezet();
  const j = await foglal(env, torzs());
  // a 0005 előtt jelölt foglalás: van eloleg_megerkezett, nincs vegleges_level_at; a sema() frissítése pótolja
  await env.DB.prepare('UPDATE foglalasok SET eloleg_megerkezett = 1, vegleges_level_at = NULL WHERE id = ?').bind(j.azonosito).run();
  const { FRISSITES_0005 } = await import('../functions/_lib/sema.js');
  await env.DB.batch(FRISSITES_0005.map((s) => env.DB.prepare(s)));
  assert.equal((await elolegJelol(env, j.azonosito, false)).status, 200);
  assert.equal((await elolegJelol(env, j.azonosito, true)).status, 200);
  assert.deepEqual(await tipusu(env, 'vendeg-foglalas-vegleges'), []);
});

test('lemondás levele: az éjszakák száma az adatbázis sorából (nem „undefined”)', async () => {
  const env = kornyezet();
  const j = await foglal(env, torzs());
  assert.equal((await adminHiv(env, 'POST', `/api/admin/foglalas/${j.azonosito}/lemond`, { indok: 'Teszt.' })).status, 200);
  const [l] = await tipusu(env, 'vendeg-foglalas-lemondva');
  assert.ok(l.szoveg.includes('(4 éjszaka)'), l.szoveg);
  assert.ok(!l.szoveg.includes('undefined'));
});

// ---------------------------------------------------------------- előleg-emlékeztető (óránkénti ütemező)

// a határidő napján: télen UTC+1, nyáron UTC+2, ezért 06:30 UTC biztosan 9 előtt, 08:30 UTC biztosan 9 után van Budapesten
const pillanat = (datum, utc) => Date.parse(`${datum}T${utc}:00Z`);
const korai = (d) => pillanat(d, '06:30');
const kesobb = (d) => pillanat(d, '08:30');

async function hataridosFoglalas(env, valt = {}) {
  const j = await foglal(env, torzs(valt));
  const f = await sor(env, j.azonosito);
  return { id: j.azonosito, hatarido: f.eloleg_hatarido };
}

test('emlékeztető: a határidő napján 9:00 után egyszer megy ki, tartalommal; 9 előtt, előző és következő napon nem', async () => {
  const env = kornyezet();
  const { id, hatarido } = await hataridosFoglalas(env);
  assert.ok(hatarido > MA, 'a foglalás napja nem a határidő napja');

  for (const most of [kesobb(napHozzaad(hatarido, -1)), korai(hatarido), kesobb(napHozzaad(hatarido, 1))]) {
    await elolegEmlekeztetok(env, env.DB, { most });
  }
  assert.deepEqual(await tipusu(env, 'vendeg-eloleg-emlekezteto'), []);

  const ered = await elolegEmlekeztetok(env, env.DB, { most: kesobb(hatarido) });
  assert.equal(ered.kuldve, 1);
  await elolegEmlekeztetok(env, env.DB, { most: kesobb(hatarido) + 3600e3 });
  const levelek = await tipusu(env, 'vendeg-eloleg-emlekezteto');
  assert.equal(levelek.length, 1, 'foglalásonként egyszer');
  const l = levelek[0];
  assert.equal(l.cimzett, 'david.teszt@example.com');
  assert.match(l.targy, /előleg/i);
  assert.ok(l.targy.endsWith('(HappyNest Vendégház)'));
  for (const resz of [
    'Kedves David teszt!', `Azonosító: ${id}`, `Előleg: ${ELOLEG}`, 'tárgytalan',
    'Fizetési módok: átutalás, SZÉP-kártya (OTP, K&H, MBH), készpénz.',
    'Kedvezményezett: Rákosa Péter', 'Bank: Raiffeisen Bank', 'Számlaszám: 12072552-02028841-00100000', `Közlemény: ${id}`,
    'SZÉP-kártyával (OTP, K&H, MBH)', 'Csillag és Péter',
  ]) assert.ok(l.szoveg.includes(resz), `emlékeztető: ${resz}`);
  assert.ok(/\d{4}\. \S+ \d{1,2}\./.test(l.szoveg), 'a határidő magyar dátummal');
  assert.ok(!/foglaló/i.test(l.szoveg));
  assert.ok((await sor(env, id)).eloleg_emlekezteto_at > 0);
});

test('emlékeztető: jelölt előlegnél, lemondott vagy törölt foglalásnál nem megy ki', async () => {
  const env = kornyezet();
  const jelolt = await hataridosFoglalas(env);
  const lemondott = await hataridosFoglalas(env, { erkezes: csut(7), tavozas: csut(10) });
  const torolt = await hataridosFoglalas(env, { erkezes: csut(14), tavozas: csut(17) });
  assert.equal((await elolegJelol(env, jelolt.id, true)).status, 200);
  assert.equal((await adminHiv(env, 'POST', `/api/admin/foglalas/${lemondott.id}/lemond`, {})).status, 200);
  await env.DB.prepare('UPDATE foglalasok SET torolve_at = 1 WHERE id = ?').bind(torolt.id).run();
  await elolegEmlekeztetok(env, env.DB, { most: kesobb(jelolt.hatarido) });
  assert.deepEqual(await tipusu(env, 'vendeg-eloleg-emlekezteto'), []);
});

test('emlékeztető: a határidő napján leadott foglalás (aznap kapta a fizetési adatokat) nem kap emlékeztetőt', async () => {
  const env = kornyezet();
  const { id, hatarido } = await hataridosFoglalas(env);
  // a foglalás a határidő napján született
  await env.DB.prepare('UPDATE foglalasok SET letrehozva = ? WHERE id = ?').bind(korai(hatarido), id).run();
  await elolegEmlekeztetok(env, env.DB, { most: kesobb(hatarido) });
  assert.deepEqual(await tipusu(env, 'vendeg-eloleg-emlekezteto'), []);
});

test('ütemező-végpont: az emlékeztető lépése lefut, és a válaszban látszik', async () => {
  const env = kornyezet({ CRON_SECRET: 'teszt-cron-kulcs-1234567890' });
  const r = await cron(ctx(env, { method: 'POST', ut: '/api/cron/orankent', fejlec: { 'X-Cron-Kulcs': 'teszt-cron-kulcs-1234567890' } }));
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.ok(j.emlekezteto && !j.emlekezteto.hiba, JSON.stringify(j.emlekezteto));
  assert.equal(typeof j.emlekezteto.kuldve, 'number');
});
