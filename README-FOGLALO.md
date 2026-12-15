# HappyNest foglaló: működés és élesítés

A weboldal mellé egy kis foglalási rendszer került:

- a vendég a foglaltsági naptárban látja a szabad napokat, és foglalási kérést küld;
- a kérés Csillag Google Naptárába kerül („Foglalási kérés · név · fő”);
- Csillag az adminban (`/admin/`) visszaigazolja vagy elutasítja.

A rendszer a Cloudflare-en fut (Pages Functions + D1 adatbázis). Külön szerver nem kell.

**Állapot: minden LOKÁLIS.** Nincs élesítve, nincs push, és nincs távoli D1. A lépéseket az alábbi 2. rész írja le, és csak David szavára futnak.

---

## 1. Amit Csillagnak kell tennie (egyszer, kb. 5 perc)

### 1.1 Melyik naptárba menjenek a foglalások

Két lehetőség van:

- **Saját, külön naptár (ezt javasoljuk).** A Google Naptárban (számítógépen, böngészőben): bal oldalt „Egyéb naptárak” mellett **+**, majd **Új naptár létrehozása**. A neve legyen például „HappyNest foglalások”, és kattints a **Naptár létrehozása** gombra. Így a foglalások nem keverednek a magánnaptárral, és telefonon külön ki-be kapcsolható.
- **A meglévő fő naptár.** Ez is működik.

### 1.2 A naptár megosztása a foglaló rendszerrel

1. A Google Naptárban (böngészőben) vidd az egeret a naptár neve fölé, és kattints a **⋮** jelre, majd a **Beállítások és megosztás** menüpontra.
2. Görgess le a **Megosztás adott személyekkel vagy csoportokkal** részhez, és kattints a **Személyek és csoportok hozzáadása** gombra.
3. Írd be a foglaló rendszer e-mail-címét. Ezt mi küldjük el. Így kezdődik: `happynest-naptar@…iam.gserviceaccount.com`. Élesítés után az admin **Beállítások** oldalán is látszik.
4. A jogosultság legyen **Események módosítása**, majd **Küldés**. A Google szólhat, hogy a cím nem Gmail-cím. Ez rendben van.

### 1.3 A naptár azonosítója

Ugyanezen a beállítás-oldalon, lent, a **Naptár integrálása** résznél van a **Naptárazonosító**:

- saját naptárnál valami ilyesmi: `…@group.calendar.google.com`;
- a fő naptárnál maga a Gmail-cím: `happynest.vendeghaz@gmail.com`.

Ezt a sort kell nekünk elküldeni. Jelszó nem kell, és nem is szabad elküldeni.

### 1.4 Amit még kérünk

- **A szallas.hu és a Booking naptár-exportjának címe (iCal), ha van.** A szallas.hu-n a partneroldalon a naptár-szinkronizálásnál található, a Bookingon az Extranet „Naptár szinkronizálása” részében. Ezeket a címeket óránként beolvassuk, és az ott foglalt napok a weboldalon is foglaltnak látszanak.
- **Melyik e-mail-címmel lép be Csillag (és Péter) az adminba.** Alapból a `happynest.vendeghaz@gmail.com`.
- **Legyen-e minimum éjszakaszám.** Alapból 1, de az adminban bármikor átállítható.

Az adminban (**Beállítások**) van egy „A ti naptáratok a szallas.hu-nak” cím is. Ezt a szallas.hu és a Booking naptár-importjába kell beírni, így ott is foglaltnak látszanak a nálatok felvett foglalások. Nevet és telefonszámot nem tartalmaz.

### 1.5 Mit lát Csillag a naptárban

| Mikor | Esemény | Szín |
|---|---|---|
| Új kérés a weboldalról | Foglalási kérés · név · fő (a leírásban telefon, e-mail, gyerek, kutya, érkezés várható ideje, közlekedés, autók száma, gyerekek életkora, alkalom, számlázás, üzenet, admin-link) | sárga |
| Visszaigazolás után | Foglalás · név (ugyanaz az esemény, átalakul) | zöld |
| Kézi foglalás az adminban | Foglalás · név | zöld |
| Lezárt nap | Lezárva · ok (egész napos) | szürke |
| Elutasítás, törlés | az esemény eltűnik | |

Az esemény az érkezés napján 14:00-kor kezdődik, és a távozás napján 10:00-kor ér véget (Budapest idő).

A naptárban közvetlenül szerkesztett eseményt a rendszer nem olvassa vissza. A foglalást mindig az adminban kell módosítani.

---

## 2. Élesítés (csak David szavára)

Minden parancs a projekt gyökeréből fut: `C:\Users\szonj\OneDrive\Desktop\David\HappyNest\weboldal-2`.

**CSAPDA:** a `wrangler pages deploy` a munkakönyvtár `functions/` mappáját tölti fel. Más mappából indítva a Functions nélkül megy ki, és akkor az oldal nem foglal.

### 2.1 D1 adatbázis

```
npx wrangler d1 create happynest-foglalo
```

