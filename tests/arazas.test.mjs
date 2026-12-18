// Az árszámítás (functions/_lib/arazas.js): hétköznapi és hétvégi éjszakák, fős sávok, gyerek-szabály,
// előleg és előleg-határidő, a beállítások ellenőrzése. 2027-03-01 hétfő, 03-05 péntek, 03-06 szombat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALAP_ARAZAS, arSzamol, ejszakaTipus, elolegHatarido, arazasEllenoriz, arazasOsszhang, ftSzoveg, bankszamlaNormalizal,
} from '../functions/_lib/arazas.js';

const b = (valt = {}) => ({ ...ALAP_ARAZAS, ...valt });
const HET_FO_UZENET = 'Legfeljebb 7 fő foglalhat online. Nagyobb létszámnál hívj minket: +36 20 372 6984.';

test('alapértékek: az ügyfél árlistája, legfeljebb 7 fő, 50% előleg, gyerek 8 000 Ft/éj, nem számít főnek', () => {
  assert.deepEqual(ALAP_ARAZAS.arHetkoznap.slice(0, 7), [45000, 45000, 60000, 70000, 78000, 85000, 90000]);
  assert.deepEqual(ALAP_ARAZAS.arHetvege.slice(0, 7), [50000, 50000, 65000, 75000, 84000, 90000, 95000]);
  assert.equal(ALAP_ARAZAS.maxVendeg, 7);
  assert.equal(ALAP_ARAZAS.elolegSzazalek, 50);
  assert.equal(ALAP_ARAZAS.gyerekDij, 8000);
  assert.equal(ALAP_ARAZAS.gyerekEgyseg, 'ej');
  assert.equal(ALAP_ARAZAS.gyerekFonek, false);
  assert.equal(ALAP_ARAZAS.gyerekIngyenesKor, 4);
  assert.equal(ALAP_ARAZAS.gyerekFelarKor, 11);
});

test('alapértékek az ügyfél 2026-12-18-i válaszai szerint: átutalás a Raiffeisen Bankba, lemondás 30 / 15-29 / 14 napon belül / no-show', () => {
  assert.equal(ALAP_ARAZAS.bank, 'Raiffeisen Bank');
  assert.equal(ALAP_ARAZAS.kedvezmenyezett, 'Rákosa Péter');
  assert.equal(ALAP_ARAZAS.bankszamla, '12072552-02028841-00100000');
  assert.equal(bankszamlaNormalizal(ALAP_ARAZAS.bankszamla), ALAP_ARAZAS.bankszamla, 'az alapérték átmegy az admin ellenőrzésén');
  const l = ALAP_ARAZAS.lemondasiFeltetelek;
  // az ügyfél második válasza (2026-12-18 18:16): előleg van, foglaló nincs, a 15-29 napos sávban az előleg nem jár vissza
  assert.equal(l, 'Az érkezés előtt legalább 30 nappal a lemondás díjmentes, a befizetett előleg teljes összege visszajár. Az érkezés előtt 15-29 nappal történő lemondásnál a befizetett előleg nem jár vissza. Az érkezés előtti 14 napon belül történő lemondásnál a befizetett előleg nem jár vissza, és a teljes szállásdíjat kiszámlázzuk. Meg nem jelenés esetén a teljes szállásdíj fizetendő.');
  assert.ok(!/foglaló/i.test(l), 'a „foglaló” szó sehol');
  assert.deepEqual(arazasEllenoriz({ lemondasiFeltetelek: l, bankszamla: ALAP_ARAZAS.bankszamla, bank: ALAP_ARAZAS.bank }),
    { lemondasiFeltetelek: l, bankszamla: ALAP_ARAZAS.bankszamla, bank: ALAP_ARAZAS.bank });
});

test('éjszaka típusa: péntek és szombat éjszakája hétvége, vasárnaptól csütörtökig hétköznap', () => {
  assert.deepEqual(['2027-03-04', '2027-03-05', '2027-03-06', '2027-03-07', '2027-03-08'].map(ejszakaTipus),
    ['hetkoznap', 'hetvege', 'hetvege', 'hetkoznap', 'hetkoznap']);
});

test('vegyes hét, 2 felnőtt: csütörtök, péntek, szombat, vasárnap éjszakája', () => {
  const r = arSzamol({ erkezes: '2027-03-04', tavozas: '2027-03-08', felnott: 2, gyerekek: [] }, b());
  assert.deepEqual(r.ejszakak, [
    { datum: '2027-03-04', tipus: 'hetkoznap', ar: 45000 },
    { datum: '2027-03-05', tipus: 'hetvege', ar: 50000 },
    { datum: '2027-03-06', tipus: 'hetvege', ar: 50000 },
    { datum: '2027-03-07', tipus: 'hetkoznap', ar: 45000 },
  ]);
  assert.equal(r.fo, 2);
  assert.equal(r.gyerekFelar, 0);
  assert.equal(r.osszesen, 190000);
  assert.equal(r.eloleg, 95000);
  assert.equal(r.maradek, 95000);
});

