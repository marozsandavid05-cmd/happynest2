// Google Naptár szinkron: a tulajdonos naptárában minden foglalási kérés, foglalás és lezárt időszak egy esemény.
//
//   Függő kérés      „Foglalási kérés · <név> · <fő> fő”, sárga (colorId 5)
//   Foglalás         „Foglalás · <név>”, zöld (colorId 10); a visszaigazolt kérés eseménye ugyanaz marad, átalakul
//                    (a létszám a leírásban)
//   Lezárt időszak   „Lezárva · <ok>”, egész napos, szürke (colorId 8)
//   Elutasított vagy törölt kérés, törölt foglalás és lezárás: az esemény törlődik.
// A foglalás és a kérés eseménye az érkezés napján 14:00-tól a távozás napján 10:00-ig tart (Europe/Budapest).
//
// Hitelesítés: Google szolgáltatásfiók (GOOGLE_SA_KEY titok, a letöltött JSON-kulcs teljes tartalma), JWT RS256
// WebCrypto-val, scope calendar.events. A naptár: GOOGLE_NAPTAR_ID (a tulajdonos naptárának azonosítója, amit
// megosztott a szolgáltatásfiók címével „Események módosítása” joggal). Bármelyik hiányában a szinkron nem fut,
// minden más működik.
//
// Megbízhatóság: a Google-hívás soha nem a kérés válaszában fut. A változás előbb a gcal_sor várakozó sorba
// kerül (verzió-számlálóval), a feldolgozás a háttérben (waitUntil) indul, és az elem csak a sikeres egyeztetés
// után kerül ki a sorból. Hiba esetén a sorban marad: az óránkénti ütemező és az admin megnyitása egyre ritkábban
// újrapróbálja (5, 10, 20 perc ... legfeljebb 6 óra), legfeljebb AUTO_MAX_PROBA-szor, utána csak a kézi újraszinkron.
// Az esemény-azonosító determinisztikus (az elem azonosítójából), ezért egy elem nem kerülhet be kétszer.

import { napHozzaad } from './datum.js';
import { reszletek, reszletSorok } from './reszletek.js';
import { ftSzoveg } from './arazas.js';

export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const API = 'https://www.googleapis.com/calendar/v3/calendars/';
export const TZ = 'Europe/Budapest';
const IDOKORLAT = 10e3;
const ALAP_KERET = 25;
const ZAR_MS = 3 * 60e3;
export const AUTO_MAX_PROBA = 10;
const REGI_MS = 5 * 60e3;
const MAX_UJRA_VARAS = 6 * 3600e3;
export const SZIN = { keres: '5', foglalas: '10', lezaras: '8' };

/** Az automatikus újrapróbálás előtti várakozás a sikertelen próbák száma szerint. */
export const naptarUjraVaras = (probalkozas) => Math.min(REGI_MS * 2 ** Math.max(0, Number(probalkozas) - 1), MAX_UJRA_VARAS);

