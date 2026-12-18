// GET /api/naptar?tol=ÉÉÉÉ-HH-NN&ig=ÉÉÉÉ-HH-NN  (legfeljebb 400 nap)
// A nyilvános naptár napállapotai. Csak a visszaigazolt foglalás, a lezárt nap és az importált foglalás
// számít, a függő kérés nem. Személyes adat nincs a válaszban.

import { json, hibaValasz, HttpError } from '../_lib/http.js';
import { sema } from '../_lib/sema.js';
import { ervenyesDatum, napHozzaad, napKulonbseg, budapestiMa } from '../_lib/datum.js';
import { napAllapotok } from '../_lib/napallapot.js';
import { beallitasok, foglaltLista, naptarValtozott } from '../_lib/tarolo.js';
import { foglalasMod } from '../_lib/foglalas.js';

const MAX_NAP = 400;

function corsFejlec(request, env) {
  const origin = request.headers.get('Origin');
  const sajat = new URL(request.url).origin;
  const engedett = new Set([sajat, ...String(env.ENGEDETT_ORIGINEK || '').split(',').map((s) => s.trim()).filter(Boolean)]);
  return origin && engedett.has(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : { Vary: 'Origin' };
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ hiba: 'Ez a művelet itt nem engedélyezett.' }, 405, { Allow: 'GET' });
  try {
    const q = new URL(request.url).searchParams;
    const ma = budapestiMa();
    const tol = q.get('tol') || ma;
    const ig = q.get('ig') || napHozzaad(tol, 89);
    if (!ervenyesDatum(tol) || !ervenyesDatum(ig)) throw new HttpError(400, 'A tol és az ig paraméter ÉÉÉÉ-HH-NN alakú dátum legyen.');
    if (ig < tol) throw new HttpError(400, 'Az ig nem lehet a tol előtt.');
    if (napKulonbseg(tol, ig) + 1 > MAX_NAP) throw new HttpError(400, `Egyszerre legfeljebb ${MAX_NAP} nap kérhető le.`);
    const db = env.DB;
    await sema(db);
    const [b, lista, valt] = await Promise.all([beallitasok(db), foglaltLista(db, napHozzaad(tol, -1), napHozzaad(ig, 1)), naptarValtozott(db)]);
    const napok = napAllapotok({ tol, ig, ma, ...lista });
    return json({
      erkezes: '14:00',
      tavozas: '10:00',
      minEj: b.minEj,
      maxVendeg: b.maxVendeg,
      foglalasMod: foglalasMod(env),
      frissitve: valt || new Date().toISOString(),
      napok,
    }, 200, { 'Cache-Control': 'public, max-age=60', ...corsFejlec(request, env) });
  } catch (e) {
    return hibaValasz(e);
  }
}
