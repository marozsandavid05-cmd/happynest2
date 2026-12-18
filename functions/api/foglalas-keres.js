// POST /api/foglalas-keres
// A régi végpont (a korábbi űrlap ide küldött). Ugyanazt csinálja, mint a POST /api/foglalas: a FOGLALAS_MOD szerint
// azonnali, végleges foglalás (alap) vagy foglalási kérés. A részletek: functions/_lib/foglalas.js.

import { metodusok } from '../_lib/http.js';
import { foglalasFogad, KERES_UZENET } from '../_lib/foglalas.js';

export const VALASZ_UZENET = KERES_UZENET;

export const onRequest = metodusok({ POST: foglalasFogad });
