# HappyNest foglaló: működés és élesítés

A weboldal mellé egy kis foglalási rendszer került:

- a vendég a foglaltsági naptárban látja a szabad napokat és az árat, és **azonnal foglal**: a napok rögtön foglaltak (`FOGLALAS_MOD=azonnali`, ez az alap), a foglalás az előleg beérkezésével válik véglegessé;
- a foglalás Csillag Google Naptárába kerül („Foglalás · név”, a leírásban az ár, az előleg és az előleg állapota), a vendég „Foglalásodat rögzítettük” levelet kap az árrészletezéssel, az előleggel, a fizetés módjával és a lemondási feltételekkel;
- Csillag az adminban (`/admin/`) jelöli, ha az előleg megérkezett: az első jelöléskor a vendég egyszer megkapja a „Foglalásod végleges” levelet (visszavonás és újrajelölés után sem másodszor);
- ha az előleg a határidő napján 9:00-ig nincs jelölve, az óránkénti ütemező egyszer emlékeztetőt küld a vendégnek (a fizetési adatokkal; ha már fizetett, tekintse tárgytalannak). A határidő napján leadott foglalás nem kap emlékeztetőt;
- ha az előleg nem érkezik meg, Csillag az adminban lemondja a foglalást (a napok felszabadulnak, a vendég levelet kap). Automatikus törlés nincs.

A régi működés (foglalási kérés, amit Csillag igazol vissza) a `FOGLALAS_MOD=keres` beállítással visszakapcsolható, lásd 2.8.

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
| Új foglalás a weboldalról (azonnali mód) | Foglalás · név (a leírásban telefon, e-mail, gyerek, kutya, érkezés várható ideje, közlekedés, autók száma, gyerekek életkora, alkalom, számlázás, ár, előleg és határideje, előleg állapota, admin-link) | zöld |
| Előleg megérkezett (admin) | ugyanaz az esemény, a leírásban „Előleg állapota: megérkezett” | zöld |
| Új kérés a weboldalról (csak kérés-módban) | Foglalási kérés · név · fő | sárga |
| Visszaigazolás után (kérés-mód) | Foglalás · név (ugyanaz az esemény, átalakul) | zöld |
| Kézi foglalás az adminban | Foglalás · név | zöld |
| Lezárt nap | Lezárva · ok (egész napos) | szürke |
| Lemondás, elutasítás, törlés | az esemény eltűnik | |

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

A foglalási kérés ezeket is bekéri: az érkezés várható ideje (14:00 és 23:30 között, fél óránként), a közlekedés (autó, tömegközlekedés, egyéb), autóval az autók száma (1-4, a zárt parkolóban 4 fér el), gyerekkel a gyerekek életkora, kutyával a kutyák leírása, az alkalom és a számlázási név és cím (ez a kettő nem kötelező, üresen a foglalást leadó nevére szól a számla). A migráció a `keresek` és a `foglalasok` táblát 8-8 oszloppal bővíti, a meglévő sorok megmaradnak.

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

### 2.1.2 Frissítés: azonnali foglalás árlistával (`0003_azonnali_foglalas.sql`)

A migráció a `foglalasok` táblát 8 oszloppal bővíti (`osszesen`, `eloleg`, `eloleg_hatarido`, `eloleg_megerkezett`, `ar_reszletek`, `aszf_elfogadva`, `lemondva_at`, `lemondas_oka`), és a `beallitasok` táblába beírja az ártábla alapértékeit (`INSERT OR IGNORE`, a meglévő értéket nem írja felül). A régi foglalások megmaradnak, az áruk és az előlegük üres.

Az alapértékek (az ügyfél árlistája, 2026-12-17):

| Létszám | Hétköznap (vasárnap-csütörtök éjszakája) | Hétvége (péntek és szombat éjszakája) |
|---|---|---|
| 1-2 fő | 45 000 Ft | 50 000 Ft |
| 3 fő | 60 000 Ft | 65 000 Ft |
| 4 fő | 70 000 Ft | 75 000 Ft |
| 5 fő | 78 000 Ft | 84 000 Ft |
| 6 fő | 85 000 Ft | 90 000 Ft |
| 7 fő | 90 000 Ft | 95 000 Ft |

