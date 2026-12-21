// A nyilvános foglalás fogadása (POST /api/foglalas és a régi POST /api/foglalas-keres).
//
// FOGLALAS_MOD (környezeti változó):
//   azonnali  (alap)  a napok azonnal foglaltak: ütközés-ellenőrzés, a foglalás és az éjszakák egy tranzakcióban,
//                     az árat a szerver számolja (arazas.js), a kliens által küldött árat nem fogadjuk el. A vendég
//                     „rögzítettük” levelet kap; a foglalás az előleg beérkezésével végleges (az admin jelöli, ekkor
//                     megy a „végleges” levél), a határidő napján az ütemező emlékeztetőt küld (emlekezteto.js).
//   keres             a régi működés: foglalási kérés, a tulajdonos az adminban igazolja vissza.
//
// A gyerekek életkora `gyerekek: [szám, ...]` tömbben jön. A régi űrlap `gyerek` darabszámot és `gyerekEletkor`
// szöveget küldött: ezt is elfogadjuk, ha a szövegben pontosan annyi szám van, ahány gyerek.

import { json, jsonOlvas, sajatOriginrol, HttpError, mezoHiba } from './http.js';
import { sema } from './sema.js';
import { budapestiMa } from './datum.js';
import { kerestEllenoriz } from './keres-ellenorzes.js';
import { arSzamol, gyerekekEllenoriz, elolegHatarido, szabalyEllenoriz } from './arazas.js';
import {
  beallitasok, kiemeltLista, utkozesVizsgal, ujAzonosito, ipLenyomat, korlatLep, korlatTakarit, ejszakaFoglal, batchUtkozessel, valtozott,
} from './tarolo.js';
import { levelSorok, hatterKuldes } from './mailer.js';
import { tulajUjKeres, vendegKeresMegerkezett, tulajUjFoglalas, vendegFoglalasRogzitve } from './levelek.js';
import { sorbaUtasitasok, naptarHatter } from './gnaptar.js';

export const KERES_UZENET = 'A kérésed megérkezett, hamarosan visszaigazoljuk e-mailben vagy telefonon. A foglalás akkor végleges, ha visszaigazoltuk.';
export const FOGLALAS_UZENET = 'A napokat lefoglaltuk. A foglalásod az előleg beérkezésével válik véglegessé. A részleteket és a fizetés módját e-mailben is elküldjük.';
const UTKOZES_UZENET = 'A kiválasztott időszakban a ház már foglalt. Kérjük, válassz másik időpontot, vagy hívj minket: +36 20 372 6984.';

export const foglalasMod = (env) => (String(env.FOGLALAS_MOD ?? '').trim().toLowerCase() === 'keres' ? 'keres' : 'azonnali');

/** A gyerekek életkora: az új `gyerekek` tömb, vagy a régi darabszám és életkor-szöveg. */
export function gyerekekBeolvas(t) {
  if (t.gyerekek !== undefined && t.gyerekek !== null) return gyerekekEllenoriz(t.gyerekek);
  const nyers = typeof t.gyerek === 'string' ? t.gyerek.trim() : t.gyerek;
  if (nyers === undefined || nyers === null || nyers === '' || nyers === 0 || nyers === '0') return [];
  const n = Number(nyers);
  if (!Number.isInteger(n) || n < 0) throw mezoHiba('gyerekek', 'A gyerekek számát egész számmal add meg.');
  const szamok = String(t.gyerekEletkor ?? '').match(/\d+/g) || [];
  if (szamok.length !== n) throw mezoHiba('gyerekek', 'Minden gyereknél add meg az életkort években.');
  return gyerekekEllenoriz(szamok.map(Number));
}

/** [3, 7] → „3 és 7 év” (a levelekbe és a régi gyerek_eletkor oszlopba). */
export function eletkorSzoveg(kor) {
  if (!kor.length) return '';
  const s = kor.map(String);
  return `${s.length === 1 ? s[0] : `${s.slice(0, -1).join(', ')} és ${s.at(-1)}`} év`;
}

const RESZLET_OSZLOPOK = 'erkezes_ido, kozlekedes, autok, gyerek_eletkor, kutya_info, alkalom, szamlazas_nev, szamlazas_cim';
const reszletErtekek = (a) => [a.erkezesIdo, a.kozlekedes, a.autok, a.gyerekEletkor, a.kutyaInfo, a.alkalom, a.szamlazasNev, a.szamlazasCim];

async function korlatEllenoriz(db, request, most) {
  const ip = request.headers.get('CF-Connecting-IP') || 'ismeretlen';
  if (!(await korlatLep(db, await ipLenyomat(db, ip), most))) {
    throw new HttpError(429, 'Túl sok foglalás érkezett erről a címről. Próbáld újra egy óra múlva, vagy hívj minket: +36 20 372 6984.');
  }
}

