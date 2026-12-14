// GET /api/naptar.ics?kulcs=<titok>
// A visszaigazolt foglalások és a lezárt napok iCal-naptárként, hogy a szallas.hu és a Booking is lássa őket.
// A kulcs az adminban látható (és cserélhető); rossz kulcsra 404. Személyes adat nincs benne.

import { sema } from '../_lib/sema.js';
import { titok, egyezik } from '../_lib/tarolo.js';
import { icsKeszit } from '../_lib/ical.js';
import { budapestiMa, napHozzaad } from '../_lib/datum.js';

const nincs = () => new Response('Nem található.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { Allow: 'GET' } });
  const db = env.DB;
  await sema(db);
  const kulcs = new URL(request.url).searchParams.get('kulcs') || '';
  if (!kulcs || !egyezik(kulcs, await titok(db, 'ical-kulcs'))) return nincs();
  const tol = napHozzaad(budapestiMa(), -60);
  const [f, l] = await Promise.all([
    db.prepare(`SELECT id, erkezes, tavozas FROM foglalasok WHERE torolve_at IS NULL AND tavozas >= ? ORDER BY erkezes`).bind(tol).all(),
    db.prepare(`SELECT id, tol, ig FROM lezarasok WHERE torolve_at IS NULL AND ig >= ? ORDER BY tol`).bind(tol).all(),
  ]);
  const esemenyek = [
    ...(f.results || []).map((r) => ({ uid: `f-${r.id}`, erkezes: r.erkezes, tavozas: r.tavozas })),
    ...(l.results || []).map((r) => ({ uid: `l-${r.id}`, erkezes: r.tol, tavozas: napHozzaad(r.ig, 1) })),
  ];
  return new Response(icsKeszit(esemenyek), {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="happynest.ics"',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
