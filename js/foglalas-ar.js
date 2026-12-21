/* HappyNest Vendégház · árlista és árszámítás a foglalási oldalon
   Az ár kizárólag a szerverről jön: GET /api/arlista (a tábla) és POST /api/ar (a kiválasztott napok ára).
   Ha a szerver nem válaszol, a tábla helyén nem jelenik meg régi vagy kitalált ár. */
(function () {
  'use strict';
  var w = window, d = document;

  var NBSP = '\u00a0';
  function ft(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP) + NBSP + 'Ft'; }
  function egesz(v) { return typeof v === 'number' && isFinite(v) && v >= 0 && Math.floor(v) === v; }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* ---------- hívás időkorláttal ---------- */
  function hiv(url, opts, ms) {
    if (location.protocol === 'file:' || !w.fetch) return Promise.resolve({ st: 0, j: null });
    var ctl = w.AbortController ? new AbortController() : null;
    var t = setTimeout(function () { if (ctl) ctl.abort(); }, ms || 8000);
    opts = opts || {};
    opts.cache = 'no-store';
    opts.headers = Object.assign({ Accept: 'application/json' }, opts.headers || {});
    if (ctl) opts.signal = ctl.signal;
    return fetch(url, opts)
      .then(function (r) { return r.json().catch(function () { return null; }).then(function (j) { return { st: r.status, j: j }; }); })
      .catch(function () { return { st: 0, j: null }; })
      .then(function (v) { clearTimeout(t); return v; });
  }

  /* kiemelt időszak (ünnep, szünet): név, első és utolsó éjszaka, ár minden létszámra; ami hiányos, kimarad */
  var DATUM_RE = /^\d{4}-\d{2}-\d{2}$/;
  function kiemeltJo(lista, max) {
    if (!Array.isArray(lista)) return [];
    return lista.filter(function (k) {
      if (!k || typeof k.nev !== 'string' || !k.nev || !DATUM_RE.test(k.tol) || !DATUM_RE.test(k.ig) || k.ig < k.tol || !k.ar) return false;
      for (var f = 1; f <= max; f++) if (!egesz(k.ar[f]) || !k.ar[f]) return false;
      return k.minEj === null || k.minEj === undefined || (egesz(k.minEj) && k.minEj >= 1);
    }).map(function (k) { return { nev: k.nev, tol: k.tol, ig: k.ig, ar: k.ar, minEj: egesz(k.minEj) ? k.minEj : null }; });
  }

  /* ---------- árlista: csak hiánytalan, ellentmondásmentes adatot fogadunk el ---------- */
  function arlistaJo(a) {
    if (!a || typeof a !== 'object' || !egesz(a.maxVendeg) || a.maxVendeg < 1) return null;
    if (!a.hetkoznap || !a.hetvege || !a.gyerek) return null;
    for (var f = 1; f <= a.maxVendeg; f++) {
      if (!egesz(a.hetkoznap[f]) || !egesz(a.hetvege[f]) || !a.hetkoznap[f] || !a.hetvege[f]) return null;
    }
    var g = a.gyerek;
    if (!egesz(g.ingyenesIg) || !egesz(g.felarIg) || !egesz(g.felar) || g.felarIg < g.ingyenesIg) return null;
    if (g.egyseg !== 'ej' && g.egyseg !== 'tartozkodas') return null;
    if (!egesz(a.elolegSzazalek) || a.elolegSzazalek > 100) return null;
    return {
      maxVendeg: a.maxVendeg, hetkoznap: a.hetkoznap, hetvege: a.hetvege,
      gyerek: { ingyenesIg: g.ingyenesIg, felarIg: g.felarIg, felar: g.felar, egyseg: g.egyseg, fonekSzamit: !!(g.fonekSzamit || g.gyerekFonek) },
      elolegSzazalek: a.elolegSzazalek, kutyaFelar: egesz(a.kutyaFelar) ? a.kutyaFelar : null,
      hetvegeEgyutt: a.hetvegeEgyutt === true, kiemelt: kiemeltJo(a.kiemelt, a.maxVendeg)
    };
  }

  /* a gyerek-szabály egy mondatban, a foglalási űrlap is ezt írja ki */
  function gyerekSzoveg(a) {
    var g = a.gyerek, t = [];
    t.push(g.ingyenesIg + NBSP + 'éves korig ingyenes');
    if (g.felarIg > g.ingyenesIg && g.felar > 0) {
      t.push((g.ingyenesIg + 1) + '-' + g.felarIg + NBSP + 'évesig ' + ft(g.felar) + (g.egyseg === 'ej' ? ' éjszakánként' : ' a teljes tartózkodásra'));
    }
    t.push((g.felarIg + 1) + NBSP + 'évestől felnőttnek számít');
    return t.join(', ') + '.';
  }

  /* rövid dátum az időszakhoz: „dec. 23-26. éjszakái”, „dec. 31. éjszakája”, „dec. 30.-jan. 2. éjszakái” */
  var HO = ['jan.', 'febr.', 'márc.', 'ápr.', 'máj.', 'jún.', 'júl.', 'aug.', 'szept.', 'okt.', 'nov.', 'dec.'];
  function idoszakSzoveg(k) {
    var t = k.tol.split('-'), i = k.ig.split('-'), th = HO[+t[1] - 1], ih = HO[+i[1] - 1];
    if (k.tol === k.ig) return th + NBSP + (+t[2]) + '. éjszakája';
    if (t[0] === i[0] && t[1] === i[1]) return th + NBSP + (+t[2]) + '-' + (+i[2]) + '. éjszakái';
    return th + NBSP + (+t[2]) + '.-' + ih + NBSP + (+i[2]) + '. éjszakái';
  }
  /* a létszám szerinti ár csoportosítva: „1-2 fő 70 000 Ft, 3 fő 80 000 Ft” */
  function kiemeltArSzoveg(k, max) {
    var t = [], f = 1;
    while (f <= max) {
      var v = f;
      while (v + 1 <= max && k.ar[v + 1] === k.ar[f]) v++;
      t.push((v > f ? f + '-' + v : f) + NBSP + 'fő ' + ft(k.ar[f]));
      f = v + 1;
    }
    return t.join(', ') + ' éjszakánként';
  }
  function kiemeltHTML(a) {
    if (!a.kiemelt.length) return '';
    return '<p class="al-kiemelt-cim">Kiemelt időszakok</p><ul class="al-megj al-kiemelt">' + a.kiemelt.map(function (k) {
      return '<li><b>' + esc(k.nev) + '</b><span>' + idoszakSzoveg(k) + ': ' + kiemeltArSzoveg(k, a.maxVendeg) + '.' +
        (k.minEj > 1 ? ' Legalább ' + k.minEj + NBSP + 'éjszakára foglalható.' : '') + '</span></li>';
    }).join('') + '</ul>';
  }

  function tablaHTML(a) {
    var sorok = [], f = 1;
    while (f <= a.maxVendeg) {
      var t = f;
      while (t + 1 <= a.maxVendeg && a.hetkoznap[t + 1] === a.hetkoznap[f] && a.hetvege[t + 1] === a.hetvege[f]) t++;
      sorok.push('<tr><th scope="row">' + (t > f ? f + '-' + t : f) + NBSP + 'fő</th><td>' + ft(a.hetkoznap[f]) + '</td><td>' + ft(a.hetvege[f]) + '</td></tr>');
      f = t + 1;
    }
    var g = a.gyerek;
    var fo = g.fonekSzamit ? ' Az ingyenes korú gyerek nem számít bele a fős árba.' : ' A ' + (g.felarIg + 1) + NBSP + 'év alatti gyerek nem számít bele a fős árba.';
    var megj = '<li><b>Gyerek</b><span>' + esc(gyerekSzoveg(a) + fo) + ' A házban legfeljebb ' + a.maxVendeg + NBSP + 'vendég lehet, a gyerekekkel együtt.</span></li>';
    if (a.kutyaFelar !== null) megj += '<li><b>Kutya</b><span>' + (a.kutyaFelar === 0 ? 'ingyen jöhet.' : ft(a.kutyaFelar) + '.') + '</span></li>';
    megj += '<li><b>Előleg</b><span>' + a.elolegSzazalek + '%, a foglalás utáni 1 munkanapon belül. A maradékot érkezéskor fizeted.</span></li>';
    megj += '<li><b>Fizetés</b><span>készpénz, átutalás vagy SZÉP-kártya (OTP, K&amp;H, MBH). SZÉP-kártyával az előleget a kártyád kibocsátójának honlapján fizeted: ott keresd meg a HappyNest Vendégházat.</span></li>';
    return '<table class="al-tabla"><caption class="sr">A ház ára éjszakánként, a létszám szerint</caption>' +
      '<thead><tr><th scope="col">Létszám</th><th scope="col">Hétköznap<small>vasárnaptól csütörtökig, éjszakánként</small></th><th scope="col">Hétvége<small>péntek és szombat éjszaka</small></th></tr></thead>' +
      '<tbody>' + sorok.join('') + '</tbody></table>' + kiemeltHTML(a) + '<ul class="al-megj">' + megj + '</ul>';
  }

  var arlistaIgeret = hiv('/api/arlista', { method: 'GET' }, 8000).then(function (v) { return v.st === 200 ? arlistaJo(v.j) : null; });

  var sec = d.querySelector('.arlista');
  arlistaIgeret.then(function (a) {
    if (!sec) return;
    if (a) { sec.querySelector('.al-tart').innerHTML = tablaHTML(a); sec.setAttribute('data-allapot', 'kesz'); }
    else sec.setAttribute('data-allapot', 'hiba');
    /* „Jó tudni”: a hétvégi sor csak akkor látszik, ha az admin bekapcsolta a szabályt */
    [].forEach.call(d.querySelectorAll('[data-hetvege-sor]'), function (el) { el.hidden = !(a && a.hetvegeEgyutt); });
    if (w.hnRefresh) w.hnRefresh();
  });

  /* ---------- a kiválasztott napok ára ----------
     A hibát két alakban is kaphatjuk: 400 {hiba, mezo} vagy 200 {ervenyes:false, hiba, mezo}. */
  function arJo(j) {
    if (!j || !Array.isArray(j.ejszakak) || !j.ejszakak.length || !egesz(j.osszesen) || !egesz(j.eloleg) || !egesz(j.maradek)) return null;
    var ok = j.ejszakak.every(function (e) {
      return e && DATUM_RE.test(e.datum) && egesz(e.ar) &&
        (e.tipus === 'hetkoznap' || e.tipus === 'hetvege' || (e.tipus === 'kiemelt' && typeof e.idoszak === 'string' && e.idoszak !== ''));
    });
    if (!ok) return null;
    return { ejszakak: j.ejszakak, gyerekFelar: egesz(j.gyerekFelar) ? j.gyerekFelar : 0, osszesen: j.osszesen, eloleg: j.eloleg, maradek: j.maradek, elolegSzazalek: egesz(j.elolegSzazalek) ? j.elolegSzazalek : null };
  }
  function szamol(test) {
    return hiv('/api/ar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(test) }, 8000).then(function (v) {
      var j = v.j || {};
      if (v.st === 200 && j.ervenyes !== false) { var a = arJo(j); if (a) return { ok: true, ar: a }; }
      if ((v.st === 200 && j.ervenyes === false) || v.st === 400) {
        return { ok: false, hiba: typeof j.hiba === 'string' && j.hiba ? j.hiba : null, mezo: typeof j.mezo === 'string' ? j.mezo : null };
      }
      return { ok: false, hiba: null, mezo: null };
    });
  }

  w.hnAr = { arlista: arlistaIgeret, szamol: szamol, ft: ft, gyerekSzoveg: gyerekSzoveg };
})();
