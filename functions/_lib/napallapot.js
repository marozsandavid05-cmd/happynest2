// A nyilvános naptár napállapotai.
//
// Egy foglalás a [érkezés, távozás) éjszakákat foglalja: aki 20-án érkezik és 23-án megy el, a 20., 21. és
// 22. éjszakát tölti a házban. Egy lezárás (karbantartás, saját használat) a tól-ig napok éjszakáit zárja le,
// mindkét végét beleértve. Egy D napot két éjszaka határoz meg: az előző (D-1) és a saját (D).
//
//   szabad   egyik éjszaka sem foglalt
//   erkezes  D-1 szabad, D foglalt (délelőtt még szabad, 14:00-tól foglalt)
//   tavozas  D-1 foglalt, D szabad (10:00-ig foglalt, 14:00-tól szabad)
//   foglalt  mindkét éjszaka ugyanahhoz a foglaláshoz tartozik
//   csere    mindkét éjszaka foglalt, de másik foglaláshoz (az egyik vendég elmegy, a másik megérkezik)
//   mult     a mai nap előtti nap (a foglaltsága nem látszik)
//
// Csak a visszaigazolt foglalás, a lezárás és az importált (szallas.hu, Booking) foglalás számít; a függő
// foglalási kérés nem.

import { napHozzaad } from './datum.js';

/**
 * Éjszaka → forrás-kulcs térkép (f:<foglalás>, l:<lezárás>, i:<import>). Ha két forrás ugyanazt az
 * éjszakát fedi, az első marad (az állapot szempontjából mindegy, melyik).
 */
export function ejszakaTerkep({ foglalasok = [], lezarasok = [], importok = [] }) {
  const t = new Map();
  const jelol = (tol, igKizarva, kulcs) => {
    for (let d = tol; d < igKizarva; d = napHozzaad(d, 1)) if (!t.has(d)) t.set(d, kulcs);
  };
  for (const f of foglalasok) jelol(f.erkezes, f.tavozas, `f:${f.id}`);
  for (const l of lezarasok) jelol(l.tol, napHozzaad(l.ig, 1), `l:${l.id}`);
  for (const i of importok) jelol(i.erkezes, i.tavozas, `i:${i.uid}`);
  return t;
}

/** Egy nap állapota a két szomszédos éjszaka forrásából. */
export function egyNap(elozo, sajat) {
  if (elozo && sajat) return elozo === sajat ? 'foglalt' : 'csere';
  if (elozo) return 'tavozas';
  if (sajat) return 'erkezes';
  return 'szabad';
}

/** A tol..ig (mindkettő benne) napok állapota. */
export function napAllapotok({ tol, ig, ma, foglalasok = [], lezarasok = [], importok = [] }) {
  const t = ejszakaTerkep({ foglalasok, lezarasok, importok });
  const napok = [];
  for (let d = tol; d <= ig; d = napHozzaad(d, 1)) {
    napok.push({ datum: d, allapot: d < ma ? 'mult' : egyNap(t.get(napHozzaad(d, -1)), t.get(d)) });
  }
  return napok;
}

/** Ütközik-e a [erkezes, tavozas) időszak bármelyik foglalt éjszakával. */
export function utkozik(terkep, erkezes, tavozas) {
  for (let d = erkezes; d < tavozas; d = napHozzaad(d, 1)) if (terkep.has(d)) return true;
  return false;
}
