// /api/admin/* végpontjai (a kaput a _middleware.js adja: Access-belépés és CSRF).
//
//   GET    attekintes                     kérések, foglalások, lezárások, beállítások, import- és naptár-állapot
//   POST   keres/:id/visszaigazol         a kérésből foglalás lesz (ugyanazzal az azonosítóval), levél a vendégnek
//   POST   keres/:id/elutasit { indok }   levél a vendégnek az indokkal
//   DELETE keres/:id                      a kérés végleges törlése
//   POST   foglalas                       kézi foglalás (telefonos, szallas.hu-s vendég)
//   PUT    foglalas/:id                   módosítás
//   DELETE foglalas/:id                   törlés levél nélkül (például elírt kézi foglalás)
//   POST   foglalas/:id/eloleg { megerkezett: true|false }   az előleg megérkezett (vagy a jelölés visszavonása); az első
//                                            jelöléskor a vendég egyszer megkapja a „Foglalásod végleges” levelet
//   POST   foglalas/:id/lemond { indok? }  lemondás: a napok felszabadulnak, a vendég levelet kap
//   POST   lezaras { tol, ig, ok }        nap vagy napok lezárása (karbantartás, saját használat)
//   DELETE lezaras/:id
//   PUT    beallitasok                    { minEj?, ertesitesiCim?, icalImport?, és az ártábla: arHetkoznap?, arHetvege?,
//                                            maxVendeg?, gyerekIngyenesKor?, gyerekFelarKor?, gyerekDij?, gyerekEgyseg?,
//                                            gyerekFonek?, elolegSzazalek?, lemondasiFeltetelek?, bankszamla?, kedvezmenyezett?, bank?,
//                                            hetvegeEgyutt? }
//   POST   kiemelt { nev, tol, ig, ar: [1-7 főre], minEj? }   kiemelt időszak (ünnep, szünet) saját árral; átfedés 409
//   PUT    kiemelt/:id                    módosítás (ugyanazok a mezők)
//   DELETE kiemelt/:id                    törlés (puha: torolve_at)
//   GET    ical-link                      a kiadott iCal-naptár címe (titkos kulccsal)
//   POST   ical-link/uj                   új kulcs (a régi cím megszűnik)
//   POST   ical-import                    a külső naptárak beolvasása most
//   POST   naptar-szinkron                a Google Naptár várakozó tételeinek újrapróbálása most
//   GET    levelek                        az outbox utolsó 50 levele

import { json, jsonOlvas, HttpError, metodusok } from '../../_lib/http.js';
import { sema } from '../../_lib/sema.js';
import { budapestiMa, napHozzaad, ervenyesDatum, napKulonbseg, magyarDatum } from '../../_lib/datum.js';
import { idoszakEllenoriz, telefonNormalizal, reszletekEllenoriz, MAX_VENDEG } from '../../_lib/keres-ellenorzes.js';
import { normalizalEmail } from '../../_lib/email-cim.js';
import {
  beallitasok, beallitasIr, beallitasEllenoriz, valtozott, titok, titokUj, utkozesVizsgal,
  ejszakaFoglal, ejszakaFelszabadit, batchUtkozessel, ujAzonosito, kiemeltLista,
} from '../../_lib/tarolo.js';
import { levelSorok, levelSorokHa, hatterKuldes } from '../../_lib/mailer.js';
import { vendegVisszaigazolva, vendegElutasitva, vendegFoglalasLemondva, vendegFoglalasVegleges } from '../../_lib/levelek.js';
import { arazasOsszhang, kiemeltEllenoriz, kiemeltAtfedes } from '../../_lib/arazas.js';
import { sorbaUtasitasok, naptarHatter, naptarSzinkron, naptarAllapot, bekotve } from '../../_lib/gnaptar.js';
import { importFuttat, cimRovid } from '../../_lib/ical-import.js';

const ID_RE = /^[A-Z0-9]{8}$/;
const LEZ_RE = /^L[A-Z0-9]{8}$/;
const KIEM_RE = /^K[A-Z0-9]{8}$/;
const szoveg = (v, max, mezo, nev) => {
  const s = String(v ?? '').normalize('NFC').trim();
  if (s.length > max) throw new HttpError(400, `${nev} legfeljebb ${max} karakter lehet.`, { mezo });
  return s;
};

