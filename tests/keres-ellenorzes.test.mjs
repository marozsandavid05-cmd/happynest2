import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kerestEllenoriz, telefonNormalizal, reszletekEllenoriz } from '../functions/_lib/keres-ellenorzes.js';
import { emailVizsgal } from '../functions/_lib/email-cim.js';

const MA = '2026-12-14';
const alap = () => ({
  nev: 'David teszt', email: 'david.teszt@example.com', telefon: '+36 20 123 4567',
  erkezes: '2026-12-20', tavozas: '2026-12-23', felnott: 2, gyerek: 1, kutya: true,
  uzenet: 'Kutyával jövünk.', adatkezeles: true, weboldal: '',
  erkezesIdo: '16:30', kozlekedes: 'auto', autok: 2, gyerekEletkor: '4 éves',
  kutyaInfo: '1 közepes termetű kutya', alkalom: 'születésnap', szamlazasNev: '', szamlazasCim: '',
});
const hibat = (fn) => {
  try {
    fn();
  } catch (e) {
    return { status: e.status, hiba: e.message, mezo: e.extra?.mezo };
  }
  assert.fail('nem dobott hibát');
};
const ell = (valt, opts = {}) => kerestEllenoriz({ ...alap(), ...valt }, { ma: MA, minEj: 1, ...opts });

test('érvényes kérés: tisztított adatot ad vissza', () => {
  const a = ell({ nev: '  David teszt ', email: ' David.Teszt@Example.com. ' });
  assert.equal(a.nev, 'David teszt');
  assert.equal(a.email, 'david.teszt@example.com');
  assert.equal(a.telefon, '+36201234567');
  assert.equal(a.ejszakak, 3);
  assert.equal(a.kutya, 1);
  assert.equal(a.felnott, 2);
  assert.equal(a.gyerek, 1);
});

test('e-mail: a záró pontos cím javul, a hibás 400-at kap a mezővel', () => {
  assert.equal(ell({ email: 'david.teszt@example.com.' }).email, 'david.teszt@example.com');
  for (const rossz of ['david..teszt@example.com', 'david teszt@example.com', 'dávid@example.com', 'david@example', '']) {
    const h = hibat(() => ell({ email: rossz }));
    assert.equal(h.status, 400, rossz);
    assert.equal(h.mezo, 'email');
  }
  assert.equal(emailVizsgal('david.teszt＠example.com').email, 'david.teszt@example.com');
});

test('telefon: magyar és nemzetközi alak, a rossz 400', () => {
  assert.equal(telefonNormalizal('06 20 123 4567'), '+36201234567');
  assert.equal(telefonNormalizal('+36 (20) 123-4567'), '+36201234567');
  assert.equal(telefonNormalizal('36201234567'), '+36201234567');
  assert.equal(telefonNormalizal('+43 664 1234567'), '+436641234567');
  assert.equal(telefonNormalizal('20 123 4567'), '+36201234567');
  for (const rossz of ['', '123', 'hívj fel', '+36 20 123 4567 8888 9999', '06-20-ABC-4567']) {
    const h = hibat(() => ell({ telefon: rossz }));
    assert.equal(h.status, 400, rossz);
    assert.equal(h.mezo, 'telefon');
  }
});

test('név kötelező, legfeljebb 100 karakter', () => {
  assert.equal(hibat(() => ell({ nev: '  ' })).mezo, 'nev');
  assert.equal(hibat(() => ell({ nev: 'x'.repeat(101) })).mezo, 'nev');
});

test('időszak: érkezés a távozás előtt, nem múltbeli, valódi dátum', () => {
  assert.equal(hibat(() => ell({ erkezes: '2026-12-23', tavozas: '2026-12-23' })).mezo, 'tavozas');
  assert.equal(hibat(() => ell({ erkezes: '2026-12-24', tavozas: '2026-12-23' })).mezo, 'tavozas');
  assert.equal(hibat(() => ell({ erkezes: '2026-12-13', tavozas: '2026-12-15' })).mezo, 'erkezes');
  assert.equal(hibat(() => ell({ erkezes: '2027-02-29', tavozas: '2027-03-02' })).mezo, 'erkezes');
  assert.equal(hibat(() => ell({ tavozas: 'holnap' })).mezo, 'tavozas');
  // a mai érkezés megengedett (14:00 és 24:00 között)
  assert.equal(ell({ erkezes: MA, tavozas: '2026-12-15' }).ejszakak, 1);
});

