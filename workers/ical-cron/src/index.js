// HappyNest · óránkénti ütemező (külön, kis Worker, mert a Pages Functionsben nincs cron).
//
// Óránként meghívja a foglaló végpontját:
//   POST <FOGLALO_URL>/api/cron/orankent   X-Cron-Kulcs: <CRON_SECRET>
// A végpont beolvassa a szallas.hu és a Booking naptárát, újrapróbálja a Google Naptár elakadt tételeit,
// és ha be van kapcsolva levélküldő, kiküldi a leveleket.
//
// Beállítás élesítéskor (README-FOGLALO.md): FOGLALO_URL a wrangler.toml-ban, a CRON_SECRET secretként
// ugyanazzal az értékkel, mint a Pages projekten (npx wrangler secret put CRON_SECRET).

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(futtat(env, (...a) => fetch(...a)));
  },
};

export async function futtat(env, fetchFn = (...a) => fetch(...a)) {
  if (!env.FOGLALO_URL || !env.CRON_SECRET) {
    console.error(JSON.stringify({ uzenet: 'happynest-cron: FOGLALO_URL vagy CRON_SECRET hiányzik' }));
    return { ok: false, status: 0 };
  }
  const kuldo = (...a) => fetchFn(...a);
  const url = `${String(env.FOGLALO_URL).replace(/\/+$/, '')}/api/cron/orankent`;
  let r;
  try {
    r = await kuldo(url, { method: 'POST', headers: { 'X-Cron-Kulcs': env.CRON_SECRET }, signal: AbortSignal.timeout(25e3) });
  } catch (e) {
    console.error(JSON.stringify({ uzenet: 'happynest-cron: hálózati hiba', hiba: String(e && e.message) }));
    return { ok: false, status: 0 };
  }
  let valasz = null;
  try { valasz = await r.json(); } catch { /* nem JSON */ }
  const naplo = { uzenet: 'happynest-cron', status: r.status, ...(valasz && typeof valasz === 'object' ? valasz : {}) };
  if (r.ok) console.log(JSON.stringify(naplo));
  else console.error(JSON.stringify(naplo));
  return { ok: r.ok, status: r.status, valasz };
}
