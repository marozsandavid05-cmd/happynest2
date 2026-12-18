// GET /api/arlista
// A nyilvános árlista az oldalnak (az admin szerkeszti, ezért az oldalon nem lehet beégetve). Személyes adat nincs benne.
//
// Válasz: { hetkoznap: { "1": 45000, ..., "7": 90000 }, hetvege: { ... }, gyerek: { ingyenesIg, felarIg, felar,
//   egyseg: 'ej'|'tartozkodas', fonekSzamit }, elolegSzazalek, maxVendeg, kutyaFelar }
// A létszám-kulcsok 1-től a legnagyobb foglalható létszámig mennek. Rövid gyorsítótár (5 perc): a foglaláskor
// a szerver mindig a friss árral számol.

import { json, metodusok } from '../_lib/http.js';
import { sema } from '../_lib/sema.js';
import { beallitasok } from '../_lib/tarolo.js';

function corsFejlec(request, env) {
  const origin = request.headers.get('Origin');
  const engedett = new Set([new URL(request.url).origin, ...String(env.ENGEDETT_ORIGINEK || '').split(',').map((s) => s.trim()).filter(Boolean)]);
  return origin && engedett.has(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : { Vary: 'Origin' };
}

export function arlista(b) {
  const tabla = (lista) => Object.fromEntries(Array.from({ length: b.maxVendeg }, (_, i) => [String(i + 1), lista[i]]));
  return {
    hetkoznap: tabla(b.arHetkoznap),
    hetvege: tabla(b.arHetvege),
    gyerek: { ingyenesIg: b.gyerekIngyenesKor, felarIg: b.gyerekFelarKor, felar: b.gyerekDij, egyseg: b.gyerekEgyseg, fonekSzamit: b.gyerekFonek },
    elolegSzazalek: b.elolegSzazalek,
    maxVendeg: b.maxVendeg,
    kutyaFelar: 0,
  };
}

export const onRequest = metodusok({
  async GET(context) {
    const { request, env } = context;
    await sema(env.DB);
    return json(arlista(await beallitasok(env.DB)), 200, { 'Cache-Control': 'public, max-age=300', ...corsFejlec(request, env) });
  },
});