A kiírt `database_id` kerül a `wrangler.toml`-ba (most csupa nulla). Utána:

```
npx wrangler d1 migrations apply happynest-foglalo --remote
```

A séma első kéréskor magától is létrejön (`CREATE IF NOT EXISTS`), a migráció ettől függetlenül fusson le.

### 2.1.1 Frissítés: bővített foglalási adatok (`0002_foglalasi_reszletek.sql`)

A foglalási kérés ezeket is bekéri: az érkezés várható ideje (14:00 és 23:30 között, fél óránként), a közlekedés (autó, tömegközlekedés, egyéb), autóval az autók száma (1-4, a zárt parkolóban 4 fér el), gyerekkel a gyerekek életkora, kutyával a kutyák leírása, az alkalom és a számlázási név és cím (ez a kettő nem kötelező, üresen a foglaló nevére szól a számla). A migráció a `keresek` és a `foglalasok` táblát 8-8 oszloppal bővíti, a meglévő sorok megmaradnak.

**Sorrend: ELŐBB a migráció, UTÁNA a kód kirakása.** A régi kód az új oszlopokkal is hibátlanul fut, ezért a migráció bármikor előre lefuttatható:

```
npx wrangler d1 migrations list happynest-foglalo --remote      (a 0002 a várakozók között)
npx wrangler d1 migrations apply happynest-foglalo --remote
npx wrangler d1 execute happynest-foglalo --remote --command "SELECT name FROM pragma_table_info('keresek')"   (a végén erkezes_ido ... szamlazas_cim)
```

Ha a kód előbb ment ki, az első kérés már hozzáadta az oszlopokat (a `sema()` a hiányzó oszlopokat pótolja), és a migráció `duplicate column name: erkezes_ido` hibával áll meg. Ilyenkor az adatbázis már jó, csak a migráció-naplóba kell beírni, hogy a 0002 lefutott:

```
npx wrangler d1 execute happynest-foglalo --remote --command "INSERT INTO d1_migrations (name) VALUES ('0002_foglalasi_reszletek.sql')"
npx wrangler d1 migrations list happynest-foglalo --remote      (nincs várakozó migráció)
```

**A weboldal űrlapja és a backend együtt menjen ki.** Az új backend a régi űrlap kérését (érkezési idő és közlekedés nélkül) 400-zal elutasítja, a régi backend pedig az új mezőket nem menti el.

### 2.2 Google service account (a naptárhoz)

1. A Google Cloud Console-ban hozz létre egy projektet (vagy használj meglévőt), és kapcsold be a **Google Calendar API**-t.
2. **IAM és adminisztráció → Szolgáltatásfiókok → Létrehozás.** Név: `happynest-naptar`. Szerepkör nem kell.
3. A fióknál: **Kulcsok → Kulcs hozzáadása → JSON.** A letöltött fájl a titok. Csak secretként tárolható, chatbe, e-mailbe és gitbe nem kerülhet.
4. A fiók e-mail-címét (`happynest-naptar@<projekt>.iam.gserviceaccount.com`) küldjük el Csillagnak (1.2 pont).

### 2.3 Cloudflare Access (az admin védelme)

Zero Trust → Access → Applications → **Self-hosted**:

- domain: a Pages-cím, két útvonal: `/admin` és `/api/admin` (a csillagos változattal együtt: `/admin/*`, `/api/admin/*`);
- policy: **Allow**, Emails: Csillag (és Péter) címe, belépés e-mailes egyszer használatos kóddal;
- a kiírt **Application Audience (AUD) Tag** és a csapat-domain (`https://<csapat>.cloudflareaccess.com`) kell a secretekhez.

A Functions minden `/api/admin/*` kérésnél maga is ellenőrzi az Access-tokent. Ha az Access nincs beállítva, az admin nem nyílik meg (500 vagy 401), a nyilvános oldal ettől függetlenül működik.

### 2.4 Secretek a Pages projekten

```
npx wrangler pages secret put GOOGLE_NAPTAR_ID --project-name happynest     (Csillag naptárazonosítója)
npx wrangler pages secret put ACCESS_TEAM_DOMAIN --project-name happynest   (https://<csapat>.cloudflareaccess.com)
npx wrangler pages secret put ACCESS_AUD --project-name happynest
npx wrangler pages secret put ADMIN_EMAILS --project-name happynest         (vesszővel, pl. happynest.vendeghaz@gmail.com)
npx wrangler pages secret put CRON_SECRET --project-name happynest          (legalább 32 véletlen karakter)
npx wrangler pages secret put PUBLIC_ORIGIN --project-name happynest        (pl. https://happynest-30p.pages.dev, saját domainnél az)
```

A szolgáltatásfiók kulcsa több soros JSON-fájl, ezért nem gépeljük be, hanem egy sorra tömörítve csővel adjuk át (a kulcsfájl útja a saját gépen, a repón kívül; a tartalma nem jelenik meg a képernyőn):