/** Determinisztikus esemény-azonosító: base32hex karakterek (a-v, 0-9). */
export function esemenyAzonosito(elemId) {
  return `hn${[...new TextEncoder().encode(String(elemId))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

// ---------------------------------------------------------------- szolgáltatásfiók és token

const b64u = (bytes) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const b64uSzoveg = (s) => b64u(new TextEncoder().encode(s));

const KULCS_HIBA = 'A Google szolgáltatásfiók kulcsa hibás (GOOGLE_SA_KEY): a Google Cloudból letöltött teljes JSON-fájl tartalma kell.';

export function saBetolt(env) {
  const nyers = env && env.GOOGLE_SA_KEY;
  if (nyers == null || String(nyers).trim() === '') return null;
  let k;
  try { k = JSON.parse(String(nyers)); } catch { throw new Error(KULCS_HIBA); }
  if (!k || typeof k.client_email !== 'string' || typeof k.private_key !== 'string' || !k.private_key.includes('PRIVATE KEY')) throw new Error(KULCS_HIBA);
  return { email: k.client_email, kid: typeof k.private_key_id === 'string' ? k.private_key_id : '', pem: k.private_key };
}

/** Be van-e kötve a szinkron (érvényes kulcs és naptár-azonosító). */
export function bekotve(env) {
  try { return saBetolt(env) != null && !!String(env.GOOGLE_NAPTAR_ID || '').trim(); } catch { return false; }
}

const kulcsCache = new Map();
const tokenCache = new Map();

async function alairoKulcs(sa) {
  const ck = `${sa.kid}|${sa.email}`;
  if (kulcsCache.has(ck)) return kulcsCache.get(ck);
  const b64 = sa.pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\\n/g, '').replace(/\s+/g, '');
  let key;
  try {
    key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  } catch { throw new Error(KULCS_HIBA); }
  kulcsCache.set(ck, key);
  return key;
}

function atmeneti(uzenet) {
  const e = new Error(uzenet);
  e.atmeneti = true;
  return e;
}

function keretHiba() {
  const e = atmeneti('A futás hívás-kerete elfogyott, a tétel a következő futásban megy tovább.');
  e.keret = true;
  return e;
}

export async function googleToken(env, kor, { fetchFn, most = Date.now(), friss = false } = {}) {
  const sa = saBetolt(env);
  if (!sa) throw new Error('A Google Naptár nincs bekötve (hiányzik a GOOGLE_SA_KEY titok).');
  const ck = `${sa.kid}|${sa.email}`;
  const c = tokenCache.get(ck);
  if (!friss && c && most < c.lejar - 60e3) return c.token;
  const iat = Math.floor(most / 1000);
  const fej = { alg: 'RS256', typ: 'JWT', ...(sa.kid ? { kid: sa.kid } : {}) };
  const claim = { iss: sa.email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 };
  const alairando = `${b64uSzoveg(JSON.stringify(fej))}.${b64uSzoveg(JSON.stringify(claim))}`;
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await alairoKulcs(sa), new TextEncoder().encode(alairando)));
  if (kor.hasznalt >= kor.max) throw keretHiba();
  kor.hasznalt += 1;
  let r;
  try {
    r = await fetchFn(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${alairando}.${b64u(sig)}` }).toString(),
      signal: AbortSignal.timeout(IDOKORLAT),
    });
  } catch {
    throw Object.assign(atmeneti('A Google bejelentkezés átmenetileg nem érhető el, később újrapróbáljuk.'), { leall: true });
  }
  let d = null;
  try { d = await r.json(); } catch { /* nem JSON */ }
  if (!r.ok || !d || typeof d.access_token !== 'string') {
    if (r.status >= 500 || r.status === 429) throw Object.assign(atmeneti(`A Google bejelentkezés átmenetileg nem érhető el (HTTP ${r.status}), később újrapróbáljuk.`), { leall: true });
    const kod = d && typeof d.error === 'string' ? d.error.replace(/[^a-z_]/gi, '').slice(0, 40) : `HTTP ${r.status}`;
    throw Object.assign(new Error(`A Google nem adott hozzáférést a naptárhoz (${kod}). Ellenőrizd a szolgáltatásfiók kulcsát, és hogy a Google Calendar API be van-e kapcsolva.`), { leall: true });
  }
  tokenCache.set(ck, { token: d.access_token, lejar: most + (Number(d.expires_in) || 3600) * 1000 });
  return d.access_token;
}

/** Csak tesztekhez. */
export function _gyorsitotarTorles() {
  kulcsCache.clear();
  tokenCache.clear();
}

// ---------------------------------------------------------------- Calendar API

export class GoogleHiba extends Error {
  constructor(status, uzenet) { super(uzenet); this.status = status; }
}

function hibaUzenet(status, ok) {
  if (status === 404) return 'A rendszer nem éri el a naptárat. Ellenőrizd, hogy a naptár meg van-e osztva a szolgáltatásfiókkal „Események módosítása” joggal, és hogy a naptár-azonosító pontos-e.';
  if (status === 403 && !/rate|quota|limit/i.test(ok)) return 'A szolgáltatásfióknak nincs írási joga a naptárhoz. A megosztásnál az „Események módosítása” jog kell.';
  if (status === 400) return 'A Google Naptár elutasította az eseményt (HTTP 400).';
  return `A Google Naptár átmenetileg nem érhető el (HTTP ${status}), később újrapróbáljuk.`;
}

async function hivas(env, kor, fetchFn, method, cal, eventId, body) {
  const url = `${API}${encodeURIComponent(cal)}/events${eventId ? `/${encodeURIComponent(eventId)}` : ''}?sendUpdates=none`;
  for (let proba = 0; proba < 2; proba++) {
    const token = await googleToken(env, kor, { fetchFn, friss: proba > 0 });
    if (kor.hasznalt >= kor.max) throw keretHiba();
    kor.hasznalt += 1;
    let r;
    try {
      r = await fetchFn(url, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(IDOKORLAT),
      });
    } catch {
      throw new GoogleHiba(0, 'A Google Naptár átmenetileg nem érhető el (hálózati hiba vagy időtúllépés), később újrapróbáljuk.');
    }
    if (r.status === 401 && proba === 0) continue;
    if (r.ok) {
      if (r.status === 204) return null;
      try { return await r.json(); } catch { return null; }
    }
    let ok = '';
    try {
      const d = await r.json();
      ok = d && d.error && Array.isArray(d.error.errors) ? d.error.errors.map((x) => x && x.reason).join(',') : '';
    } catch { /* nem JSON */ }
    throw new GoogleHiba(r.status, hibaUzenet(r.status, ok));
  }
  throw new GoogleHiba(401, 'A Google nem fogadta el a hozzáférési tokent.');
}

