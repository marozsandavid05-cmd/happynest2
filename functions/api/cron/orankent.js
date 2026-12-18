// POST /api/cron/orankent   X-Cron-Kulcs: <CRON_SECRET>
// Az óránkénti ütemező (workers/ical-cron) hívja: a külső naptárak (szallas.hu, Booking) beolvasása, a Google
// Naptár elakadt tételeinek újrapróbálása, az előleg-emlékeztetők sorba állítása (a határidő napján 9:00 után),
// és ha a levélküldő be van kapcsolva, a küldendő levelek kiküldése.
// A Pages Functionsben nincs cron, ezért kell a külön kis Worker.

import { json, HttpError, metodusok } from '../../_lib/http.js';
import { sema } from '../../_lib/sema.js';
import { egyezik } from '../../_lib/tarolo.js';
import { importFuttat } from '../../_lib/ical-import.js';
import { naptarSzinkron } from '../../_lib/gnaptar.js';
import { outboxKuld } from '../../_lib/mailer.js';
import { elolegEmlekeztetok } from '../../_lib/emlekezteto.js';

async function lepes(nev, fn) {
  try {
    return await fn();
  } catch (e) {
    console.error(`[cron] ${nev}:`, e && e.message);
    return { hiba: String((e && e.message) || e).slice(0, 300) };
  }
}

export const onRequest = metodusok({
  async POST(context) {
    const { request, env } = context;
    if (!env.CRON_SECRET || String(env.CRON_SECRET).length < 16) throw new HttpError(503, 'Az ütemező nincs beállítva (CRON_SECRET).');
    if (!egyezik(request.headers.get('X-Cron-Kulcs') || '', env.CRON_SECRET)) throw new HttpError(401, 'Hibás ütemező-kulcs.');
    const db = env.DB;
    await sema(db);
    const origin = env.PUBLIC_ORIGIN || new URL(request.url).origin;
    const eredmeny = {
      import: await lepes('ical-import', () => importFuttat(env, db)),
      naptar: await lepes('google-naptar', () => naptarSzinkron(env, db, { sorbol: true, csakRegi: true, origin })),
      emlekezteto: await lepes('eloleg-emlekezteto', () => elolegEmlekeztetok(env, db)),
      levelek: await lepes('levelek', () => outboxKuld(env, db)),
    };
    console.log(JSON.stringify({ uzenet: 'cron: óránkénti futás', ...eredmeny }));
    return json(eredmeny);
  },
});
