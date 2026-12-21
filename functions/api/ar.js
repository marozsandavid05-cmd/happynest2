// POST /api/ar  { erkezes, tavozas, felnott, gyerekek: [életkor, ...] }
// A foglalás várható ára a foglalási űrlapnak. Ugyanaz a számoló függvény fut, mint a foglaláskor (arazas.js).
//
// Válasz (200): { ejszakak: [{ datum, tipus: 'hetkoznap'|'hetvege'|'kiemelt', ar, idoszak? }], gyerekFelar, osszesen, eloleg, maradek,
//   elolegSzazalek, elolegHatarido, ervenyes, hiba?, mezo? }
// Ha az ár nem számolható (például túl sok vendég), ervenyes: false, az összegek 0, és hiba + mezo mondja meg, miért.
// Ha az ár számolható, de az időszak nem foglalható (múlt, minimum éjszaka, a kiemelt időszak legkevesebb éjszakája, a
// hétvégi pár, foglalt nap), az ár látszik, ervenyes: false. A kiemelt éjszakánál az `idoszak` az időszak neve.

import { json, metodusok, jsonOlvas, sajatOriginrol, HttpError } from '../_lib/http.js';
import { sema } from '../_lib/sema.js';
import { budapestiMa } from '../_lib/datum.js';
import { idoszakEllenoriz } from '../_lib/keres-ellenorzes.js';
import { arSzamol, elolegHatarido, szabalyEllenoriz } from '../_lib/arazas.js';
import { gyerekekBeolvas } from '../_lib/foglalas.js';
import { beallitasok, utkozesVizsgal, kiemeltLista } from '../_lib/tarolo.js';

const NINCS_FEJLEC = { 'Cache-Control': 'no-store' };

function ervenytelen(e, ar = null) {
  if (!(e instanceof HttpError) || e.status >= 500) throw e;
  const alap = ar || { ejszakak: [], gyerekFelar: 0, osszesen: 0, eloleg: 0, maradek: 0, elolegSzazalek: null };
  return json({
    ejszakak: alap.ejszakak, gyerekFelar: alap.gyerekFelar, osszesen: alap.osszesen, eloleg: alap.eloleg, maradek: alap.maradek,
    elolegSzazalek: alap.elolegSzazalek, ervenyes: false, hiba: e.message, ...(e.extra?.mezo ? { mezo: e.extra.mezo } : {}),
  }, 200, NINCS_FEJLEC);
}

export const onRequest = metodusok({
  async POST(context) {
    const { request, env } = context;
    if (!sajatOriginrol(request, env)) throw new HttpError(403, 'A kérés nem a weboldalról érkezett, ezért elutasítottuk.');
    const d = await jsonOlvas(request);
    const db = env.DB;
    await sema(db);
    const ma = budapestiMa();
    const [b, kiemelt] = await Promise.all([beallitasok(db), kiemeltLista(db, { igTol: ma })]);
    const erkezes = String(d.erkezes ?? '').trim();
    const tavozas = String(d.tavozas ?? '').trim();

    let ar;
    try {
      ar = arSzamol({ erkezes, tavozas, felnott: d.felnott, gyerekek: gyerekekBeolvas(d) }, b, kiemelt);
    } catch (e) {
      return ervenytelen(e);
    }
    try {
      idoszakEllenoriz(erkezes, tavozas, { ma, minEj: b.minEj });
      szabalyEllenoriz({ erkezes, tavozas }, b, kiemelt);
      await utkozesVizsgal(db, erkezes, tavozas);
    } catch (e) {
      return ervenytelen(e, ar);
    }
    return json({
      ejszakak: ar.ejszakak, gyerekFelar: ar.gyerekFelar, osszesen: ar.osszesen, eloleg: ar.eloleg, maradek: ar.maradek,
      elolegSzazalek: ar.elolegSzazalek, elolegHatarido: elolegHatarido(ma, erkezes), ervenyes: true,
    }, 200, NINCS_FEJLEC);
  },
});