- Legnagyobb létszám: 7 fő (az engedély szerint; a 8. főre nincs ár). Nagyobb társaságnál a foglalás 400-at ad: „Legfeljebb 7 fő foglalhat online. Nagyobb létszámnál hívj minket: +36 20 372 6984.”
- Gyerek: 0-4 év ingyenes, 5-11 év 8 000 Ft éjszakánként, a fős árba nem számít bele (2 felnőtt és egy 7 éves = a 2 fős ár + 8 000 Ft éjszakánként); 12 évtől felnőttként számít. Az egység (éjszakánként vagy tartózkodásonként) és az, hogy a gyerek beleszámít-e a fős árba, az adminban állítható.
- Előleg 50%, határidő a foglalást követő első munkanap (szombat, vasárnap kimarad), de legkésőbb az érkezés napja. Automatikus felszabadítás nincs.
- Lemondási feltételek (az ügyfél második válasza, 2026-12-18 18:16, a `0005` állítja be; előleg van, foglaló nincs): legalább 30 nappal az érkezés előtt díjmentes, a befizetett előleg visszajár; 15-29 nappal az előleg nem jár vissza; 14 napon belül az előleg nem jár vissza, és a teljes szállásdíjat kiszámlázzuk; meg nem jelenésnél a teljes szállásdíj fizetendő. Szerkeszthető szöveg az adminban.
- Átutalás (a `0004` állítja be): Raiffeisen Bank, kedvezményezett Rákosa Péter, számlaszám 12072552-02028841-00100000. Az adminban szerkeszthető; ha a számlaszám üres, a vendég levele azt írja, hogy az átutalás adatairól külön tájékoztatunk.
- A vendég levelében a fizetési módok: átutalás (a fenti adatokkal, a közleményben a foglalás azonosítójával), SZÉP-kártya (OTP, K&H, MBH: a vendég a kártyát kiadó bank honlapján megkeresi a HappyNest Vendégházat, és ott fizeti az előleget), készpénz a helyszínen a maradékra.

Mind az admin **Árak** oldalán szerkeszthető, és azonnal érvényes. A weboldal a `GET /api/arlista` végpontból olvassa az árlistát.

**Sorrend: ELŐBB a migráció, UTÁNA a kód kirakása** (a régi kód az új oszlopokkal és sorokkal is hibátlanul fut):

```
npx wrangler d1 migrations list happynest-foglalo --remote      (a 0003 a várakozók között)
npx wrangler d1 migrations apply happynest-foglalo --remote
npx wrangler d1 execute happynest-foglalo --remote --command "SELECT kulcs, ertek FROM beallitasok"   (az ártábla sorai)
```

Ha a kód előbb ment ki, az első kérés már hozzáadta az oszlopokat és az alapárakat (a `sema()` pótolja), és a migráció `duplicate column name: osszesen` hibával áll meg. Ilyenkor:

```
npx wrangler d1 execute happynest-foglalo --remote --command "INSERT INTO d1_migrations (name) VALUES ('0003_azonnali_foglalas.sql')"
```

**A weboldal foglalási oldala (`foglaltsag.html`, `js/naptar.js`, `js/foglalas-ar.js`, `aszf.html`) és a backend együtt menjen ki.** Az új backend azonnali módban `aszf: true` nélkül 400-at ad, és a `/aszf` oldalra a vendég levele hivatkozik.

### 2.1.3 Frissítés: az ügyfél alapértékei (`0004_ugyfel_alapertekek.sql`)

A migráció a lemondási feltételeket (a 14 napon belüli szabállyal) és az átutalás adatait (bank, kedvezményezett, számlaszám) írja be. Csak azt a sort írja át, ami még a `0003` alapértéke, és amit az admin nem módosított (`modositva = 0`); amit Csillag már átírt az adminban, az marad. Kétszer futtatva is ugyanaz az eredmény, és ha a kód ment ki előbb, a `sema()` ugyanezt elvégzi, a migráció pedig utána hiba nélkül fut.