// a foglalás bővített adatainak oszlopai (a keresek és a foglalasok táblában ugyanezek)
const RESZLET_OSZLOPOK = 'erkezes_ido, kozlekedes, autok, gyerek_eletkor, kutya_info, alkalom, szamlazas_nev, szamlazas_cim';
const reszletErtekek = (a) => [a.erkezesIdo, a.kozlekedes, a.autok, a.gyerekEletkor, a.kutyaInfo, a.alkalom, a.szamlazasNev, a.szamlazasCim];
const reszletSorbol = (r) => [r.erkezes_ido, r.kozlekedes, r.autok, r.gyerek_eletkor, r.kutya_info, r.alkalom, r.szamlazas_nev, r.szamlazas_cim];

const nincs = (mi) => new HttpError(404, `${mi} nem található, lehet, hogy közben törölték. Töltsd újra az oldalt.`);

function origin(context) {
  return context.env.PUBLIC_ORIGIN || new URL(context.request.url).origin;
}

function utvonal(context) {
  const p = context.params.ut;
  return Array.isArray(p) ? p : String(p || '').split('/').filter(Boolean);
}

// ---------------------------------------------------------------- áttekintés

async function attekintes(context) {
  const { env } = context;
  const db = env.DB;
  const ma = budapestiMa();
  const regiHatar = Date.now() - 30 * 86400e3;
  const [k, f, l, b, imp, gn, kiemelt] = await Promise.all([
    db.prepare(`SELECT id, nev, email, telefon, erkezes, tavozas, felnott, gyerek, kutya, uzenet, allapot, elutasitas_oka, letrehozva, ${RESZLET_OSZLOPOK}
      FROM keresek WHERE allapot = 'fuggo' OR modositva >= ? ORDER BY allapot != 'fuggo', erkezes LIMIT 200`).bind(regiHatar).all(),
    // a lemondott foglalás is látszik (áthúzva), a törölt nem
    db.prepare(`SELECT id, nev, email, telefon, erkezes, tavozas, felnott, gyerek, kutya, megjegyzes, forras, ${RESZLET_OSZLOPOK},
        osszesen, eloleg, eloleg_hatarido, eloleg_megerkezett, ar_reszletek, lemondva_at, lemondas_oka
      FROM foglalasok WHERE (torolve_at IS NULL OR lemondva_at IS NOT NULL) AND tavozas >= ? ORDER BY erkezes LIMIT 300`).bind(napHozzaad(ma, -60)).all(),
    db.prepare(`SELECT id, tol, ig, ok FROM lezarasok WHERE torolve_at IS NULL AND ig >= ? ORDER BY tol LIMIT 200`).bind(napHozzaad(ma, -60)).all(),
    beallitasok(db),
    db.prepare(`SELECT url, allapot, uzenet, esemenyek, utolso_proba, utolso_siker FROM import_allapot`).all(),
    naptarAllapot(env, db),
    kiemeltLista(db),
  ]);
  const levelek = await db.prepare(`SELECT COUNT(*) AS n FROM outbox WHERE sent = 0`).first('n');
  // a Google Naptár elakadt tételeinek újrapróbálása a háttérben (a választ nem lassítja)
  if (bekotve(env) && gn.varakozik && typeof context.waitUntil === 'function') {
    context.waitUntil(naptarSzinkron(env, db, { sorbol: true, csakRegi: true, origin: origin(context) }).catch((e) => console.error('[gnaptar]', e && e.message)));
  }
  return json({
    ma,
    belepve: context.data.email,
    keresek: k.results || [],
    foglalasok: f.results || [],
    lezarasok: l.results || [],
    beallitasok: b,
    kiemelt,
    importok: (imp.results || []).map((r) => ({
      cim: cimRovid(r.url), allapot: r.allapot, uzenet: r.uzenet, esemenyek: r.esemenyek,
      utolsoProba: new Date(r.utolso_proba).toISOString(), utolsoSiker: r.utolso_siker ? new Date(r.utolso_siker).toISOString() : null,
    })),
    googleNaptar: gn,
    levelekKuldetlen: Number(levelek) || 0,
  });
}

// ---------------------------------------------------------------- kérések

async function keresBetolt(db, id) {
  if (!ID_RE.test(id)) throw nincs('A kérés');
  const k = await db.prepare(`SELECT * FROM keresek WHERE id = ?`).bind(id).first();
  if (!k) throw nincs('A kérés');
  return k;
}

const ejszakakSzama = (k) => napKulonbseg(k.erkezes, k.tavozas);

