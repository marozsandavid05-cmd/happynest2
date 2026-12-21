// Árszámítás: a ház ára éjszakánként, a fős sáv és az éjszaka típusa szerint, plusz a gyerek-felár és az előleg.
//
//   Hétköznap   vasárnap, hétfő, kedd, szerda és csütörtök éjszakája
//   Hétvége     péntek és szombat éjszakája
//   Kiemelt     az admin által felvett időszak (ünnep, szünet) éjszakája: a saját ára érvényes a létszám szerint, a
//               hétköznapi és a hétvégi ár helyett (migrations/0006). A tol és az ig az első és az utolsó éjszaka.
//   Fős sáv     a felnőttek, a felárköteles korhatár fölötti gyerekek (12 évtől), és ha a gyerekFonek be van
//               kapcsolva, a felárköteles gyerekek (5-11 év) is. A 0-4 éves gyerek soha nem számít főnek.
//   Gyerek      gyerekIngyenesKor-ig (bezárólag) ingyenes, gyerekFelarKor-ig gyerekDij, éjszakánként vagy
//               tartózkodásonként (gyerekEgyseg: 'ej' | 'tartozkodas').
//   Létszám     felnőtt + minden gyerek legfeljebb maxVendeg (a ház férőhelye, alapértéke 7, mert az árlista eddig tart).
//   Előleg      az összeg elolegSzazalek százaléka egész forintra kerekítve, a maradék az érkezéskor fizetendő.
//
// Foglalási szabályok (szabalyEllenoriz, az admin kézi foglalására nem vonatkozik):
//   min_ej      a kiemelt időszakot érintő foglalás legalább ennyi éjszakás legyen (ha az időszaknak van ilyen értéke)
//   hétvége     ha a hetvegeEgyutt be van kapcsolva, a péntek és a szombat éjszaka csak együtt foglalható
//
// A beállítások a D1 `beallitasok` táblájában vannak (migrations/0003), az admin szerkeszti őket. A foglaláskor a
// szerver mindig újraszámolja az árat ezzel a függvénnyel, a kliens által küldött árat nem fogadjuk el.

import { mezoHiba } from './http.js';
import { ervenyesDatum, napHozzaad, napKulonbseg } from './datum.js';

/** A ház fizikai férőhelye: ennél több fő beállítással sem engedhető. */
export const HAZ_MAX = 8;
const MAX_AR = 10_000_000;
const MAX_EJ = 365;

export const ALAP_ARAZAS = {
  // index = létszám - 1; null: arra a létszámra nincs ár
  arHetkoznap: [45000, 45000, 60000, 70000, 78000, 85000, 90000, null],
  arHetvege: [50000, 50000, 65000, 75000, 84000, 90000, 95000, null],
  maxVendeg: 7,
  gyerekIngyenesKor: 4,
  gyerekFelarKor: 11,
  gyerekDij: 8000,
  gyerekEgyseg: 'ej',
  gyerekFonek: false,
  elolegSzazalek: 50,
  // a péntek és a szombat éjszaka csak együtt foglalható (migrations/0006, az admin kikapcsolhatja)
  hetvegeEgyutt: true,
  // az ügyfél második válasza, 2026-12-18 18:16: csak előleg van (a 0005 írja át a 0004-es szöveget)
  lemondasiFeltetelek: 'Az érkezés előtt legalább 30 nappal a lemondás díjmentes, a befizetett előleg teljes összege visszajár. '
    + 'Az érkezés előtt 15-29 nappal történő lemondásnál a befizetett előleg nem jár vissza. '
    + 'Az érkezés előtti 14 napon belül történő lemondásnál a befizetett előleg nem jár vissza, és a teljes szállásdíjat kiszámlázzuk. '
    + 'Meg nem jelenés esetén a teljes szállásdíj fizetendő.',
  bankszamla: '12072552-02028841-00100000',
  kedvezmenyezett: 'Rákosa Péter',
  bank: 'Raiffeisen Bank',
};

