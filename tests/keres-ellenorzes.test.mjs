import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kerestEllenoriz, telefonNormalizal } from '../functions/_lib/keres-ellenorzes.js';
import { emailVizsgal } from '../functions/_lib/email-cim.js';

const MA = '2026-12-14';
const alap = () => ({
  nev: 'David teszt', email: 'david.teszt@example.com', telefon: '+36 20 123 4567',
  erkezes: '2026-12-20', tavozas: '2026-12-23', felnott: 2, gyerek: 1, kutya: true,
  uzenet: 'Kutyával jövünk.', adatkezeles: true, weboldal: '',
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