```
npx wrangler d1 migrations list happynest-foglalo --remote      (a 0004 a várakozók között)
npx wrangler d1 migrations apply happynest-foglalo --remote
npx wrangler d1 execute happynest-foglalo --remote --command "SELECT kulcs, ertek, modositva FROM beallitasok WHERE kulcs IN ('bank', 'bankszamla', 'kedvezmenyezett', 'lemondasiFeltetelek')"
```

Az ÁSZF (`aszf.html`) lemondási táblázata a weboldal része; a 14 napon belüli sornak abban is szerepelnie kell, a levél és az ÁSZF ne mondjon mást.

### 2.1.4 Frissítés: előleg-levelek és az új lemondási szöveg (`0005_eloleg_levelek.sql`)

A migráció a `foglalasok` táblát két oszloppal bővíti: `eloleg_emlekezteto_at` (az előleg-emlékeztető sorba került) és `vegleges_level_at` (a „Foglalásod végleges” levél sorba került). Mindkettő a dupla küldés ellen van: az időbélyeg és a levél egy tranzakcióban íródik, és csak az a futás küld, amelyik az üres mezőt kitöltötte. A lemondási feltételeket csak akkor írja át az új szövegre, ha még a `0004` alapértéke, és az admin nem módosította (`modositva = 0`). A már megérkezettnek jelölt előlegű foglalás `vegleges_level_at`-et kap, így egy későbbi újrajelöléskor sem megy ki levél.

```
npx wrangler d1 migrations list happynest-foglalo --remote      (a 0005 a várakozók között)
npx wrangler d1 migrations apply happynest-foglalo --remote
npx wrangler d1 execute happynest-foglalo --remote --command "SELECT ertek, modositva FROM beallitasok WHERE kulcs = 'lemondasiFeltetelek'"
```

Ha a kód előbb ment ki, az első kérés már hozzáadta az oszlopokat és elvégezte a frissítést (a `sema()` pótolja), és a migráció `duplicate column name: eloleg_emlekezteto_at` hibával áll meg. Ilyenkor:

```
npx wrangler d1 execute happynest-foglalo --remote --command "INSERT INTO d1_migrations (name) VALUES ('0005_eloleg_levelek.sql')"
```

Az ÁSZF és a foglalási oldal lemondási szövege ugyanez legyen (a weboldal része).

### 2.1.5 Frissítés: kiemelt időszakok és a hétvégi szabály (`0006_kiemelt_idoszakok.sql`)

Új tábla: `kiemelt_idoszakok` (`id`, `nev`, `tol`, `ig`, `ar`, `min_ej`, `letrehozva`, `modositva`, `torolve_at`). Egy sor egy ünnep vagy szünet (karácsony, szilveszter, húsvét, március 15., augusztus 20., november 1., Valentin-nap, őszi és tavaszi szünet), amelyet az admin az **Árak** menü „Kiemelt időszakok” blokkjában vesz fel, módosít és töröl.

- A `tol` és az `ig` az időszak első és utolsó **éjszakája**, mindkettő benne van. A karácsony például `2027-12-23` és `2027-12-26`: a 23., 24., 25. és 26. éjszaka kiemelt, a 27-i távozás napja nem számít.
- Az `ar` JSON-tömb 1-8 főre, ugyanolyan formában, mint az `arHetkoznap`. A legnagyobb létszámig minden főre kötelező, a rendszer nem tölt ki árat magától. Ha egy éjszaka kiemelt időszakba esik, arra az éjszakára az időszak ára érvényes a hétköznapi és a hétvégi ár helyett. A gyerekár és az előleg számítása változatlan.
- A `min_ej` nem kötelező. Ha a foglalás legalább egy éjszakája az időszakba esik, a foglalás legalább ennyi éjszakás legyen. Hibaüzenet: „Ebben az időszakban (Karácsony) legalább 3 éjszakára lehet foglalni.”
- Két időszak nem fedheti egymást (az admin 409-et kap az ütköző időszak nevével). Az egymás utáni, érintkező időszak rendben van.
- A törlés puha (`torolve_at`). A már lezárult időszak az adminban az „Elmúlt időszakok” alatt, halványan látszik, a weboldalon nem.
- A gyors kitöltő gombok csak a nevet és a következő esedékes dátumot írják be (húsvétnál számolva: nagypéntek, nagyszombat és húsvétvasárnap éjszakája). Az őszi és a tavaszi szünetnél a dátum üres, azt ők adják meg.

