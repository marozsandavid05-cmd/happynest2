// iCal: a saját foglalások kiadása (szallas.hu, Booking felé) és a külső naptárak beolvasása.

import { ervenyesDatum, napHozzaad } from './datum.js';

export const SAJAT_UID_VEG = '@happynest-vendeghaz';

const icsDatum = (d) => d.replaceAll('-', '');
const icsSzoveg = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** 75 oktettnél hosszabb sorok tördelése (RFC 5545 3.1). */
function hajtogat(sor) {
  const b = new TextEncoder().encode(sor);
  if (b.length <= 75) return sor;
  const reszek = [];
  let aktualis = '';
  for (const ch of sor) {
    if (new TextEncoder().encode(aktualis + ch).length > (reszek.length ? 74 : 75)) {
      reszek.push(aktualis);
      aktualis = '';
    }
    aktualis += ch;
  }
  reszek.push(aktualis);
  return reszek.join('\r\n ');
}

/**
 * A kiadott naptár. Esemény: { uid, erkezes, tavozas } (egész napos, a távozás napja nem foglalt).
 * Név, telefon és e-mail nem kerül bele: a cím egy külső szolgáltatóhoz megy.
 */
export function icsKeszit(esemenyek, most = Date.now()) {
  const stamp = new Date(most).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const sorok = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//HappyNest Vendeghaz//Foglaltsag//HU', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsSzoveg('HappyNest Vendégház foglaltság')}`];
  for (const e of esemenyek) {
    sorok.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}${SAJAT_UID_VEG}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDatum(e.erkezes)}`,
      `DTEND;VALUE=DATE:${icsDatum(e.tavozas)}`,
      `SUMMARY:${icsSzoveg('HappyNest · foglalt')}`,
      'TRANSP:OPAQUE',
      'END:VEVENT',
    );
  }
  sorok.push('END:VCALENDAR');
  return `${sorok.map(hajtogat).join('\r\n')}\r\n`;
}

function datumKi(ertek) {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(String(ertek || '').trim());
  if (!m) return null;
  const d = `${m[1]}-${m[2]}-${m[3]}`;
  return ervenyesDatum(d) ? d : null;
}

/**
 * Egy iCal-fájl foglalásai: [{ uid, erkezes, tavozas }]. A lemondott (STATUS:CANCELLED) és a saját
 * kiadott naptárunkból visszaérkező esemény kimarad. Hibás eseményt kihagy, a többit beolvassa.
 */
export function icsBeolvas(szoveg) {
  const sorok = String(szoveg).replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  if (!sorok.some((s) => s.trim().toUpperCase() === 'BEGIN:VCALENDAR')) throw new Error('A letöltött fájl nem iCal-naptár.');
  const ki = [];
  let e = null;
  for (const nyers of sorok) {
    const sor = nyers.trim();
    if (sor.toUpperCase() === 'BEGIN:VEVENT') { e = {}; continue; }
    if (sor.toUpperCase() === 'END:VEVENT') {
      if (e && e.start && e.status !== 'CANCELLED') {
        let tavozas = e.end && e.end > e.start ? e.end : napHozzaad(e.start, 1);
        if (tavozas <= e.start) tavozas = napHozzaad(e.start, 1);
        const uid = (e.uid || `${e.start}-${tavozas}`).slice(0, 300);
        if (!uid.endsWith(SAJAT_UID_VEG)) ki.push({ uid, erkezes: e.start, tavozas });
      }
      e = null;
      continue;
    }
    if (!e) continue;
    const kp = sor.indexOf(':');
    if (kp < 0) continue;
    const nev = sor.slice(0, kp).split(';')[0].toUpperCase();
    const ertek = sor.slice(kp + 1);
    if (nev === 'DTSTART') e.start = datumKi(ertek);
    else if (nev === 'DTEND') e.end = datumKi(ertek);
    else if (nev === 'UID') e.uid = ertek.trim();
    else if (nev === 'STATUS') e.status = ertek.trim().toUpperCase();
  }
  return ki;
}