export async function foglalasFogad(context) {
  const { request, env } = context;
  if (!sajatOriginrol(request, env)) throw new HttpError(403, 'A kérés nem a weboldalról érkezett, ezért elutasítottuk.');
  const adat = await jsonOlvas(request);
  const mod = foglalasMod(env);

  // honeypot: a látogató nem látja a mezőt, csak a robot tölti ki; neki sikert mutatunk, de nem mentünk
  if (String(adat.weboldal ?? '').trim() !== '') return json({ uzenet: mod === 'keres' ? KERES_UZENET : FOGLALAS_UZENET }, 200);

  const db = env.DB;
  await sema(db);
  const most = Date.now();
  const ma = budapestiMa(most);
  const [b, kiemelt] = await Promise.all([beallitasok(db), kiemeltLista(db, { igTol: ma })]);
  // új űrlap: gyerekek tömb; régi űrlap: gyerek darabszám és gyerekEletkor szöveg (ezt változatlanul mentjük)
  const ujForma = adat.gyerekek !== undefined && adat.gyerekek !== null;
  const kor = ujForma ? gyerekekEllenoriz(adat.gyerekek) : null;
  const k = kerestEllenoriz(ujForma ? { ...adat, gyerek: kor.length, gyerekEletkor: eletkorSzoveg(kor) } : adat, { ma, minEj: b.minEj });
  // a kiemelt időszak legkevesebb éjszakája és a hétvégi pár (az admin kézi foglalására nem vonatkozik)
  szabalyEllenoriz(k, b, kiemelt);
  const origin = env.PUBLIC_ORIGIN || new URL(request.url).origin;

  if (mod === 'keres') {
    await utkozesVizsgal(db, k.erkezes, k.tavozas);
    // a korlát csak az érvényes kérést számolja: aki elgépel egy mezőt, attól még elküldheti a kérését
    await korlatEllenoriz(db, request, most);
    const id = ujAzonosito();
    const keresAdat = { ...k, id };
    await db.batch([
      db.prepare(`INSERT INTO keresek (id, nev, email, telefon, erkezes, tavozas, felnott, gyerek, kutya, uzenet, ${RESZLET_OSZLOPOK}, allapot, letrehozva, modositva)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'fuggo', ?, ?)`)
        .bind(id, k.nev, k.email, k.telefon, k.erkezes, k.tavozas, k.felnott, k.gyerek, k.kutya, k.uzenet, ...reszletErtekek(k), most, most),
      ...levelSorok(db, id, [
        tulajUjKeres(keresAdat, { cimzett: b.ertesitesiCim, adminUrl: `${origin}/admin/#keres/${id}` }),
        vendegKeresMegerkezett(keresAdat),
      ], most),
      ...sorbaUtasitasok(db, [id], most),
      korlatTakarit(db, most),
    ]);
    naptarHatter(context, env, db, [id], { origin });
    hatterKuldes(context, env, db);
    return json({ azonosito: id, uzenet: KERES_UZENET }, 201);
  }

  // azonnali foglalás: az árat mindig a szerver számolja (a régi űrlapnál az életkor-szövegből)
  const ar = arSzamol({ erkezes: k.erkezes, tavozas: k.tavozas, felnott: k.felnott, gyerekek: kor ?? gyerekekBeolvas(adat) }, b, kiemelt);
  if (adat.aszf !== true) throw mezoHiba('aszf', 'A foglaláshoz fogadd el az Általános Szerződési Feltételeket és a lemondási feltételeket.');
  await utkozesVizsgal(db, k.erkezes, k.tavozas, { uzenet: UTKOZES_UZENET });
  await korlatEllenoriz(db, request, most);

  const id = ujAzonosito();
  const hatarido = elolegHatarido(ma, k.erkezes);
  const reszlet = { ...ar, gyerekek: kor ?? gyerekekBeolvas(adat) };
  const f = { ...k, id };
  // a batch egy tranzakció: ha közben valaki lefoglalta valamelyik éjszakát, az ejszakak egyedi kulcsa miatt
  // semmi nem mentődik (foglalás, levél, naptár-sor sem), és 409 megy vissza
  await batchUtkozessel(db, [
    ejszakaFoglal(db, k.erkezes, k.tavozas, `f:${id}`),
    db.prepare(`INSERT INTO foglalasok (id, nev, email, telefon, erkezes, tavozas, felnott, gyerek, kutya, megjegyzes, ${RESZLET_OSZLOPOK},
      osszesen, eloleg, eloleg_hatarido, ar_reszletek, aszf_elfogadva, forras, letrehozva, modositva)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'keres', ?, ?)`)
      .bind(id, k.nev, k.email, k.telefon, k.erkezes, k.tavozas, k.felnott, k.gyerek, k.kutya, k.uzenet ? `Vendég üzenete: ${k.uzenet}` : '',
        ...reszletErtekek(k), ar.osszesen, ar.eloleg, hatarido, JSON.stringify(reszlet), most, most, most),
    ...levelSorok(db, id, [
      tulajUjFoglalas(f, { ar, hatarido, cimzett: b.ertesitesiCim, adminUrl: `${origin}/admin/#foglalas/${id}` }),
      vendegFoglalasRogzitve(f, { ar, hatarido, b, origin }),
    ], most),
    ...sorbaUtasitasok(db, [id], most),
    valtozott(db, most),
    korlatTakarit(db, most),
  ], UTKOZES_UZENET);
  naptarHatter(context, env, db, [id], { origin });
  hatterKuldes(context, env, db);
  return json({ azonosito: id, osszesen: ar.osszesen, eloleg: ar.eloleg, elolegHatarido: hatarido, uzenet: FOGLALAS_UZENET }, 201);
}
