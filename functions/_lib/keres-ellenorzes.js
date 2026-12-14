// A nyilvános foglalási kérés szerveroldali ellenőrzése. Minden hiba 400, magyar mondattal és a mező nevével,
// hogy az űrlap a megfelelő mező alá írhassa. Az ütközést és a gyakoriságot a végpont nézi (adatbázis kell hozzá).

import { mezoHiba } from './http.js';
import { normalizalEmail } from './email-cim.js';
import { ervenyesDatum, napKulonbseg } from './datum.js';

export const MAX_VENDEG = 8;
const MAX_EJ = 365;
const MAX_ELORE_NAP = 3 * 366;

const szoveg = (v) => String(v ?? '').normalize('NFC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();

/**
 * Telefonszám egységes nemzetközi alakra (+36201234567). Magyar belföldi alak (06..., 20 123 4567) is jó.
 * Hibás számra null.
 */
export function telefonNormalizal(v) {
  const s = szoveg(v).replace(/[\s\-/().]/g, '');
  if (!/^\+?\d+$/.test(s)) return null;
  let szam;
  if (s.startsWith('+')) szam = s.slice(1);
  else if (s.startsWith('00')) szam = s.slice(2);
  else if (s.startsWith('06')) szam = `36${s.slice(2)}`;
  else if (s.startsWith('36') && (s.length === 10 || s.length === 11)) szam = s;
  else if (s.length === 8 || s.length === 9) szam = `36${s}`;
  else return null;
  if (szam.startsWith('36')) {
    const belfold = szam.length - 2;
    if (belfold < 8 || belfold > 9) return null;
  }
  if (szam.length < 8 || szam.length > 15 || szam.startsWith('0')) return null;
  return `+${szam}`;
}

function egesz(v, mezo, nev) {
  if (v === '' || v === null || v === undefined) return 0;
  const n = typeof v === 'string' ? Number(v.trim()) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) throw mezoHiba(mezo, `A ${nev} száma egész szám legyen.`);
  return n;
}

/** Az időszak ellenőrzése (a nyilvános kérés és az admin kézi foglalása is ezt használja). */
export function idoszakEllenoriz(erkezes, tavozas, { ma, minEj = 1, multEngedett = false } = {}) {
  if (!ervenyesDatum(erkezes)) throw mezoHiba('erkezes', 'Add meg az érkezés napját.');
  if (!ervenyesDatum(tavozas)) throw mezoHiba('tavozas', 'Add meg a távozás napját.');
  if (!multEngedett && erkezes < ma) throw mezoHiba('erkezes', 'Az érkezés napja nem lehet a múltban.');
  if (tavozas <= erkezes) throw mezoHiba('tavozas', 'A távozás napja az érkezés utáni nap legyen.');
  const ejszakak = napKulonbseg(erkezes, tavozas);
  if (ejszakak > MAX_EJ) throw mezoHiba('tavozas', `Egy foglalás legfeljebb ${MAX_EJ} éjszakás lehet.`);
  if (!multEngedett && napKulonbseg(ma, erkezes) > MAX_ELORE_NAP) throw mezoHiba('erkezes', 'Ilyen messzi időpontra még nem fogadunk foglalást.');
  if (ejszakak < minEj) throw mezoHiba('tavozas', `Legalább ${minEj} éjszaka foglalható.`);
  return ejszakak;
}

/**
 * @param {object} t a beérkezett JSON
 * @param {{ ma: string, minEj: number }} opts
 */
export function kerestEllenoriz(t, { ma, minEj = 1 }) {
  const nev = szoveg(t.nev).replace(/\s+/g, ' ');
  if (!nev) throw mezoHiba('nev', 'Add meg a neved.');
  if (nev.length > 100) throw mezoHiba('nev', 'A név legfeljebb 100 karakter lehet.');

  const email = normalizalEmail(t.email, { kotelezo: true, hibaGyar: (status, uzenet) => mezoHiba('email', uzenet, status) });

  const telefon = telefonNormalizal(t.telefon);
  if (!telefon) throw mezoHiba('telefon', 'Add meg a telefonszámod, például +36 20 123 4567.');

  const erkezes = szoveg(t.erkezes);
  const tavozas = szoveg(t.tavozas);
  const ejszakak = idoszakEllenoriz(erkezes, tavozas, { ma, minEj });

  const felnott = egesz(t.felnott, 'felnott', 'felnőttek');
  const gyerek = egesz(t.gyerek, 'gyerek', 'gyerekek');
  if (felnott < 1) throw mezoHiba('felnott', 'Legalább egy felnőtt legyen a társaságban.');
  if (felnott > MAX_VENDEG) throw mezoHiba('felnott', `A házban legfeljebb ${MAX_VENDEG} vendég fér el.`);
  if (felnott + gyerek > MAX_VENDEG) throw mezoHiba('gyerek', `A házban legfeljebb ${MAX_VENDEG} vendég fér el, gyerekekkel együtt.`);

  const uzenet = szoveg(t.uzenet);
  if (uzenet.length > 2000) throw mezoHiba('uzenet', 'Az üzenet legfeljebb 2000 karakter lehet.');

  if (t.adatkezeles !== true) throw mezoHiba('adatkezeles', 'A kérés elküldéséhez fogadd el az adatkezelési tájékoztatót.');

  return { nev, email, telefon, erkezes, tavozas, ejszakak, felnott, gyerek, kutya: t.kutya === true ? 1 : 0, uzenet };
}