async function visszaigazol(context, id) {
  const db = context.env.DB;
  const k = await keresBetolt(db, id);
  if (k.allapot !== 'fuggo') throw new HttpError(409, k.allapot === 'visszaigazolt' ? 'Ezt a kérést már visszaigazoltad.' : 'Ezt a kérést már elutasítottad.');
  await utkozesVizsgal(db, k.erkezes, k.tavozas, {
    uzenet: 'Erre az időszakra már van foglalás vagy lezárt nap (a szallas.hu vagy a Booking naptárában is lehet). Előbb azt nézd meg, vagy utasítsd el a kérést.',
  });
  const most = Date.now();
  await batchUtkozessel(db, [
    ejszakaFoglal(db, k.erkezes, k.tavozas, `f:${k.id}`),
    db.prepare(`INSERT INTO foglalasok (id, nev, email, telefon, erkezes, tavozas, felnott, gyerek, kutya, megjegyzes, ${RESZLET_OSZLOPOK}, forras, keres_id, letrehozva, modositva)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'keres', ?, ?, ?)`)
      .bind(k.id, k.nev, k.email, k.telefon, k.erkezes, k.tavozas, k.felnott, k.gyerek, k.kutya, k.uzenet ? `Vendég üzenete: ${k.uzenet}` : '',
        ...reszletSorbol(k), k.id, most, most),
    db.prepare(`UPDATE keresek SET allapot = 'visszaigazolt', modositva = ? WHERE id = ? AND allapot = 'fuggo'`).bind(most, k.id),
    ...levelSorok(db, k.id, [vendegVisszaigazolva({ ...k, ejszakak: ejszakakSzama(k) })], most),
    ...sorbaUtasitasok(db, [k.id], most),
    valtozott(db, most),
  ], 'Az időszak egy része közben foglalt lett, ezért a kérést nem igazoltuk vissza.');
  naptarHatter(context, context.env, db, [k.id], { origin: origin(context) });
  hatterKuldes(context, context.env, db);
  return json({ ok: true, foglalas: k.id });
}

async function elutasit(context, id) {
  const db = context.env.DB;
  const k = await keresBetolt(db, id);
  if (k.allapot !== 'fuggo') throw new HttpError(409, 'Csak függő kérés utasítható el.');
  const d = await jsonOlvas(context.request);
  const indok = szoveg(d.indok, 1000, 'indok', 'Az indok');
  if (!indok) throw new HttpError(400, 'Írd meg röviden az elutasítás okát, ez a vendégnek szóló levélbe kerül.', { mezo: 'indok' });
  const most = Date.now();
  await db.batch([
    db.prepare(`UPDATE keresek SET allapot = 'elutasitott', elutasitas_oka = ?, modositva = ? WHERE id = ? AND allapot = 'fuggo'`).bind(indok, most, k.id),
    ...levelSorok(db, k.id, [vendegElutasitva({ ...k, ejszakak: ejszakakSzama(k) }, indok)], most),
    ...sorbaUtasitasok(db, [k.id], most),
  ]);
  naptarHatter(context, context.env, db, [k.id], { origin: origin(context) });
  hatterKuldes(context, context.env, db);
  return json({ ok: true });
}

async function keresTorol(context, id) {
  const db = context.env.DB;
  const k = await keresBetolt(db, id);
  const most = Date.now();
  await db.batch([
    db.prepare(`DELETE FROM keresek WHERE id = ?`).bind(k.id),
    ...sorbaUtasitasok(db, [k.id], most),
  ]);
  naptarHatter(context, context.env, db, [k.id], { origin: origin(context) });
  return json({ ok: true });
}

// ---------------------------------------------------------------- kézi foglalás

