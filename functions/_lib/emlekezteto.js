// Előleg-emlékeztető a vendégnek (az ügyfél kérése, 2026-12-18): az óránkénti ütemező (/api/cron/orankent) hívja.
//
// Egy foglalás akkor kap emlékeztetőt, ha
//   - él (nem törölt, nem lemondott), weboldalas (van előlege) és van e-mail-címe,
//   - az előleg még nincs megérkezettnek jelölve,
//   - az előleg határideje ma van (Europe/Budapest), és már elmúlt 9:00,
//   - nem a határidő napján foglalták (akkor a vendég aznap kapta meg a fizetési adatokat),
//   - még nem kapott emlékeztetőt (eloleg_emlekezteto_at, foglalásonként egyszer).
// A foglalás törlése kézi marad: a tulajdonos az adminban mondja le, ha az előleg nem érkezik meg.

import { budapestiMa, budapestiOra } from './datum.js';
import { beallitasok } from './tarolo.js';
import { levelSorokHa } from './mailer.js';
import { vendegElolegEmlekezteto } from './levelek.js';

export const EMLEKEZTETO_ORA = 9;
const KOTEG = 50;

export async function elolegEmlekeztetok(env, db, { most = Date.now() } = {}) {
  const ma = budapestiMa(most);
  if (budapestiOra(most) < EMLEKEZTETO_ORA) return { kuldve: 0, ma, megjegyzes: `${EMLEKEZTETO_ORA}:00 előtt nem küldünk` };
  const { results } = await db.prepare(
    `SELECT * FROM foglalasok WHERE eloleg_hatarido = ? AND eloleg IS NOT NULL AND eloleg_megerkezett IS NULL
       AND eloleg_emlekezteto_at IS NULL AND torolve_at IS NULL AND lemondva_at IS NULL AND email <> '' ORDER BY letrehozva LIMIT ?`,
  ).bind(ma, KOTEG).all();
  const jeloltek = (results || []).filter((f) => budapestiMa(Number(f.letrehozva)) < ma);
  if (!jeloltek.length) return { kuldve: 0, ma };
  const b = await beallitasok(db);
  let kuldve = 0;
  for (const f of jeloltek) {
    // ugyanabban a tranzakcióban: előbb az időbélyeg (csak ha még üres, és az előleg közben sem érkezett meg),
    // a levél csak akkor kerül az outboxba, ha ez a futás írta be (két párhuzamos futásból csak egy küld)
    const ered = await db.batch([
      db.prepare(`UPDATE foglalasok SET eloleg_emlekezteto_at = ? WHERE id = ? AND eloleg_emlekezteto_at IS NULL
        AND eloleg_megerkezett IS NULL AND torolve_at IS NULL AND lemondva_at IS NULL`).bind(most, f.id),
      ...levelSorokHa(db, f.id, [vendegElolegEmlekezteto(f, { b })], most,
        `EXISTS (SELECT 1 FROM foglalasok WHERE id = ? AND eloleg_emlekezteto_at = ?)`, [f.id, most]),
    ]);
    if (Number(ered[0].meta && ered[0].meta.changes) > 0) kuldve++;
  }
  return { kuldve, ma };
}