/** A 400-as hibaüzenet, ha a társaság nagyobb, mint amennyi online foglalhat. */
export const tulNagyTarsasag = (max) => `Legfeljebb ${max} fő foglalhat online. Nagyobb létszámnál hívj minket: +36 20 372 6984.`;

export const ARAZAS_KULCSOK = Object.keys(ALAP_ARAZAS);

/** 'hetkoznap' vagy 'hetvege' az éjszaka napja szerint (péntek és szombat éjszakája hétvége). */
export function ejszakaTipus(datum) {
  const nap = new Date(`${datum}T00:00:00Z`).getUTCDay();
  return nap === 5 || nap === 6 ? 'hetvege' : 'hetkoznap';
}

/** 190 000 Ft (nem törő szóközzel, hogy a szám ne törjön ketté). */
export function ftSzoveg(n) {
  const s = String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  return `${s}\u00a0Ft`;
}

function egeszSzam(v) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v.trim()) : v;
  return typeof n === 'number' && Number.isInteger(n) ? n : null;
}

/** A gyerekek életkora egész számok tömbjeként (0-17 év). */
export function gyerekekEllenoriz(v) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > HAZ_MAX) throw mezoHiba('gyerekek', 'A gyerekek életkorát gyerekenként add meg.');
  return v.map((x) => {
    const n = egeszSzam(x);
    if (n === null || n < 0) throw mezoHiba('gyerekek', 'Minden gyereknél add meg az életkort években (0 és 17 között).');
    if (n > 17) throw mezoHiba('gyerekek', 'A 18 éves vagy idősebb vendéget felnőttként add meg.');
    return n;
  });
}

/** A kiemelt időszak, amelybe az éjszaka esik (a tol és az ig is benne van), vagy null. */
export function kiemeltNap(datum, kiemelt = []) {
  return kiemelt.find((k) => k.tol <= datum && datum <= k.ig) || null;
}

/**
 * Az ár kiszámítása. Az időszak alapellenőrzését (múlt, minimum éjszaka) a hívó végzi; itt csak az számít,
 * hogy az időszak értelmes-e.
 * A `kiemelt` a nem törölt kiemelt időszakok listája ({ nev, tol, ig, ar: [1-8 főre], minEj }).
 * @returns {{ ejszakak: {datum:string, tipus:string, ar:number, idoszak?:string}[], fo:number, fizetosGyerek:number, gyerekFelar:number,
 *   osszesen:number, eloleg:number, maradek:number, elolegSzazalek:number }}
 */
export function arSzamol({ erkezes, tavozas, felnott, gyerekek }, b, kiemelt = []) {
  if (!ervenyesDatum(erkezes)) throw mezoHiba('erkezes', 'Add meg az érkezés napját.');
  if (!ervenyesDatum(tavozas)) throw mezoHiba('tavozas', 'Add meg a távozás napját.');
  if (tavozas <= erkezes) throw mezoHiba('tavozas', 'A távozás napja az érkezés utáni nap legyen.');
  const ejSzam = napKulonbseg(erkezes, tavozas);
  if (ejSzam > MAX_EJ) throw mezoHiba('tavozas', `Egy foglalás legfeljebb ${MAX_EJ} éjszakás lehet.`);

  const fn = egeszSzam(felnott);
  if (fn === null || fn < 1) throw mezoHiba('felnott', 'Legalább egy felnőtt legyen a társaságban.');
  const kor = gyerekekEllenoriz(gyerekek);
  const max = Number(b.maxVendeg) || ALAP_ARAZAS.maxVendeg;
  if (fn > max) throw mezoHiba('felnott', tulNagyTarsasag(max));
  if (fn + kor.length > max) throw mezoHiba('gyerekek', tulNagyTarsasag(max));

  const felaros = kor.filter((k) => k > b.gyerekIngyenesKor && k <= b.gyerekFelarKor).length;
  const felnottkent = kor.filter((k) => k > b.gyerekFelarKor).length;
  const fo = fn + felnottkent + (b.gyerekFonek ? felaros : 0);

  const ejszakak = [];
  for (let d = erkezes; d < tavozas; d = napHozzaad(d, 1)) {
    const k = kiemeltNap(d, kiemelt);
    const tipus = k ? 'kiemelt' : ejszakaTipus(d);
    // a kiemelt időszakban hiányzó ár nem esik vissza a normál árra: az ár ott mindig az övék
    const ar = (k ? k.ar : tipus === 'hetvege' ? b.arHetvege : b.arHetkoznap)[fo - 1];
    if (!Number.isInteger(ar)) throw mezoHiba('felnott', `${fo} fős társaságra most nem tudunk árat adni. Hívj minket: +36 20 372 6984.`);
    ejszakak.push(k ? { datum: d, tipus, ar, idoszak: k.nev } : { datum: d, tipus, ar });
  }
  const gyerekFelar = felaros * b.gyerekDij * (b.gyerekEgyseg === 'tartozkodas' ? 1 : ejSzam);
  const osszesen = ejszakak.reduce((s, e) => s + e.ar, 0) + gyerekFelar;
  const eloleg = Math.round((osszesen * b.elolegSzazalek) / 100);
  return {
    ejszakak, fo, fizetosGyerek: felaros, gyerekFelar, osszesen, eloleg, maradek: osszesen - eloleg, elolegSzazalek: b.elolegSzazalek,
    gyerekDij: b.gyerekDij, gyerekEgyseg: b.gyerekEgyseg, gyerekFelarTol: b.gyerekIngyenesKor + 1, gyerekFelarIg: b.gyerekFelarKor,
  };
}