test('fős határok: 1, 2, 3, 6 és 7 fő hétköznap és hétvégén', () => {
  const egy = (felnott, erkezes) => arSzamol({ erkezes, tavozas: erkezes === '2027-03-04' ? '2027-03-05' : '2027-03-06', felnott, gyerekek: [] }, b()).osszesen;
  assert.equal(egy(1, '2027-03-04'), 45000);
  assert.equal(egy(2, '2027-03-04'), 45000);
  assert.equal(egy(3, '2027-03-04'), 60000);
  assert.equal(egy(6, '2027-03-04'), 85000);
  assert.equal(egy(7, '2027-03-04'), 90000);
  assert.equal(egy(1, '2027-03-05'), 50000);
  assert.equal(egy(3, '2027-03-05'), 65000);
  assert.equal(egy(7, '2027-03-05'), 95000);
});

test('8 fő tiltva: 8 felnőtt és 7 felnőtt + 1 gyerek is 400, a mező nevével', () => {
  assert.throws(() => arSzamol({ erkezes: '2027-03-04', tavozas: '2027-03-05', felnott: 8, gyerekek: [] }, b()),
    (e) => e.status === 400 && e.extra.mezo === 'felnott' && e.message === HET_FO_UZENET);
  assert.throws(() => arSzamol({ erkezes: '2027-03-04', tavozas: '2027-03-05', felnott: 7, gyerekek: [2] }, b()),
    (e) => e.status === 400 && e.extra.mezo === 'gyerekek' && e.message === HET_FO_UZENET);
  assert.throws(() => arSzamol({ erkezes: '2027-03-04', tavozas: '2027-03-05', felnott: 0, gyerekek: [] }, b()),
    (e) => e.extra.mezo === 'felnott');
});

test('a 8. fő beállítással engedhető, ha van rá ár', () => {
  const nyolc = b({ maxVendeg: 8, arHetkoznap: [...ALAP_ARAZAS.arHetkoznap.slice(0, 7), 96000], arHetvege: [...ALAP_ARAZAS.arHetvege.slice(0, 7), 99000] });
  assert.equal(arSzamol({ erkezes: '2027-03-04', tavozas: '2027-03-05', felnott: 8, gyerekek: [] }, nyolc).osszesen, 96000);
});

test('gyerek-szabály, alapérték: 0-4 év ingyenes, 5-11 év 8 000 Ft éjszakánként, nem számít főnek; 12 évtől felnőttként', () => {
  const r = arSzamol({ erkezes: '2027-03-04', tavozas: '2027-03-08', felnott: 2, gyerekek: [3, 7] }, b());
  assert.equal(r.fo, 2);
  assert.equal(r.gyerekFelar, 32000, '1 fizetős gyerek × 4 éj × 8 000');
  assert.equal(r.osszesen, 222000);
  assert.equal(r.eloleg, 111000);
  assert.equal(r.maradek, 111000);

  const nagy = arSzamol({ erkezes: '2027-03-04', tavozas: '2027-03-05', felnott: 2, gyerekek: [12] }, b());
  assert.equal(nagy.fo, 3);
  assert.equal(nagy.gyerekFelar, 0);
  assert.equal(nagy.osszesen, 60000);

  const hatar = arSzamol({ erkezes: '2027-03-04', tavozas: '2027-03-05', felnott: 2, gyerekek: [4, 5, 11] }, b());
  assert.equal(hatar.gyerekFelar, 16000, 'a 4 éves ingyenes, az 5 és a 11 éves fizet');
});

test('gyerek-szabály, tartózkodásonként és főnek számítva (adminból állítható)', () => {
  const t = arSzamol({ erkezes: '2027-03-04', tavozas: '2027-03-08', felnott: 2, gyerekek: [3, 7] }, b({ gyerekEgyseg: 'tartozkodas' }));
  assert.equal(t.gyerekFelar, 8000);
  assert.equal(t.osszesen, 198000);

  const f = arSzamol({ erkezes: '2027-03-04', tavozas: '2027-03-05', felnott: 2, gyerekek: [3, 7] }, b({ gyerekFonek: true }));
  assert.equal(f.fo, 3, 'a felárköteles gyerek főnek számít, a 0-4 éves nem');
  assert.equal(f.osszesen, 60000 + 8000);
});

test('hibás gyerek-életkor 400 a gyerekek mezőre', () => {
  for (const gyerekek of [[-1], [18], [2.5], ['x'], 'kettő', [null]]) {
    assert.throws(() => arSzamol({ erkezes: '2027-03-04', tavozas: '2027-03-05', felnott: 2, gyerekek }, b()),
      (e) => e.status === 400 && e.extra.mezo === 'gyerekek', JSON.stringify(gyerekek));
  }
});