```
node -e "process.stdout.write(JSON.stringify(require(process.argv[1])))" "C:/<hely>/happynest-naptar-kulcs.json" | npx wrangler pages secret put GOOGLE_SA_KEY --project-name happynest
```

Feltöltés után a kulcsfájlt töröld a gépről (a Google Cloudban bármikor új kulcs kérhető, a régi ott visszavonható).

Nem kötelező:

- `ENGEDETT_ORIGINEK`: további origin a naptár-API-hoz, vesszővel;
- `GCAL_MAX_HIVAS`: a Google-hívások száma egy kérésben.

`DEV_EMAIL` élesben NEM kell. Csak `localhost`-on működik, élesben akkor sem kapcsol be, ha beállítják.

### 2.5 Telepítés

```
npx wrangler pages deploy . --project-name happynest --branch main
```

Ellenőrzés curl-lel:

- `/api/naptar?tol=…&ig=…` → 200;
- `/package.json` és `/tests/…` → 404;
- `/admin/` → Access belépőoldal.

Utána egy „David teszt” kérés a weboldalról. Meg kell jelennie Csillag naptárában, majd az adminban törölni kell.

### 2.6 Óránkénti ütemező (iCal-import és Google-újrapróbálás)

A Pages-ben nincs cron, ezért egy külön kis Worker hívja óránként a `/api/cron/orankent` végpontot:

```
cd workers/ical-cron
npx wrangler secret put CRON_SECRET        (ugyanaz az érték, mint a Pages-en)
npx wrangler deploy
cd ../..
```

A `workers/ical-cron/wrangler.toml` `FOGLALO_URL` értéke a Pages-cím. Saját domain után át kell írni, és újra kell telepíteni.

### 2.7 Levélküldés (nem kötelező, alapból KI)

Alapból a rendszer nem küld levelet: a levelek csak az adatbázis `outbox` táblájába kerülnek. A vendég az oldalon kap visszajelzést, Csillag a Google Naptárban látja a kérést.

Ha később levél is kell (a vendégnek visszaigazolás, Csillagnak értesítés), Brevo vagy Resend kapcsolható be. Ehhez kell egy ellenőrzött feladó-domain. A beállítás:

```
MAIL_PROVIDER = brevo  (vagy resend)
MAIL_API_KEY  = …      (secret)
MAIL_FROM     = HappyNest Vendégház <foglalas@sajatdomain.hu>
MAIL_REPLY_TO = happynest.vendeghaz@gmail.com
```

Bekapcsolás után az ütemező a még ki nem küldött leveleket is kiküldené. Előtte ezért az adminban (vagy a D1-ben) érdemes megnézni az outboxot.

---

## 3. Helyi fejlesztés és tesztek

```
npm test                                                     (node:test, D1-utánzat, valódi hívás nélkül)
npx wrangler d1 migrations apply happynest-foglalo --local
npx wrangler pages dev . --port 8788                         (http://127.0.0.1:8788/admin/)
```

A `.dev.vars` (gitignore-ban):

```
DEV_EMAIL=david.teszt@example.com
CRON_SECRET=<véletlen>
# GOOGLE_SA_KEY és GOOGLE_NAPTAR_ID csak akkor, ha valódi teszt-naptárba is írni akarsz.
# A GOOGLE_SA_KEY a kulcsfájl tartalma EGY sorban, aposztrófok között: GOOGLE_SA_KEY='{"type":"service_account",...}'
# (idézőjelek között a .dev.vars nem bontja ki a \" jeleket, és a kulcs hibásnak látszik).
```

## 4. Végpontok röviden

- `GET /api/naptar?tol&ig`: nyilvános foglaltság, legfeljebb 400 nap. Állapotok: `szabad`, `foglalt`, `erkezes`, `tavozas`, `csere`, `mult`. Csak a visszaigazolt foglalás, a lezárt nap és az importált foglalás számít, a függő kérés nem.
- `POST /api/foglalas-keres`: foglalási kérés. Óránként IP-nként legfeljebb 5 érvényes kérés fogadható el; a `weboldal` mező honeypot. Kötelező: `erkezesIdo` (`HH:MM`, 14:00 és 23:30 között, fél óránként), `kozlekedes` (`auto`, `tomegkozlekedes`, `egyeb`), autóval `autok` (1-4), gyerekkel `gyerekEletkor` (legfeljebb 100 karakter), kutyával `kutyaInfo` (legfeljebb 200 karakter). Nem kötelező: `alkalom` (100), `szamlazasNev`, `szamlazasCim` (200-200). Hibánál `400 { hiba, mezo }`.
- `GET /api/naptar.ics?kulcs=…`: iCal-export a szallas.hu-nak és a Bookingnak, személyes adat nélkül.
- `/api/admin/*`: admin, Access mögött.
- `POST /api/cron/orankent`: az ütemező hívja, `X-Cron-Kulcs` fejléccel.

A kettős foglalást az adatbázis zárja ki: az `ejszakak` táblában minden éjszaka elsődleges kulcs.
