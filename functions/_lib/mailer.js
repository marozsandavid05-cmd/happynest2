// Levélküldés: outbox + szolgáltató (Resend vagy Brevo).
//
// MAIL_PROVIDER env:
//   (nincs) vagy 'outbox'  a kész levél csak a D1 `outbox` táblába kerül (sent = 0), NEM megy ki.
//   'resend' / 'brevo'     ha a MAIL_API_KEY (secret) és a MAIL_FROM is be van állítva, az outbox küldendő
//                          leveleit az outboxKuld() elküldi; ha valamelyik hiányzik, marad az outbox-mód.
//   MAIL_FROM:      'HappyNest Vendégház <foglalas@domain.hu>' (a domain hitelesítve a szolgáltatónál)
//   MAIL_REPLY_TO:  válaszcím (például happynest.vendeghaz@gmail.com)
//
// A levél a hozzá tartozó adatváltozással egy batch-ben kerül az outboxba, a küldés utána, külön lépésben
// fut (a kérés után a háttérben és óránként az ütemezővel), így a szolgáltató hibája nem rontja el a kérést.
// outbox.sent: 0 = küldendő, 1 = elküldve, 2 = végleg sikertelen (hiba: az ok).
// Újrapróbálás: 429 és 503 után mindig, más 5xx és hálózati hiba után csak idempotens szolgáltatónál
// (Resend); a többi 4xx végleges. A 48 óránál régebbi, el nem küldött levél nem megy ki.

import { cimzettRendben } from './email-cim.js';

export const HIBAS_CIM = 'hibás e-mail-cím, a levél nem ment ki';
const ZAR_LEJAR = 10 * 60e3;
const VARAKOZASOK = [2, 5, 15, 30, 60].map((p) => p * 60e3);
export const OUTBOX_MAX_KOR = 48 * 3600e3;
const KOTEG = 20;
const IDOKORLAT = 10e3;

const FELADO_RE = /^\s*(?:"?([^"<>]{1,70}?)"?\s*<([^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,})>|([^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}))\s*$/;

export function feladoBont(s) {
  const m = FELADO_RE.exec(String(s || ''));
  if (!m) return null;
  return m[3] ? { email: m[3] } : { name: m[1].trim(), email: m[2] };
}

export function mailMod(env) {
  const p = String(env.MAIL_PROVIDER || 'outbox').toLowerCase();
  if (p === 'outbox') return 'outbox';
  if (!PROVIDEREK[p]) {
    console.warn(`[mailer] ismeretlen MAIL_PROVIDER (${p}), a levelek csak az outboxba kerülnek`);
    return 'outbox';
  }
  if (!env.MAIL_API_KEY || !feladoBont(env.MAIL_FROM)) {
    console.warn('[mailer] a MAIL_API_KEY vagy a MAIL_FROM hiányzik vagy hibás, a levelek csak az outboxba kerülnek');
    return 'outbox';
  }
  return p;
}