test('időszak: legalább a beállított minimum éjszaka', () => {
  const h = hibat(() => ell({ erkezes: '2026-12-20', tavozas: '2026-12-21' }, { minEj: 2 }));
  assert.equal(h.status, 400);
  assert.equal(h.mezo, 'tavozas');
  assert.match(h.hiba, /legalább 2 éjszaka/i);
  assert.equal(ell({ erkezes: '2026-12-20', tavozas: '2026-12-22' }, { minEj: 2 }).ejszakak, 2);
});

test('létszám: legalább 1 felnőtt, összesen legfeljebb 8 fő, egész számok', () => {
  assert.equal(hibat(() => ell({ felnott: 0, gyerek: 2 })).mezo, 'felnott');
  assert.equal(hibat(() => ell({ felnott: 6, gyerek: 3 })).mezo, 'gyerek');
  assert.equal(hibat(() => ell({ felnott: 9, gyerek: 0 })).mezo, 'felnott');
  assert.equal(hibat(() => ell({ felnott: 2.5 })).mezo, 'felnott');
  assert.equal(hibat(() => ell({ gyerek: -1 })).mezo, 'gyerek');
  assert.equal(ell({ felnott: 8, gyerek: 0 }).felnott, 8);
  assert.equal(ell({ felnott: '3', gyerek: '' }).gyerek, 0);
});

test('adatkezelési hozzájárulás kötelező', () => {
  assert.equal(hibat(() => ell({ adatkezeles: false })).mezo, 'adatkezeles');
  assert.equal(hibat(() => ell({ adatkezeles: 'true' })).mezo, 'adatkezeles');
});

test('üzenet legfeljebb 2000 karakter, a kutya logikai érték', () => {
  assert.equal(hibat(() => ell({ uzenet: 'x'.repeat(2001) })).mezo, 'uzenet');
  assert.equal(ell({ kutya: false }).kutya, 0);
  assert.equal(ell({ kutya: undefined }).kutya, 0);
});

test('bővített adatok: az érvényes kérés tisztítva visszaadja őket', () => {
  const a = ell({ alkalom: '  születés\nnap  ', szamlazasNev: ' David teszt Kft. ', szamlazasCim: '7668 Gyód,\n Fő utca 1.' });
  assert.equal(a.erkezesIdo, '16:30');
  assert.equal(a.kozlekedes, 'auto');
  assert.equal(a.autok, 2);
  assert.equal(a.gyerekEletkor, '4 éves');
  assert.equal(a.kutyaInfo, '1 közepes termetű kutya');
  assert.equal(a.alkalom, 'születés nap');
  assert.equal(a.szamlazasNev, 'David teszt Kft.');
  assert.equal(a.szamlazasCim, '7668 Gyód, Fő utca 1.');
  assert.equal(ell({ autok: '4' }).autok, 4);
});

test('érkezés ideje: kötelező, fél órás, 14:00 és 23:30 között', () => {
  for (const jo of ['14:00', '14:30', '19:00', '23:30']) assert.equal(ell({ erkezesIdo: jo }).erkezesIdo, jo);
  for (const rossz of ['', undefined, '13:30', '24:00', '23:45', '16:15', '9:00', '1600', 'este', '16:30:00']) {
    const h = hibat(() => ell({ erkezesIdo: rossz }));
    assert.equal(h.status, 400, String(rossz));
    assert.equal(h.mezo, 'erkezesIdo');
    assert.match(h.hiba, /14:00 és 23:30/);
  }
});

test('közlekedés: kötelező, csak a három érték; autóval 1-4 autó, egyébként 0', () => {
  for (const rossz of ['', undefined, 'busz', 'AUTO']) {
    const h = hibat(() => ell({ kozlekedes: rossz }));
    assert.equal(h.status, 400, String(rossz));
    assert.equal(h.mezo, 'kozlekedes');
  }
  for (const rossz of [0, 5, '', undefined, 1.5, -1, 'kettő']) {
    const h = hibat(() => ell({ kozlekedes: 'auto', autok: rossz }));
    assert.equal(h.status, 400, String(rossz));
    assert.equal(h.mezo, 'autok');
  }
  assert.match(hibat(() => ell({ autok: 5 })).hiba, /4 autó/);
  assert.equal(ell({ kozlekedes: 'tomegkozlekedes', autok: 3 }).autok, 0);
  assert.equal(ell({ kozlekedes: 'egyeb', autok: undefined }).autok, 0);
});

