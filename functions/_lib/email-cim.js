// E-mail-cím normalizálása és szigorú ellenőrzése: egy közös függvény minden belépési ponton
// (nyilvános foglalási kérés, admin kézi foglalás, beállított értesítési cím), és a levélküldő is ezzel
// nézi meg a címzettet, mielőtt a szolgáltatót hívná.
//
// Normalizálás: NFKC (a teljes szélességű ＠ sima @ lesz), láthatatlan karakterek ki, szóköz a szélekről,
// a végén álló pont, vessző, pontosvessző le, kisbetű.
// Ellenőrzés: pontosan egy @, nincs szóköz és ékezet, a @ előtti rész 1-64 karakter, nem kezdődik és nem
// végződik ponttal, nincs két pont egymás után, a domainben legalább egy pont, a végződés legalább 2 betű,
// a teljes cím legfeljebb 254 karakter.

const LATHATATLAN_RE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;
const ZARO_JEL_RE = /[\s.,;]+$/;
const LOKALIS_RE = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$/;
const CIMKE_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

const PELDA = 'Például: nev@gmail.com';

/**
 * Egy e-mail-cím normalizálása és ellenőrzése, kivétel nélkül.
 * @returns {{ ok: true, email: string } | { ok: false, email: string, uzenet: string }}
 *   Üres bemenetre ok: true és email: '' (a kötelezőséget a hívó dönti el).
 */
export function emailVizsgal(v) {
  let s = String(v ?? '').normalize('NFKC').replace(LATHATATLAN_RE, '');
  s = s.trim();
  while (ZARO_JEL_RE.test(s)) s = s.replace(ZARO_JEL_RE, '');
  s = s.toLowerCase();
  const rossz = (uzenet) => ({ ok: false, email: s, uzenet });
  if (!s) return { ok: true, email: '', uzenet: undefined };
  if (s.length > 254) return rossz('Az e-mail-cím túl hosszú (legfeljebb 254 karakter).');
  if (/\s/.test(s)) return rossz(`Az e-mail-címben nem lehet szóköz. ${PELDA}`);
  const kukacok = s.split('@').length - 1;
  if (kukacok === 0) return rossz(`Az e-mail-címből hiányzik a @ jel. ${PELDA}`);
  if (kukacok > 1) return rossz(`Az e-mail-címben csak egy @ jel lehet. ${PELDA}`);
  // eslint-disable-next-line no-control-regex
  if (/[^\x21-\x7e]/.test(s)) return rossz(`Az e-mail-címben nem lehet ékezetes vagy különleges betű (például á, é, ő). ${PELDA}`);
  const [lokalis, domain] = s.split('@');
  if (!lokalis) return rossz(`Az e-mail-címből hiányzik a @ előtti rész. ${PELDA}`);
  if (!domain) return rossz(`Az e-mail-címből hiányzik a @ utáni rész. ${PELDA}`);
  if (s.includes('..')) return rossz(`Az e-mail-címben nem lehet két pont egymás után. ${PELDA}`);
  if (lokalis.length > 64) return rossz('Az e-mail-cím @ előtti része túl hosszú (legfeljebb 64 karakter).');
  if (lokalis.startsWith('.') || lokalis.endsWith('.')) return rossz(`Az e-mail-cím @ előtti része nem kezdődhet és nem végződhet ponttal. ${PELDA}`);
  if (!LOKALIS_RE.test(lokalis)) return rossz(`Az e-mail-címben nem megengedett jel van. ${PELDA}`);
  const cimkek = domain.split('.');
  if (cimkek.length < 2) return rossz(`Az e-mail-cím @ utáni részéből hiányzik a pont (például gmail.com). ${PELDA}`);
  if (!cimkek.every((c) => CIMKE_RE.test(c))) return rossz(`Az e-mail-cím @ utáni része hibás (például gmail.com). ${PELDA}`);
  if (!TLD_RE.test(cimkek[cimkek.length - 1])) return rossz(`Az e-mail-cím végződése hibás (például .hu vagy .com). ${PELDA}`);
  return { ok: true, email: s, uzenet: undefined };
}

/**
 * A közös belépési függvény: a normalizált cím, vagy 400-as hiba érthető magyar üzenettel.
 * Üres bemenetre '' (vagy kötelező mezőnél 400).
 * @param {(status: number, uzenet: string) => Error} hibaGyar a hívó saját HttpError-gyára
 */
export function normalizalEmail(v, { kotelezo = false, hibaGyar, mezo = '' } = {}) {
  const r = emailVizsgal(v);
  const elo = mezo ? `${mezo}: ` : '';
  if (!r.ok) throw hibaGyar(400, elo + r.uzenet);
  if (!r.email && kotelezo) throw hibaGyar(400, mezo ? `${mezo}: add meg az e-mail-címet.` : 'Kérjük, add meg az e-mail-címed.');
  return r.email;
}

/**
 * A levélküldő utolsó védővonala: a címzett pontosan úgy érvényes-e, ahogy az outboxban áll.
 * A régi, javításra szoruló címet (például a végén ponttal) itt NEM javítjuk csendben, mert nem
 * tudjuk, mi a jó cím: az ilyen levél nem megy ki, az admin látja.
 */
export function cimzettRendben(c) {
  const s = String(c ?? '');
  if (!s) return false;
  const r = emailVizsgal(s);
  return r.ok && r.email === s.toLowerCase();
}

export const HIBAS_CIM_UZENET = 'hibás e-mail-cím, javítsd: a levél nem ment ki (a szolgáltatót nem hívtuk)';