function foglalasAdat(d) {
  const nev = szoveg(d.nev, 100, 'nev', 'A név').replace(/\s+/g, ' ');
  if (!nev) throw new HttpError(400, 'Add meg a vendég nevét.', { mezo: 'nev' });
  const email = normalizalEmail(d.email, { kotelezo: false, hibaGyar: (s, m) => new HttpError(s, m, { mezo: 'email' }) }) || '';
  let telefon = '';
  if (String(d.telefon ?? '').trim()) {
    telefon = telefonNormalizal(d.telefon);
    if (!telefon) throw new HttpError(400, 'A telefonszám nem érvényes.', { mezo: 'telefon' });
  }
  const erkezes = String(d.erkezes ?? '').trim();
  const tavozas = String(d.tavozas ?? '').trim();
  idoszakEllenoriz(erkezes, tavozas, { multEngedett: true });
  const szam = (v, mezo) => {
    if (v === '' || v == null) return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > MAX_VENDEG) throw new HttpError(400, `0 és ${MAX_VENDEG} közötti egész számot adj meg.`, { mezo });
    return n;
  };
  const felnott = szam(d.felnott, 'felnott');
  const gyerek = szam(d.gyerek, 'gyerek');
  if ((felnott || 0) + (gyerek || 0) > MAX_VENDEG) throw new HttpError(400, `A házban legfeljebb ${MAX_VENDEG} vendég fér el.`, { mezo: 'gyerek' });
  const kutya = d.kutya === true ? 1 : 0;
  return {
    nev, email, telefon, erkezes, tavozas, felnott, gyerek, kutya,
    megjegyzes: szoveg(d.megjegyzes, 2000, 'megjegyzes', 'A megjegyzés'),
    ...reszletekEllenoriz(d, { kotelezo: false, gyerek: gyerek || 0, kutya }),
  };
}

const KEZI_UTKOZES = 'Erre az időszakra már van foglalás vagy lezárt nap. Nézd meg a naptárat, és válassz másik időszakot.';

async function foglalasUj(context) {
  const db = context.env.DB;
  const a = foglalasAdat(await jsonOlvas(context.request));
  await utkozesVizsgal(db, a.erkezes, a.tavozas, { csakSajat: true, uzenet: KEZI_UTKOZES });
  const id = ujAzonosito();
  const most = Date.now();
  await batchUtkozessel(db, [
    ejszakaFoglal(db, a.erkezes, a.tavozas, `f:${id}`),
    db.prepare(`INSERT INTO foglalasok (id, nev, email, telefon, erkezes, tavozas, felnott, gyerek, kutya, megjegyzes, ${RESZLET_OSZLOPOK}, forras, letrehozva, modositva)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'kezi', ?, ?)`)
      .bind(id, a.nev, a.email, a.telefon, a.erkezes, a.tavozas, a.felnott, a.gyerek, a.kutya, a.megjegyzes, ...reszletErtekek(a), most, most),
    ...sorbaUtasitasok(db, [id], most),
    valtozott(db, most),
  ], KEZI_UTKOZES);
  naptarHatter(context, context.env, db, [id], { origin: origin(context) });
  return json({ id }, 201);
}

async function foglalasBetolt(db, id) {
  if (!ID_RE.test(id)) throw nincs('A foglalás');
  const f = await db.prepare(`SELECT * FROM foglalasok WHERE id = ? AND torolve_at IS NULL`).bind(id).first();
  if (!f) throw nincs('A foglalás');
  return f;
}

async function foglalasModosit(context, id) {
  const db = context.env.DB;
  await foglalasBetolt(db, id);
  const a = foglalasAdat(await jsonOlvas(context.request));
  await utkozesVizsgal(db, a.erkezes, a.tavozas, { kiveve: `f:${id}`, csakSajat: true, uzenet: KEZI_UTKOZES });
  const most = Date.now();
  await batchUtkozessel(db, [
    ejszakaFelszabadit(db, `f:${id}`),
    ejszakaFoglal(db, a.erkezes, a.tavozas, `f:${id}`),
    db.prepare(`UPDATE foglalasok SET nev = ?, email = ?, telefon = ?, erkezes = ?, tavozas = ?, felnott = ?, gyerek = ?, kutya = ?, megjegyzes = ?,
      erkezes_ido = ?, kozlekedes = ?, autok = ?, gyerek_eletkor = ?, kutya_info = ?, alkalom = ?, szamlazas_nev = ?, szamlazas_cim = ?, modositva = ?
      WHERE id = ? AND torolve_at IS NULL`)
      .bind(a.nev, a.email, a.telefon, a.erkezes, a.tavozas, a.felnott, a.gyerek, a.kutya, a.megjegyzes, ...reszletErtekek(a), most, id),
    ...sorbaUtasitasok(db, [id], most),
    valtozott(db, most),
  ], KEZI_UTKOZES);
  naptarHatter(context, context.env, db, [id], { origin: origin(context) });
  return json({ ok: true });
}

