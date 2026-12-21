-- HappyNest, kiemelt időszakok (2026-12-21): ünnepek és szünetek (karácsony, szilveszter, húsvét, iskolai szünet) saját,
-- létszám szerinti árral, amit az admin az Árak menüben vesz fel. A tol és az ig az időszak első és utolsó éjszakája
-- (mindkettő benne van). Az ar JSON-tömb 1-8 főre (index = létszám - 1, null: nincs ár), mint az arHetkoznap. A min_ej
-- a legkevesebb éjszaka, ha az időszakot érinti a foglalás (NULL: nincs ilyen szabály). Az átfedést az admin tiltja.
-- A hetvegeEgyutt kapcsoló (alapértéke BE): a péntek és a szombat éjszaka csak együtt foglalható; a meglévő értéket nem írja felül.
-- Ugyanez a functions/_lib/sema.js SEMA_0006 listája (a tests/kiemelt.test.mjs összeveti).
-- Futtatás: npx wrangler d1 migrations apply happynest-foglalo --local (élesben --remote, lásd README-FOGLALO.md).

CREATE TABLE IF NOT EXISTS kiemelt_idoszakok (id TEXT PRIMARY KEY, nev TEXT NOT NULL, tol TEXT NOT NULL, ig TEXT NOT NULL, ar TEXT NOT NULL, min_ej INTEGER CHECK (min_ej IS NULL OR min_ej BETWEEN 1 AND 30), letrehozva INTEGER NOT NULL, modositva INTEGER NOT NULL, torolve_at INTEGER, CHECK (tol <= ig));

CREATE INDEX IF NOT EXISTS kiemelt_idoszakok_idoszak ON kiemelt_idoszakok (torolve_at, ig, tol);

INSERT OR IGNORE INTO beallitasok (kulcs, ertek, modositva) VALUES ('hetvegeEgyutt', 'true', 0);
