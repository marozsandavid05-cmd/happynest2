// Közös HTTP-segédek: JSON válasz, magyar hibaüzenet a `hiba` mezőben, metódus-elosztó, JSON-olvasás.

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Hibagyár a mezőhöz kötött 400-as hibához. */
export const mezoHiba = (mezo, uzenet, status = 400) => new HttpError(status, uzenet, { mezo });

const ALAP_FEJLEC = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

export function json(adat, status = 200, fejlec = {}) {
  return new Response(JSON.stringify(adat), { status, headers: { ...ALAP_FEJLEC, ...fejlec } });
}

export function hibaValasz(e) {
  if (e instanceof HttpError) return json({ hiba: e.message, ...e.extra }, e.status);
  console.error('[api] váratlan hiba:', e && e.stack ? e.stack : String(e));
  return json({ hiba: 'Váratlan hiba történt. Kérjük, próbáld újra, vagy hívj minket telefonon: +36 20 372 6984.' }, 500);
}

export function metodusok(kezelok) {
  return async (context) => {
    const h = kezelok[context.request.method];
    if (!h) return json({ hiba: 'Ez a művelet itt nem engedélyezett.' }, 405, { Allow: Object.keys(kezelok).join(', ') });
    try {
      return await h(context);
    } catch (e) {
      return hibaValasz(e);
    }
  };
}

export async function jsonOlvas(request, maxBajt = 32 * 1024) {
  const ct = request.headers.get('Content-Type') || '';
  if (!ct.toLowerCase().includes('application/json')) throw new HttpError(415, 'A kérés tartalma JSON legyen.');
  const szoveg = await request.text();
  if (szoveg.length > maxBajt) throw new HttpError(413, 'A kérés túl nagy.');
  try {
    const adat = JSON.parse(szoveg);
    if (!adat || typeof adat !== 'object' || Array.isArray(adat)) throw new Error('nem objektum');
    return adat;
  } catch {
    throw new HttpError(400, 'Hibás kérés: a tartalom nem értelmezhető.');
  }
}

/** Böngészőből érkező módosító kérés csak ugyanarról az originről (vagy egy engedélyezettről) jöhet. */
export function sajatOriginrol(request, env = {}) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const site = request.headers.get('Sec-Fetch-Site');
  const engedett = new Set([url.origin, ...String(env.ENGEDETT_ORIGINEK || '').split(',').map((s) => s.trim()).filter(Boolean)]);
  if (origin && !engedett.has(origin)) return false;
  if (!origin && site && !['same-origin', 'none'].includes(site)) return false;
  return true;
}