async function foglalasTorol(context, id) {
  const db = context.env.DB;
  await foglalasBetolt(db, id);
  const most = Date.now();
  await db.batch([
    db.prepare(`UPDATE foglalasok SET torolve_at = ?, modositva = ? WHERE id = ?`).bind(most, most, id),
    ejszakaFelszabadit(db, `f:${id}`),
    ...sorbaUtasitasok(db, [id], most),
    valtozott(db, most),
  ]);
  naptarHatter(context, context.env, db, [id], { origin: origin(context) });
  return json({ ok: true });
}

async function eloleg(context, id) {
  const db = context.env.DB;
  const f = await foglalasBetolt(db, id);
  const d = await jsonOlvas(context.request);
  if (typeof d.megerkezett !== 'boolean') throw new HttpError(400, 'Jelöld, hogy az előleg megérkezett-e.', { mezo: 'megerkezett' });
  const most = Date.now();
  // A „Foglalásod végleges” levél csak az első jelöléskor megy (NULL → érték), csak weboldalas foglalásnál (van előleg)
  // és e-mail-címmel. A feltételt az adatbázis dönti el ugyanabban a tranzakcióban, a jelölés előtti állapotból:
  // a vegleges_level_at egyszer íródik, visszavonás és újrajelölés után sem megy ki másodszor.
  const veglegesLevel = d.megerkezett && f.email && f.eloleg != null ? [
    db.prepare(`UPDATE foglalasok SET vegleges_level_at = ? WHERE id = ? AND torolve_at IS NULL AND eloleg IS NOT NULL
      AND eloleg_megerkezett IS NULL AND vegleges_level_at IS NULL`).bind(most, id),
    ...levelSorokHa(db, id, [vendegFoglalasVegleges(f)], most, `EXISTS (SELECT 1 FROM foglalasok WHERE id = ? AND vegleges_level_at = ?)`, [id, most]),
  ] : [];
  const ered = await db.batch([
    ...veglegesLevel,
    db.prepare(`UPDATE foglalasok SET eloleg_megerkezett = ?, modositva = ? WHERE id = ? AND torolve_at IS NULL`).bind(d.megerkezett ? most : null, most, id),
    ...sorbaUtasitasok(db, [id], most),
  ]);
  const level = veglegesLevel.length > 0 && Number(ered[0].meta && ered[0].meta.changes) > 0;
  naptarHatter(context, context.env, db, [id], { origin: origin(context) });
  if (level) hatterKuldes(context, context.env, db);
  return json({ ok: true, elolegMegerkezett: d.megerkezett ? most : null, level });
}

async function lemond(context, id) {
  const db = context.env.DB;
  const f = await foglalasBetolt(db, id);
  const d = await jsonOlvas(context.request);
  const indok = szoveg(d.indok, 1000, 'indok', 'Az indok');
  const most = Date.now();
  await db.batch([
    db.prepare(`UPDATE foglalasok SET torolve_at = ?, lemondva_at = ?, lemondas_oka = ?, modositva = ? WHERE id = ? AND torolve_at IS NULL`)
      .bind(most, most, indok, most, id),
    ejszakaFelszabadit(db, `f:${id}`),
    ...(f.email ? levelSorok(db, id, [vendegFoglalasLemondva(f, indok)], most) : []),
    ...sorbaUtasitasok(db, [id], most),
    valtozott(db, most),
  ]);
  naptarHatter(context, context.env, db, [id], { origin: origin(context) });
  hatterKuldes(context, context.env, db);
  return json({ ok: true, level: Boolean(f.email) });
}

// ---------------------------------------------------------------- lezárás

async function lezarasUj(context) {
  const db = context.env.DB;
  const d = await jsonOlvas(context.request);
  const tol = String(d.tol ?? '').trim();
  const ig = String(d.ig ?? d.tol ?? '').trim();
  if (!ervenyesDatum(tol)) throw new HttpError(400, 'Add meg a lezárás első napját.', { mezo: 'tol' });
  if (!ervenyesDatum(ig) || ig < tol) throw new HttpError(400, 'Az utolsó nap nem lehet az első nap előtt.', { mezo: 'ig' });
  if (napKulonbseg(tol, ig) > 365) throw new HttpError(400, 'Egyszerre legfeljebb egy év zárható le.', { mezo: 'ig' });
  const ok = szoveg(d.ok, 200, 'ok', 'Az ok');
  const uzenet = 'A lezárni kívánt napok közül valamelyikre már van foglalás vagy lezárás.';
  await utkozesVizsgal(db, tol, napHozzaad(ig, 1), { csakSajat: true, uzenet });
  const id = ujAzonosito(8, 'L');
  const most = Date.now();
  await batchUtkozessel(db, [
    ejszakaFoglal(db, tol, napHozzaad(ig, 1), `l:${id}`),
    db.prepare(`INSERT INTO lezarasok (id, tol, ig, ok, letrehozva) VALUES (?, ?, ?, ?, ?)`).bind(id, tol, ig, ok, most),
    ...sorbaUtasitasok(db, [id], most),
    valtozott(db, most),
  ], uzenet);
  naptarHatter(context, context.env, db, [id], { origin: origin(context) });
  return json({ id }, 201);
}

