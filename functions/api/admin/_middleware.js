// /api/admin/* közös kapu: Cloudflare Access JWT (Cf-Access-Jwt-Assertion), CSRF-védelem.
// Siker esetén context.data.email = a belépett felhasználó e-mail-címe.
//
// Helyi fejlesztés: DEV_EMAIL + localhost/127.0.0.1 host. Élesben a host soha nem localhost, ezért a DEV_EMAIL
// ott akkor sem kapcsol be, ha véletlenül beállítanák. Élesben az ADMIN_EMAILS (vesszővel elválasztva)
// tovább szűkíti, ki léphet be; az Access-szabály az elsődleges védelem.

import { verifyAccessJwt } from '../../_lib/access.js';
import { json, hibaValasz } from '../../_lib/http.js';

const HELYI = new Set(['localhost', '127.0.0.1', '[::1]']);
const MODOSITO = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const nincsBelepve = () => json({ hiba: 'Nem vagy bejelentkezve, vagy lejárt a belépésed. Töltsd újra az oldalt, és lépj be újra.' }, 401);

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  try {
    if (MODOSITO.has(request.method)) {
      const origin = request.headers.get('Origin');
      const site = request.headers.get('Sec-Fetch-Site');
      if ((origin && origin !== url.origin) || (site && !['same-origin', 'none'].includes(site))) {
        return json({ hiba: 'A kérés nem az admin felületről érkezett, ezért elutasítottuk.' }, 403);
      }
    }

    let email = null;
    if (env.DEV_EMAIL && HELYI.has(url.hostname)) {
      email = String(env.DEV_EMAIL);
    } else {
      if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) {
        console.error('[auth] ACCESS_TEAM_DOMAIN vagy ACCESS_AUD nincs beállítva');
        return json({ hiba: 'A belépés nincs beállítva a szerveren. Jelezd a weboldal karbantartójának.' }, 500);
      }
      const token = request.headers.get('Cf-Access-Jwt-Assertion');
      if (!token) return nincsBelepve();
      try {
        const payload = await verifyAccessJwt(token, { teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD });
        email = String(payload.email || '').toLowerCase();
      } catch (e) {
        console.warn('[auth] elutasított token:', e && e.message);
        return nincsBelepve();
      }
      const engedett = String(env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
      if (engedett.length && !engedett.includes(email)) {
        return json({ hiba: 'Ehhez a fiókhoz nincs admin-jogosultság.' }, 403);
      }
    }
    context.data.email = email;
    return await context.next();
  } catch (e) {
    return hibaValasz(e);
  }
}