A migráció a `beallitasok` táblába a `hetvegeEgyutt` kapcsolót is beírja, alapértéke `true`, a meglévő értéket nem írja felül. Bekapcsolva a péntek és a szombat éjszaka csak együtt foglalható: a csak péntek vagy csak szombat éjszakát tartalmazó foglalást a szerver elutasítja („Hétvégén a péntek és a szombat éjszaka csak együtt foglalható.”). A hosszabb foglalás rendben van (csütörtöktől vasárnapig, péntektől hétfőig), csak a hétvégi pár nem bontható szét. Kiemelt időszakban is érvényes, a `min_ej` mellett. Az admin saját „Új foglalás” funkciójára nem vonatkozik (telefonos kivétel). A kapcsoló az Árak menüben van: „A péntek és a szombat csak együtt foglalható”.

```
npx wrangler d1 migrations list happynest-foglalo --remote      (a 0006 a várakozók között)
npx wrangler d1 migrations apply happynest-foglalo --remote
npx wrangler d1 execute happynest-foglalo --remote --command "SELECT ertek FROM beallitasok WHERE kulcs = 'hetvegeEgyutt'"
```

Ha a kód előbb ment ki, az első kérés már létrehozta a táblát és a kapcsolót (a `sema()` pótolja). A migráció `IF NOT EXISTS` és `INSERT OR IGNORE` utasításokból áll, ezért ilyenkor is hiba nélkül lefut.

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

### 2.6 Óránkénti ütemező (iCal-import, Google-újrapróbálás, előleg-emlékeztető)

A Pages-ben nincs cron, ezért egy külön kis Worker hívja óránként a `/api/cron/orankent` végpontot. Ez állítja sorba az előleg-emlékeztetőket is (a határidő napján 9:00 után, Europe/Budapest), ezért az ütemező nélkül emlékeztető sem megy ki:

```
cd workers/ical-cron
npx wrangler secret put CRON_SECRET        (ugyanaz az érték, mint a Pages-en)
npx wrangler deploy
cd ../..
```

A `workers/ical-cron/wrangler.toml` `FOGLALO_URL` értéke a Pages-cím. Saját domain után át kell írni, és újra kell telepíteni.

### 2.7 Levélküldés

Levélküldő nélkül a levelek csak az adatbázis `outbox` táblájába kerülnek. Azonnali módban a vendég levelei (a „rögzítettük” levél az árral, előleggel, fizetéssel és lemondási feltételekkel, a „végleges” levél és az előleg-emlékeztető) fontosak, ezért a levélküldőnek bekapcsolva kell lennie. A beállítás:

```
MAIL_PROVIDER = brevo  (vagy resend)
MAIL_API_KEY  = …      (secret)
MAIL_FROM     = HappyNest Vendégház <foglalas@sajatdomain.hu>
MAIL_REPLY_TO = happynest.vendeghaz@gmail.com
```

Bekapcsolás után az ütemező a még ki nem küldött leveleket is kiküldené. Előtte ezért az adminban (vagy a D1-ben) érdemes megnézni az outboxot.

### 2.8 Mód-kapcsoló: azonnali foglalás vagy foglalási kérés

`FOGLALAS_MOD` (Pages-változó vagy secret):

- `azonnali` vagy üres (alap): a napok azonnal foglaltak, az árat a szerver számolja (a kliens által küldött árat soha nem fogadja el), a vendég „Foglalásodat rögzítettük” levelet kap, Csillag „Új foglalás” levelet. A foglalás az előleg beérkezésével végleges: Csillag az adminban jelöli, ekkor megy a vendégnek a „Foglalásod végleges” levél.
- `keres`: a régi működés. A `POST /api/foglalas` és a `POST /api/foglalas-keres` foglalási kérést ment, a napok szabadok maradnak, amíg Csillag vissza nem igazolja.