async function lezarasTorol(context, id) {
  const db = context.env.DB;
  if (!LEZ_RE.test(id)) throw nincs('A lezárás');
  const l = await db.prepare(`SELECT id FROM lezarasok WHERE id = ? AND torolve_at IS NULL`).bind(id).first();
  if (!l) throw nincs('A lezárás');
  const most = Date.now();
  await db.batch([
    db.prepare(`UPDATE lezarasok SET torolve_at = ? WHERE id = ?`).bind(most, id),
    ejszakaFelszabadit(db, `l:${id}`),
    ...sorbaUtasitasok(db, [id], most),
    valtozott(db, most),
  ]);
  naptarHatter(context, context.env, db, [id], { origin: origin(context) });
  return json({ ok: true });
}

// ---------------------------------------------------------------- kiemelt időszakok

const kiemeltSzoveg = (k) => `${k.nev} (${magyarDatum(k.tol)} és ${magyarDatum(k.ig)} közötti éjszakák)`;

/** Új (id nélkül) vagy módosított kiemelt időszak mentése. Az átfedés-vizsgálat a mentéssel egy utasításban fut. */
async function kiemeltMent(context, id) {
  const db = context.env.DB;
  if (id && !KIEM_RE.test(id)) throw nincs('A kiemelt időszak');
  const b = await beallitasok(db);
  const k = kiemeltEllenoriz(await jsonOlvas(context.request), { maxVendeg: b.maxVendeg });
  const lista = await kiemeltLista(db);
  if (id && !lista.some((x) => x.id === id)) throw nincs('A kiemelt időszak');
  const atfedesHiba = (x) => new HttpError(409, `Ez az időszak átfedi ezt: ${kiemeltSzoveg(x)}. Egy éjszaka csak egy kiemelt időszakba tartozhat, ezért előbb azt módosítsd.`, { mezo: 'tol' });
  const elso = kiemeltAtfedes({ ...k, id }, lista);
  if (elso) throw atfedesHiba(elso);
  const most = Date.now();
  const ujId = id || ujAzonosito(8, 'K');
  // a NOT EXISTS védi az átfedést akkor is, ha közben egy másik mentés ugyanide írt
  const nincsAtfedes = `NOT EXISTS (SELECT 1 FROM kiemelt_idoszakok WHERE torolve_at IS NULL AND id != ? AND tol <= ? AND ig >= ?)`;
  const r = id
    ? await db.prepare(`UPDATE kiemelt_idoszakok SET nev = ?, tol = ?, ig = ?, ar = ?, min_ej = ?, modositva = ? WHERE id = ? AND torolve_at IS NULL AND ${nincsAtfedes}`)
      .bind(k.nev, k.tol, k.ig, JSON.stringify(k.ar), k.minEj, most, id, id, k.ig, k.tol).run()
    : await db.prepare(`INSERT INTO kiemelt_idoszakok (id, nev, tol, ig, ar, min_ej, letrehozva, modositva) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${nincsAtfedes}`)
      .bind(ujId, k.nev, k.tol, k.ig, JSON.stringify(k.ar), k.minEj, most, most, ujId, k.ig, k.tol).run();
  if (!r.meta.changes) {
    const ujra = kiemeltAtfedes({ ...k, id }, await kiemeltLista(db));
    if (ujra) throw atfedesHiba(ujra);
    throw nincs('A kiemelt időszak');
  }
  return json({ ok: true, id: ujId }, id ? 200 : 201);
}

async function kiemeltTorol(context, id) {
  const db = context.env.DB;
  if (!KIEM_RE.test(id)) throw nincs('A kiemelt időszak');
  const r = await db.prepare(`UPDATE kiemelt_idoszakok SET torolve_at = ? WHERE id = ? AND torolve_at IS NULL`).bind(Date.now(), id).run();
  if (!r.meta.changes) throw nincs('A kiemelt időszak');
  return json({ ok: true });
}

