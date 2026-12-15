// A vendégnek és a tulajdonosnak szóló levelek szövege (HTML és sima szöveg). A levelek az outboxba kerülnek;
// kimenni csak akkor mennek, ha a levélküldő be van kapcsolva (MAIL_PROVIDER, lásd mailer.js).

import { magyarDatum } from './datum.js';
import { reszletSorok } from './reszletek.js';

const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const egysor = (s) => String(s ?? '').replace(/[\r\n\u2028\u2029]+/g, ' ').trim();

export const HAZ = {
  nev: 'HappyNest Vendégház',
  telefon: '+36 20 372 6984',
  email: 'happynest.vendeghaz@gmail.com',
  cim: '7668 Gyód, Hrsz. 612/2',
};

const idoszak = (k) => `${magyarDatum(k.erkezes)} és ${magyarDatum(k.tavozas)} között (${k.ejszakak} éjszaka)`;
const letszam = (k) => `${k.felnott} felnőtt${k.gyerek ? `, ${k.gyerek} gyerek` : ''}${k.kutya ? ', kutyával' : ''}`;

const alairas = ['Üdvözlettel:', 'Csillag és Péter', `${HAZ.nev}, ${HAZ.telefon}`];

function osszerak(bekezdesek, adatsorok = []) {
  const szoveg = [...bekezdesek, ...(adatsorok.length ? ['', ...adatsorok.map(([c, e]) => `${c}: ${e}`)] : []), '', ...alairas].join('\n');
  const html = `<div style="font-family:Georgia,serif;font-size:16px;line-height:1.55;color:#22251C">${bekezdesek.map((b) => `<p>${esc(b)}</p>`).join('')}`
    + (adatsorok.length ? `<table style="border-collapse:collapse;margin:8px 0 16px">${adatsorok.map(([c, e]) => `<tr><td style="padding:4px 16px 4px 0;color:#4C5040">${esc(c)}</td><td style="padding:4px 0">${esc(e)}</td></tr>`).join('')}</table>` : '')
    + `<p>${alairas.map(esc).join('<br>')}</p></div>`;
  return { szoveg, html };
}


/** Új kérés a tulajdonosnak, minden adattal. */
export function tulajUjKeres(k, { cimzett, adminUrl }) {
  const sorok = [
    ['Azonosító', k.id], ['Név', egysor(k.nev)], ['Telefon', k.telefon], ['E-mail', k.email],
    ['Időszak', idoszak(k)], ['Vendégek', letszam(k)], ...reszletSorok(k), ['Üzenet', k.uzenet || 'nincs'],
  ];
  const { szoveg, html } = osszerak([
    'Új foglalási kérés érkezett a weboldalról. A kérés még nem foglalás: az adminban visszaigazolhatod vagy elutasíthatod.',
    adminUrl ? `Admin: ${adminUrl}` : '',
  ].filter(Boolean), sorok);
  return { tipus: 'tulaj-uj-keres', cimzett, targy: `Új foglalási kérés: ${egysor(k.nev)}, ${magyarDatum(k.erkezes)}`, szoveg, html };
}

/** A vendégnek: a kérés megérkezett, de még nem végleges. */
export function vendegKeresMegerkezett(k) {
  const { szoveg, html } = osszerak([
    `Kedves ${egysor(k.nev)}!`,
    'A kérésed megérkezett, hamarosan visszaigazoljuk e-mailben vagy telefonon.',
    'A foglalás nem végleges, amíg vissza nem igazoljuk.',
  ], [['Azonosító', k.id], ['Időszak', idoszak(k)], ['Vendégek', letszam(k)], ...reszletSorok(k)]);
  return { tipus: 'vendeg-keres-megerkezett', cimzett: k.email, targy: `Megkaptuk a foglalási kérésedet (${HAZ.nev})`, szoveg, html };
}

/** A vendégnek: visszaigazoltuk. */
export function vendegVisszaigazolva(k) {
  const { szoveg, html } = osszerak([
    `Kedves ${egysor(k.nev)}!`,
    'Visszaigazoljuk a foglalásodat, várunk szeretettel.',
    'Érkezés 14:00 és 24:00 között, önállóan, a kulcsdobozzal. Távozás 10:00-ig.',
    `Ha bármi kérdésed van, hívj minket: ${HAZ.telefon}.`,
  ], [['Azonosító', k.id], ['Időszak', idoszak(k)], ['Vendégek', letszam(k)], ...reszletSorok(k), ['Cím', HAZ.cim]]);
  return { tipus: 'vendeg-visszaigazolva', cimzett: k.email, targy: `Visszaigazoltuk a foglalásodat (${HAZ.nev})`, szoveg, html };
}

/** A vendégnek: a kérést nem tudjuk teljesíteni, indokkal. */
export function vendegElutasitva(k, indok) {
  const { szoveg, html } = osszerak([
    `Kedves ${egysor(k.nev)}!`,
    `Sajnos a kért időszakra (${idoszak(k)}) nem tudjuk fogadni a társaságot.`,
    indok,
    `Ha más időpont is jó, nézd meg a naptárat a weboldalon, vagy hívj minket: ${HAZ.telefon}.`,
  ]);
  return { tipus: 'vendeg-elutasitva', cimzett: k.email, targy: `A foglalási kérésedről (${HAZ.nev})`, szoveg, html };
}