```
npx wrangler pages secret put FOGLALAS_MOD --project-name happynest      (keres, ha vissza kell állni)
```

A váltás után a weboldal `GET /api/naptar` válaszában a `foglalasMod` mező mutatja az aktuális módot.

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
- `GET /api/arlista`: a nyilvános árlista (5 perces gyorsítótár): `{ hetkoznap: { "1": 45000, …, "7": 90000 }, hetvege: {…}, gyerek: { ingyenesIg, felarIg, felar, egyseg: 'ej'|'tartozkodas', fonekSzamit }, elolegSzazalek, maxVendeg, kutyaFelar, hetvegeEgyutt, kiemelt: [{ nev, tol, ig, ar: { "1": …, "7": … }, minEj }] }`. A `kiemelt` a még nem lezárult időszakokat adja a `tol` szerint. A weboldal az árlista alatt listázza őket, és a „Jó tudni” blokkban csak akkor mutatja a hétvégi sort, ha a `hetvegeEgyutt` igaz.
- `POST /api/ar` `{ erkezes, tavozas, felnott, gyerekek: [életkor, …] }`: a várható ár. Válasz: `{ ejszakak: [{ datum, tipus: 'hetkoznap'|'hetvege'|'kiemelt', ar, idoszak? }], gyerekFelar, osszesen, eloleg, maradek, elolegSzazalek, elolegHatarido, ervenyes, hiba?, mezo? }`. A kiemelt éjszakánál az `idoszak` az időszak neve. Ha az időszak nem foglalható (múlt, minimum éjszaka, a kiemelt időszak legkevesebb éjszakája, a hétvégi pár, foglalt nap), az ár látszik, de `ervenyes: false`.
- `POST /api/foglalas`: foglalás (a `FOGLALAS_MOD` szerint azonnali vagy kérés). Mezők: `nev`, `email`, `telefon`, `erkezes`, `tavozas`, `felnott`, `gyerekek` (életkorok tömbje, 0-17), `kutya`, `uzenet`, `adatkezeles: true`, azonnali módban `aszf: true`, továbbá `erkezesIdo` (`HH:MM`, 14:00 és 23:30 között, fél óránként), `kozlekedes` (`auto`, `tomegkozlekedes`, `egyeb`), autóval `autok` (1-4), kutyával `kutyaInfo` (legfeljebb 200 karakter), nem kötelező `alkalom` (100), `szamlazasNev`, `szamlazasCim` (200-200); a `weboldal` mező honeypot. Válasz: `201 { azonosito, osszesen, eloleg, elolegHatarido (ÉÉÉÉ-HH-NN), uzenet }`. Hiba: `400 { hiba, mezo }`, foglalt időszakra `409 { hiba, mezo: 'erkezes' }`, idegen originről 403, óránként IP-nként 5 sikeres foglalás felett 429. A régi `gyerek` darabszám és `gyerekEletkor` szöveg is elfogadott, ha a szövegben pontosan annyi életkor van.
- `POST /api/foglalas-keres`: a régi végpont, ugyanaz, mint a `POST /api/foglalas`.
- `GET /api/naptar.ics?kulcs=…`: iCal-export a szallas.hu-nak és a Bookingnak, személyes adat nélkül.
- `/api/admin/*`: admin, Access mögött. Az azonnali foglaláshoz: `POST foglalas/:id/eloleg { megerkezett: true|false }`, `POST foglalas/:id/lemond { indok? }` (a napok felszabadulnak, a vendég levelet kap), `PUT beallitasok` az ártáblával és a `hetvegeEgyutt` kapcsolóval. Kiemelt időszakok: `POST kiemelt { nev, tol, ig, ar: [1-7 főre], minEj? }` (201, `{ id }`), `PUT kiemelt/:id` (ugyanazok a mezők), `DELETE kiemelt/:id`; átfedésnél 409. Az áttekintés (`GET attekintes`) `kiemelt` mezője az összes nem törölt időszakot adja.
- `POST /api/cron/orankent`: az ütemező hívja, `X-Cron-Kulcs` fejléccel.

A kettős foglalást az adatbázis zárja ki: az `ejszakak` táblában minden éjszaka elsődleges kulcs.