export const HETVEGE_UZENET = 'Hétvégén a péntek és a szombat éjszaka csak együtt foglalható.';

/**
 * A nyilvános foglalás szabályai az ár mellett: a kiemelt időszak legkevesebb éjszakája és a hétvégi pár.
 * Az admin kézi (telefonos) foglalására nem vonatkozik. Az időszak alapellenőrzése (idoszakEllenoriz) előbb fut.
 */
export function szabalyEllenoriz({ erkezes, tavozas }, b, kiemelt = []) {
  const ejSzam = napKulonbseg(erkezes, tavozas);
  const erintett = [];
  for (let d = erkezes; d < tavozas; d = napHozzaad(d, 1)) {
    const k = kiemeltNap(d, kiemelt);
    if (k && !erintett.includes(k)) erintett.push(k);
    if (b.hetvegeEgyutt !== false) {
      const nap = new Date(`${d}T00:00:00Z`).getUTCDay();
      // a péntek éjszakája után a szombaté is kell, a szombaté előtt a pénteké
      if ((nap === 5 && napHozzaad(d, 1) >= tavozas) || (nap === 6 && d === erkezes)) throw mezoHiba('tavozas', HETVEGE_UZENET);
    }
  }
  for (const k of erintett) {
    if (Number.isInteger(k.minEj) && ejSzam < k.minEj) {
      throw mezoHiba('tavozas', `Ebben az időszakban (${k.nev}) legalább ${k.minEj} éjszakára lehet foglalni.`);
    }
  }
}

/**
 * Az előleg befizetési határideje: a foglalás napját követő első munkanap (a szombat és a vasárnap kimarad),
 * de legkésőbb az érkezés napja.
 */
export function elolegHatarido(ma, erkezes) {
  let d = napHozzaad(ma, 1);
  while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) d = napHozzaad(d, 1);
  return erkezes && erkezes < d ? erkezes : d;
}

// ---------------------------------------------------------------- beállítások ellenőrzése (admin)

function arLista(v, mezo) {
  if (!Array.isArray(v) || v.length > HAZ_MAX) throw mezoHiba(mezo, `Az árlista legfeljebb ${HAZ_MAX} létszámra adható meg.`);
  const ki = v.map((x) => {
    if (x === null || x === undefined || (typeof x === 'string' && x.trim() === '')) return null;
    const n = egeszSzam(x);
    if (n === null || n < 0 || n > MAX_AR) throw mezoHiba(mezo, 'Az ár 0 és 10 000 000 forint közötti egész szám legyen.');
    return n;
  });
  while (ki.length < HAZ_MAX) ki.push(null);
  return ki;
}

