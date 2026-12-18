-- HappyNest foglaló, azonnali és végleges foglalás árlistával: a foglalás ára, előlege, előleg-határideje és -állapota,
-- az árszámítás részletei (JSON), az ÁSZF elfogadásának ideje, a lemondás ideje és oka, valamint az ártábla és a
-- foglalási szabályok alapértékei a beallitasok táblában (a meglévő beállítást nem írja felül).
-- Ugyanez a functions/_lib/sema.js BOVITES_0003 és ARAZAS_ALAP_SOROK listája (a tests/sema.test.mjs összeveti).
-- A régi foglalások megmaradnak, az áruk és az előlegük NULL.
-- Futtatás: npx wrangler d1 migrations apply happynest-foglalo --local (élesben --remote, a kód kirakása ELŐTT, lásd README-FOGLALO.md).

ALTER TABLE foglalasok ADD COLUMN osszesen INTEGER;

ALTER TABLE foglalasok ADD COLUMN eloleg INTEGER;

ALTER TABLE foglalasok ADD COLUMN eloleg_hatarido TEXT;

ALTER TABLE foglalasok ADD COLUMN eloleg_megerkezett INTEGER;

ALTER TABLE foglalasok ADD COLUMN ar_reszletek TEXT NOT NULL DEFAULT '';

ALTER TABLE foglalasok ADD COLUMN aszf_elfogadva INTEGER;

ALTER TABLE foglalasok ADD COLUMN lemondva_at INTEGER;

ALTER TABLE foglalasok ADD COLUMN lemondas_oka TEXT NOT NULL DEFAULT '';

INSERT OR IGNORE INTO beallitasok (kulcs, ertek, modositva) VALUES ('arHetkoznap', '[45000,45000,60000,70000,78000,85000,90000,null]', 0);

INSERT OR IGNORE INTO beallitasok (kulcs, ertek, modositva) VALUES ('arHetvege', '[50000,50000,65000,75000,84000,90000,95000,null]', 0);

INSERT OR IGNORE INTO beallitasok (kulcs, ertek, modositva) VALUES ('maxVendeg', '7', 0);

INSERT OR IGNORE INTO beallitasok (kulcs, ertek, modositva) VALUES ('gyerekIngyenesKor', '4', 0);

INSERT OR IGNORE INTO beallitasok (kulcs, ertek, modositva) VALUES ('gyerekFelarKor', '11', 0);

INSERT OR IGNORE INTO beallitasok (kulcs, ertek, modositva) VALUES ('gyerekDij', '8000', 0);

INSERT OR IGNORE INTO beallitasok (kulcs, ertek, modositva) VALUES ('gyerekEgyseg', '"ej"', 0);

INSERT OR IGNORE INTO beallitasok (kulcs, ertek, modositva) VALUES ('gyerekFonek', 'false', 0);

INSERT OR IGNORE INTO beallitasok (kulcs, ertek, modositva) VALUES ('elolegSzazalek', '50', 0);

INSERT OR IGNORE INTO beallitasok (kulcs, ertek, modositva) VALUES ('lemondasiFeltetelek', '"Az érkezés előtt legalább 30 nappal a lemondás díjmentes, a befizetett előleg teljes összege visszajár. Az érkezés előtt 15-29 nappal történő lemondásnál a szállásdíj vagy a foglaló 50%-át kell kötbérként megfizetni. Meg nem jelenés esetén a teljes szállásdíj fizetendő."', 0);

INSERT OR IGNORE INTO beallitasok (kulcs, ertek, modositva) VALUES ('bankszamla', '""', 0);

INSERT OR IGNORE INTO beallitasok (kulcs, ertek, modositva) VALUES ('kedvezmenyezett', '""', 0);
