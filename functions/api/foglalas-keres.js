// POST /api/foglalas-keres
// Nyilvános foglalási kérés. A kérés nem foglalás: a naptárban nem látszik, amíg a tulajdonos vissza nem igazolja.
// Mentés után a tulajdonos Google Naptárába esemény kerül (a háttérben, újrapróbálással), a két levél pedig
// az outboxba (kimenni csak bekapcsolt levélküldővel megy). A kérés sikere egyiktől sem függ.

import { json, metodusok, jsonOlvas, sajatOriginrol, HttpError } from '../_lib/http.js';
import { sema } from '../_lib/sema.js';
import { budapestiMa } from '../_lib/datum.js';
import { kerestEllenoriz } from '../_lib/keres-ellenorzes.js';
import { beallitasok, utkozesVizsgal, ujAzonosito, ipLenyomat, korlatLep, korlatTakarit } from '../_lib/tarolo.js';
import { levelSorok, hatterKuldes } from '../_lib/mailer.js';
import { tulajUjKeres, vendegKeresMegerkezett } from '../_lib/levelek.js';
import { sorbaUtasitasok, naptarHatter } from '../_lib/gnaptar.js';

export const VALASZ_UZENET = 'A kérésed megérkezett, hamarosan visszaigazoljuk e-mailben vagy telefonon. A foglalás akkor végleges, ha visszaigazoltuk.';

export const onRequest = metodusok({
  async POST(context) {
    const { request, env } = context;
    if (!sajatOriginrol(request, env)) throw new HttpError(403, 'A kérés nem a weboldalról érkezett, ezért elutasítottuk.');
    const adat = await jsonOlvas(request);

    // honeypot: a látogató nem látja a mezőt, csak a robot tölti ki; neki sikert mutatunk, de nem mentünk
    if (String(adat.weboldal ?? '').trim() !== '') return json({ uzenet: VALASZ_UZENET }, 200);

    const db = env.DB;
    await sema(db);
    const most = Date.now();
    const b = await beallitasok(db);
    const k = kerestEllenoriz(adat, { ma: budapestiMa(most), minEj: b.minEj });
    await utkozesVizsgal(db, k.erkezes, k.tavozas);

    // a korlát csak az érvényes kérést számolja: aki elgépel egy mezőt, attól még elküldheti a kérését
    const ip = request.headers.get('CF-Connecting-IP') || 'ismeretlen';
    if (!(await korlatLep(db, await ipLenyomat(db, ip), most))) {
      throw new HttpError(429, 'Túl sok kérés érkezett erről a címről. Próbáld újra egy óra múlva, vagy hívj minket: +36 20 372 6984.');
    }

    const id = ujAzonosito();
    const origin = env.PUBLIC_ORIGIN || new URL(request.url).origin;
    const keresAdat = { ...k, id };
    await db.batch([
      db.prepare(`INSERT INTO keresek (id, nev, email, telefon, erkezes, tavozas, felnott, gyerek, kutya, uzenet,
        erkezes_ido, kozlekedes, autok, gyerek_eletkor, kutya_info, alkalom, szamlazas_nev, szamlazas_cim, allapot, letrehozva, modositva)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'fuggo', ?, ?)`)
        .bind(id, k.nev, k.email, k.telefon, k.erkezes, k.tavozas, k.felnott, k.gyerek, k.kutya, k.uzenet,
          k.erkezesIdo, k.kozlekedes, k.autok, k.gyerekEletkor, k.kutyaInfo, k.alkalom, k.szamlazasNev, k.szamlazasCim, most, most),
      ...levelSorok(db, id, [
        tulajUjKeres(keresAdat, { cimzett: b.ertesitesiCim, adminUrl: `${origin}/admin/#keres/${id}` }),
        vendegKeresMegerkezett(keresAdat),
      ], most),
      ...sorbaUtasitasok(db, [id], most),
      korlatTakarit(db, most),
    ]);
    naptarHatter(context, env, db, [id], { origin });
    hatterKuldes(context, env, db);
    return json({ azonosito: id, uzenet: VALASZ_UZENET }, 201);
  },
});