test('gyerekek életkora: kötelező, ha van gyerek; legfeljebb 100 karakter', () => {
  const h = hibat(() => ell({ gyerek: 2, gyerekEletkor: '  ' }));
  assert.equal(h.status, 400);
  assert.equal(h.mezo, 'gyerekEletkor');
  assert.equal(hibat(() => ell({ gyerekEletkor: 'x'.repeat(101) })).mezo, 'gyerekEletkor');
  assert.equal(ell({ gyerekEletkor: 'x'.repeat(100) }).gyerekEletkor.length, 100);
  assert.equal(ell({ gyerek: 0, gyerekEletkor: '' }).gyerekEletkor, '');
  assert.equal(ell({ gyerek: 0, gyerekEletkor: '5 éves' }).gyerekEletkor, '', 'gyerek nélkül nem tároljuk');
});

test('kutya adatai: kötelező, ha kutyával jönnek; legfeljebb 200 karakter', () => {
  const h = hibat(() => ell({ kutya: true, kutyaInfo: '' }));
  assert.equal(h.status, 400);
  assert.equal(h.mezo, 'kutyaInfo');
  assert.equal(hibat(() => ell({ kutyaInfo: 'x'.repeat(201) })).mezo, 'kutyaInfo');
  assert.equal(ell({ kutya: false, kutyaInfo: '' }).kutyaInfo, '');
  assert.equal(ell({ kutya: false, kutyaInfo: 'nagy kutya' }).kutyaInfo, '', 'kutya nélkül nem tároljuk');
});

test('alkalom és számlázás: nem kötelező, hosszkorlát 100 és 200 karakter', () => {
  const a = ell({ alkalom: undefined, szamlazasNev: undefined, szamlazasCim: undefined });
  assert.deepEqual([a.alkalom, a.szamlazasNev, a.szamlazasCim], ['', '', '']);
  assert.equal(hibat(() => ell({ alkalom: 'x'.repeat(101) })).mezo, 'alkalom');
  assert.equal(hibat(() => ell({ szamlazasNev: 'x'.repeat(201) })).mezo, 'szamlazasNev');
  assert.equal(hibat(() => ell({ szamlazasCim: 'x'.repeat(201) })).mezo, 'szamlazasCim');
  assert.equal(ell({ szamlazasCim: 'x'.repeat(200) }).szamlazasCim.length, 200);
});

test('admin kézi rögzítés: a bővített adatok nem kötelezők, de ha megvannak, ugyanúgy ellenőrizzük', () => {
  const ures = reszletekEllenoriz({}, { kotelezo: false });
  assert.deepEqual(ures, { erkezesIdo: null, kozlekedes: null, autok: null, gyerekEletkor: '', kutyaInfo: '', alkalom: '', szamlazasNev: '', szamlazasCim: '' });
  const a = reszletekEllenoriz({ erkezesIdo: '20:00', kozlekedes: 'auto', autok: '1', gyerek: 1, gyerekEletkor: '3 éves' }, { kotelezo: false });
  assert.equal(a.erkezesIdo, '20:00');
  assert.equal(a.autok, 1);
  assert.equal(a.gyerekEletkor, '3 éves');
  assert.equal(reszletekEllenoriz({ kozlekedes: 'auto' }, { kotelezo: false }).autok, null);
  for (const [t, mezo] of [[{ erkezesIdo: '12:00' }, 'erkezesIdo'], [{ kozlekedes: 'repulo' }, 'kozlekedes'], [{ kozlekedes: 'auto', autok: 9 }, 'autok'], [{ alkalom: 'x'.repeat(101) }, 'alkalom']]) {
    const h = hibat(() => reszletekEllenoriz(t, { kotelezo: false }));
    assert.equal(h.status, 400);
    assert.equal(h.mezo, mezo);
  }
});
