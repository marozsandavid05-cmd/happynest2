// GET /api/arlista
// A nyilvános árlista az oldalnak (az admin szerkeszti, ezért az oldalon nem lehet beégetve). Személyes adat nincs benne.
//
// Válasz: { hetkoznap: { "1": 45000, ..., "7": 90000 }, hetvege: { ... }, gyerek: { ingyenesIg, felarIg, felar,
//   egyseg: 'ej'|'tartozkodas', fonekSzamit }, elolegSzazalek, maxVendeg, kutyaFelar, hetvegeEgyutt,
//   kiemelt: [{ nev, tol, ig, ar: { "1": ..., ... }, minEj }] }
// A kiemelt lista a még nem lezárult időszakokat adja (az utolsó éjszakájuk ma vagy később van), a tol szerint.
// A tol és az ig az első és az utolsó éjszaka. A hetvegeEgyutt: a péntek és a szombat éjszaka csak együtt foglalható.
// A létszám-kulcsok 1-től a legnagyobb foglalható létszámig mennek. Rövid gyorsítótár (5 perc): a foglaláskor
// a szerver mindig a friss árral számol.

import { json, metodusok } from '../_lib/http.js';
import { sema } from '../_lib/sema.js';
import { beallitasok, kiemeltLista } from '../_lib/tarolo.js';
import { budapestiMa } from '../_lib/datum.js';

function corsFejlec(request, env) {
  const origin = request.headers.get('Origin');
  const engedett = new Set([new URL(request.url).origin, ...String(env.ENGEDETT_ORIGINEK || '').split(',').map((s) => s.trim()).filter(Boolean)]);
  return origin && engedett.has(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : { Vary: 'Origin' };
}

export function arlista(b, kiemelt = []) {
  const tabla = (lista) => Object.fromEntries(Array.from({ length: b.maxVendeg }, (_, i) => [String(i + 1), lista[i]]));
  return {
    hetkoznap: tabla(b.arHetkoznap),
    hetvege: tabla(b.arHetvege),
    gyerek: { ingyenesIg: b.gyerekIngyenesKor, felarIg: b.gyerekFelarKor, felar: b.gyerekDij, egyseg: b.gyerekEgyseg, fonekSzamit: b.gyerekFonek },
    elolegSzazalek: b.elolegSzazalek,
    maxVendeg: b.maxVendeg,
    kutyaFelar: 0,
    hetvegeEgyutt: b.hetvegeEgyutt !== false,
    kiemelt: kiemelt.map((k) => ({ nev: k.nev, tol: k.tol, ig: k.ig, ar: tabla(k.ar), minEj: k.minEj })),
  };
}

export const onRequest = metodusok({
  async GET(context) {
    const { request, env } = context;
    await sema(env.DB);
    const [b, kiemelt] = await Promise.all([beallitasok(env.DB), kiemeltLista(env.DB, { igTol: budapestiMa() })]);
    return json(arlista(b, kiemelt), 200, { 'Cache-Control': 'public, max-age=300', ...corsFejlec(request, env) });
  },
});