test('előleg-százalék és kerekítés: egész forint, a maradék a különbség', () => {
  const r = arSzamol({ erkezes: '2027-03-04', tavozas: '2027-03-08', felnott: 2, gyerekek: [] }, b({ elolegSzazalek: 30 }));
  assert.equal(r.eloleg, 57000);
  assert.equal(r.maradek, 133000);
  const k = arSzamol({ erkezes: '2027-03-04', tavozas: '2027-03-05', felnott: 2, gyerekek: [] }, b({ arHetkoznap: [45001, 45001, 1, 1, 1, 1, 1, null] }));
  assert.equal(k.eloleg + k.maradek, 45001);
  assert.ok(Number.isInteger(k.eloleg));
});

test('előleg-határidő: 1 munkanap, a hétvége kimarad, de legkésőbb az érkezés napja', () => {
  assert.equal(elolegHatarido('2026-12-17', '2027-03-04'), '2026-12-18', 'csütörtök → péntek');
  assert.equal(elolegHatarido('2026-12-18', '2027-03-04'), '2026-12-21', 'péntek → hétfő');
  assert.equal(elolegHatarido('2026-12-19', '2027-03-04'), '2026-12-21', 'szombat → hétfő');
  assert.equal(elolegHatarido('2026-12-20', '2027-03-04'), '2026-12-21', 'vasárnap → hétfő');
  assert.equal(elolegHatarido('2026-12-18', '2026-12-19'), '2026-12-19', 'a holnapi érkezés előtt');
});

test('ft-szöveg: ezres tagolás nem törő szóközzel', () => {
  assert.equal(ftSzoveg(190000), '190\u00a0000\u00a0Ft');
  assert.equal(ftSzoveg(8000), '8\u00a0000\u00a0Ft');
  assert.equal(ftSzoveg(0), '0\u00a0Ft');
});

test('beállítás-ellenőrzés: árak, gyerek-szabály, előleg, max fő, bankszámla', () => {
  const ok = arazasEllenoriz({
    arHetkoznap: ['45000', 45000, 60000, 70000, 78000, 85000, 90000, ''], arHetvege: [50000, 50000, 65000, 75000, 84000, 90000, 95000, null],
    gyerekEgyseg: 'tartozkodas', gyerekFonek: true, gyerekDij: '9000', elolegSzazalek: 40, maxVendeg: 6,
    bankszamla: '11773016 1234 5678-00000000', kedvezmenyezett: ' Rákosa Péter ', lemondasiFeltetelek: ' 30 nap ',
    bank: '  Raiffeisen   Bank ',
  });
  assert.equal(ok.bank, 'Raiffeisen Bank');
  assert.deepEqual(ok.arHetkoznap, [45000, 45000, 60000, 70000, 78000, 85000, 90000, null]);
  assert.equal(ok.gyerekDij, 9000);
  assert.equal(ok.gyerekFonek, true);
  assert.equal(ok.bankszamla, '11773016-12345678-00000000');
  assert.equal(ok.kedvezmenyezett, 'Rákosa Péter');
  assert.equal(ok.lemondasiFeltetelek, '30 nap');
  assert.equal(arazasEllenoriz({ bankszamla: '' }).bankszamla, '');
  assert.equal(arazasEllenoriz({ bankszamla: 'HU42 1177 3016 1111 1018 0000 0000' }).bankszamla, 'HU42117730161111101800000000');

  const rossz = [
    [{ arHetkoznap: [45000, -1] }, 'arHetkoznap'], [{ arHetvege: 'sok' }, 'arHetvege'], [{ arHetkoznap: new Array(9).fill(1) }, 'arHetkoznap'],
    [{ gyerekEgyseg: 'het' }, 'gyerekEgyseg'], [{ gyerekDij: -5 }, 'gyerekDij'], [{ elolegSzazalek: 0 }, 'elolegSzazalek'],
    [{ elolegSzazalek: 101 }, 'elolegSzazalek'], [{ maxVendeg: 9 }, 'maxVendeg'], [{ maxVendeg: 0 }, 'maxVendeg'],
    [{ bankszamla: '1234' }, 'bankszamla'], [{ lemondasiFeltetelek: '' }, 'lemondasiFeltetelek'],
    [{ gyerekIngyenesKor: 12 }, 'gyerekIngyenesKor'], [{ kedvezmenyezett: 'x'.repeat(101) }, 'kedvezmenyezett'],
    [{ bank: 'x'.repeat(101) }, 'bank'],
  ];
  for (const [d, mezo] of rossz) {
    assert.throws(() => arazasEllenoriz(d), (e) => e.status === 400 && e.extra.mezo === mezo, JSON.stringify(d));
  }
});

test('összhang: a max fő minden létszámához kell hétköznapi és hétvégi ár', () => {
  assert.doesNotThrow(() => arazasOsszhang(b()));
  assert.throws(() => arazasOsszhang(b({ maxVendeg: 8 })), (e) => e.status === 400 && e.extra.mezo === 'maxVendeg');
  assert.throws(() => arazasOsszhang(b({ arHetvege: [50000, 50000, null, 75000, 84000, 90000, 95000, null] })), (e) => e.extra.mezo === 'arHetvege');
  assert.throws(() => arazasOsszhang(b({ gyerekIngyenesKor: 6, gyerekFelarKor: 5 })), (e) => e.extra.mezo === 'gyerekFelarKor');
});