async function torol(env, kor, fetchFn, cal, id) {
  try {
    await hivas(env, kor, fetchFn, 'DELETE', cal, id);
  } catch (e) {
    if (e instanceof GoogleHiba && (e.status === 404 || e.status === 410)) return;
    throw e;
  }
}

/** Beteszi vagy frissíti az eseményt (insert, 409 esetén patch; patch, 404 esetén insert). */
async function beallit(env, kor, fetchFn, cal, esemeny, vanTarolt) {
  const { id, ...tobbi } = esemeny;
  if (vanTarolt) {
    try {
      await hivas(env, kor, fetchFn, 'PATCH', cal, id, tobbi);
      return;
    } catch (e) {
      if (!(e instanceof GoogleHiba && (e.status === 404 || e.status === 410))) throw e;
    }
  }
  try {
    await hivas(env, kor, fetchFn, 'POST', cal, null, esemeny);
  } catch (e) {
    if (!(e instanceof GoogleHiba && e.status === 409)) throw e;
    await hivas(env, kor, fetchFn, 'PATCH', cal, id, tobbi);
  }
}

// ---------------------------------------------------------------- a kívánt állapot

const egysor = (s) => String(s ?? '').replace(/[\r\n\u2028\u2029]+/g, ' ').trim();
const LEZARAS_RE = /^L[A-Z0-9]{8}$/;
const adminLink = (origin, hash) => (origin ? `${String(origin).replace(/\/+$/, '')}/admin/#${hash}` : '');
const vendegek = (r) => (r.felnott == null ? null : (r.felnott || 0) + (r.gyerek || 0));

function idoszakEsemeny(r) {
  return { start: { dateTime: `${r.erkezes}T14:00:00`, timeZone: TZ }, end: { dateTime: `${r.tavozas}T10:00:00`, timeZone: TZ } };
}

function adatsorok(r) {
  const x = reszletek(r);
  return [
    `Érkezés: ${r.erkezes} 14:00-tól`,
    `Távozás: ${r.tavozas} 10:00-ig`,
    r.felnott != null ? `Felnőtt: ${r.felnott}` : '',
    r.felnott != null ? `Gyerek: ${r.gyerek || 0}` : '',
    `Kutya: ${r.kutya ? 'igen' : 'nem'}${r.kutya && x.kutyaInfo ? ` (${x.kutyaInfo})` : ''}`,
    ...reszletSorok(r).filter(([c]) => c !== 'Kutya').map(([c, e]) => `${c}: ${e}`),
    r.telefon ? `Telefon: ${egysor(r.telefon)}` : '',
    r.email ? `E-mail: ${egysor(r.email)}` : '',
  ];
}

