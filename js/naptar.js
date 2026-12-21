/* HappyNest Vendégház · foglalási naptár és azonnali foglalás
   Az adat kizárólag a szerverről jön (GET /api/naptar, POST /api/ar, POST /api/foglalas). Ha nem érhető el,
   a telefonos üzenet marad, kitalált foglaltság vagy ár soha nem jelenik meg. */
(function () {
  'use strict';
  var w = window, d = document;
  var sec = d.querySelector('.foglalo');
  if (!sec) return;
  var app = sec.querySelector('.fg-app'), urlap = sec.querySelector('.fg-urlap');
  var reduce = w.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var HON = ['január', 'február', 'március', 'április', 'május', 'június', 'július', 'augusztus', 'szeptember', 'október', 'november', 'december'];
  var NAP = ['H', 'K', 'Sze', 'Cs', 'P', 'Szo', 'V'];
  var NAPT = ['hétfő', 'kedd', 'szerda', 'csütörtök', 'péntek', 'szombat', 'vasárnap'];
  var ALL = { szabad: 'szabad', foglalt: 'foglalt', tavozas: 'távozás napja, 14:00-tól szabad', erkezes: 'érkezés napja, 14:00-tól foglalt', csere: 'foglalt, vendégcsere', mult: 'elmúlt nap' };
  var MAXHO = 12;

  /* ---------- dátum: ISO-szövegként, UTC-ben számolva (nincs nyári időszámítás-csúszás) ---------- */
  function iso(y, m, n) { return y + '-' + String(m + 1).padStart(2, '0') + '-' + String(n).padStart(2, '0'); }
  function bont(s) { return { y: +s.slice(0, 4), m: +s.slice(5, 7) - 1, n: +s.slice(8, 10) }; }
  function hozza(s, k) { var b = bont(s), t = new Date(Date.UTC(b.y, b.m, b.n + k)); return iso(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()); }
  function hetnap(s) { var b = bont(s); return (new Date(Date.UTC(b.y, b.m, b.n)).getUTCDay() + 6) % 7; }
  function kulonb(a, b) { var x = bont(a), y = bont(b); return Math.round((Date.UTC(y.y, y.m, y.n) - Date.UTC(x.y, x.m, x.n)) / 864e5); }
  function honapNap(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }
  function rovid(s) { var b = bont(s); return HON[b.m] + ' ' + b.n + '.'; }
  function nagy(t) { return t.charAt(0).toUpperCase() + t.slice(1); }
  function hosszu(s) { var b = bont(s); return b.y + '. ' + HON[b.m] + ' ' + b.n + '., ' + NAPT[hetnap(s)]; }

  var most = new Date();
  var MA = iso(most.getFullYear(), most.getMonth(), most.getDate());
  var ELSO = iso(most.getFullYear(), most.getMonth(), 1);
  var vegH = new Date(most.getFullYear(), most.getMonth() + MAXHO, 0);
  var UTOLSO = iso(vegH.getFullYear(), vegH.getMonth(), vegH.getDate());

  var adat = null, napok = {};
  var elt = 0, db = 2, fokusz = null;
  var erk = null, tav = null, elo = null;

  function allapot(s) { if (s < MA) return 'mult'; return napok[s] || null; }
  /* a D napi éjszaka szabad, ha D szabad vagy távozás napja (a D-1 éjszaka foglalt, a D-i már nem) */
  function ejSzabad(s) { var a = allapot(s); return a === 'szabad' || a === 'tavozas'; }
  function erkezhet(s) { return ejSzabad(s); }
  /* a [e, t) éjszakák közül az első foglalt, vagy null */
  function utkozes(e, t) { for (var s = e; s < t; s = hozza(s, 1)) if (!ejSzabad(s)) return s; return null; }

  /* ---------- állapot-jelzés a szekción: tolt | kesz | hiba ---------- */
  function allit(a) { sec.setAttribute('data-allapot', a); app.hidden = a !== 'kesz'; urlap.hidden = a !== 'kesz'; if (w.hnRefresh) w.hnRefresh(); }

  function ervenyes(a) {
    if (!a || typeof a !== 'object' || !Array.isArray(a.napok) || !a.napok.length) return false;
    return a.napok.every(function (n) { return n && /^\d{4}-\d{2}-\d{2}$/.test(n.datum) && Object.prototype.hasOwnProperty.call(ALL, n.allapot); });
  }

  function betolt(kesz) {
    if (location.protocol === 'file:' || !w.fetch) { kesz(null); return; }
    var lezart = false, vege = function (a) { if (lezart) return; lezart = true; kesz(ervenyes(a) ? a : null); };
    var ctl = w.AbortController ? new AbortController() : null;
    setTimeout(function () { if (ctl) ctl.abort(); vege(null); }, 8000);
    fetch('/api/naptar?tol=' + ELSO + '&ig=' + UTOLSO, { cache: 'no-store', headers: { Accept: 'application/json' }, signal: ctl ? ctl.signal : undefined })
      .then(function (r) { return r.ok ? r.json() : null; }).then(vege).catch(function () { vege(null); });
  }
  function atvesz(a) {
    adat = a; napok = {};
    a.napok.forEach(function (n) { napok[n.datum] = n.allapot; });
  }
  function minEj() { var n = adat && +adat.minEj; return n >= 1 ? Math.floor(n) : 1; }
  var arlista = null;
  function maxVendeg() { var n = arlista ? arlista.maxVendeg : adat && +adat.maxVendeg; return n >= 1 ? Math.floor(n) : null; }
  function ora(k, alap) { var v = adat && adat[k]; return typeof v === 'string' && /^\d{1,2}:\d{2}$/.test(v) ? v : alap; }

  /* ---------- rajzolás ---------- */
  var ikonE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5 8 12l7 7" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
  var ikonK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';

  function honapKod(k) { var b = bont(ELSO); var t = new Date(Date.UTC(b.y, b.m + k, 1)); return { y: t.getUTCFullYear(), m: t.getUTCMonth() }; }

  function vaz() {
    var mj = [['szabad', 'Szabad'], ['foglalt', 'Foglalt'], ['tavozas', 'Távozás napja: ' + ora('erkezes', '14:00') + '-tól szabad'], ['erkezes', 'Érkezés napja: ' + ora('erkezes', '14:00') + '-tól foglalt']];
    var fr = adat.frissitve ? new Date(adat.frissitve) : null;
    var frS = fr && !isNaN(fr) ? 'Frissítve: ' + fr.getFullYear() + '. ' + HON[fr.getMonth()] + ' ' + fr.getDate() + '., ' + String(fr.getHours()).padStart(2, '0') + ':' + String(fr.getMinutes()).padStart(2, '0') : '';
    app.innerHTML =
      '<div class="fg-vez"><button type="button" class="fg-lap fg-elozo" aria-label="Előző hónap">' + ikonE + '</button>' +
      '<p class="fg-honapnev" aria-live="polite"></p>' +
      '<button type="button" class="fg-lap fg-kov" aria-label="Következő hónap">' + ikonK + '</button></div>' +
      '<div class="fg-honapok"></div>' +
      '<p class="fg-uzenet" role="status"></p>' +
      '<ul class="fg-jel" aria-label="Jelmagyarázat">' + mj.map(function (x) { return '<li><i class="m ' + x[0] + '" aria-hidden="true"></i>' + x[1] + '</li>'; }).join('') + '</ul>' +
      (frS ? '<p class="fg-friss">' + frS + '</p>' : '');
    app.querySelector('.fg-elozo').addEventListener('click', function () { lapoz(-1, this); });
    app.querySelector('.fg-kov').addEventListener('click', function () { lapoz(1, this); });
    var ho = app.querySelector('.fg-honapok');
    ho.addEventListener('click', function (e) { var td = e.target.closest('td[data-d]'); if (td) valaszt(td.getAttribute('data-d'), false); });
    ho.addEventListener('keydown', billentyu);
    ho.addEventListener('mouseover', function (e) { var td = e.target.closest('td[data-d]'); elonezet(td ? td.getAttribute('data-d') : null); });
    ho.addEventListener('mouseleave', function () { elonezet(null); });
    ho.addEventListener('focusin', function (e) { var td = e.target.closest('td[data-d]'); if (td) { fokusz = td.getAttribute('data-d'); roving(); elonezet(fokusz); } });
  }

  function honapHTML(y, m) {
    var id = 'fg-h-' + y + '-' + (m + 1);
    var h = '<div class="fg-honap"><h3 id="' + id + '">' + y + '. ' + HON[m] + '</h3><table role="grid" aria-labelledby="' + id + '"><thead><tr role="row">';
    NAP.forEach(function (x, i) { h += '<th role="columnheader" scope="col"><abbr title="' + NAPT[i] + '">' + x + '</abbr></th>'; });
    h += '</tr></thead><tbody><tr role="row">';
    var u = hetnap(iso(y, m, 1)), n = honapNap(y, m), i;
    for (i = 0; i < u; i++) h += '<td class="ures" role="presentation"></td>';
    for (var k = 1; k <= n; k++) {
      var s = iso(y, m, k), a = allapot(s) || 'nincs';
      h += '<td role="gridcell" class="nap ' + a + (s === MA ? ' ma' : '') + '" data-d="' + s + '" tabindex="-1"' + (a === 'mult' || a === 'nincs' ? ' aria-disabled="true"' : '') + '><span aria-hidden="true">' + k + '</span></td>';
      if ((u + k) % 7 === 0 && k < n) h += '</tr><tr role="row">';
    }
    var mar = (7 - (u + n) % 7) % 7;
    for (i = 0; i < mar; i++) h += '<td class="ures" role="presentation"></td>';
    return h + '</tr></tbody></table></div>';
  }

  function rajz(animIrany) {
    var ho = app.querySelector('.fg-honapok'), h = '', nevek = [];
    for (var k = 0; k < db; k++) { var x = honapKod(elt + k); h += honapHTML(x.y, x.m); nevek.push(x.y + '. ' + HON[x.m]); }
    ho.innerHTML = h;
    ho.style.setProperty('--db', db);
    app.classList.toggle('egy', db === 1); app.classList.toggle('ket', db > 1);
    app.querySelector('.fg-honapnev').textContent = nevek.join(', ');
    app.querySelector('.fg-elozo').disabled = elt <= 0;
    app.querySelector('.fg-kov').disabled = elt + db >= MAXHO;
    if (animIrany && !reduce) { ho.classList.remove('lap-e', 'lap-k'); void ho.offsetWidth; ho.classList.add(animIrany > 0 ? 'lap-k' : 'lap-e'); }
    jelol();
  }

  function lathatoTartomany() {
    var a = honapKod(elt), b = honapKod(elt + db - 1);
    return [iso(a.y, a.m, 1), iso(b.y, b.m, honapNap(b.y, b.m))];
  }
  function roving() {
    var tds = app.querySelectorAll('td[data-d]'), van = false;
    tds.forEach(function (td) { var on = td.getAttribute('data-d') === fokusz; td.tabIndex = on ? 0 : -1; if (on) van = true; });
    if (!van) {
      var t = lathatoTartomany(), cel = null;
      if (erk && erk >= t[0] && erk <= t[1]) cel = erk;
      else if (MA >= t[0] && MA <= t[1]) cel = MA;
      else cel = t[0];
      var td = app.querySelector('td[data-d="' + cel + '"]'); if (td) td.tabIndex = 0;
    }
  }

  function cimke(s) {
    var a = allapot(s), t = rovid(s) + ', ' + NAPT[hetnap(s)] + ', ' + (ALL[a] || 'nincs adat');
    if (s === MA) t += ', ma';
    if (s === erk) t += ', kiválasztva érkezésnek';
    else if (s === tav) t += ', kiválasztva távozásnak';
    else if (erk && tav && s > erk && s < tav) t += ', a kiválasztott időszakban';
    return t;
  }

  function jelol() {
    app.querySelectorAll('td[data-d]').forEach(function (td) {
      var s = td.getAttribute('data-d'), c = td.classList;
      c.toggle('k-erk', s === erk);
      c.toggle('k-tav', !!tav && s === tav);
      c.toggle('k-kozt', !!erk && !!tav && s > erk && s < tav);
      c.toggle('k-elo', !tav && !!elo && !!erk && s > erk && s <= elo);
      c.toggle('k-elo-veg', !tav && !!elo && s === elo);
      td.setAttribute('aria-selected', String(s === erk || s === tav || (!!erk && !!tav && s > erk && s < tav)));
      td.setAttribute('aria-label', cimke(s));
    });
    roving();
  }

  function uzen(t) { var u = app.querySelector('.fg-uzenet'); if (u) u.textContent = t || ''; }

  function elonezet(s) {
    if (!erk || tav) { if (elo) { elo = null; jelol(); } return; }
    var uj = null;
    if (s && s > erk && !utkozes(erk, s)) uj = s;
    if (uj !== elo) { elo = uj; jelol(); }
  }

  /* ---------- foglalási szabályok az árlistából: a hétvégi pár és a kiemelt időszak legkevesebb éjszakája ---------- */
  var al = null;
  if (w.hnAr && w.hnAr.arlista) w.hnAr.arlista.then(function (a) { al = a; });
  var HETVEGE = 'Hétvégén a péntek és a szombat éjszaka csak együtt foglalható.';
  function erkezesSzabaly(s) {
    if (al && al.hetvegeEgyutt && hetnap(s) === 5) return HETVEGE + ' Szombaton nem kezdődhet a foglalás, válassz pénteki vagy korábbi érkezést.';
    return null;
  }
  function tavozasSzabaly(e, t) {
    if (!al) return null;
    if (al.hetvegeEgyutt && hetnap(t) === 5) return HETVEGE + ' Válassz vasárnapi vagy későbbi távozást.';
    var ej = kulonb(e, t);
    for (var i = 0; i < al.kiemelt.length; i++) {
      var k = al.kiemelt[i];
      if (k.minEj && ej < k.minEj && k.tol < t && k.ig >= e) return 'Ebben az időszakban (' + k.nev + ') legalább ' + k.minEj + ' éjszakára lehet foglalni. Válassz későbbi távozást.';
    }
    return null;
  }

  /* ---------- kijelölés ---------- */
  function okSzoveg(s) {
    var a = allapot(s);
    if (a === 'mult') return 'Elmúlt napra nem lehet foglalni.';
    if (a === 'erkezes') return nagy(rovid(s)) + ' nem lehet az érkezés napja: aznap 14:00-tól más vendég érkezik.';
    if (a === 'foglalt' || a === 'csere') return nagy(rovid(s)) + ' foglalt, erre a napra nem érkezhetsz.';
    return nagy(rovid(s)) + ' nem választható.';
  }
  function valaszt(s, billBol) {
    var a = allapot(s);
    if (!a || a === 'mult') { uzen(okSzoveg(s)); return; }
    if (!erk || tav || s <= erk) {
      if (!erkezhet(s)) { uzen(okSzoveg(s)); return; }
      var szE = erkezesSzabaly(s);
      if (szE) { uzen(szE); return; }
      erk = s; tav = null; elo = null;
      uzen('Érkezés: ' + rovid(s) + ' Most válaszd ki a távozás napját.');
    } else {
      var u = utkozes(erk, s);
      if (u) { uzen('Ez az időszak nem választható: ' + rovid(u) + ' éjszakája foglalt. Válassz korábbi távozást, vagy másik érkezést.'); return; }
      var ej = kulonb(erk, s);
      if (ej < minEj()) { uzen('Legalább ' + minEj() + ' éjszakára foglalhatsz. Válassz későbbi távozást.'); return; }
      var szT = tavozasSzabaly(erk, s);
      if (szT) { uzen(szT); return; }
      tav = s; elo = null;
      uzen('Kiválasztva: ' + rovid(erk) + ' és ' + rovid(tav) + ' között, ' + ej + ' éjszaka.');
    }
    fokusz = s;
    jelol();
    idoszakKi();
    if (billBol) { var td = app.querySelector('td[data-d="' + s + '"]'); if (td) td.focus(); }
  }
  function torol() { erk = tav = elo = null; jelol(); idoszakKi(); uzen('A kijelölést töröltük.'); }

  /* ---------- billentyűzet: nyilak napot, Page Up és Page Down hónapot lép ---------- */
  function billentyu(e) {
    var td = e.target.closest('td[data-d]'); if (!td) return;
    var s = td.getAttribute('data-d'), uj = null;
    switch (e.key) {
      case 'ArrowRight': uj = hozza(s, 1); break;
      case 'ArrowLeft': uj = hozza(s, -1); break;
      case 'ArrowDown': uj = hozza(s, 7); break;
      case 'ArrowUp': uj = hozza(s, -7); break;
      case 'Home': uj = hozza(s, -hetnap(s)); break;
      case 'End': uj = hozza(s, 6 - hetnap(s)); break;
      case 'PageDown': case 'PageUp': {
        var b = bont(s), dm = e.key === 'PageDown' ? 1 : -1, t = new Date(Date.UTC(b.y, b.m + dm, 1));
        uj = iso(t.getUTCFullYear(), t.getUTCMonth(), Math.min(b.n, honapNap(t.getUTCFullYear(), t.getUTCMonth()))); break;
      }
      case 'Enter': case ' ': e.preventDefault(); valaszt(s, true); return;
      case 'Escape': if (erk) { e.preventDefault(); torol(); } return;
      default: return;
    }
    e.preventDefault();
    if (uj < ELSO) uj = ELSO;
    if (uj > UTOLSO) uj = UTOLSO;
    fokusz = uj;
    var t2 = lathatoTartomany();
    if (uj < t2[0] || uj > t2[1]) {
      var b2 = bont(uj), e0 = bont(ELSO), idx = (b2.y - e0.y) * 12 + (b2.m - e0.m);
      var regi = elt;
      elt = uj < t2[0] ? idx : idx - db + 1;
      elt = Math.max(0, Math.min(MAXHO - db, elt));
      rajz(elt - regi);
    } else roving();
    var cel = app.querySelector('td[data-d="' + uj + '"]'); if (cel) cel.focus();
  }

  function lapoz(ir, gomb) {
    var uj = Math.max(0, Math.min(MAXHO - db, elt + ir));
    if (uj === elt) return;
    elt = uj; rajz(ir);
    if (gomb && gomb.disabled) { var masik = app.querySelector(ir > 0 ? '.fg-elozo' : '.fg-kov'); if (masik) masik.focus(); }
  }

  /* asztalon 2 hónap, keskeny helyen 1: a naptár saját szélessége dönt */
  function meretez() {
    var szel = sec.querySelector('.fg-naptar').clientWidth;
    var uj = szel >= 600 ? 2 : 1;
    if (uj !== db) { db = uj; elt = Math.min(elt, MAXHO - db); if (adat) rajz(0); }
  }

  /* ---------- űrlap ---------- */
  var F = function (n) { return urlap.elements[n]; };
  function idoszakKi() {
    var box = urlap.querySelector('.fu-idoszak');
    if (!erk) { box.innerHTML = '<p class="fu-ures">Válaszd ki a naptárban az érkezés és a távozás napját.</p>'; arKer(); return; }
    var e = ora('erkezes', '14:00'), t = ora('tavozas', '10:00');
    var h = '<dl class="fu-ido"><div><dt>Érkezés</dt><dd>' + hosszu(erk) + ', ' + e + '-tól</dd></div>';
    if (tav) {
      var ej = kulonb(erk, tav);
      h += '<div><dt>Távozás</dt><dd>' + hosszu(tav) + ', ' + t + '-ig</dd></div><div class="fu-ej"><dt>Éjszakák</dt><dd>' + ej + ' éjszaka</dd></div>';
    } else h += '<div><dt>Távozás</dt><dd class="fu-var">válaszd ki a naptárban</dd></div>';
    h += '</dl><button type="button" class="fu-torol">Kijelölés törlése</button>';
    box.innerHTML = h;
    box.querySelector('.fu-torol').addEventListener('click', function () { torol(); var td = app.querySelector('td[tabindex="0"]'); if (td) td.focus(); });
    hibaTorol('idoszak');
    arKer();
  }

  /* rádiógomb-csoportok: a hibát a csoport kapja, a fókusz a kijelölt (vagy az első) gombra kerül */
  var CSOPORT = { kutya: 1, kozlekedes: 1, gyerekek: 1 };
  function radiok(n) { return n === 'gyerekek' ? urlap.querySelectorAll('.fu-kor-lista select') : urlap.querySelectorAll('input[name=' + n + ']'); }
  function hibaKi(mezo, szoveg) {
    var el = d.getElementById('hiba-' + mezo);
    var inp = mezo === 'idoszak' || CSOPORT[mezo] || !el ? null : F(mezo);
    /* a rejtett (feltételes) mezőnél vagy ismeretlen mezőnél az általános hibasor szól */
    if (el && el.parentElement.closest('[hidden]')) el = null;
    if (!el) { el = d.getElementById('hiba-altalanos'); inp = null; mezo = 'altalanos'; }
    var det = el.closest('details'); if (det) det.open = true;
    el.textContent = szoveg; el.hidden = false;
    if (mezo === 'idoszak') return urlap.querySelector('.fu-idoszak');
    if (CSOPORT[mezo]) {
      var rs = radiok(mezo); rs.forEach(function (r) { r.setAttribute('aria-invalid', 'true'); });
      if (mezo === 'gyerekek') { for (var i = 0; i < rs.length; i++) if (!rs[i].value) return rs[i]; return rs[0] || el; }
      return urlap.querySelector('input[name=' + mezo + ']:checked') || rs[0];
    }
    if (inp && inp.setAttribute) { inp.setAttribute('aria-invalid', 'true'); return inp; }
    return el;
  }
  function hibaTorol(mezo) {
    var el = d.getElementById('hiba-' + mezo); if (el) { el.hidden = true; el.textContent = ''; }
    if (CSOPORT[mezo]) { radiok(mezo).forEach(function (r) { r.removeAttribute('aria-invalid'); }); return; }
    var inp = F(mezo); if (inp && inp.removeAttribute) inp.removeAttribute('aria-invalid');
  }
  function mindTorol() { urlap.querySelectorAll('.fu-hiba').forEach(function (e) { e.hidden = true; e.textContent = ''; }); urlap.querySelectorAll('[aria-invalid]').forEach(function (e) { e.removeAttribute('aria-invalid'); }); }

  /* ---------- feltételes mezők: autók (autóval), gyerekenként életkor (van gyerek), a kutyáról (jön kutya) ---------- */
  function radioErtek(n) { var r = urlap.querySelector('input[name=' + n + ']:checked'); return r ? r.value : ''; }
  function gyerekSzam() { var n = +(F('gyerek').value || 0); return n > 0 && n % 1 === 0 ? Math.min(n, maxVendeg() || 17) : 0; }
  function felt(mezo, lat) {
    var box = d.getElementById('fu-' + mezo + '-mezo'); if (!box || box.hidden === !lat) return;
    box.hidden = !lat;
    if (!lat) hibaTorol(mezo);
  }
  function feltetelek() {
    felt('autok', radioErtek('kozlekedes') === 'auto');
    korok();
    felt('gyerekek', gyerekSzam() > 0);
    felt('kutyaInfo', radioErtek('kutya') === 'igen');
    if (w.hnRefresh) w.hnRefresh();
  }

  /* gyerekenként egy életkor-választó; a már kiválasztott életkorok megmaradnak */
  var KOR_OPC = '<option value="">Válassz</option><option value="0">1 év alatti</option>' + Array.apply(null, Array(17)).map(function (x, i) { return '<option value="' + (i + 1) + '">' + (i + 1) + ' éves</option>'; }).join('');
  function korok() {
    var lista = urlap.querySelector('.fu-kor-lista'), db = gyerekSzam(), van = lista.querySelectorAll('select');
    if (van.length === db) return;
    var regi = [].map.call(van, function (x) { return x.value; });
    var h = '';
    for (var i = 0; i < db; i++) h += '<p class="fu-kor"><label for="fu-kor-' + i + '">' + (i + 1) + '. gyerek</label><select id="fu-kor-' + i + '" aria-describedby="hiba-gyerekek">' + KOR_OPC + '</select></p>';
    lista.innerHTML = h + (arlista ? '<p class="fu-megj fu-kor-megj">' + w.hnAr.gyerekSzoveg(arlista) + '</p>' : '');
    lista.querySelectorAll('select').forEach(function (x, i) {
      if (regi[i] !== undefined) x.value = regi[i];
      x.addEventListener('change', function () { hibaTorol('gyerekek'); arKer(); });
    });
  }
  function eletkorok() { return [].map.call(urlap.querySelectorAll('.fu-kor-lista select'), function (x) { return x.value === '' ? null : +x.value; }); }
  function gyerekMax() {
    var mx = maxVendeg(); if (!mx) return;
    var fe = +F('felnott').value;
    F('felnott').max = mx;
    F('gyerek').max = Math.max(0, mx - (fe >= 1 ? Math.min(fe, mx) : 1));
  }

  /* ---------- az ár: a szerver számolja, a felület csak megmutatja ---------- */
  var arAll = 'ures', arAdat = null, arSor = 0, arIdo = 0;
  function arTest() {
    var fe = +F('felnott').value, ek = eletkorok();
    if (!erk || !tav || !(fe >= 1) || fe % 1 || ek.some(function (k) { return k === null; })) return null;
    return { erkezes: erk, tavozas: tav, felnott: fe, gyerekek: ek };
  }
  function arDoboz(h, all) {
    var sz = urlap.querySelector('.fu-ar');
    arAll = all; sz.setAttribute('data-allapot', all);
    sz.querySelector('.fu-ar-tart').innerHTML = h;
    var v = urlap.querySelector('.fu-vegleges');
    if (all === 'kesz') { v.innerHTML = 'Összesen <b>' + w.hnAr.ft(arAdat.osszesen) + '</b>, előleg ' + w.hnAr.ft(arAdat.eloleg); v.hidden = false; }
    else { v.hidden = true; v.textContent = ''; }
    if (all !== 'hiba') hibaTorol('ar');
    if (w.hnRefresh) w.hnRefresh();
  }
  function arKer() {
    if (!w.hnAr) { arDoboz('<p class="fu-ures">Az árat most nem tudjuk kiszámolni. Hívj minket: <a class="szoveg-link" href="tel:+36203726984">+36 20 372 6984</a></p>', 'hiba'); return; }
    var t = arTest();
    arSor++; arAdat = null; clearTimeout(arIdo);
    if (!t) {
      var mi = !erk || !tav ? 'Az árat a dátumok és a létszám megadása után mutatjuk.' : 'Válaszd ki minden gyerek életkorát, és megmutatjuk az árat.';
      arDoboz('<p class="fu-ures">' + mi + '</p>', 'ures');
      return;
    }
    var sorsz = arSor;
    arIdo = setTimeout(function () {
      arDoboz('<p class="fu-ures">Számoljuk az árat…</p>', 'tolt');
      w.hnAr.szamol(t).then(function (v) {
        if (sorsz !== arSor) return;
        if (v.ok) { arAdat = v.ar; arDoboz(arHTML(v.ar), 'kesz'); return; }
        /* az időszakra szóló hiba lehet, hogy közben foglalt lett: friss naptár, és ha ütközik, ugyanaz az út, mint a 409-nél */
        if (v.hiba && (v.mezo === 'erkezes' || v.mezo === 'tavozas' || v.mezo === 'idoszak')) {
          var e0 = t.erkezes, t0 = t.tavozas;
          betolt(function (a) {
            if (!a || sorsz !== arSor || erk !== e0 || tav !== t0) return;
            atvesz(a);
            if (utkozes(erk, tav)) { foglaltLett(v.hiba, false); return; }
            rajz(0);
          });
        }
        arDoboz('<p class="fu-ar-hiba" tabindex="-1">' + (v.hiba ? esc(v.hiba) : 'Az árat most nem sikerült kiszámolni. Próbáld újra pár perc múlva, vagy hívj minket: <a class="szoveg-link" href="tel:+36203726984">+36 20 372 6984</a>') + '</p>', 'hiba');
      });
    }, 220);
  }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  var TIPUS = { hetkoznap: 'hétközi ár', hetvege: 'hétvégi ár' };
  function tipusNev(e) { return e.tipus === 'kiemelt' ? e.idoszak : TIPUS[e.tipus]; }
  function arHTML(a) {
    var ft = w.hnAr.ft, ej = a.ejszakak;
    var lista = '<ol class="fu-ejek">' + ej.map(function (e) {
      return '<li><span>' + rovid(e.datum) + ', ' + NAPT[hetnap(e.datum)] + '</span><i class="fu-tip fu-tip-' + e.tipus + '">' + esc(tipusNev(e)) + '</i><b>' + ft(e.ar) + '</b></li>';
    }).join('') + '</ol>';
    var h = ej.length > 7
      ? '<details class="fu-bontas"><summary>' + ej.length + ' éjszaka, éjszakánként</summary>' + lista + '</details>'
      : lista;
    h += '<dl class="fu-osszeg">';
    if (a.gyerekFelar > 0) h += '<div><dt>Gyerekár</dt><dd>' + ft(a.gyerekFelar) + '</dd></div>';
    h += '<div class="fu-ossz"><dt>Összesen</dt><dd>' + ft(a.osszesen) + '</dd></div>';
    h += '<div><dt>Előleg' + (a.elolegSzazalek !== null ? ' (' + a.elolegSzazalek + '%)' : '') + '<small>a foglalás utáni 1 munkanapon belül</small></dt><dd>' + ft(a.eloleg) + '</dd></div>';
    h += '<div><dt>Maradék<small>érkezéskor</small></dt><dd>' + ft(a.maradek) + '</dd></div></dl>';
    return h;
  }

  /* a kiválasztott időszak közben foglalt lett: a naptár már friss adattal rajzol, a kijelölés törlődik, az adatok maradnak */
  function foglaltLett(szov, fokuszal) {
    erk = tav = elo = null;
    rajz(0);
    idoszakKi();
    uzen('A naptárt frissítettük, a kijelölést töröltük.');
    var c = hibaKi('idoszak', szov);
    if (fokuszal && c && c.focus) c.focus();
  }

  function emailTiszta(v) { return v.trim().replace(/\.+$/, ''); }
  /* a hibák a mezők sorrendjében: az első hibás mező kapja a fókuszt */
  function ellenoriz(hiSz) {
    var h = [];
    if (!erk || !tav) h.push(['idoszak', hiSz || (erk ? 'Válaszd ki a távozás napját is a naptárban.' : 'Válaszd ki a naptárban az érkezés és a távozás napját.')]);
    if (!/^(1[4-9]|2[0-3]):(00|30)$/.test(F('erkezesIdo').value)) h.push(['erkezesIdo', 'Válaszd ki, nagyjából hánykor érkeztek.']);
    var koz = radioErtek('kozlekedes');
    if (!koz) h.push(['kozlekedes', 'Válaszd ki, hogyan érkeztek.']);
    else if (koz === 'auto') { var au = +F('autok').value; if (!(au >= 1 && au <= 4) || au % 1) h.push(['autok', 'Az autók száma 1 és 4 között lehet. Ha többen jöttök, írd meg az üzenetben.']); }
    var fe = +F('felnott').value, gy = +(F('gyerek').value || 0), mx = maxVendeg();
    if (!(fe >= 1) || fe % 1) h.push(['felnott', 'Legalább 1 felnőtt kell.']);
    if (!(gy >= 0) || gy % 1) h.push(['gyerek', 'A gyerekek számát egész számmal add meg.']);
    else if (mx && fe + gy > mx) h.push(['gyerek', 'A házban legfeljebb ' + mx + ' vendég fér el.']);
    else if (eletkorok().some(function (k) { return k === null; })) h.push(['gyerekek', 'Válaszd ki minden gyerek életkorát.']);
    if (radioErtek('kutya') === 'igen' && !F('kutyaInfo').value.trim()) h.push(['kutyaInfo', 'Írd meg, hány kutya jön, és mekkora.']);
    if (!F('nev').value.trim()) h.push(['nev', 'Add meg a neved.']);
    var em = emailTiszta(F('email').value);
    if (!em) h.push(['email', 'Add meg az e-mail-címed.']);
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(em)) h.push(['email', 'Ez az e-mail-cím nem tűnik teljesnek. Például: nev@gmail.com']);
    var tel = F('telefon').value.replace(/[\s()\-\/]/g, '');
    if (!tel) h.push(['telefon', 'Add meg a telefonszámod.']);
    else if (!/^\+?\d{7,15}$/.test(tel)) h.push(['telefon', 'Ez a telefonszám nem tűnik teljesnek. Például: +36 20 123 4567']);
    if (!F('adatkezeles').checked) h.push(['adatkezeles', 'A foglaláshoz ehhez hozzá kell járulnod.']);
    if (!F('aszf').checked) h.push(['aszf', 'A foglaláshoz fogadd el az ÁSZF-et és a lemondási feltételeket.']);
    if (!h.length && arAll !== 'kesz') {
      if (arAll === 'hiba' && urlap.querySelector('.fu-ar-hiba')) h.push(['arHiba', '']);
      else h.push(['ar', arAll === 'tolt' ? 'Még számoljuk az árat. Pár másodperc, és foglalhatsz.' : 'Foglalás előtt látnod kell az árat. Ellenőrizd a dátumokat és a létszámot.']);
    }
    return h;
  }

  var kuldes = false;
  function bekuld(e) {
    e.preventDefault();
    if (kuldes) return;
    /* ha az időszakot azért töröltük, mert közben foglalt lett, a konkrét ok marad kint */
    var hi = d.getElementById('hiba-idoszak'), hiSz = !erk && hi && !hi.hidden ? hi.textContent : '';
    mindTorol();
    var h = ellenoriz(hiSz);
    if (h.length) { var elso = null; h.forEach(function (x) { var c = x[0] === 'arHiba' ? urlap.querySelector('.fu-ar-hiba') : hibaKi(x[0], x[1]); if (!elso) elso = c; }); if (elso && elso.focus) elso.focus(); return; }
    var kutya = radioErtek('kutya') === 'igen', koz = radioErtek('kozlekedes');
    var test = {
      nev: F('nev').value.trim(), email: emailTiszta(F('email').value), telefon: F('telefon').value.trim(),
      erkezes: erk, tavozas: tav, erkezesIdo: F('erkezesIdo').value,
      kozlekedes: koz, autok: koz === 'auto' ? +F('autok').value : null,
      felnott: +F('felnott').value, gyerekek: eletkorok(),
      kutya: kutya, kutyaInfo: kutya ? F('kutyaInfo').value.trim() : '',
      alkalom: F('alkalom').value.trim(), uzenet: F('uzenet').value.trim(),
      szamlazasNev: F('szamlazasNev').value.trim(), szamlazasCim: F('szamlazasCim').value.trim(),
      adatkezeles: true, aszf: F('aszf').checked, weboldal: F('weboldal').value
    };
    var gomb = urlap.querySelector('button[type=submit]'), gSz = gomb.textContent;
    kuldes = true; gomb.disabled = true; gomb.textContent = 'Foglalás…'; urlap.setAttribute('aria-busy', 'true');
    var vissza = function () { kuldes = false; gomb.disabled = false; gomb.textContent = gSz; urlap.removeAttribute('aria-busy'); };
    var altal = 'A foglalást most nem sikerült elküldeni. Próbáld újra pár perc múlva, vagy hívj minket: +36 20 372 6984.';
    fetch('/api/foglalas', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(test) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { st: r.status, j: j || {} }; }); })
      .then(function (v) {
        vissza();
        if (v.st === 201 && v.j && v.j.azonosito) { siker(v.j, test); return; }
        var szov = typeof v.j.hiba === 'string' && v.j.hiba ? v.j.hiba : altal;
        var mezo = typeof v.j.mezo === 'string' ? v.j.mezo : 'altalanos';
        if (mezo === 'erkezes' || mezo === 'tavozas') mezo = 'idoszak';
        if (mezo === 'gyerek' || mezo === 'gyerekEletkor') mezo = 'gyerekek';
        if (v.st === 409) {
          mezo = 'idoszak';
          if (!(typeof v.j.hiba === 'string' && v.j.hiba)) szov = 'Ezt az időszakot közben valaki lefoglalta. Frissítettük a naptárt, válassz másik időpontot.';
          /* közben foglalt lett: friss naptár, a kijelölés törölve, az adatok maradnak */
          betolt(function (a) { if (a) { atvesz(a); if (erk && tav && utkozes(erk, tav)) foglaltLett(szov, false); else rajz(0); } });
        }
        var c = hibaKi(/^[A-Za-z]+$/.test(mezo) ? mezo : 'altalanos', szov);
        if (c && c.focus) c.focus();
      })
      .catch(function () { vissza(); var c = hibaKi('altalanos', altal); if (c && c.focus) c.focus(); });
  }

  function siker(j, t) {
    var ej = kulonb(t.erkezes, t.tavozas), ft = w.hnAr ? w.hnAr.ft : function (n) { return n + ' Ft'; };
    /* a szerver összege a hiteles; ha nem küld összeget, a foglalás nem azonnali, ezért a válasz üzenetét mutatjuk */
    var vegleges = typeof j.osszesen === 'number';
    var ossz = vegleges ? j.osszesen : null, elo = typeof j.eloleg === 'number' ? j.eloleg : null;
    var hat = typeof j.elolegHatarido === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(j.elolegHatarido) ? j.elolegHatarido : null;
    var h = '<div class="fu-siker" tabindex="-1"><h3 class="fu-cim">' + (vegleges ? 'Már csak az előleg van hátra' : 'Megkaptuk a foglalásodat') + '</h3>' +
      (vegleges ? '<p>A napokat lefoglaltuk. A foglalásod az előleg beérkezésével válik véglegessé. A részleteket és a fizetés módját e-mailben is elküldtük ide: <b class="fu-s-mail"></b></p>' : '<p class="fu-s-uz"></p><p>E-mail címed: <b class="fu-s-mail"></b></p>') +
      '<dl class="fu-ido"><div><dt>Foglalás</dt><dd class="fu-s-az"></dd></div><div><dt>Érkezés</dt><dd>' + hosszu(t.erkezes) + ', várhatóan ' + t.erkezesIdo + '</dd></div><div><dt>Távozás</dt><dd>' + hosszu(t.tavozas) + ', ' + ora('tavozas', '10:00') + '-ig</dd></div><div class="fu-ej"><dt>Éjszakák</dt><dd>' + ej + ' éjszaka</dd></div></dl>';
    if (typeof ossz === 'number') {
      h += '<dl class="fu-osszeg"><div class="fu-ossz"><dt>Összesen</dt><dd>' + ft(ossz) + '</dd></div>';
      if (typeof elo === 'number') h += '<div class="fu-elo"><dt>Előleg<small>' + (hat ? 'határidő: ' + hosszu(hat) : 'a foglalás utáni 1 munkanapon belül') + '</small></dt><dd>' + ft(elo) + '</dd></div><div><dt>Maradék<small>érkezéskor</small></dt><dd>' + ft(ossz - elo) + '</dd></div>';
      h += '</dl>';
    }
    if (vegleges) h += '<div class="fu-fizet"><h4>Így fizetheted az előleget</h4><dl>' +
      '<div><dt>Átutalással</dt><dd>Raiffeisen Bank, kedvezményezett: Rákosa Péter<br>Számlaszám: <span class="fu-szamla-szam">12072552-02028841-00100000</span><br>Közlemény: a foglalás azonosítója</dd></div>' +
      '<div><dt>SZÉP-kártyával</dt><dd>A kártyád kibocsátójának (OTP, K&amp;H vagy MBH) honlapján keresd meg a HappyNest Vendégházat, és ott fizesd be az előleget.</dd></div>' +
      '</dl><p class="fu-megj">A maradékot érkezéskor fizetheted készpénzzel, átutalással vagy SZÉP-kártyával.</p></div>';
    h += '<p class="fu-megj">A lemondási feltételeket az <a class="szoveg-link" href="aszf.html#lemondas">ÁSZF-ben</a> találod.</p>' +
      '<p class="fu-megj fu-tel">Kérdésed van? Hívj minket: <a href="tel:+36203726984">+36 20 372 6984</a></p></div>';
    urlap.innerHTML = h;
    urlap.querySelector('.fu-s-az').textContent = String(j.azonosito);
    urlap.querySelector('.fu-s-mail').textContent = t.email;
    if (!vegleges) urlap.querySelector('.fu-s-uz').textContent = typeof j.uzenet === 'string' ? j.uzenet : '';
    var s = urlap.querySelector('.fu-siker');
    s.focus({ preventScroll: true });
    if (w.lenis && !reduce) w.lenis.scrollTo(s, { offset: -120 }); else s.scrollIntoView({ block: 'nearest' });
    /* a frissen lefoglalt napok a naptárban is foglaltak legyenek */
    betolt(function (a) { if (a) { atvesz(a); erk = tav = elo = null; rajz(0); uzen(''); } });
    if (w.hnRefresh) w.hnRefresh();
  }

  urlap.addEventListener('submit', bekuld);
  ['nev', 'email', 'telefon', 'felnott', 'gyerek', 'uzenet', 'adatkezeles', 'aszf', 'erkezesIdo', 'autok', 'kutyaInfo', 'alkalom', 'szamlazasNev', 'szamlazasCim'].forEach(function (n) {
    var el = F(n); if (!el) return;
    el.addEventListener('input', function () { hibaTorol(n); });
    el.addEventListener('change', function () { hibaTorol(n); });
  });
  ['kutya', 'kozlekedes'].forEach(function (n) { radiok(n).forEach(function (r) { r.addEventListener('change', function () { hibaTorol(n); feltetelek(); }); }); });
  var letszam = function () { hibaTorol('gyerekek'); gyerekMax(); feltetelek(); arKer(); };
  F('gyerek').addEventListener('input', letszam);
  F('felnott').addEventListener('input', letszam);
  urlap.querySelector('.fu-szamla').addEventListener('toggle', function () { if (w.hnRefresh) w.hnRefresh(); });

  /* ---------- indulás ---------- */
  betolt(function (a) {
    if (!a) { allit('hiba'); return; }
    atvesz(a);
    gyerekMax();
    allit('kesz');
    feltetelek();
    vaz();
    meretez();
    rajz(0);
    idoszakKi();
    if (w.hnAr) w.hnAr.arlista.then(function (al) {
      if (!al) return;
      arlista = al; gyerekMax();
      var l = urlap.querySelector('.fu-kor-lista'); if (!l) return;
      var m = l.querySelector('.fu-kor-megj'); if (m) m.remove();
      if (gyerekSzam() > 0) l.insertAdjacentHTML('beforeend', '<p class="fu-megj fu-kor-megj">' + w.hnAr.gyerekSzoveg(al) + '</p>');
    });
    if (w.ResizeObserver) new ResizeObserver(function () { meretez(); }).observe(sec.querySelector('.fg-naptar'));
    else w.addEventListener('resize', meretez);
  });
})();
