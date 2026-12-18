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
      elolegSzazalek: a.elolegSzazalek, kutyaFelar: egesz(a.kutyaFelar) ? a.kutyaFelar : null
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
      '<tbody>' + sorok.join('') + '</tbody></table><ul class="al-megj">' + megj + '</ul>';
  }

  var arlistaIgeret = hiv('/api/arlista', { method: 'GET' }, 8000).then(function (v) { return v.st === 200 ? arlistaJo(v.j) : null; });

  var sec = d.querySelector('.arlista');
  arlistaIgeret.then(function (a) {
    if (!sec) return;
    if (a) { sec.querySelector('.al-tart').innerHTML = tablaHTML(a); sec.setAttribute('data-allapot', 'kesz'); }
    else sec.setAttribute('data-allapot', 'hiba');
    if (w.hnRefresh) w.hnRefresh();
  });

  /* ---------- a kiválasztott napok ára ----------
     A hibát két alakban is kaphatjuk: 400 {hiba, mezo} vagy 200 {ervenyes:false, hiba, mezo}. */
  function arJo(j) {
    if (!j || !Array.isArray(j.ejszakak) || !j.ejszakak.length || !egesz(j.osszesen) || !egesz(j.eloleg) || !egesz(j.maradek)) return null;
    var ok = j.ejszakak.every(function (e) { return e && /^\d{4}-\d{2}-\d{2}$/.test(e.datum) && (e.tipus === 'hetkoznap' || e.tipus === 'hetvege') && egesz(e.ar); });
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
