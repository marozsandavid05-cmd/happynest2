// A vendégnek és a tulajdonosnak szóló levelek szövege (HTML és sima szöveg). A levelek az outboxba kerülnek;
// kimenni csak akkor mennek, ha a levélküldő be van kapcsolva (MAIL_PROVIDER, lásd mailer.js).

import { magyarDatum } from './datum.js';
import { reszletSorok } from './reszletek.js';
import { ftSzoveg } from './arazas.js';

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

// Egy bekezdés szöveg, vagy { szoveg, html } pár, ha a HTML-változatban link is van (a html már escape-elt).
const bekSzoveg = (b) => (typeof b === 'string' ? b : b.szoveg);
const bekHtml = (b) => (typeof b === 'string' ? esc(b) : b.html);
const tablaHtml = (sorok) => `<table style="border-collapse:collapse;margin:8px 0 16px">${sorok.map(([c, e]) => `<tr><td style="padding:4px 16px 4px 0;color:#4C5040;vertical-align:top">${esc(c)}</td><td style="padding:4px 0">${esc(e)}</td></tr>`).join('')}</table>`;

/**
 * A levél összerakása. `blokkok`: további [cím, bekezdések, adatsorok, bekezdések a táblázat után] szakaszok az első
 * adattábla után (például az ár részletezése és a fizetés), hogy a vendég levele tagolt legyen.
 */
