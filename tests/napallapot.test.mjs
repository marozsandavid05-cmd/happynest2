import { test } from 'node:test';
import assert from 'node:assert/strict';
import { napAllapotok, ejszakaTerkep } from '../functions/_lib/napallapot.js';
import { napHozzaad, napKulonbseg, ervenyesDatum, budapestiMa } from '../functions/_lib/datum.js';

const allapot = (lista, datum) => lista.find((n) => n.datum === datum)?.allapot;

test('dátum: napok hozzáadása hónap- és évhatáron, szökőnappal', () => {
  assert.equal(napHozzaad('2026-12-31', 1), '2027-01-01');
  assert.equal(napHozzaad('2027-01-01', -1), '2026-12-31');
  assert.equal(napHozzaad('2028-02-28', 1), '2028-02-29');
  assert.equal(napHozzaad('2027-02-28', 1), '2027-03-01');
  assert.equal(napHozzaad('2027-03-28', 3), '2027-03-31');
  assert.equal(napKulonbseg('2026-12-30', '2027-01-02'), 3);
});

test('dátum: csak valódi ÉÉÉÉ-HH-NN alak érvényes', () => {
  assert.equal(ervenyesDatum('2026-12-20'), true);
  assert.equal(ervenyesDatum('2027-02-29'), false);
  assert.equal(ervenyesDatum('2026-13-01'), false);
  assert.equal(ervenyesDatum('2026-1-5'), false);
  assert.equal(ervenyesDatum(''), false);
  assert.equal(ervenyesDatum(null), false);
});

test('dátum: a mai nap budapesti idő szerint (éjfél után már a következő nap)', () => {
  // 2026-12-31 23:30 UTC = 2027-01-01 00:30 Budapesten
  assert.equal(budapestiMa(Date.UTC(2026, 11, 31, 23, 30)), '2027-01-01');
  // nyári idő: 2027-07-01 21:59 UTC = 23:59 Budapesten
  assert.equal(budapestiMa(Date.UTC(2027, 6, 1, 21, 59)), '2027-07-01');
});

test('éjszaka-térkép: a foglalás [érkezés, távozás) éjszakái, a lezárás a tól-ig napok éjszakái', () => {
  const t = ejszakaTerkep({
    foglalasok: [{ id: 'A', erkezes: '2026-12-20', tavozas: '2026-12-23' }],
    lezarasok: [{ id: 7, tol: '2026-12-25', ig: '2026-12-26' }],
  });
  assert.deepEqual([...t.keys()].sort(), ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-25', '2026-12-26']);
  assert.equal(t.get('2026-12-20'), 'f:A');
  assert.equal(t.get('2026-12-25'), 'l:7');
});

test('napállapot: egy többéjszakás foglalás érkezés, foglalt, távozás napjai', () => {
  const napok = napAllapotok({
    tol: '2026-12-18', ig: '2026-12-24', ma: '2026-12-01',
    foglalasok: [{ id: 'A', erkezes: '2026-12-20', tavozas: '2026-12-23' }],
  });
  assert.deepEqual(napok.map((n) => n.allapot), ['szabad', 'szabad', 'erkezes', 'foglalt', 'foglalt', 'tavozas', 'szabad']);
  assert.equal(napok[0].datum, '2026-12-18');
  assert.equal(napok.length, 7);
});

test('napállapot: egy éjszakás foglalás = érkezés, másnap távozás', () => {
  const napok = napAllapotok({
    tol: '2026-12-19', ig: '2026-12-22', ma: '2026-12-01',
    foglalasok: [{ id: 'A', erkezes: '2026-12-20', tavozas: '2026-12-21' }],
  });
  assert.deepEqual(napok.map((n) => n.allapot), ['szabad', 'erkezes', 'tavozas', 'szabad']);
});

test('napállapot: csere, ha az egyik vendég elmegy és a másik aznap érkezik', () => {
  const napok = napAllapotok({
    tol: '2026-12-20', ig: '2026-12-25', ma: '2026-12-01',
    foglalasok: [
      { id: 'A', erkezes: '2026-12-20', tavozas: '2026-12-23' },
      { id: 'B', erkezes: '2026-12-23', tavozas: '2026-12-25' },
    ],
  });
  assert.equal(allapot(napok, '2026-12-23'), 'csere');
  assert.equal(allapot(napok, '2026-12-22'), 'foglalt');
  assert.equal(allapot(napok, '2026-12-24'), 'foglalt');
  assert.equal(allapot(napok, '2026-12-25'), 'tavozas');
});

test('napállapot: hónaphatáron és évhatáron átnyúló foglalás', () => {
  const napok = napAllapotok({
    tol: '2026-12-30', ig: '2027-01-03', ma: '2026-12-01',
    foglalasok: [{ id: 'A', erkezes: '2026-12-31', tavozas: '2027-01-02' }],
  });
  assert.deepEqual(napok.map((n) => [n.datum, n.allapot]), [
    ['2026-12-30', 'szabad'], ['2026-12-31', 'erkezes'], ['2027-01-01', 'foglalt'], ['2027-01-02', 'tavozas'], ['2027-01-03', 'szabad'],
  ]);
  const honap = napAllapotok({
    tol: '2027-01-30', ig: '2027-02-02', ma: '2026-12-01',
    foglalasok: [{ id: 'B', erkezes: '2027-01-31', tavozas: '2027-02-01' }],
  });
  assert.deepEqual(honap.map((n) => n.allapot), ['szabad', 'erkezes', 'tavozas', 'szabad']);
});

test('napállapot: a lekérdezett időszak előtt kezdődő foglalás az első napot foglaltnak mutatja', () => {
  const napok = napAllapotok({
    tol: '2026-12-21', ig: '2026-12-21', ma: '2026-12-01',
    foglalasok: [{ id: 'A', erkezes: '2026-12-18', tavozas: '2026-12-25' }],
  });
  assert.deepEqual(napok.map((n) => n.allapot), ['foglalt']);
});

test('napállapot: lezárt nap és importált foglalás is foglaltnak számít', () => {
  const napok = napAllapotok({
    tol: '2026-12-09', ig: '2026-12-13', ma: '2026-12-01',
    lezarasok: [{ id: 1, tol: '2026-12-10', ig: '2026-12-10' }],
    importok: [{ uid: 'x@szallas', erkezes: '2026-12-12', tavozas: '2026-12-13' }],
  });
  assert.deepEqual(napok.map((n) => n.allapot), ['szabad', 'erkezes', 'tavozas', 'erkezes', 'tavozas']);
});

test('napállapot: két egymás melletti forrás (lezárás után foglalás) határán csere', () => {
  const napok = napAllapotok({
    tol: '2026-12-11', ig: '2026-12-11', ma: '2026-12-01',
    lezarasok: [{ id: 1, tol: '2026-12-10', ig: '2026-12-10' }],
    foglalasok: [{ id: 'A', erkezes: '2026-12-11', tavozas: '2026-12-12' }],
  });
  assert.deepEqual(napok.map((n) => n.allapot), ['csere']);
});

test('napállapot: a mai nap előtti napok múltak, a mai nap már nem', () => {
  const napok = napAllapotok({
    tol: '2026-12-12', ig: '2026-12-15', ma: '2026-12-14',
    foglalasok: [{ id: 'A', erkezes: '2026-12-12', tavozas: '2026-12-15' }],
  });
  assert.deepEqual(napok.map((n) => n.allapot), ['mult', 'mult', 'foglalt', 'tavozas']);
});
