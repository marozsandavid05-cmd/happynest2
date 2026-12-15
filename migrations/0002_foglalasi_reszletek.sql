-- HappyNest foglaló, a foglalás bővített adatai: érkezés várható ideje, közlekedés, autók száma, gyerekek életkora,
-- kutya leírása, alkalom, számlázási név és cím. Ugyanez a functions/_lib/sema.js BOVITES listája (a tests/sema.test.mjs összeveti).
-- A keresek és a foglalasok tábla ugyanazokat az oszlopokat kapja (visszaigazoláskor a kérés adatai a foglalásba másolódnak).
-- A régi sorok megmaradnak: az időpont, a közlekedés és az autószám NULL, a szöveges mezők üresek.
-- Futtatás: npx wrangler d1 migrations apply happynest-foglalo --local (élesben --remote, a kód kirakása ELŐTT, lásd README-FOGLALO.md).

ALTER TABLE keresek ADD COLUMN erkezes_ido TEXT;

ALTER TABLE keresek ADD COLUMN kozlekedes TEXT CHECK (kozlekedes IN ('auto', 'tomegkozlekedes', 'egyeb'));

ALTER TABLE keresek ADD COLUMN autok INTEGER CHECK (autok BETWEEN 0 AND 4);

ALTER TABLE keresek ADD COLUMN gyerek_eletkor TEXT NOT NULL DEFAULT '';

ALTER TABLE keresek ADD COLUMN kutya_info TEXT NOT NULL DEFAULT '';

ALTER TABLE keresek ADD COLUMN alkalom TEXT NOT NULL DEFAULT '';

ALTER TABLE keresek ADD COLUMN szamlazas_nev TEXT NOT NULL DEFAULT '';

ALTER TABLE keresek ADD COLUMN szamlazas_cim TEXT NOT NULL DEFAULT '';

ALTER TABLE foglalasok ADD COLUMN erkezes_ido TEXT;

ALTER TABLE foglalasok ADD COLUMN kozlekedes TEXT CHECK (kozlekedes IN ('auto', 'tomegkozlekedes', 'egyeb'));

ALTER TABLE foglalasok ADD COLUMN autok INTEGER CHECK (autok BETWEEN 0 AND 4);

ALTER TABLE foglalasok ADD COLUMN gyerek_eletkor TEXT NOT NULL DEFAULT '';

ALTER TABLE foglalasok ADD COLUMN kutya_info TEXT NOT NULL DEFAULT '';

ALTER TABLE foglalasok ADD COLUMN alkalom TEXT NOT NULL DEFAULT '';

ALTER TABLE foglalasok ADD COLUMN szamlazas_nev TEXT NOT NULL DEFAULT '';

ALTER TABLE foglalasok ADD COLUMN szamlazas_cim TEXT NOT NULL DEFAULT '';
