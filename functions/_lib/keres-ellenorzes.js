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

  const kutya = t.kutya === true ? 1 : 0;
  const reszletek = reszletekEllenoriz(t, { kotelezo: true, gyerek, kutya });

  if (t.adatkezeles !== true) throw mezoHiba('adatkezeles', 'A kérés elküldéséhez fogadd el az adatkezelési tájékoztatót.');

  return { nev, email, telefon, erkezes, tavozas, ejszakak, felnott, gyerek, kutya, uzenet, ...reszletek };
}

export const KOZLEKEDES = ['auto', 'tomegkozlekedes', 'egyeb'];
export const MAX_AUTO = 4;
const ERKEZES_IDO_RE = /^(1[4-9]|2[0-3]):(00|30)$/;
const egysoros = (v) => szoveg(v).replace(/\s+/g, ' ');

function korlatos(v, max, mezo, uzenet) {
  const s = egysoros(v);
  if (s.length > max) throw mezoHiba(mezo, uzenet);
  return s;
}

/**
 * A foglalás bővített adatai (érkezés ideje, közlekedés, autók, gyerekek életkora, kutya, alkalom, számlázás).
 * A nyilvános kérésnél (kotelezo: true) az érkezés ideje, a közlekedés, autóval az autók száma, gyerekkel az életkor,
 * kutyával a kutya leírása kötelező. Az admin kézi foglalásánál (kotelezo: false) mind elhagyható, de amit megadnak,
 * azt ugyanígy ellenőrizzük. A nem megadott időpont, közlekedés és autószám null.
 * @param {object} t a beérkezett JSON
 * @param {{ kotelezo: boolean, gyerek?: number|null, kutya?: number|boolean }} opts
 */
export function reszletekEllenoriz(t, { kotelezo, gyerek, kutya } = {}) {
  const gyerekSzam = gyerek ?? (Number(t.gyerek) || 0);
  const kutyaVan = kutya === undefined ? t.kutya === true : !!kutya;

  let erkezesIdo = szoveg(t.erkezesIdo);
  if (!erkezesIdo && !kotelezo) erkezesIdo = null;
  else if (!erkezesIdo) throw mezoHiba('erkezesIdo', 'Add meg, nagyjából hánykor érkeztek (14:00 és 23:30 között). Ha később, írd meg az üzenetben.');
  else if (!ERKEZES_IDO_RE.test(erkezesIdo)) {
    throw mezoHiba('erkezesIdo', 'Az érkezés várható ideje 14:00 és 23:30 közötti egész vagy fél óra legyen. Ha később érkeztek, írd meg az üzenetben.');
  }

  let kozlekedes = szoveg(t.kozlekedes);
  if (!kozlekedes && !kotelezo) kozlekedes = null;
  else if (!KOZLEKEDES.includes(kozlekedes)) throw mezoHiba('kozlekedes', 'Add meg, mivel érkeztek: autóval, tömegközlekedéssel vagy másképp.');

  let autok = kozlekedes === null ? null : 0;
  if (kozlekedes === 'auto') {
    const nyers = typeof t.autok === 'string' ? t.autok.trim() : t.autok;
    if ((nyers === '' || nyers === null || nyers === undefined) && !kotelezo) autok = null;
    else {
      const n = typeof nyers === 'string' && nyers !== '' ? Number(nyers) : nyers;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) throw mezoHiba('autok', `Add meg, hány autóval jöttök (1 és ${MAX_AUTO} között).`);
      if (n > MAX_AUTO) throw mezoHiba('autok', `A zárt parkolóban legfeljebb ${MAX_AUTO} autó fér el. Ha többen jöttök, írd meg az üzenetben.`);
      autok = n;
    }
  }

  let gyerekEletkor = korlatos(t.gyerekEletkor, 100, 'gyerekEletkor', 'A gyerekek életkora legfeljebb 100 karakter lehet.');
  if (gyerekSzam > 0 && !gyerekEletkor && kotelezo) throw mezoHiba('gyerekEletkor', 'Add meg a gyerekek életkorát, mert ettől függ az ár.');
  if (!(gyerekSzam > 0)) gyerekEletkor = '';

  let kutyaInfo = korlatos(t.kutyaInfo, 200, 'kutyaInfo', 'A kutyák leírása legfeljebb 200 karakter lehet.');
  if (kutyaVan && !kutyaInfo && kotelezo) throw mezoHiba('kutyaInfo', 'Írd meg, hány kutya jön, és mekkorák.');
  if (!kutyaVan) kutyaInfo = '';

  const alkalom = korlatos(t.alkalom, 100, 'alkalom', 'Az alkalom legfeljebb 100 karakter lehet.');
  const szamlazasNev = korlatos(t.szamlazasNev, 200, 'szamlazasNev', 'A számlázási név legfeljebb 200 karakter lehet.');
  const szamlazasCim = korlatos(t.szamlazasCim, 200, 'szamlazasCim', 'A számlázási cím legfeljebb 200 karakter lehet.');

  return { erkezesIdo, kozlekedes, autok, gyerekEletkor, kutyaInfo, alkalom, szamlazasNev, szamlazasCim };
}