// ---------------------------------------------------------------- beállítások, iCal, szinkron

async function beallitasMent(context) {
  const db = context.env.DB;
  const uj = beallitasEllenoriz(await jsonOlvas(context.request));
  // az ártábla összhangja a mentés utáni teljes beállításon (a max fő minden létszámához kell ár)
  const teljes = { ...(await beallitasok(db)), ...uj };
  arazasOsszhang(teljes);
  // a még előttünk álló kiemelt időszakoknál is kell ár a legnagyobb létszám minden főjére
  for (const k of await kiemeltLista(db, { igTol: budapestiMa() })) {
    for (let fo = 1; fo <= teljes.maxVendeg; fo++) {
      if (!Number.isInteger(k.ar[fo - 1])) {
        throw new HttpError(400, `Előbb add meg ${fo} főre is az árat ennél a kiemelt időszaknál: ${k.nev}. Utána növelheted a legnagyobb létszámot.`, { mezo: 'maxVendeg' });
      }
    }
  }
  const most = Date.now();
  const ut = Object.entries(uj).map(([k, v]) => beallitasIr(db, k, v, most));
  if (ut.length) await db.batch([...ut, valtozott(db, most)]);
  return json({ ok: true, beallitasok: await beallitasok(db) });
}

const icalCim = (context, kulcs) => `${origin(context)}/api/naptar.ics?kulcs=${kulcs}`;

export const onRequest = async (context) => {
  await sema(context.env.DB);
  const [a, b, c] = utvonal(context);
  const kezelo = {
    GET: () => {
      if (a === 'attekintes' && !b) return attekintes(context);
      if (a === 'ical-link' && !b) return titok(context.env.DB, 'ical-kulcs').then((k) => json({ url: icalCim(context, k) }));
      if (a === 'levelek' && !b) {
        return context.env.DB.prepare(`SELECT id, tipus, cimzett, targy, sent, hiba, letrehozva FROM outbox ORDER BY id DESC LIMIT 50`).all()
          .then((r) => json({ levelek: r.results || [] }));
      }
      return null;
    },
    POST: () => {
      if (a === 'keres' && b && c === 'visszaigazol') return visszaigazol(context, b);
      if (a === 'keres' && b && c === 'elutasit') return elutasit(context, b);
      if (a === 'foglalas' && !b) return foglalasUj(context);
      if (a === 'foglalas' && b && c === 'eloleg') return eloleg(context, b);
      if (a === 'foglalas' && b && c === 'lemond') return lemond(context, b);
      if (a === 'lezaras' && !b) return lezarasUj(context);
      if (a === 'kiemelt' && !b) return kiemeltMent(context, null);
      if (a === 'ical-link' && b === 'uj' && !c) return titokUj(context.env.DB, 'ical-kulcs').then((k) => json({ url: icalCim(context, k) }));
      if (a === 'ical-import' && !b) return importFuttat(context.env, context.env.DB).then((eredmeny) => json({ eredmeny }));
      if (a === 'naptar-szinkron' && !b) {
        if (!bekotve(context.env)) throw new HttpError(409, 'A Google Naptár még nincs bekötve (GOOGLE_SA_KEY és GOOGLE_NAPTAR_ID kell).');
        return naptarSzinkron(context.env, context.env.DB, { sorbol: true, origin: origin(context) }).then((r) => json(r));
      }
      return null;
    },
    PUT: () => {
      if (a === 'foglalas' && b && !c) return foglalasModosit(context, b);
      if (a === 'beallitasok' && !b) return beallitasMent(context);
      if (a === 'kiemelt' && b && !c) return kiemeltMent(context, b);
      return null;
    },
    DELETE: () => {
      if (a === 'keres' && b && !c) return keresTorol(context, b);
      if (a === 'foglalas' && b && !c) return foglalasTorol(context, b);
      if (a === 'lezaras' && b && !c) return lezarasTorol(context, b);
      if (a === 'kiemelt' && b && !c) return kiemeltTorol(context, b);
      return null;
    },
  };
  return metodusok(Object.fromEntries(Object.entries(kezelo).map(([metodus, fn]) => [metodus, async () => {
    const r = await fn();
    if (r === null) throw new HttpError(404, 'Ismeretlen admin-végpont.');
    return r;
  }])))(context);
};
