/* HappyNest admin: foglalások (előleg, lemondás), naptár, kérések, árak, beállítások. Könyvtár nélkül; a felhasználói adat csak
   textContent-ként kerül az oldalra (nincs innerHTML). */
(function () {
  'use strict';

  var API = '/api/admin/';
  var allapot = null; // az utolsó áttekintés
  var honapEltolas = 0;

  // ------------------------------------------------------------ segédek

  function h(tag, attrs) {
    var el = document.createElement(tag);
    var gyerekek = Array.prototype.slice.call(arguments, 2);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'class') el.className = v;
        else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
        else if (k === 'value') el.value = v;
        else if (k === 'checked') el.checked = !!v;
        else el.setAttribute(k, v === true ? '' : v);
      });
    }
    gyerekek.forEach(function hozzaad(g) {
      if (g === null || g === undefined || g === false) return;
      if (Array.isArray(g)) g.forEach(hozzaad);
      else el.appendChild(typeof g === 'string' || typeof g === 'number' ? document.createTextNode(String(g)) : g);
    });
    return el;
  }

  var HONAPOK = ['január', 'február', 'március', 'április', 'május', 'június', 'július', 'augusztus', 'szeptember', 'október', 'november', 'december'];
  var NAP_ROVID = ['V', 'H', 'K', 'Sze', 'Cs', 'P', 'Szo'];
  var HO_ROVID = ['jan.', 'febr.', 'márc.', 'ápr.', 'máj.', 'jún.', 'júl.', 'aug.', 'szept.', 'okt.', 'nov.', 'dec.'];

  function datumObj(s) { var p = s.split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); }
  function datumSzoveg(d) { return d.toISOString().slice(0, 10); }
  function napPlusz(s, n) { var d = datumObj(s); d.setUTCDate(d.getUTCDate() + n); return datumSzoveg(d); }
  function ejszakak(a, b) { return Math.round((datumObj(b) - datumObj(a)) / 864e5); }
  function rovidDatum(s) { var d = datumObj(s); return HO_ROVID[d.getUTCMonth()] + ' ' + d.getUTCDate() + '. (' + NAP_ROVID[d.getUTCDay()] + ')'; }
  function idoszak(a, b) {
    var ev = a.slice(0, 4) !== (allapot ? allapot.ma.slice(0, 4) : '') ? a.slice(0, 4) + '. ' : '';
    return 'érkezés ' + ev + rovidDatum(a) + ', távozás ' + rovidDatum(b) + ', ' + ejszakak(a, b) + ' éjszaka';
  }
  function letszam(r) {
    if (r.felnott == null) return '';
    return r.felnott + ' felnőtt' + (r.gyerek ? ', ' + r.gyerek + ' gyerek' : '') + (r.kutya ? ', kutyával' : '');
  }
  var KOZLEKEDES = { auto: 'autóval', tomegkozlekedes: 'tömegközlekedéssel', egyeb: 'egyéb módon' };
  var ERKEZES_IDOK = (function () {
    var t = [];
    for (var o = 14; o <= 23; o++) t.push(o + ':00', o + ':30');
    return t;
  }());

  /** A foglalás bővített adatai [címke, érték] párokként; ami nincs megadva, az kimarad. */
  function reszletSorok(r) {
    var sorok = [];
    if (r.erkezes_ido) sorok.push(['Érkezés várható ideje', r.erkezes_ido + ' körül']);
    if (r.kozlekedes) sorok.push(['Közlekedés', KOZLEKEDES[r.kozlekedes] || r.kozlekedes]);
    if (r.kozlekedes === 'auto' && r.autok) sorok.push(['Autók száma', String(r.autok)]);
    if (r.gyerek_eletkor) sorok.push(['Gyerekek életkora', r.gyerek_eletkor]);
    if (r.kutya_info) sorok.push(['Kutya', r.kutya_info]);
    if (r.alkalom) sorok.push(['Alkalom', r.alkalom]);
    var szamla = [r.szamlazas_nev, r.szamlazas_cim].filter(Boolean).join(', ');
    if (szamla) sorok.push(['Számlázás', szamla]);
    else if (r.kozlekedes) sorok.push(['Számlázás', 'a foglalást leadó nevére']);
    return sorok;
  }

  /** 190 000 Ft (nem törő szóközzel). */
  function ft(n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + '\u00a0Ft'; }
  function rovidNap(s) { return s ? rovidDatum(s) : ''; }

  function idopont(ms) {
    return new Date(ms).toLocaleString('hu-HU', { timeZone: 'Europe/Budapest', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  var uzenetIdozito;
  function uzen(szoveg, hiba) {
    var el = document.getElementById('uzenet');
    el.textContent = szoveg;
    el.className = 'uzenetsav' + (hiba ? ' hiba' : '');
    el.hidden = false;
    clearTimeout(uzenetIdozito);
    uzenetIdozito = setTimeout(function () { el.hidden = true; }, hiba ? 9000 : 4500);
  }

  function hivas(metodus, ut, adat) {
    var opts = { method: metodus, headers: { Accept: 'application/json' }, credentials: 'same-origin' };
    if (adat !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(adat);
    }
    return fetch(API + ut, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) {
          var e = new Error(j.hiba || ('A művelet nem sikerült (HTTP ' + r.status + ').'));
          e.mezo = j.mezo;
          e.status = r.status;
          throw e;
        }
        return j;
      });
    }, function () {
      throw new Error('Nincs kapcsolat a szerverrel. Ellenőrizd az internetet, és próbáld újra.');
    });
  }

  /** Gomb művelete: letiltja a gombot, amíg fut; hiba esetén üzenet, siker esetén frissítés. */
  function muvelet(gomb, fn, siker) {
    return function (ev) {
      if (ev) ev.preventDefault();
      if (gomb.disabled) return;
      var szoveg = gomb.textContent;
      gomb.disabled = true;
      gomb.textContent = 'Egy pillanat…';
      Promise.resolve().then(fn).then(function (j) {
        if (siker) uzen(siker);
        return betolt().then(function () { return j; });
      }).catch(function (e) {
        uzen(e.message, true);
        gomb.disabled = false;
        gomb.textContent = szoveg;
      });
    };
  }

  function urlapHiba(urlap, e) {
    urlap.querySelectorAll('.mezo-hiba').forEach(function (x) { x.remove(); });
    urlap.querySelectorAll('[aria-invalid]').forEach(function (x) { x.removeAttribute('aria-invalid'); });
    var mezo = e.mezo && urlap.querySelector('input[name="' + e.mezo + '"],textarea[name="' + e.mezo + '"],select[name="' + e.mezo + '"]');
    if (mezo) {
      mezo.setAttribute('aria-invalid', 'true');
      mezo.closest('label').appendChild(h('span', { class: 'mezo-hiba' }, e.message));
      mezo.focus();
    } else {
      uzen(e.message, true);
    }
  }

  function urlapAdat(urlap) {
    var d = {};
    Array.prototype.forEach.call(urlap.elements, function (el) {
      if (!el.name) return;
      if (el.type === 'checkbox') d[el.name] = el.checked;
      else d[el.name] = el.value;
    });
    return d;
  }

  function urlapKuld(urlap, fn, siker) {
    urlap.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var gomb = urlap.querySelector('button[type=submit]');
      var szoveg = gomb.textContent;
      gomb.disabled = true;
      gomb.textContent = 'Mentés…';
      fn(urlapAdat(urlap)).then(function () {
        uzen(siker);
        return betolt();
      }).catch(function (e) {
        gomb.disabled = false;
        gomb.textContent = szoveg;
        urlapHiba(urlap, e);
      });
    });
    return urlap;
  }

  function valaszto(cimke, nev, ertek, opciok, sugo) {
    return h('label', null, cimke, sugo ? h('small', null, sugo) : null,
      h('select', { name: nev }, opciok.map(function (o) {
        return h('option', { value: o[0], selected: String(ertek == null ? '' : ertek) === o[0] || null }, o[1]);
      })));
  }

  function mezo(cimke, attrs, sugo) {
    var tag = attrs.tag || 'input';
    var a = Object.assign({}, attrs);
    delete a.tag;
    return h('label', null, cimke, sugo ? h('small', null, sugo) : null, h(tag, a));
  }

  // ------------------------------------------------------------ nézetek

  function adatlista(sorok) {
    return h('dl', { class: 'adatok' }, sorok.filter(function (s) { return s && s[1]; }).map(function (s) {
      return [h('dt', null, s[0]), h('dd', { class: s[2] || null }, s[1])];
    }));
  }

  function telLink(t) { return t ? h('a', { href: 'tel:' + t }, t) : ''; }
  function mailLink(e) { return e ? h('a', { href: 'mailto:' + e }, e) : ''; }

  function keresKartya(k, kiemelt) {
    var cimkeSzoveg = { fuggo: 'Visszaigazolásra vár', visszaigazolt: 'Visszaigazolva', elutasitott: 'Elutasítva' }[k.allapot];
    var gombok = h('div', { class: 'gombsor' });
    var kartya = h('li', { class: 'kartya' + (kiemelt ? ' kiemelt' : ''), id: 'keres-' + k.id },
      h('div', { class: 'kartya-fej' }, h('h3', null, k.nev), h('span', { class: 'cimke ' + k.allapot }, cimkeSzoveg)),
      h('p', { class: 'idoszak' }, idoszak(k.erkezes, k.tavozas)),
      adatlista([
        ['Vendégek', letszam(k)],
      ].concat(reszletSorok(k), [
        ['Telefon', telLink(k.telefon)],
        ['E-mail', mailLink(k.email)],
        ['Üzenet', k.uzenet, 'uzenet-szoveg'],
        ['Elutasítás oka', k.elutasitas_oka, 'uzenet-szoveg'],
        ['Beérkezett', idopont(k.letrehozva)],
        ['Azonosító', k.id],
      ])),
      gombok);
    if (k.allapot === 'fuggo') {
      var igen = h('button', { type: 'button', class: 'igen' }, 'Visszaigazolom');
      igen.addEventListener('click', muvelet(igen, function () { return hivas('POST', 'keres/' + k.id + '/visszaigazol', {}); }, 'Visszaigazolva: a foglalás bekerült a naptárba.'));
      var nem = h('button', { type: 'button', class: 'nem' }, 'Elutasítom');
      nem.addEventListener('click', function () { elutasitoUrlap(kartya, k); nem.hidden = true; });
      gombok.append(igen, nem);
    }
    var torol = h('button', { type: 'button', class: 'masodlagos' }, 'Törlés');
    torol.addEventListener('click', function (ev) {
      if (!confirm('Biztosan törlöd ' + k.nev + ' kérését? A vendég nem kap értesítést.')) return;
      muvelet(torol, function () { return hivas('DELETE', 'keres/' + k.id); }, 'A kérést töröltük.')(ev);
    });
    gombok.append(torol);
    return kartya;
  }

  function elutasitoUrlap(kartya, k) {
    var urlap = h('form', { class: 'urlap szakasz' },
      mezo('Miért nem fogadhatjátok?', { tag: 'textarea', name: 'indok', required: true, maxlength: 1000 }, 'Ez a mondat a vendégnek szóló levélbe kerül.'),
      h('div', { class: 'gombsor' }, h('button', { type: 'submit', class: 'nem' }, 'Elutasítás elküldése')));
    urlapKuld(urlap, function (d) { return hivas('POST', 'keres/' + k.id + '/elutasit', d); }, 'A kérést elutasítottuk.');
    kartya.appendChild(urlap);
    urlap.querySelector('textarea').focus();
  }

  function nezetKeresek(kiemeltId) {
    var fuggo = allapot.keresek.filter(function (k) { return k.allapot === 'fuggo'; });
    var tobbi = allapot.keresek.filter(function (k) { return k.allapot !== 'fuggo'; });
    return [
      h('div', { class: 'fejresz' }, h('h1', null, 'Foglalási kérések'),
        h('p', { class: 'halk' }, fuggo.length ? fuggo.length + ' kérés vár visszaigazolásra' : 'Nincs visszaigazolásra váró kérés')),
      fuggo.length ? h('ul', { class: 'lista' }, fuggo.map(function (k) { return keresKartya(k, k.id === kiemeltId); }))
        : h('p', { class: 'ures' }, 'Ha a weboldalon valaki foglalási kérést küld, itt jelenik meg, és a Google Naptárba is bekerül.'),
      tobbi.length ? h('section', { class: 'szakasz' }, h('h2', null, 'Az elmúlt 30 nap lezárt kérései'),
        h('ul', { class: 'lista ket', style: null }, tobbi.map(function (k) { return keresKartya(k, k.id === kiemeltId); }))) : null,
    ];
  }

  function foglalasUrlap(f) {
    var uj = !f;
    f = f || {};
    var urlap = h('form', { class: 'urlap' },
      mezo('Vendég neve', { name: 'nev', required: true, maxlength: 100, value: f.nev || '', autocomplete: 'off' }),
      h('div', { class: 'ket-oszlop' },
        mezo('Érkezés', { type: 'date', name: 'erkezes', required: true, value: f.erkezes || '' }),
        mezo('Távozás', { type: 'date', name: 'tavozas', required: true, value: f.tavozas || '' })),
      h('div', { class: 'ket-oszlop' },
        mezo('Felnőtt', { type: 'number', name: 'felnott', min: 0, max: 8, inputmode: 'numeric', value: f.felnott == null ? '' : f.felnott }),
        mezo('Gyerek', { type: 'number', name: 'gyerek', min: 0, max: 8, inputmode: 'numeric', value: f.gyerek == null ? '' : f.gyerek })),
      h('label', { class: 'jelolo' }, h('input', { type: 'checkbox', name: 'kutya', checked: !!f.kutya }), 'Kutyával jön'),
      h('div', { class: 'ket-oszlop' },
        mezo('Telefon', { type: 'tel', name: 'telefon', value: f.telefon || '', autocomplete: 'off' }, 'nem kötelező'),
        mezo('E-mail', { type: 'email', name: 'email', value: f.email || '', autocomplete: 'off' }, 'nem kötelező')),
      h('div', { class: 'ket-oszlop' },
        valaszto('Érkezés várható ideje', 'erkezesIdo', f.erkezes_ido, [['', 'nem tudjuk']].concat(ERKEZES_IDOK.map(function (t) { return [t, t]; })), 'nem kötelező'),
        valaszto('Közlekedés', 'kozlekedes', f.kozlekedes, [['', 'nem tudjuk'], ['auto', 'autóval'], ['tomegkozlekedes', 'tömegközlekedéssel'], ['egyeb', 'egyéb módon']], 'nem kötelező')),
      h('div', { class: 'ket-oszlop' },
        mezo('Autók száma', { type: 'number', name: 'autok', min: 1, max: 4, inputmode: 'numeric', value: f.autok ? f.autok : '' }, 'autóval érkezésnél, legfeljebb 4'),
        mezo('Gyerekek életkora', { name: 'gyerekEletkor', maxlength: 100, value: f.gyerek_eletkor || '', autocomplete: 'off' }, 'ha van gyerek')),
      mezo('Kutya', { name: 'kutyaInfo', maxlength: 200, value: f.kutya_info || '', autocomplete: 'off' }, 'hány kutya, mekkora; ha kutyával jön'),
      mezo('Alkalom', { name: 'alkalom', maxlength: 100, value: f.alkalom || '', autocomplete: 'off' }, 'nem kötelező, például születésnap'),
      h('div', { class: 'ket-oszlop' },
        mezo('Számlázási név', { name: 'szamlazasNev', maxlength: 200, value: f.szamlazas_nev || '', autocomplete: 'off' }, 'ha üres, a vendég nevére'),
        mezo('Számlázási cím', { name: 'szamlazasCim', maxlength: 200, value: f.szamlazas_cim || '', autocomplete: 'off' }, 'nem kötelező')),
      mezo('Megjegyzés', { tag: 'textarea', name: 'megjegyzes', maxlength: 2000, value: f.megjegyzes || '' }, 'például: szallas.hu-s foglalás, előleg fizetve'),
      h('div', { class: 'gombsor' }, h('button', { type: 'submit', class: 'igen' }, uj ? 'Foglalás felvétele' : 'Módosítás mentése')));
    return urlapKuld(urlap, function (d) {
      return uj ? hivas('POST', 'foglalas', d) : hivas('PUT', 'foglalas/' + f.id, d);
    }, uj ? 'A foglalás bekerült a naptárba.' : 'A foglalást módosítottuk.');
  }

  /** Az ár és az előleg sorai (csak a weboldalon, árlistával foglalt foglalásnál van ár). */
  function arAdatok(f) {
    if (f.osszesen == null) return [];
    var sorok = [['Ár', ft(f.osszesen)], ['Előleg', ft(f.eloleg) + (f.eloleg_hatarido ? ', határidő ' + rovidNap(f.eloleg_hatarido) : '')]];
    if (!f.lemondva_at) sorok.push(['Előleg állapota', f.eloleg_megerkezett ? 'megérkezett (' + idopont(f.eloleg_megerkezett) + ')' : 'még nem érkezett meg']);
    sorok.push(['Érkezéskor fizetendő', ft(f.osszesen - f.eloleg)]);
    return sorok;
  }

  function foglalasCimke(f) {
    if (f.lemondva_at) return h('span', { class: 'cimke lemondva' }, 'Lemondva');
    if (f.osszesen != null) return f.eloleg_megerkezett ? h('span', { class: 'cimke keres' }, 'Előleg megérkezett') : h('span', { class: 'cimke eloleg-var' }, 'Előlegre vár');
    return h('span', { class: 'cimke ' + f.forras }, f.forras === 'keres' ? 'Weboldalról' : 'Kézi');
  }

  function lemondoUrlap(kartya, f) {
    var urlap = h('form', { class: 'urlap szakasz' },
      mezo('A lemondás oka', { tag: 'textarea', name: 'indok', maxlength: 1000 }, 'nem kötelező; ha megírod, a vendégnek szóló levélbe kerül'),
      h('p', { class: 'halk kicsi' }, f.email ? 'A napok felszabadulnak, és a vendég levelet kap a lemondásról.' : 'A napok felszabadulnak. A vendégnek nincs e-mail-címe, ezért levelet nem kap.'),
      h('div', { class: 'gombsor' }, h('button', { type: 'submit', class: 'nem' }, 'Lemondás véglegesítése')));
    urlapKuld(urlap, function (d) { return hivas('POST', 'foglalas/' + f.id + '/lemond', d); }, 'A foglalást lemondtuk, a napok szabadok.');
    kartya.appendChild(urlap);
    urlap.querySelector('textarea').focus();
  }

  function foglalasKartya(f, nyitva) {
    var kartya = h('li', { class: 'kartya' + (nyitva ? ' kiemelt' : '') + (f.lemondva_at ? ' lemondott' : ''), id: 'foglalas-' + f.id },
      h('div', { class: 'kartya-fej' }, h('h3', null, f.nev), foglalasCimke(f)),
      h('p', { class: 'idoszak' }, idoszak(f.erkezes, f.tavozas)),
      adatlista([['Vendégek', letszam(f)]].concat(arAdatok(f), reszletSorok(f), [
        ['Telefon', telLink(f.telefon)], ['E-mail', mailLink(f.email)], ['Megjegyzés', f.megjegyzes, 'uzenet-szoveg'],
        ['Lemondva', f.lemondva_at ? idopont(f.lemondva_at) : ''], ['Lemondás oka', f.lemondas_oka, 'uzenet-szoveg'], ['Azonosító', f.id],
      ])));
    if (f.lemondva_at) return kartya;
    var gombok = h('div', { class: 'gombsor' });
    if (f.osszesen != null) {
      var eloleg = h('button', { type: 'button', class: f.eloleg_megerkezett ? 'masodlagos' : 'igen' }, f.eloleg_megerkezett ? 'Előleg jelölésének visszavonása' : 'Előleg megérkezett');
      eloleg.addEventListener('click', muvelet(eloleg, function () {
        return hivas('POST', 'foglalas/' + f.id + '/eloleg', { megerkezett: !f.eloleg_megerkezett });
      }, f.eloleg_megerkezett ? 'Az előleg jelölését visszavontuk.' : 'Jelöltük: az előleg megérkezett.'));
      gombok.append(eloleg);
    }
    var lemond = h('button', { type: 'button', class: 'nem' }, 'Lemondás');
    lemond.addEventListener('click', function () { lemondoUrlap(kartya, f); lemond.hidden = true; });
    var torol = h('button', { type: 'button', class: 'masodlagos' }, 'Törlés');
    torol.addEventListener('click', function (ev) {
      if (!confirm('Biztosan törlöd ' + f.nev + ' foglalását? A napok újra szabadok lesznek, a vendég nem kap értesítést. Ha a vendég lemondta, inkább a Lemondás gombot használd.')) return;
      muvelet(torol, function () { return hivas('DELETE', 'foglalas/' + f.id); }, 'A foglalást töröltük, a napok szabadok.')(ev);
    });
    gombok.append(lemond, torol);
    var szerk = h('details', { class: 'panel szakasz', open: nyitva || null }, h('summary', null, 'Módosítás'), h('div', { class: 'belso' },
      f.osszesen != null ? h('p', { class: 'halk kicsi' }, 'Az ár a foglaláskor rögzült, a módosítás nem számolja újra.') : null, foglalasUrlap(f)));
    kartya.append(gombok, szerk);
    return kartya;
  }

  function nezetFoglalasok(nyitottId) {
    var ma = allapot.ma;
    var elo = allapot.foglalasok.filter(function (f) { return !f.lemondva_at; });
    var jovo = elo.filter(function (f) { return f.tavozas >= ma; });
    var mult = elo.filter(function (f) { return f.tavozas < ma; }).reverse();
    var lemondott = allapot.foglalasok.filter(function (f) { return f.lemondva_at; });
    var varElolegre = jovo.filter(function (f) { return f.osszesen != null && !f.eloleg_megerkezett; }).length;
    return [
      h('div', { class: 'fejresz' }, h('h1', null, 'Foglalások'),
        h('p', { class: 'halk' }, varElolegre ? varElolegre + ' foglalásnál várjuk az előleget' : 'Minden előleg megérkezett')),
      h('details', { class: 'panel' }, h('summary', null, 'Új foglalás felvétele'),
        h('div', { class: 'belso' }, h('p', { class: 'halk kicsi' }, 'Telefonos, szallas.hu-s vagy Booking-os vendég. A napok a weboldalon azonnal foglaltnak látszanak.'), foglalasUrlap(null))),
      jovo.length ? h('ul', { class: 'lista' }, jovo.map(function (f) { return foglalasKartya(f, f.id === nyitottId); }))
        : h('p', { class: 'ures' }, 'Nincs közelgő foglalás.'),
      mult.length ? h('section', { class: 'szakasz' }, h('h2', null, 'Az elmúlt 60 nap'),
        h('ul', { class: 'lista ket' }, mult.map(function (f) { return foglalasKartya(f, f.id === nyitottId); }))) : null,
      lemondott.length ? h('section', { class: 'szakasz' }, h('h2', null, 'Lemondott foglalások'),
        h('ul', { class: 'lista ket' }, lemondott.map(function (f) { return foglalasKartya(f, f.id === nyitottId); }))) : null,
    ];
  }

  function honapRacs(alapDatum, napok) {
    var d = datumObj(alapDatum);
    var ev = d.getUTCFullYear();
    var ho = d.getUTCMonth();
    var elso = new Date(Date.UTC(ev, ho, 1));
    var hossz = new Date(Date.UTC(ev, ho + 1, 0)).getUTCDate();
    var eltolas = (elso.getUTCDay() + 6) % 7;
    var racs = h('div', { class: 'napracs', role: 'grid', 'aria-label': ev + '. ' + HONAPOK[ho] });
    ['H', 'K', 'Sze', 'Cs', 'P', 'Szo', 'V'].forEach(function (n) { racs.appendChild(h('div', { class: 'nevek', 'aria-hidden': 'true' }, n)); });
    for (var i = 0; i < eltolas; i++) racs.appendChild(h('div', { class: 'nap kitolt', 'aria-hidden': 'true' }));
    var CIMKE = { szabad: 'szabad', foglalt: 'foglalt', erkezes: '14:00-tól foglalt', tavozas: '10:00-ig foglalt, 14:00-tól szabad', csere: 'vendégcsere, foglalt', mult: 'elmúlt nap' };
    for (var n = 1; n <= hossz; n++) {
      var ds = datumSzoveg(new Date(Date.UTC(ev, ho, n)));
      var a = napok[ds] || 'szabad';
      racs.appendChild(h('div', { class: 'nap ' + a + (ds === allapot.ma ? ' ma' : ''), role: 'gridcell', 'aria-label': ev + '. ' + HONAPOK[ho] + ' ' + n + '., ' + CIMKE[a] }, n));
    }
    return racs;
  }

  function nezetNaptar() {
    var tartalom = h('div', null, h('p', { class: 'halk' }, 'Naptár betöltése…'));
    var ma = datumObj(allapot.ma);
    var kezdo = datumSzoveg(new Date(Date.UTC(ma.getUTCFullYear(), ma.getUTCMonth() + honapEltolas, 1)));
    var masodik = datumSzoveg(new Date(Date.UTC(ma.getUTCFullYear(), ma.getUTCMonth() + honapEltolas + 1, 1)));
    var vege = napPlusz(datumSzoveg(new Date(Date.UTC(ma.getUTCFullYear(), ma.getUTCMonth() + honapEltolas + 2, 1))), -1);
    fetch('/api/naptar?tol=' + kezdo + '&ig=' + vege, { cache: 'no-store', headers: { Accept: 'application/json' } })
      .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
      .then(function (j) {
        var napok = {};
        j.napok.forEach(function (x) { napok[x.datum] = x.allapot; });
        var elozo = h('button', { type: 'button', class: 'masodlagos', 'aria-label': 'Előző hónapok', onclick: function () { honapEltolas -= 1; rajzol(); } }, '‹');
        var kov = h('button', { type: 'button', class: 'masodlagos', 'aria-label': 'Következő hónapok', onclick: function () { honapEltolas += 1; rajzol(); } }, '›');
        tartalom.replaceChildren.apply(tartalom, [kezdo, masodik].map(function (hd, i) {
            var d = datumObj(hd);
            return h('section', { class: i ? 'szakasz' : null },
              h('div', { class: 'honap-fej' }, i === 0 ? elozo : h('span'), h('h2', null, d.getUTCFullYear() + '. ' + HONAPOK[d.getUTCMonth()]), i === 0 ? kov : h('span')),
              honapRacs(hd, napok));
          }).concat(h('ul', { class: 'jelmagyarazat' },
            h('li', null, h('i', { class: 'j-szabad' }), 'szabad'),
            h('li', null, h('i', { class: 'j-foglalt' }), 'foglalt'),
            h('li', null, h('i', { class: 'j-tavozas' }), 'átlósan: aznap távozás vagy érkezés'))));
      })
      .catch(function () { tartalom.replaceChildren(h('p', { class: 'ures' }, 'A naptár most nem tölthető be. Próbáld újra később.')); });

    var lezarUrlap = h('form', { class: 'urlap' },
      h('div', { class: 'ket-oszlop' },
        mezo('Első nap', { type: 'date', name: 'tol', required: true }),
        mezo('Utolsó nap', { type: 'date', name: 'ig', required: true })),
      mezo('Ok', { name: 'ok', maxlength: 200, placeholder: 'karbantartás, saját használat' }, 'csak ti látjátok'),
      h('div', { class: 'gombsor' }, h('button', { type: 'submit' }, 'Napok lezárása')));
    urlapKuld(lezarUrlap, function (d) { return hivas('POST', 'lezaras', d); }, 'A napokat lezártuk.');

    var lezarasok = allapot.lezarasok.filter(function (l) { return l.ig >= allapot.ma; });
    return [
      h('div', { class: 'fejresz' }, h('h1', null, 'Naptár'), h('p', { class: 'halk' }, 'Így látják a vendégek a weboldalon.')),
      tartalom,
      h('section', { class: 'szakasz' },
        h('details', { class: 'panel' }, h('summary', null, 'Napok lezárása'), h('div', { class: 'belso' },
          h('p', { class: 'halk kicsi' }, 'A lezárt napok a weboldalon foglaltnak látszanak, oda nem lehet kérést küldeni.'), lezarUrlap)),
        lezarasok.length ? h('ul', { class: 'lista' }, lezarasok.map(function (l) {
          var torol = h('button', { type: 'button', class: 'masodlagos' }, 'Feloldás');
          torol.addEventListener('click', muvelet(torol, function () { return hivas('DELETE', 'lezaras/' + l.id); }, 'A napok újra szabadok.'));
          return h('li', { class: 'kartya' },
            h('div', { class: 'kartya-fej' }, h('h3', null, l.tol === l.ig ? rovidDatum(l.tol) : rovidDatum(l.tol) + ' és ' + rovidDatum(l.ig) + ' között'), h('span', { class: 'cimke kezi' }, 'Lezárva')),
            l.ok ? h('p', { class: 'halk' }, l.ok) : null,
            h('div', { class: 'gombsor' }, torol));
        })) : h('p', { class: 'halk' }, 'Nincs lezárt nap.')),
    ];
  }

  var LETSZAM_MAX = 8;

  // ------------------------------------------------------------ kiemelt időszakok (az Árak nézetben)

  function isoNap(y, m, n) { return datumSzoveg(new Date(Date.UTC(y, m - 1, n))); }
  // húsvétvasárnap (Gauss-féle algoritmus, a Gergely-naptár szerint)
  function husvet(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    var g = Math.floor((b - f + 1) / 3), hh = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    var l = (32 + 2 * e + 2 * i - hh - k) % 7, m = Math.floor((a + 11 * hh + 22 * l) / 451);
    var ho = Math.floor((hh + l - 7 * m + 114) / 31), nap = ((hh + l - 7 * m + 114) % 31) + 1;
    return isoNap(y, ho, nap);
  }
  // a gyakori nevek: a tol és az ig az első és az utolsó éjszaka; az iskolai szünetek dátuma évről évre más, üresen marad
  var GYORS = [
    ['Március 15.', function (y) { return [isoNap(y, 3, 14), isoNap(y, 3, 15)]; }],
    ['Húsvét', function (y) { var v = husvet(y); return [napPlusz(v, -2), v]; }],
    ['Augusztus 20.', function (y) { return [isoNap(y, 8, 19), isoNap(y, 8, 20)]; }],
    ['November 1.', function (y) { return [isoNap(y, 10, 31), isoNap(y, 11, 1)]; }],
    ['Karácsony', function (y) { return [isoNap(y, 12, 23), isoNap(y, 12, 26)]; }],
    ['Szilveszter', function (y) { return [isoNap(y, 12, 30), isoNap(y, 12, 31)]; }],
    ['Valentin-nap', function (y) { return [isoNap(y, 2, 13), isoNap(y, 2, 14)]; }],
    ['Őszi szünet', null],
    ['Tavaszi szünet', null],
  ];
  /** A legközelebbi, még el nem múlt dátum (ha az idei utolsó éjszakája elmúlt, a jövő évi). */
  function gyorsDatum(fn) {
    var y = +allapot.ma.slice(0, 4);
    var d = fn(y);
    return d[1] < allapot.ma ? fn(y + 1) : d;
  }

  function kiemeltDatum(k) {
    return k.tol === k.ig ? rovidDatum(k.tol) + ' éjszakája' : rovidDatum(k.tol) + ' és ' + rovidDatum(k.ig) + ' közötti éjszakák';
  }
  function kiemeltArSzoveg(k, max) {
    var t = [];
    for (var i = 0; i < max; i++) t.push((i + 1) + ' fő: ' + (k.ar[i] == null ? 'nincs ár' : ft(k.ar[i])));
    return t.join(', ');
  }

  /** Új (k nélkül) vagy módosított kiemelt időszak űrlapja. Az árat a rendszer nem tölti ki, azt ők adják meg. */
  function kiemeltUrlap(k, megse) {
    var max = allapot.beallitasok.maxVendeg;
    var ar = [];
    for (var i = 0; i < max; i++) {
      ar.push(h('label', null, (i + 1) + ' fő',
        h('input', { type: 'number', name: 'ka' + i, min: 0, step: 500, inputmode: 'numeric', required: true, value: k && k.ar[i] != null ? k.ar[i] : '' })));
    }
    var nev = h('input', { name: 'nev', maxlength: 60, required: true, value: k ? k.nev : '', placeholder: 'például Karácsony' });
    var tol = h('input', { type: 'date', name: 'tol', required: true, value: k ? k.tol : '' });
    var ig = h('input', { type: 'date', name: 'ig', required: true, value: k ? k.ig : '' });
    var gyors = k ? null : h('div', { class: 'gyors' },
      h('p', { class: 'halk kicsi' }, 'Gyors kitöltés: a nevet és a következő esedékes dátumot írja be (az iskolai szüneteknél a dátumot nektek kell megadni). Az árat mindig ti adjátok meg.'),
      h('div', { class: 'gombsor' }, GYORS.map(function (g) {
        return h('button', { type: 'button', class: 'masodlagos kis', onclick: function () {
          nev.value = g[0];
          var d = g[1] ? gyorsDatum(g[1]) : ['', ''];
          tol.value = d[0];
          ig.value = d[1];
          (g[1] ? urlap.querySelector('input[name=ka0]') : tol).focus();
        } }, g[0]);
      })));
    var hiba = h('p', { class: 'mezo-hiba', role: 'alert', hidden: true });
    var urlap = h('form', { class: 'urlap' },
      gyors,
      h('label', null, 'Név', nev),
      h('div', { class: 'ket-oszlop' },
        h('label', null, 'Első éjszaka', h('small', null, 'az érkezés napja'), tol),
        h('label', null, 'Utolsó éjszaka', h('small', null, 'a távozás előtti nap'), ig)),
      h('fieldset', { class: 'arak-fo' }, h('legend', null, 'Ár éjszakánként (Ft)'), h('div', { class: 'arracs' }, ar)),
      hiba,
      mezo('Legkevesebb éjszaka', { type: 'number', name: 'minEj', min: 1, max: 30, inputmode: 'numeric', value: k && k.minEj != null ? k.minEj : '' },
        'nem kötelező; ha ebbe az időszakba esik a foglalás, legalább ennyi éjszakás legyen'),
      h('div', { class: 'gombsor' }, h('button', { type: 'submit' }, k ? 'Módosítás mentése' : 'Kiemelt időszak mentése'),
        megse ? h('button', { type: 'button', class: 'masodlagos', onclick: megse }, 'Mégse') : null));
    urlap.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var gomb = urlap.querySelector('button[type=submit]');
      var szoveg = gomb.textContent;
      gomb.disabled = true;
      hiba.hidden = true;
      var d = urlapAdat(urlap);
      d.ar = [];
      for (var i = 0; i < max; i++) { d.ar.push(d['ka' + i] === '' ? null : Number(d['ka' + i])); delete d['ka' + i]; }
      hivas(k ? 'PUT' : 'POST', k ? 'kiemelt/' + k.id : 'kiemelt', d)
        .then(function () { uzen(k ? 'A kiemelt időszakot módosítottuk.' : 'A kiemelt időszakot mentettük, a weboldalon azonnal érvényes.'); return betolt(); })
        .catch(function (e) {
          gomb.disabled = false;
          gomb.textContent = szoveg;
          if (e.mezo === 'ar' || e.status === 409) { hiba.textContent = e.message; hiba.hidden = false; hiba.scrollIntoView({ block: 'center' }); }
          else urlapHiba(urlap, e);
        });
    });
    return urlap;
  }

  function kiemeltKartya(k, mult) {
    var kartya = h('li', { class: 'kartya' + (mult ? ' elmult' : '') });
    function rajz() {
      var mod = h('button', { type: 'button', class: 'masodlagos' }, 'Módosítás');
      var torol = h('button', { type: 'button', class: 'nem' }, 'Törlés');
      mod.addEventListener('click', function () {
        kartya.replaceChildren(h('h3', null, k.nev + ' módosítása'), kiemeltUrlap(k, rajz));
      });
      torol.addEventListener('click', function (ev) {
        if (!confirm('Biztosan törlöd ezt a kiemelt időszakot: ' + k.nev + '? Az érintett éjszakák a normál árat kapják.')) return;
        muvelet(torol, function () { return hivas('DELETE', 'kiemelt/' + k.id); }, 'A kiemelt időszakot töröltük.')(ev);
      });
      kartya.replaceChildren(
        h('div', { class: 'kartya-fej' }, h('h3', null, k.nev), mult ? h('span', { class: 'cimke kezi' }, 'Elmúlt') : null),
        h('p', { class: 'idoszak' }, kiemeltDatum(k)),
        adatlista([
          ['Ár éjszakánként', kiemeltArSzoveg(k, allapot.beallitasok.maxVendeg)],
          ['Legkevesebb éjszaka', k.minEj != null ? k.minEj + ' éjszaka' : 'nincs megkötés'],
        ]),
        h('div', { class: 'gombsor' }, mod, torol));
    }
    rajz();
    return kartya;
  }

  function kiemeltSzakasz() {
    var lista = allapot.kiemelt || [];
    var elotte = lista.filter(function (k) { return k.ig >= allapot.ma; });
    var elmult = lista.filter(function (k) { return k.ig < allapot.ma; }).reverse();
    return h('section', { class: 'szakasz', id: 'kiemelt' },
      h('h2', null, 'Kiemelt időszakok'),
      h('p', { class: 'halk kicsi' }, 'Ünnepek, szünetek saját árral. Az időszakba eső éjszakákra ez az ár érvényes a hétköznapi és a hétvégi ár helyett; a gyerekár és az előleg ugyanúgy számolódik. Két időszak nem fedheti egymást.'),
      h('details', { class: 'panel' }, h('summary', null, 'Új kiemelt időszak'), h('div', { class: 'belso' }, kiemeltUrlap(null, null))),
      elotte.length ? h('ul', { class: 'lista' }, elotte.map(function (k) { return kiemeltKartya(k, false); }))
        : h('p', { class: 'ures' }, 'Még nincs kiemelt időszak.'),
      elmult.length ? h('details', { class: 'panel elmult-panel' }, h('summary', null, 'Elmúlt időszakok (' + elmult.length + ')'),
        h('div', { class: 'belso' }, h('ul', { class: 'lista' }, elmult.map(function (k) { return kiemeltKartya(k, true); })))) : null);
  }

  function nezetArak() {
    var b = allapot.beallitasok;
    var sorok = [];
    for (var i = 0; i < LETSZAM_MAX; i++) {
      sorok.push(h('tr', null, h('th', { scope: 'row' }, (i + 1) + ' fő'),
        h('td', null, h('input', { type: 'number', name: 'hk' + i, min: 0, step: 500, inputmode: 'numeric', 'aria-label': (i + 1) + ' fő, hétköznap', placeholder: 'nincs ár', value: b.arHetkoznap[i] == null ? '' : b.arHetkoznap[i] })),
        h('td', null, h('input', { type: 'number', name: 'hv' + i, min: 0, step: 500, inputmode: 'numeric', 'aria-label': (i + 1) + ' fő, hétvége', placeholder: 'nincs ár', value: b.arHetvege[i] == null ? '' : b.arHetvege[i] }))));
    }
    var urlap = h('form', { class: 'urlap' },
      h('section', null, h('h2', null, 'A ház ára éjszakánként'),
        h('p', { class: 'halk kicsi' }, 'Hétköznap: vasárnap, hétfő, kedd, szerda és csütörtök éjszakája. Hétvége: péntek és szombat éjszakája. Üresen hagyott létszámra nem lehet foglalni.'),
        h('div', { class: 'artabla-doboz' }, h('table', { class: 'artabla' },
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Létszám'), h('th', { scope: 'col' }, 'Hétköznap (Ft)'), h('th', { scope: 'col' }, 'Hétvége (Ft)'))),
          h('tbody', null, sorok))),
        h('p', { class: 'mezo-hiba', id: 'artabla-hiba', role: 'alert', hidden: true }),
        mezo('Legnagyobb létszám', { type: 'number', name: 'maxVendeg', min: 1, max: LETSZAM_MAX, required: true, inputmode: 'numeric', value: b.maxVendeg }, 'felnőttek és gyerekek együtt; minden létszámig kell hétköznapi és hétvégi ár'),
        h('label', { class: 'jelolo' }, h('input', { type: 'checkbox', name: 'hetvegeEgyutt', checked: b.hetvegeEgyutt !== false }), 'A péntek és a szombat csak együtt foglalható'),
        h('p', { class: 'halk kicsi' }, 'Bekapcsolva a weboldalon nem lehet csak péntek vagy csak szombat éjszakára foglalni. A saját, kézzel felvett foglalásaitokra nem vonatkozik.')),
      h('section', { class: 'szakasz' }, h('h2', null, 'Gyerekek'),
        h('div', { class: 'ket-oszlop' },
          mezo('Ingyenes eddig a korig', { type: 'number', name: 'gyerekIngyenesKor', min: 0, max: 11, required: true, inputmode: 'numeric', value: b.gyerekIngyenesKor }, 'év, bezárólag'),
          mezo('Gyerekár eddig a korig', { type: 'number', name: 'gyerekFelarKor', min: 0, max: 17, required: true, inputmode: 'numeric', value: b.gyerekFelarKor }, 'év, bezárólag; idősebb gyerek felnőttnek számít')),
        h('div', { class: 'ket-oszlop' },
          mezo('Gyerek díja (Ft)', { type: 'number', name: 'gyerekDij', min: 0, step: 500, required: true, inputmode: 'numeric', value: b.gyerekDij }),
          valaszto('A díj egysége', 'gyerekEgyseg', b.gyerekEgyseg, [['ej', 'éjszakánként'], ['tartozkodas', 'tartózkodásonként (egyszer)']])),
        h('label', { class: 'jelolo' }, h('input', { type: 'checkbox', name: 'gyerekFonek', checked: !!b.gyerekFonek }), 'A gyerekáras gyerek a fős árba is beleszámít')),
      h('section', { class: 'szakasz' }, h('h2', null, 'Előleg és fizetés'),
        mezo('Előleg (%)', { type: 'number', name: 'elolegSzazalek', min: 1, max: 100, required: true, inputmode: 'numeric', value: b.elolegSzazalek }, 'a foglalást követő első munkanap végéig, a maradék érkezéskor'),
        h('div', { class: 'ket-oszlop' },
          mezo('Kedvezményezett neve', { name: 'kedvezmenyezett', maxlength: 100, value: b.kedvezmenyezett || '', autocomplete: 'off' }, 'az átutaláshoz'),
          mezo('Bankszámlaszám', { name: 'bankszamla', maxlength: 40, value: b.bankszamla || '', autocomplete: 'off', inputmode: 'numeric' }, 'ha üres, a levél azt írja: az átutalás adatairól külön tájékoztatunk')),
        mezo('Bank neve', { name: 'bank', maxlength: 100, value: b.bank || '', autocomplete: 'off' }, 'például Raiffeisen Bank; a vendég levelében az átutalás adatai között')),
      h('section', { class: 'szakasz' }, h('h2', null, 'Lemondási feltételek'),
        mezo('A vendég visszaigazoló levelébe kerül', { tag: 'textarea', name: 'lemondasiFeltetelek', required: true, maxlength: 2000, rows: 6, value: b.lemondasiFeltetelek || '' })),
      h('div', { class: 'gombsor' }, h('button', { type: 'submit' }, 'Árak mentése')));
    urlap.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var gomb = urlap.querySelector('button[type=submit]');
      gomb.disabled = true;
      var d = urlapAdat(urlap);
      var tablaHiba = urlap.querySelector('#artabla-hiba');
      tablaHiba.hidden = true;
      var hk = [];
      var hv = [];
      for (var i = 0; i < LETSZAM_MAX; i++) {
        hk.push(d['hk' + i] === '' ? null : Number(d['hk' + i]));
        hv.push(d['hv' + i] === '' ? null : Number(d['hv' + i]));
        delete d['hk' + i];
        delete d['hv' + i];
      }
      d.arHetkoznap = hk;
      d.arHetvege = hv;
      hivas('PUT', 'beallitasok', d).then(function () { uzen('Az árakat mentettük, a weboldalon azonnal érvényesek.'); return betolt(); })
        .catch(function (e) {
          gomb.disabled = false;
          if (e.mezo === 'arHetkoznap' || e.mezo === 'arHetvege') {
            tablaHiba.textContent = e.message;
            tablaHiba.hidden = false;
            tablaHiba.scrollIntoView({ block: 'center' });
          } else urlapHiba(urlap, e);
        });
    });
    return [
      h('div', { class: 'fejresz' }, h('h1', null, 'Árak és feltételek'),
        h('p', { class: 'halk kicsi' }, 'A weboldal ezekkel az árakkal számol. A napok foglaláskor azonnal foglaltak, a foglalás az előleg beérkezésével végleges.')),
      urlap,
      kiemeltSzakasz(),
    ];
  }

  function nezetBeallitasok() {
    var b = allapot.beallitasok;
    var urlap = h('form', { class: 'urlap' },
      mezo('Minimum éjszaka', { type: 'number', name: 'minEj', min: 1, max: 30, required: true, inputmode: 'numeric', value: b.minEj }, 'ennél rövidebb időszakra nem lehet kérést küldeni'),
      mezo('Értesítési e-mail-cím', { type: 'email', name: 'ertesitesiCim', required: true, value: b.ertesitesiCim }, 'ide menne a levél az új kérésről, ha a levélküldés be lesz kapcsolva'),
      mezo('Külső naptárak (iCal-cím)', { tag: 'textarea', name: 'icalImport', value: (b.icalImport || []).join('\n'), placeholder: 'https://…' },
        'soronként egy cím a szallas.hu vagy a Booking naptár-exportjából; óránként beolvassuk, a foglalásaik foglaltnak számítanak'),
      h('div', { class: 'gombsor' }, h('button', { type: 'submit' }, 'Mentés')));
    urlap.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var gomb = urlap.querySelector('button[type=submit]');
      gomb.disabled = true;
      var d = urlapAdat(urlap);
      d.icalImport = d.icalImport.split(/\s+/).filter(Boolean);
      hivas('PUT', 'beallitasok', d).then(function () { uzen('A beállításokat mentettük.'); return betolt(); })
        .catch(function (e) { gomb.disabled = false; urlapHiba(urlap, e); });
    });

    var linkMezo = h('input', { type: 'text', readonly: true, value: 'betöltés…', 'aria-label': 'A ti naptáratok iCal-címe' });
    hivas('GET', 'ical-link').then(function (j) { linkMezo.value = j.url; }).catch(function (e) { linkMezo.value = e.message; });
    var masol = h('button', { type: 'button', class: 'masodlagos' }, 'Másolás');
    masol.addEventListener('click', function () {
      linkMezo.select();
      (navigator.clipboard ? navigator.clipboard.writeText(linkMezo.value) : Promise.reject()).then(function () { uzen('A cím a vágólapon.'); }, function () { document.execCommand('copy'); uzen('A cím a vágólapon.'); });
    });
    var ujKulcs = h('button', { type: 'button', class: 'nem' }, 'Új cím');
    ujKulcs.addEventListener('click', function (ev) {
      if (!confirm('Új címet kérsz? A régi cím azonnal megszűnik, a szallas.hu-ban és a Bookingon is ki kell cserélni.')) return;
      muvelet(ujKulcs, function () { return hivas('POST', 'ical-link/uj', {}); }, 'Új cím készült, a régi megszűnt.')(ev);
    });

    var importFut = h('button', { type: 'button', class: 'masodlagos' }, 'Beolvasás most');
    importFut.addEventListener('click', muvelet(importFut, function () { return hivas('POST', 'ical-import', {}); }, 'A külső naptárakat beolvastuk.'));

    var gn = allapot.googleNaptar;
    var gnSorok = [];
    if (gn.bekotve) {
      gnSorok.push(h('div', { class: 'allapot-sor' }, h('span', { class: 'pont ' + (gn.utolsoHiba ? 'hiba' : 'ok') }),
        h('div', null, gn.utolsoHiba ? 'Elakadt tétel: ' + gn.utolsoHiba.uzenet : 'Bekötve, minden kérés és foglalás bekerül a naptárba.',
          gn.varakozik ? h('div', { class: 'halk kicsi' }, gn.varakozik + ' tétel vár újrapróbálásra.') : null)));
      if (gn.varakozik) {
        var ujra = h('button', { type: 'button', class: 'masodlagos' }, 'Újrapróbálás most');
        ujra.addEventListener('click', muvelet(ujra, function () { return hivas('POST', 'naptar-szinkron', {}); }, 'Újrapróbáltuk.'));
        gnSorok.push(h('div', { class: 'gombsor' }, ujra));
      }
    } else {
      gnSorok.push(h('div', { class: 'allapot-sor' }, h('span', { class: 'pont' }),
        h('div', null, gn.kulcsHiba || 'A Google Naptár még nincs bekötve. A bekötés után minden kérés és foglalás bekerül a naptáratokba.')));
    }

    return [
      h('div', { class: 'fejresz' }, h('h1', null, 'Beállítások'), h('p', { class: 'halk kicsi' }, 'Belépve: ' + (allapot.belepve || ''))),
      urlap,
      h('section', { class: 'szakasz' }, h('h2', null, 'Google Naptár'), gnSorok,
        gn.szolgaltatasFiok ? h('p', { class: 'halk kicsi' }, 'A naptárat ezzel a címmel kell megosztani: ' + gn.szolgaltatasFiok) : null),
      h('section', { class: 'szakasz' }, h('h2', null, 'Külső naptárak állapota'),
        allapot.importok.length ? allapot.importok.map(function (i) {
          return h('div', { class: 'allapot-sor' }, h('span', { class: 'pont ' + i.allapot }),
            h('div', null, i.cim + ': ' + (i.allapot === 'ok' ? i.esemenyek + ' foglalás' : i.uzenet),
              h('div', { class: 'halk kicsi' }, 'Utolsó próba: ' + idopont(Date.parse(i.utolsoProba)))));
        }) : h('p', { class: 'halk' }, 'Nincs beállítva külső naptár.'),
        b.icalImport && b.icalImport.length ? h('div', { class: 'gombsor' }, importFut) : null),
      h('section', { class: 'szakasz' }, h('h2', null, 'A ti naptáratok a szallas.hu-nak'),
        h('p', { class: 'halk kicsi' }, 'Ezt a címet a szallas.hu és a Booking naptár-importjába kell beírni, így ott is foglaltnak látszanak a napok. Név és telefonszám nincs benne.'),
        h('div', { class: 'link-doboz' }, linkMezo, masol, ujKulcs)),
      allapot.levelekKuldetlen ? h('p', { class: 'halk kicsi szakasz' }, 'A levélküldés nincs bekapcsolva: ' + allapot.levelekKuldetlen + ' levél nem ment ki (a vendégek az oldalon kaptak visszajelzést).') : null,
    ];
  }

  // ------------------------------------------------------------ útválasztás

  function utvonal() {
    var r = (location.hash || '#foglalasok').slice(1).split('/');
    return { nezet: r[0] || 'foglalasok', id: r[1] || null };
  }

  function rajzol() {
    if (!allapot) return;
    var u = utvonal();
    var nezetek = { keresek: nezetKeresek, keres: nezetKeresek, naptar: nezetNaptar, foglalasok: nezetFoglalasok, foglalas: nezetFoglalasok, arak: nezetArak, beallitasok: nezetBeallitasok };
    var fn = nezetek[u.nezet] || nezetFoglalasok;
    // a <main> cseréje: az előző nézet eseménykezelői nem maradnak meg
    var regi = document.getElementById('tartalom');
    var uj = regi.cloneNode(false);
    uj.append.apply(uj, [].concat(fn(u.id)).filter(Boolean));
    regi.replaceWith(uj);
    var menuNezet = { keres: 'keresek', foglalas: 'foglalasok' }[u.nezet] || u.nezet;
    document.querySelectorAll('.menu a').forEach(function (a) {
      if (a.dataset.nezet === menuNezet) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    var db = allapot.keresek.filter(function (k) { return k.allapot === 'fuggo'; }).length;
    var szam = document.getElementById('fuggo-db');
    szam.textContent = db;
    szam.hidden = !db;
    if (u.id) {
      var cel = document.getElementById((u.nezet === 'keres' ? 'keres-' : 'foglalas-') + u.id);
      if (cel) cel.scrollIntoView({ block: 'start' });
    }
  }

  function betolt() {
    return hivas('GET', 'attekintes').then(function (j) {
      allapot = j;
      rajzol();
    }).catch(function (e) {
      document.getElementById('tartalom').replaceChildren(h('p', { class: 'ures' }, e.message));
    });
  }

  window.addEventListener('hashchange', function () { honapEltolas = 0; rajzol(); window.scrollTo(0, 0); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && allapot) betolt(); });
  betolt();
}());