function egeszKozott(v, min, max, mezo, uzenet) {
  const n = egeszSzam(v);
  if (n === null || n < min || n > max) throw mezoHiba(mezo, uzenet);
  return n;
}

const tisztaSzoveg = (v) => String(v ?? '').normalize('NFC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();

/** Bankszámlaszám: 16 vagy 24 számjegy (8-as csoportokban kötőjellel), vagy magyar IBAN (HU + 26 számjegy). */
export function bankszamlaNormalizal(v) {
  const s = String(v ?? '').toUpperCase().replace(/[\s-]/g, '');
  if (!s) return '';
  if (/^HU\d{26}$/.test(s)) return s;
  if (/^(\d{16}|\d{24})$/.test(s)) return s.match(/\d{8}/g).join('-');
  return null;
}

/** Az admin által küldött ár-beállítások ellenőrzése; csak a megadott kulcsokat adja vissza. */
export function arazasEllenoriz(d) {
  const ki = {};
  if ('arHetkoznap' in d) ki.arHetkoznap = arLista(d.arHetkoznap, 'arHetkoznap');
  if ('arHetvege' in d) ki.arHetvege = arLista(d.arHetvege, 'arHetvege');
  if ('maxVendeg' in d) ki.maxVendeg = egeszKozott(d.maxVendeg, 1, HAZ_MAX, 'maxVendeg', `A legnagyobb létszám 1 és ${HAZ_MAX} közötti egész szám legyen.`);
  if ('gyerekIngyenesKor' in d) ki.gyerekIngyenesKor = egeszKozott(d.gyerekIngyenesKor, 0, 11, 'gyerekIngyenesKor', 'Az ingyenes korhatár 0 és 11 év közötti egész szám legyen.');
  if ('gyerekFelarKor' in d) ki.gyerekFelarKor = egeszKozott(d.gyerekFelarKor, 0, 17, 'gyerekFelarKor', 'A gyerekár korhatára 0 és 17 év közötti egész szám legyen.');
  if ('gyerekDij' in d) ki.gyerekDij = egeszKozott(d.gyerekDij, 0, MAX_AR, 'gyerekDij', 'A gyerek díja 0 és 10 000 000 forint közötti egész szám legyen.');
  if ('gyerekEgyseg' in d) {
    if (!['ej', 'tartozkodas'].includes(d.gyerekEgyseg)) throw mezoHiba('gyerekEgyseg', 'A gyerek díja éjszakánként vagy tartózkodásonként számolható.');
    ki.gyerekEgyseg = d.gyerekEgyseg;
  }
  if ('gyerekFonek' in d) ki.gyerekFonek = d.gyerekFonek === true || d.gyerekFonek === 'true';
  if ('hetvegeEgyutt' in d) ki.hetvegeEgyutt = d.hetvegeEgyutt === true || d.hetvegeEgyutt === 'true';
  if ('elolegSzazalek' in d) ki.elolegSzazalek = egeszKozott(d.elolegSzazalek, 1, 100, 'elolegSzazalek', 'Az előleg 1 és 100 százalék közötti egész szám legyen.');
  if ('lemondasiFeltetelek' in d) {
    const s = tisztaSzoveg(d.lemondasiFeltetelek);
    if (!s) throw mezoHiba('lemondasiFeltetelek', 'Írd meg a lemondási feltételeket, ezek a vendég visszaigazoló levelébe kerülnek.');
    if (s.length > 2000) throw mezoHiba('lemondasiFeltetelek', 'A lemondási feltételek legfeljebb 2000 karakter lehetnek.');
    ki.lemondasiFeltetelek = s;
  }
  if ('bankszamla' in d) {
    const s = bankszamlaNormalizal(d.bankszamla);
    if (s === null) throw mezoHiba('bankszamla', 'A bankszámlaszám 16 vagy 24 számjegy legyen (például 11773016-11111018-00000000), vagy HU kezdetű IBAN.');
    ki.bankszamla = s;
  }
  if ('kedvezmenyezett' in d) {
    const s = tisztaSzoveg(d.kedvezmenyezett).replace(/\s+/g, ' ');
    if (s.length > 100) throw mezoHiba('kedvezmenyezett', 'A kedvezményezett neve legfeljebb 100 karakter lehet.');
    ki.kedvezmenyezett = s;
  }
  if ('bank' in d) {
    const s = tisztaSzoveg(d.bank).replace(/\s+/g, ' ');
    if (s.length > 100) throw mezoHiba('bank', 'A bank neve legfeljebb 100 karakter lehet.');
    ki.bank = s;
  }
  return ki;
}

/** A teljes (már összefésült) beállítás összhangja: a max fő minden létszámához kell ár, a korhatárok sorrendje. */
export function arazasOsszhang(b) {
  // ha csak a legnagyobb létszám ára hiányzik, valószínűleg a max fő emelkedett ár nélkül: arra a mezőre mutatunk
  for (let fo = 1; fo <= b.maxVendeg; fo++) {
    for (const [mezo, nev] of [['arHetkoznap', 'hétköznapi'], ['arHetvege', 'hétvégi']]) {
      if (!Number.isInteger(b[mezo][fo - 1])) {
        throw mezoHiba(fo === b.maxVendeg && fo > 1 ? 'maxVendeg' : mezo, `Add meg a ${nev} árat ${fo} főre, vagy csökkentsd a legnagyobb létszámot.`);
      }
    }
  }
  if (b.gyerekFelarKor < b.gyerekIngyenesKor) throw mezoHiba('gyerekFelarKor', 'A gyerekár korhatára nem lehet kisebb az ingyenes korhatárnál.');
}

// ---------------------------------------------------------------- kiemelt időszakok (admin)

const MAX_KIEMELT_EJ = 366;

/**
 * Az admin által küldött kiemelt időszak ellenőrzése. Az ár a legnagyobb foglalható létszámig minden főre kötelező,
 * a rendszer nem tölti ki magától. A legkevesebb éjszaka elhagyható (null).
 * @returns {{ nev:string, tol:string, ig:string, ar:(number|null)[], minEj:number|null }}
 */
export function kiemeltEllenoriz(d, { maxVendeg }) {
  const nev = tisztaSzoveg(d.nev).replace(/\s+/g, ' ');
  if (!nev) throw mezoHiba('nev', 'Add meg az időszak nevét, például Karácsony.');
  if (nev.length > 60) throw mezoHiba('nev', 'Az időszak neve legfeljebb 60 karakter lehet.');
  const tol = String(d.tol ?? '').trim();
  const ig = String(d.ig ?? '').trim();
  if (!ervenyesDatum(tol)) throw mezoHiba('tol', 'Add meg az időszak első éjszakájának dátumát.');
  if (!ervenyesDatum(ig)) throw mezoHiba('ig', 'Add meg az időszak utolsó éjszakájának dátumát.');
  if (ig < tol) throw mezoHiba('ig', 'Az utolsó éjszaka nem lehet az első előtt.');
  if (napKulonbseg(tol, ig) >= MAX_KIEMELT_EJ) throw mezoHiba('ig', `Egy kiemelt időszak legfeljebb ${MAX_KIEMELT_EJ} éjszakás lehet.`);
  const ar = arLista(d.ar, 'ar');
  for (let fo = 1; fo <= maxVendeg; fo++) {
    if (!Number.isInteger(ar[fo - 1])) throw mezoHiba('ar', `Add meg az árat 1-${maxVendeg} főre (a ${fo} fős ár hiányzik).`);
  }
  let minEj = null;
  if (!(d.minEj === null || d.minEj === undefined || (typeof d.minEj === 'string' && d.minEj.trim() === ''))) {
    minEj = egeszKozott(d.minEj, 1, 30, 'minEj', 'A legkevesebb éjszaka 1 és 30 közötti egész szám legyen, vagy hagyd üresen.');
  }
  return { nev, tol, ig, ar, minEj };
}

/** Az első olyan (másik) kiemelt időszak, amellyel az új közös éjszakán osztozik, vagy null. */
export function kiemeltAtfedes(uj, lista) {
  return lista.find((k) => k.id !== uj.id && k.tol <= uj.ig && uj.tol <= k.ig) || null;
}