/** Egy elem kívánt eseménye (null: nem kell esemény). */
export async function kivantEsemeny(db, elemId, origin = '') {
  const id = esemenyAzonosito(elemId);
  if (LEZARAS_RE.test(elemId)) {
    const l = await db.prepare(`SELECT * FROM lezarasok WHERE id = ? AND torolve_at IS NULL`).bind(elemId).first();
    if (!l) return null;
    return {
      id,
      summary: `Lezárva${l.ok ? ` · ${egysor(l.ok)}` : ''}`,
      start: { date: l.tol },
      end: { date: napHozzaad(l.ig, 1) },
      description: ['A weboldal naptárában ezek a napok foglaltnak látszanak.', adminLink(origin, 'naptar') ? `Admin: ${adminLink(origin, 'naptar')}` : ''].filter(Boolean).join('\n'),
      colorId: SZIN.lezaras,
      transparency: 'opaque',
    };
  }
  const f = await db.prepare(`SELECT * FROM foglalasok WHERE id = ? AND torolve_at IS NULL`).bind(elemId).first();
  if (f) {
    const arSorok = f.osszesen == null ? [] : [
      `Ár: ${ftSzoveg(f.osszesen)}`,
      `Előleg: ${ftSzoveg(f.eloleg)}${f.eloleg_hatarido ? `, határidő ${f.eloleg_hatarido}` : ''}`,
      `Előleg állapota: ${f.eloleg_megerkezett ? 'megérkezett' : 'várjuk'}`,
    ];
    return {
      id,
      summary: `Foglalás · ${egysor(f.nev)}`,
      ...idoszakEsemeny(f),
      description: [
        ...adatsorok(f),
        ...arSorok,
        f.megjegyzes ? `Megjegyzés: ${f.megjegyzes}` : '',
        `Azonosító: ${f.id}`,
        adminLink(origin, `foglalas/${f.id}`) ? `Admin: ${adminLink(origin, `foglalas/${f.id}`)}` : '',
      ].filter(Boolean).join('\n').slice(0, 8000),
      colorId: SZIN.foglalas,
    };
  }
  const k = await db.prepare(`SELECT * FROM keresek WHERE id = ? AND torolve_at IS NULL AND allapot = 'fuggo'`).bind(elemId).first();
  if (k) {
    return {
      id,
      summary: `Foglalási kérés · ${egysor(k.nev)} · ${vendegek(k)} fő`,
      ...idoszakEsemeny(k),
      description: [
        'Visszaigazolásra vár, még nem foglalás.',
        ...adatsorok(k),
        k.uzenet ? `Üzenet: ${k.uzenet}` : '',
        `Azonosító: ${k.id}`,
        adminLink(origin, `keres/${k.id}`) ? `Admin: ${adminLink(origin, `keres/${k.id}`)}` : '',
      ].filter(Boolean).join('\n').slice(0, 8000),
      colorId: SZIN.keres,
    };
  }
  return null;
}

async function egyeztet(env, db, elemId, kor, fetchFn, origin) {
  const cal = String(env.GOOGLE_NAPTAR_ID).trim();
  const tarolt = await db.prepare(`SELECT naptar_id, esemeny_id FROM gcal_esemeny WHERE elem_id = ?`).bind(elemId).first();
  const kivant = await kivantEsemeny(db, elemId, origin);
  if (kivant) {
    // ha a naptár-azonosító megváltozott, a régi naptárból előbb töröljük
    if (tarolt && tarolt.naptar_id !== cal) await torol(env, kor, fetchFn, tarolt.naptar_id, tarolt.esemeny_id);
    await beallit(env, kor, fetchFn, cal, kivant, !!tarolt && tarolt.naptar_id === cal);
    await db.prepare(`INSERT INTO gcal_esemeny (elem_id, naptar_id, esemeny_id, frissitve) VALUES (?, ?, ?, ?)
      ON CONFLICT(elem_id) DO UPDATE SET naptar_id = excluded.naptar_id, esemeny_id = excluded.esemeny_id, frissitve = excluded.frissitve`)
      .bind(elemId, cal, kivant.id, Date.now()).run();
  } else {
    // ha még nincs tárolt esemény, a determinisztikus azonosítóval akkor is törlünk (egy félbeszakadt
    // beszúrás után ne maradjon árva esemény)
    await torol(env, kor, fetchFn, tarolt ? tarolt.naptar_id : cal, tarolt ? tarolt.esemeny_id : esemenyAzonosito(elemId));
    await db.prepare(`DELETE FROM gcal_esemeny WHERE elem_id = ?`).bind(elemId).run();
  }
}

// ---------------------------------------------------------------- sor és futás

/** Az elemek sorba tétele (a hívó módosító batch-ébe tehető utasítások). */
export function sorbaUtasitasok(db, ids, most = Date.now()) {
  return [...new Set(ids.filter(Boolean))].map((id) => db.prepare(
    `INSERT INTO gcal_sor (elem_id, verzio, probalkozas, letrehozva, frissitve) VALUES (?, 1, 0, ?, ?)
     ON CONFLICT(elem_id) DO UPDATE SET verzio = verzio + 1, probalkozas = 0, frissitve = excluded.frissitve`,
  ).bind(id, most, most));
}