/** Az outbox-sorok beszúró utasításai (a hívó teszi a saját batch-ébe). Hibás címzettnél sent = 2. */
export function levelSorok(db, keresId, levelek, most = Date.now()) {
  return levelek
    .filter((l) => l && l.cimzett)
    .map((l) => {
      const jo = cimzettRendben(l.cimzett);
      return db.prepare(
        `INSERT INTO outbox (keres_id, tipus, cimzett, targy, html, szoveg, sent, letrehozva, hiba) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(keresId, l.tipus, l.cimzett, l.targy, l.html, l.szoveg, jo ? 0 : 2, most, jo ? null : HIBAS_CIM);
    });
}

/**
 * Feltételes outbox-sorok: a levél csak akkor kerül be, ha a `feltetel` (SQL, a `feltetelErtekek` paraméterekkel) a
 * beszúráskor igaz. A dupla küldés ellen: ugyanabban a batch-ben előbb egy UPDATE beírja az időbélyeget (csak ha még
 * üres), és a levél csak akkor kerül be, ha az időbélyeg a most beírt érték; két párhuzamos kérésből így csak egy nyer.
 */
export function levelSorokHa(db, keresId, levelek, most, feltetel, feltetelErtekek = []) {
  return levelek
    .filter((l) => l && l.cimzett)
    .map((l) => {
      const jo = cimzettRendben(l.cimzett);
      return db.prepare(
        `INSERT INTO outbox (keres_id, tipus, cimzett, targy, html, szoveg, sent, letrehozva, hiba) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${feltetel}`,
      ).bind(keresId, l.tipus, l.cimzett, l.targy, l.html, l.szoveg, jo ? 0 : 2, most, jo ? null : HIBAS_CIM, ...feltetelErtekek);
    });
}

const PROVIDEREK = {
  resend: (env, sor) => {
    const f = feladoBont(env.MAIL_FROM);
    const body = { from: f.name ? `${f.name} <${f.email}>` : f.email, to: [sor.cimzett], subject: sor.targy, html: sor.html, text: sor.szoveg };
    if (env.MAIL_REPLY_TO) body.reply_to = String(env.MAIL_REPLY_TO);
    return {
      url: 'https://api.resend.com/emails',
      headers: { Authorization: `Bearer ${env.MAIL_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `happynest-outbox-${sor.id}` },
      body,
      azonosito: (v) => v && v.id,
      idempotens: true,
    };
  },
  brevo: (env, sor) => {
    const f = feladoBont(env.MAIL_FROM);
    const body = {
      sender: f.name ? { name: f.name, email: f.email } : { email: f.email },
      to: [{ email: sor.cimzett }],
      subject: sor.targy,
      htmlContent: sor.html,
      textContent: sor.szoveg,
    };
    if (env.MAIL_REPLY_TO) body.replyTo = { email: String(env.MAIL_REPLY_TO) };
    return {
      url: 'https://api.brevo.com/v3/smtp/email',
      headers: { 'api-key': String(env.MAIL_API_KEY), 'Content-Type': 'application/json', Accept: 'application/json' },
      body,
      azonosito: (v) => v && v.messageId,
      idempotens: false,
    };
  },
};

/** Rövid hibaüzenet a naplóba és az outboxba: a kulcs és az e-mail-cím nincs benne. */
function tisztaHiba(s, env) {
  let t = String(s).replace(/\s+/g, ' ');
  if (env.MAIL_API_KEY) t = t.split(String(env.MAIL_API_KEY)).join('[kulcs]');
  return t.replace(/[^\s@<>"'`,;:()]+@[^\s@<>"'`,;:()]+/g, '[e-mail]').slice(0, 300);
}

async function egyetKuld(env, sor, fetchFn) {
  const k = PROVIDEREK[mailMod(env)](env, sor);
  let r;
  try {
    r = await fetchFn(k.url, { method: 'POST', headers: k.headers, body: JSON.stringify(k.body), signal: AbortSignal.timeout(IDOKORLAT) });
  } catch (e) {
    if (!k.idempotens) return { ok: false, atmeneti: false, hiba: tisztaHiba(`bizonytalan kézbesítés, nem próbáljuk újra: ${e && e.message}`, env) };
    return { ok: false, atmeneti: true, hiba: tisztaHiba(`hálózati hiba: ${e && e.message}`, env) };
  }
  let valasz = null;
  try { valasz = await r.json(); } catch { /* nem JSON válasz */ }
  if (r.ok) return { ok: true, providerId: String(k.azonosito(valasz) || '') || null };
  const uzenet = valasz && (valasz.message || valasz.error || valasz.code);
  const atmeneti = r.status === 429 || r.status === 503 || (r.status >= 500 && k.idempotens);
  return { ok: false, atmeneti, hiba: tisztaHiba(`HTTP ${r.status}${uzenet ? `: ${typeof uzenet === 'string' ? uzenet : JSON.stringify(uzenet)}` : ''}`, env) };
}

/**
 * Az outbox küldendő leveleinek elküldése. Outbox-módban nem csinál semmit.
 * A fetch-et mindig önálló függvényként hívjuk (workerd-ben a metódusként hívott fetch „Illegal invocation”).
 */
export async function outboxKuld(env, db, { fetchFn = (...a) => fetch(...a), most = Date.now() } = {}) {
  const mod = mailMod(env);
  const ered = { mod, kuldve: 0, hibas: 0, vegleges: 0, elavult: 0 };
  if (mod === 'outbox') return ered;
  const kuldo = (...a) => fetchFn(...a);
  const regi = await db.prepare(
    `UPDATE outbox SET sent = 2, hiba = 'elavult: 48 óránál régebbi, nem küldtük ki' WHERE sent = 0 AND letrehozva < ?`,
  ).bind(most - OUTBOX_MAX_KOR).run();
  ered.elavult = Number(regi.meta && regi.meta.changes) || 0;
  const { results } = await db.prepare(
    `UPDATE outbox SET zarolva_at = ? WHERE id IN (
       SELECT id FROM outbox WHERE sent = 0 AND kovetkezo_at <= ? AND (zarolva_at IS NULL OR zarolva_at < ?) ORDER BY id LIMIT ?
     ) RETURNING id, keres_id, tipus, cimzett, targy, html, szoveg, probalkozas`,
  ).bind(most, most, most - ZAR_LEJAR, KOTEG).all();
  for (const sor of (results || []).sort((a, b) => a.id - b.id)) {
    const r = cimzettRendben(sor.cimzett) ? await egyetKuld(env, sor, kuldo) : { ok: false, atmeneti: false, hiba: HIBAS_CIM };
    const proba = Number(sor.probalkozas || 0) + 1;
    if (r.ok) {
      await db.prepare(`UPDATE outbox SET sent = 1, kuldve_at = ?, provider_id = ?, hiba = NULL, zarolva_at = NULL, probalkozas = ? WHERE id = ?`)
        .bind(Date.now(), r.providerId, proba, sor.id).run();
      ered.kuldve++;
    } else {
      const vegleges = !r.atmeneti;
      const kovetkezo = vegleges ? 0 : most + (VARAKOZASOK[proba - 1] ?? 3600e3);
      await db.prepare(`UPDATE outbox SET sent = ?, hiba = ?, zarolva_at = NULL, probalkozas = ?, kovetkezo_at = ? WHERE id = ?`)
        .bind(vegleges ? 2 : 0, r.hiba, proba, kovetkezo, sor.id).run();
      console.warn(`[mailer] outbox #${sor.id} (${sor.tipus}) ${vegleges ? 'végleg sikertelen' : 'újrapróbálandó'}: ${r.hiba}`);
      if (vegleges) ered.vegleges++;
      else ered.hibas++;
    }
  }
  return ered;
}

/** Sikeres módosító kérés után a háttérben elküldi a friss leveleket (ha van szolgáltató). */
export function hatterKuldes(context, env, db) {
  if (mailMod(env) === 'outbox' || !db || typeof context.waitUntil !== 'function') return;
  context.waitUntil(outboxKuld(env, db).catch((e) => console.error('[mailer] háttér-küldés hiba:', e && e.message)));
}