function osszerak(bekezdesek, adatsorok = [], blokkok = []) {
  const szovegSorok = [...bekezdesek.map(bekSzoveg), ...(adatsorok.length ? ['', ...adatsorok.map(([c, e]) => `${c}: ${e}`)] : [])];
  let html = `<div style="font-family:Georgia,serif;font-size:16px;line-height:1.55;color:#22251C">${bekezdesek.map((b) => `<p>${bekHtml(b)}</p>`).join('')}`
    + (adatsorok.length ? tablaHtml(adatsorok) : '');
  for (const [cim, bek = [], sorok = [], utana = []] of blokkok) {
    szovegSorok.push('', cim, ...bek.map(bekSzoveg), ...sorok.map(([c, e]) => `${c}: ${e}`), ...(utana.length && sorok.length ? [''] : []), ...utana.map(bekSzoveg));
    html += `<h3 style="font-size:17px;margin:20px 0 6px">${esc(cim)}</h3>${bek.map((b) => `<p>${bekHtml(b)}</p>`).join('')}${sorok.length ? tablaHtml(sorok) : ''}`
      + utana.map((b) => `<p>${bekHtml(b)}</p>`).join('');
  }
  const szoveg = [...szovegSorok, '', ...alairas].join('\n');
  html += `<p>${alairas.map(esc).join('<br>')}</p></div>`;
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

// ---------------------------------------------------------------- azonnali, végleges foglalás

export const FIZETESI_MODOK = 'átutalás, SZÉP-kártya (OTP, K&H, MBH), készpénz';
const TIPUS_NEV = { hetkoznap: 'hétköznapi', hetvege: 'hétvégi' };

/** Az ár részletezése [címke, érték] sorokban (az ar_reszletek JSON-ból vagy az arSzamol eredményéből). */
export function arSorok(a) {
  const csoport = new Map();
  for (const e of a.ejszakak || []) {
    const kulcs = `${e.tipus}|${e.ar}`;
    csoport.set(kulcs, { tipus: e.tipus, ar: e.ar, n: (csoport.get(kulcs)?.n || 0) + 1 });
  }
  const sorok = [...csoport.values()].map((c) => [`${c.n} ${TIPUS_NEV[c.tipus] || c.tipus} éjszaka`, `${c.n} × ${ftSzoveg(c.ar)} = ${ftSzoveg(c.n * c.ar)}`]);
  if (a.gyerekFelar > 0) {
    const ej = (a.ejszakak || []).length;
    const reszlet = `${a.fizetosGyerek} gyerek × ${ftSzoveg(a.gyerekDij)}${a.gyerekEgyseg === 'tartozkodas' ? '' : ` × ${ej} éjszaka`}`;
    sorok.push([`Gyerek (${a.gyerekFelarTol}-${a.gyerekFelarIg} év)`, `${reszlet} = ${ftSzoveg(a.gyerekFelar)}`]);
  }
  sorok.push(['Összesen', ftSzoveg(a.osszesen)]);
  sorok.push([`Előleg (${a.elolegSzazalek}%)`, ftSzoveg(a.eloleg)]);
  sorok.push(['Érkezéskor fizetendő', ftSzoveg(a.maradek)]);
  return sorok;
}

/** A vendégnek: a foglalás végleges, árrészletezéssel, előleggel, fizetéssel, lemondási feltételekkel és ÁSZF-linkkel. */
export function vendegFoglalasVisszaigazolva(f, { ar, hatarido, b, origin }) {
  const aszfUrl = `${String(origin || '').replace(/\/+$/, '')}/aszf`;
  // az ügyfél válasza, 2026-12-18: átutalás, SZÉP-kártya a kibocsátó honlapján, készpénz a helyszínen
  const atutalas = b.bankszamla
    ? {
      bek: [`Átutalással: a közleménybe írd be a foglalás azonosítóját (${f.id}).`],
      sorok: [
        ...(b.kedvezmenyezett ? [['Kedvezményezett', b.kedvezmenyezett]] : []), ...(b.bank ? [['Bank', b.bank]] : []),
        ['Számlaszám', b.bankszamla], ['Közlemény', f.id],
      ],
    }
    : { bek: ['Átutalással: az átutalás adatairól külön tájékoztatunk.'], sorok: [] };
  const { szoveg, html } = osszerak([
    `Kedves ${egysor(f.nev)}!`,
    'A foglalásod végleges, a napokat lefoglaltuk.',
    'Érkezés 14:00 és 24:00 között, önállóan, a kulcsdobozzal. Távozás 10:00-ig.',
  ], [['Azonosító', f.id], ['Időszak', idoszak(f)], ['Vendégek', letszam(f)], ...reszletSorok(f), ['Cím', HAZ.cim]], [
    ['Az ár részletezése', [], arSorok(ar)],
    ['Fizetés', [
      `Kérjük, az előleget (${ftSzoveg(ar.eloleg)}) ${magyarDatum(hatarido)} végéig fizesd be, a fennmaradó összeget érkezéskor.`,
      `Fizetési módok: ${FIZETESI_MODOK}.`,
      ...atutalas.bek,
    ], atutalas.sorok, [
      `SZÉP-kártyával (OTP, K&H, MBH): a kártyát kiadó bank SZÉP-kártyás honlapján keresd meg a ${HAZ.nev}at, és ott fizesd be az előleget.`,
      'Készpénzzel: a fennmaradó összeget érkezéskor, a helyszínen is kifizetheted.',
    ]],
    ['Lemondási feltételek', [b.lemondasiFeltetelek, {
      szoveg: `A foglalásra az Általános Szerződési Feltételek vonatkoznak: ${aszfUrl}`,
      html: `A foglalásra az <a href="${esc(aszfUrl)}" style="color:#22251C">Általános Szerződési Feltételek</a> vonatkoznak: ${esc(aszfUrl)}`,
    }, `Ha bármi kérdésed van, hívj minket: ${HAZ.telefon}.`]],
  ]);
  return { tipus: 'vendeg-foglalas-visszaigazolva', cimzett: f.email, targy: `Foglalásod visszaigazolva (${HAZ.nev})`, szoveg, html };
}

/** A tulajdonosnak: új, végleges foglalás érkezett a weboldalról. */
export function tulajUjFoglalas(f, { ar, hatarido, cimzett, adminUrl }) {
  const sorok = [
    ['Azonosító', f.id], ['Név', egysor(f.nev)], ['Telefon', f.telefon], ['E-mail', f.email],
    ['Időszak', idoszak(f)], ['Vendégek', letszam(f)], ...reszletSorok(f), ['Üzenet', f.uzenet || 'nincs'],
    ...arSorok(ar), ['Előleg befizetési határideje', magyarDatum(hatarido)],
  ];
  const { szoveg, html } = osszerak([
    'Új foglalás érkezett a weboldalról. A foglalás végleges, a napok a naptárban foglaltak.',
    'Ha az előleg megérkezett, az adminban jelöld. Ha a foglalás mégsem jön létre, az adminban le tudod mondani: a napok felszabadulnak, és a vendég levelet kap.',
    adminUrl ? `Admin: ${adminUrl}` : '',
  ].filter(Boolean), sorok);
  return { tipus: 'tulaj-uj-foglalas', cimzett, targy: `Új foglalás: ${egysor(f.nev)}, ${magyarDatum(f.erkezes)}`, szoveg, html };
}

/** A vendégnek: a foglalást lemondtuk (a tulajdonos az adminban). */
export function vendegFoglalasLemondva(f, indok) {
  const { szoveg, html } = osszerak([
    `Kedves ${egysor(f.nev)}!`,
    `A foglalásodat (${idoszak(f)}) lemondtuk, a napok felszabadultak.`,
    ...(indok ? [indok] : []),
    `Ha kérdésed van, vagy új időpontot foglalnál, hívj minket: ${HAZ.telefon}.`,
  ], [['Azonosító', f.id], ['Időszak', idoszak(f)]]);
  return { tipus: 'vendeg-foglalas-lemondva', cimzett: f.email, targy: `Foglalásod lemondva (${HAZ.nev})`, szoveg, html };
}
