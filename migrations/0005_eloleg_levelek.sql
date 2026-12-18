-- HappyNest, az ügyfél második válasza (2026-12-18 18:16): előleg van, a lemondási feltételek új szövege, és a vendég
-- két új levelének egyszeri küldése. eloleg_emlekezteto_at: az előleg-emlékeztető sorba került (az óránkénti ütemező
-- küldi a határidő napján 9:00 után). vegleges_level_at: a „Foglalásod végleges” levél sorba került (az admin első
-- előleg-jelölésekor). A lemondási szöveget csak akkor írja át, ha még a 0004-es alapérték, és az admin nem módosította
-- (modositva = 0). A már jelölt előlegű foglalás vegleges_level_at-et kap, így egy későbbi újrajelölés nem küld levelet.
-- Ugyanez a functions/_lib/sema.js BOVITES_0005 és FRISSITES_0005 listája (a tests/sema.test.mjs összeveti).
-- Futtatás: npx wrangler d1 migrations apply happynest-foglalo --local (élesben --remote, lásd README-FOGLALO.md).

ALTER TABLE foglalasok ADD COLUMN eloleg_emlekezteto_at INTEGER;

ALTER TABLE foglalasok ADD COLUMN vegleges_level_at INTEGER;

UPDATE beallitasok SET ertek = '"Az érkezés előtt legalább 30 nappal a lemondás díjmentes, a befizetett előleg teljes összege visszajár. Az érkezés előtt 15-29 nappal történő lemondásnál a befizetett előleg nem jár vissza. Az érkezés előtti 14 napon belül történő lemondásnál a befizetett előleg nem jár vissza, és a teljes szállásdíjat kiszámlázzuk. Meg nem jelenés esetén a teljes szállásdíj fizetendő."' WHERE kulcs = 'lemondasiFeltetelek' AND modositva = 0 AND ertek = '"Az érkezés előtt legalább 30 nappal a lemondás díjmentes, a befizetett előleg teljes összege visszajár. Az érkezés előtt 15-29 nappal történő lemondásnál a szállásdíj 50%-át kell kötbérként megfizetni. Az érkezés előtti 14 napon belül történő lemondásnál a befizetett előleg (foglaló) nem jár vissza, és a teljes szállásdíj 100%-át kiszámlázzuk. Meg nem jelenés esetén a teljes szállásdíj (100%) fizetendő."';

UPDATE foglalasok SET vegleges_level_at = eloleg_megerkezett WHERE eloleg_megerkezett IS NOT NULL AND vegleges_level_at IS NULL;