async function feldolgoz(env, db, elemId, kor, fetchFn, origin, most) {
  for (let ismet = 0; ismet < 3; ismet++) {
    const verzio = await db.prepare(
      `UPDATE gcal_sor SET zarolva_at = ? WHERE elem_id = ? AND (zarolva_at IS NULL OR zarolva_at < ?) RETURNING verzio`,
    ).bind(most, elemId, most - ZAR_MS).first('verzio');
    if (verzio == null) return 'kihagyva';
    try {
      await egyeztet(env, db, elemId, kor, fetchFn, origin);
    } catch (e) {
      if (e && e.keret) {
        await db.prepare(`UPDATE gcal_sor SET zarolva_at = NULL WHERE elem_id = ?`).bind(elemId).run();
        return 'keret';
      }
      const uzenet = String((e && e.message) || 'Ismeretlen hiba a Google Naptár hívásakor.').slice(0, 500);
      await db.prepare(`UPDATE gcal_sor SET probalkozas = probalkozas + 1, hiba = ?, zarolva_at = NULL, frissitve = ? WHERE elem_id = ?`)
        .bind(uzenet, most, elemId).run();
      if (!(e instanceof GoogleHiba) && !e.atmeneti && !e.leall) console.error('[gnaptar] váratlan hiba:', uzenet);
      return e && e.leall ? 'leall' : 'hiba';
    }
    const r = await db.prepare(`DELETE FROM gcal_sor WHERE elem_id = ? AND verzio = ?`).bind(elemId, verzio).run();
    if (Number(r.meta && r.meta.changes)) return 'ok';
    await db.prepare(`UPDATE gcal_sor SET zarolva_at = NULL WHERE elem_id = ?`).bind(elemId).run();
  }
  return 'kihagyva';
}

/**
 * Egy szinkron-futás. `ids`: ezek az elemek; `sorbol`: a várakozó sor (`csakRegi`: csak az esedékes tételek,
 * a sikertelen próbák után egyre ritkábban). Bekötés nélkül nem csinál semmit.
 */
export async function naptarSzinkron(env, db, { ids = [], sorbol = false, csakRegi = false, origin = '', most = Date.now(), fetchFn = (...a) => fetch(...a) } = {}) {
  if (!bekotve(env)) return { bekotve: false, sikeres: 0, hibas: 0, maradt: 0 };
  const kuldo = (...a) => fetchFn(...a);
  const kor = { hasznalt: 0, max: Math.max(10, Number(env.GCAL_MAX_HIVAS) || ALAP_KERET) };
  const lista = [...ids];
  if (sorbol) {
    const { results } = await db.prepare(
      `SELECT elem_id FROM gcal_sor ${csakRegi ? 'WHERE probalkozas < ? AND (probalkozas = 0 OR frissitve <= ? - MIN(?, ? * (1 << MAX(probalkozas - 1, 0))))' : ''} ORDER BY frissitve, letrehozva LIMIT 200`,
    ).bind(...(csakRegi ? [AUTO_MAX_PROBA, most, MAX_UJRA_VARAS, REGI_MS] : [])).all();
    lista.push(...(results || []).map((r) => r.elem_id));
  }
  let sikeres = 0;
  let hibas = 0;
  const kesz = new Set();
  for (const id of lista) {
    if (kesz.has(id)) continue;
    kesz.add(id);
    if (kor.hasznalt >= kor.max) break;
    const e = await feldolgoz(env, db, id, kor, kuldo, origin, most);
    if (e === 'ok') sikeres += 1;
    else if (e === 'hiba') hibas += 1;
    else if (e === 'leall') { hibas += 1; break; }
    else if (e === 'keret') break;
  }
  const maradt = Number(await db.prepare(`SELECT COUNT(*) AS n FROM gcal_sor`).first('n')) || 0;
  return { bekotve: true, sikeres, hibas, maradt };
}

/** A háttér-szinkron indítása egy sikeres módosítás után; a választ nem lassítja, és nem függ tőle. */
export function naptarHatter(context, env, db, ids, { origin = '' } = {}) {
  if (!db || !ids || !ids.length || typeof context.waitUntil !== 'function' || !bekotve(env)) return;
  context.waitUntil(naptarSzinkron(env, db, { ids, origin: env.PUBLIC_ORIGIN || origin })
    .catch((e) => console.error('[gnaptar] háttér-szinkron hiba:', e && e.message)));
}

/** A naptár-szinkron állapota az adminnak (titok soha). */
export async function naptarAllapot(env, db) {
  let sa = null;
  let kulcsHiba = null;
  try { sa = saBetolt(env); } catch (e) { kulcsHiba = e.message; }
  const varakozik = Number(await db.prepare(`SELECT COUNT(*) AS n FROM gcal_sor`).first('n')) || 0;
  const h = await db.prepare(`SELECT elem_id, hiba, probalkozas, frissitve FROM gcal_sor WHERE hiba IS NOT NULL ORDER BY frissitve DESC LIMIT 1`).first();
  return {
    bekotve: bekotve(env),
    kulcsHiba,
    szolgaltatasFiok: sa ? sa.email : null,
    naptarBeallitva: !!String(env.GOOGLE_NAPTAR_ID || '').trim(),
    varakozik,
    utolsoHiba: h ? { azonosito: h.elem_id, uzenet: h.hiba, probalkozas: h.probalkozas, ido: new Date(h.frissitve).toISOString() } : null,
  };
}
