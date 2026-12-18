-- HappyNest foglaló, az ügyfél 2026-12-18-i válaszai: a lemondási feltételek a 14 napon belüli szabállyal (a befizetett
-- előleg nem jár vissza, a teljes szállásdíjat kiszámlázzuk), és az átutalás adatai (Raiffeisen Bank, Rákosa Péter,
-- 12072552-02028841-00100000). Csak azt a sort írja át, ami még a 0003-as alapérték, és amit az admin nem módosított
-- (modositva = 0); az új `bank` kulcsot beírja, ha még nincs. Kétszer futtatva is ugyanaz az eredmény.
-- Ugyanez a functions/_lib/sema.js FRISSITES_0004 listája (a tests/sema.test.mjs összeveti).
-- Futtatás: npx wrangler d1 migrations apply happynest-foglalo --local (élesben --remote, lásd README-FOGLALO.md).

UPDATE beallitasok SET ertek = '"Az érkezés előtt legalább 30 nappal a lemondás díjmentes, a befizetett előleg teljes összege visszajár. Az érkezés előtt 15-29 nappal történő lemondásnál a szállásdíj 50%-át kell kötbérként megfizetni. Az érkezés előtti 14 napon belül történő lemondásnál a befizetett előleg (foglaló) nem jár vissza, és a teljes szállásdíj 100%-át kiszámlázzuk. Meg nem jelenés esetén a teljes szállásdíj (100%) fizetendő."' WHERE kulcs = 'lemondasiFeltetelek' AND modositva = 0 AND ertek = '"Az érkezés előtt legalább 30 nappal a lemondás díjmentes, a befizetett előleg teljes összege visszajár. Az érkezés előtt 15-29 nappal történő lemondásnál a szállásdíj vagy a foglaló 50%-át kell kötbérként megfizetni. Meg nem jelenés esetén a teljes szállásdíj fizetendő."';

UPDATE beallitasok SET ertek = '"12072552-02028841-00100000"' WHERE kulcs = 'bankszamla' AND modositva = 0 AND ertek = '""';

UPDATE beallitasok SET ertek = '"Rákosa Péter"' WHERE kulcs = 'kedvezmenyezett' AND modositva = 0 AND ertek = '""';

INSERT OR IGNORE INTO beallitasok (kulcs, ertek, modositva) VALUES ('bank', '"Raiffeisen Bank"', 0);
