/* HappyNest Vendégház · 2. koncepció · oldal-motor
   Lenis (saját rAF) + GSAP ScrollTrigger. A tartalom GSAP nélkül is teljes; a mozgás csak ráadás. */
(function () {
  'use strict';
  var w = window, d = document, html = d.documentElement;
  var q = new URLSearchParams(location.search);
  if (q.get('motion') === '1') sessionStorage.setItem('hn-motion', '1');
  if (q.get('motion') === '0') sessionStorage.removeItem('hn-motion');
  var reduce = w.matchMedia('(prefers-reduced-motion: reduce)').matches && sessionStorage.getItem('hn-motion') !== '1';
  var hasG = typeof w.gsap !== 'undefined' && typeof w.ScrollTrigger !== 'undefined';
  if (hasG) gsap.registerPlugin(ScrollTrigger);

  /* ---------- Lenis ---------- */
  var lenis = null;
  if (!reduce && typeof w.Lenis !== 'undefined') {
    try {
      lenis = new Lenis({ smoothWheel: true, syncTouch: false, lerp: 0.1 });
      (function raf(t) { lenis.raf(t); requestAnimationFrame(raf); })(performance.now());
      if (hasG) lenis.on('scroll', ScrollTrigger.update);
    } catch (e) { lenis = null; }
  }
  w.lenis = lenis;

  /* idle-refresh: csak görgetés-csendben */
  var lastScroll = 0, refreshT = null, tries = 0;
  w.addEventListener('scroll', function () { lastScroll = Date.now(); }, { passive: true });
  function queueRefresh() {
    if (!hasG) { meres(); return; }
    clearTimeout(refreshT);
    refreshT = setTimeout(function () {
      if (Date.now() - lastScroll < 500 && tries < 40) { tries++; queueRefresh(); return; }
      tries = 0; ScrollTrigger.refresh(); meres();
    }, 180);
  }
  w.hnRefresh = queueRefresh;
  if (hasG) ScrollTrigger.config({ ignoreMobileResize: true });
  w.addEventListener('load', queueRefresh);
  if (d.fonts && d.fonts.ready) d.fonts.ready.then(queueRefresh);
  setTimeout(queueRefresh, 2500); setTimeout(queueRefresh, 6000);
  d.querySelectorAll('img[loading=lazy]').forEach(function (im) { if (!im.complete) im.addEventListener('load', queueRefresh, { once: true }); });

  /* ---------- napszak-világok: a háttér a görgetéssel úszik (szín, nem mozgás: reduced-motion alatt is) ---------- */
  var VIL = {
    nap: ['#E8EAD3', '#22251C', '#4C5040', '#6E5310'],
    este: ['#2B231F', '#F0E6D8', '#C9B9A6', '#E3B04B'],
    ej: ['#191A29', '#E6E4EF', '#ABA8BF', '#E3B04B'],
    reggel: ['#DDE2D9', '#22251C', '#4C5040', '#6E5310']
  };
  function hex2lin(h) { var n = parseInt(h.slice(1), 16), c = [(n >> 16) & 255, (n >> 8) & 255, n & 255]; return c.map(function (v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); }
  function lin2oklab(c) {
    var l = Math.cbrt(0.4122214708 * c[0] + 0.5363325363 * c[1] + 0.0514459929 * c[2]);
    var m = Math.cbrt(0.2119034982 * c[0] + 0.6806995451 * c[1] + 0.1073969566 * c[2]);
    var s = Math.cbrt(0.0883024619 * c[0] + 0.2817188376 * c[1] + 0.6299787005 * c[2]);
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  }
  function oklab2hex(o) {
    var l = Math.pow(o[0] + 0.3963377774 * o[1] + 0.2158037573 * o[2], 3), m = Math.pow(o[0] - 0.1055613458 * o[1] - 0.0638541728 * o[2], 3), s = Math.pow(o[0] - 0.0894841775 * o[1] - 1.2914855480 * o[2], 3);
    var c = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
    return '#' + c.map(function (v) { v = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; v = Math.round(Math.min(1, Math.max(0, v)) * 255); return (v < 16 ? '0' : '') + v.toString(16); }).join('');
  }
  var LAB = {};
  Object.keys(VIL).forEach(function (k) { LAB[k] = VIL[k].map(function (h) { return lin2oklab(hex2lin(h)); }); });
  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

  var szek = [].slice.call(d.querySelectorAll('main [data-vilag], .lab[data-vilag]'));
  var hatarok = [];
  var mutato = d.querySelector('.mutato');
  var fej = d.querySelector('.fej');
  // A szekciók saját, opálos hátterűek: a napszak a szekció-határon éles éllel vált (nem olvad
  // a világos a sötétbe, így átmenet közben sincs szürke szöveg szürke háttéren). A JS csak a
  // napszak-mutatót és a fejléc színét követi.
  function meres() {
    hatarok = szek.map(function (s) { var r = s.getBoundingClientRect(), y = r.top + w.scrollY; return { el: s, top: y, bot: y + r.height, v: s.getAttribute('data-vilag') }; });
    vilag();
  }
  var utolso = '';
  function vilag() {
    if (!hatarok.length) return;
    var vh = w.innerHeight, mid = w.scrollY + vh * 0.55, i = 0;
    for (var k = 0; k < hatarok.length; k++) { if (mid >= hatarok[k].top) i = k; }
    var a = hatarok[i], b = hatarok[i + 1], t = 0;
    var sav = Math.min(vh * 0.32, (a.bot - a.top) * 0.3);
    if (b && a.v !== b.v && mid > a.bot - sav) t = Math.min(1, (mid - (a.bot - sav)) / sav);
    t = t * t * (3 - 2 * t);
    var A = LAB[a.v] || LAB.nap, B = b ? (LAB[b.v] || A) : A;
    // A háttér úszik, a szöveg nem: a betűszín mindig annak a világnak a készlete,
    // amelyik az aktuális háttéren jobban olvasható (így átmenet közben sincs szürke a szürkén).
    var bgL = t ? mix(A[0], B[0], t) : A[0];
    var S = A;
    if (t) { var dA = Math.abs(A[1][0] - bgL[0]), dB = Math.abs(B[1][0] - bgL[0]); S = dB > dA ? B : A; }
    var cs = [oklab2hex(bgL), oklab2hex(S[1]), oklab2hex(S[2]), oklab2hex(S[3])];
    var kulcs = cs.join();
    if (kulcs !== utolso) {
      utolso = kulcs;
      var st = fej ? fej.style : null;
      var most = (mid < a.bot ? a : (b || a));
      var M = LAB[most.v] || LAB.nap;
      if (st) { st.setProperty('--bg', oklab2hex(M[0])); st.setProperty('--ink', oklab2hex(M[1])); st.setProperty('--ink2', oklab2hex(M[2])); st.setProperty('--akc', oklab2hex(M[3])); }
      /* a fix napszak-mutató a látható háttér színeit kapja, különben sötét a sötéten */
      html.classList.toggle('vk-sotet', M[1][0] > 0.6);
    }
    if (mutato) {
      var nev = (t < 0.5 ? a.v : b.v);
      /* a mutató színe a közvetlenül alatta lévő szekcióé (fix, a képernyő közepén áll), különben sötét a sötéten */
      var my = w.scrollY + vh * 0.5, mi = 0;
      for (var q = 0; q < hatarok.length; q++) { if (my >= hatarok[q].top) mi = q; }
      var alatta = hatarok[mi], MM = LAB[alatta.v] || LAB.nap, mk = alatta.v + mi;
      if (mutato._k !== mk) { mutato._k = mk; mutato.style.setProperty('--ink', oklab2hex(MM[1])); mutato.style.setProperty('--ink2', oklab2hex(MM[2])); mutato.style.setProperty('--akc', oklab2hex(MM[3])); }
      /* a láblécben a mutató eltűnik: a lábléc nem napszak, ne ugorjon vissza éjjelre */
      var labon = alatta.el.classList.contains('lab') || (b && b.el.classList.contains('lab') && t >= 0.5);
      var hero = d.querySelector('.hos');
      var heroAl = hero ? hero.getBoundingClientRect().bottom : 0;
      mutato.classList.toggle('rejtve', heroAl > vh * 0.35 || labon || !!d.querySelector('.nagyito.nyitva'));
      mutato.querySelectorAll('li').forEach(function (li) { li.classList.toggle('most', li.getAttribute('data-v') === nev); });
    }
  }
  if (szek.length) {
    meres();
    var rafV = 0;
    var onS = function () { if (!rafV) rafV = requestAnimationFrame(function () { rafV = 0; vilag(); fejlec(); }); };
    w.addEventListener('scroll', onS, { passive: true });
    if (lenis) lenis.on('scroll', onS);
    w.addEventListener('resize', function () { clearTimeout(w.__hnR); w.__hnR = setTimeout(queueRefresh, 200); });
  }

  /* ---------- fejléc: hero fölött átlátszó, utána a napszak színe; lefelé elbújik ---------- */
  var elozoY = w.scrollY, gyujt = 0;
  function fejlec() {
    if (!fej) return;
    var y = w.scrollY, hero = d.querySelector('.hos');
    var heroAl = hero ? hero.getBoundingClientRect().bottom : 0;
    fej.classList.toggle('tele', heroAl < 80);
    var dy = y - elozoY; elozoY = y;
    if ((dy > 0) !== (gyujt > 0)) gyujt = 0;
    gyujt += dy;
    if (y < 120 || d.querySelector('.menulap.nyitva')) { fej.classList.remove('rejt'); d.body.classList.remove('nav-hidden'); }
    else if (gyujt > 60) { fej.classList.add('rejt'); d.body.classList.add('nav-hidden'); }
    else if (gyujt < -40) { fej.classList.remove('rejt'); d.body.classList.remove('nav-hidden'); }
  }
  if (!szek.length) { w.addEventListener('scroll', fejlec, { passive: true }); if (lenis) lenis.on('scroll', fejlec); }
  fejlec();

  /* ---------- mobil menü ---------- */
  var mg = d.querySelector('.menu-gomb'), ml = d.querySelector('.menulap');
  if (mg && ml) {
    var bez = ml.querySelector('.ml-bez');
    var nyit = function () { ml.classList.add('nyitva'); ml.removeAttribute('inert'); mg.setAttribute('aria-expanded', 'true'); if (lenis) lenis.stop(); setTimeout(function () { bez.focus(); }, 50); };
    var zar = function (vissza) { ml.classList.remove('nyitva'); ml.setAttribute('inert', ''); mg.setAttribute('aria-expanded', 'false'); if (lenis) lenis.start(); if (vissza !== false) mg.focus(); };
    mg.addEventListener('click', nyit);
    bez.addEventListener('click', zar);
    ml.querySelectorAll('a').forEach(function (a) { a.addEventListener('click', function () { zar(false); }); });
    d.addEventListener('keydown', function (e) { if (e.key === 'Escape' && ml.classList.contains('nyitva')) zar(); });
  }

  /* ---------- mozgás (csak ha GSAP van és nincs reduced-motion) ---------- */
  if (hasG && !reduce) {
    html.classList.add('gs');
    var hk = d.querySelector('.hos > img');
    if (hk) gsap.fromTo(hk, { scale: 1.06 }, { scale: 1, duration: 2.2, ease: 'power2.out' });
    var h1 = d.querySelector('.hos h1');
    if (h1 && typeof w.SplitText !== 'undefined') {
      (d.fonts ? d.fonts.ready : Promise.resolve()).then(function () {
        var sp = new SplitText(h1, { type: 'lines', mask: 'lines', linesClass: 'sor' });
        gsap.from(sp.lines, { yPercent: 105, duration: 1.05, ease: 'power3.out', stagger: 0.09, delay: 0.15 });
      });
    }
    gsap.utils.toArray('[data-r]').forEach(function (el) {
      gsap.to(el, { opacity: 1, y: 0, duration: 0.8, ease: 'power2.out', scrollTrigger: { trigger: el, start: 'top 88%', once: true } });
    });
    gsap.utils.toArray('[data-kep] img').forEach(function (im) {
      gsap.fromTo(im, { clipPath: 'inset(7% 0% 0% 0%)', scale: 1.035 }, { clipPath: 'inset(0% 0% 0% 0%)', scale: 1, duration: 1.3, ease: 'power3.out', scrollTrigger: { trigger: im, start: 'top 85%', once: true } });
    });
    /* biztonsági háló: ha valami nem futna le, 4 mp után minden látszik */
    setTimeout(function () { d.querySelectorAll('[data-r]').forEach(function (el) { if (getComputedStyle(el).opacity === '0') { el.style.opacity = 1; el.style.transform = 'none'; } }); }, 4000);
  }

  /* ---------- galéria: nagyító ---------- */
  var nagy = d.querySelector('.nagyito');
  if (nagy) {
    var osszes = [].slice.call(d.querySelectorAll('.p-gal .kep'));
    var lathato = function () { return [].slice.call(d.querySelectorAll('.p-gal .kep')).filter(function (b) { return b.offsetParent !== null; }); };
    var kepek = lathato();
    var nImg = nagy.querySelector('.n-ter img'), nAla = nagy.querySelector('.n-ala'), nSzam = nagy.querySelector('.n-szam');
    var akt = 0, honnan = null;
    var mutat = function (i) {
      akt = (i + kepek.length) % kepek.length;
      var b = kepek[akt], im = b.querySelector('img');
      nImg.style.opacity = 0;
      var uj = new Image();
      uj.onload = uj.onerror = function () { nImg.src = uj.src; nImg.alt = im.alt; nImg.style.opacity = 1; };
      uj.src = b.getAttribute('data-nagy');
      nAla.textContent = b.getAttribute('data-ala') || im.alt;
      nSzam.innerHTML = '<em>' + b.getAttribute('data-fejezet') + '</em>' + (akt + 1) + ' / ' + kepek.length;
    };
    var nyitN = function (i, el) { honnan = el; mutat(i); nagy.classList.add('nyitva'); nagy.removeAttribute('inert'); if (lenis) lenis.stop(); html.style.overflow = 'hidden'; setTimeout(function () { nagy.querySelector('.n-bez').focus(); }, 60); vilag(); };
    var zarN = function () { nagy.classList.remove('nyitva'); nagy.setAttribute('inert', ''); if (lenis) lenis.start(); html.style.overflow = ''; if (honnan) honnan.focus(); vilag(); };
    osszes.forEach(function (b) { b.addEventListener('click', function () { kepek = lathato(); nyitN(Math.max(0, kepek.indexOf(b)), b); }); });
    nagy.querySelector('.n-bez').addEventListener('click', zarN);
    nagy.querySelector('.n-elozo').addEventListener('click', function () { mutat(akt - 1); });
    nagy.querySelector('.n-kov').addEventListener('click', function () { mutat(akt + 1); });
    d.addEventListener('keydown', function (e) {
      if (!nagy.classList.contains('nyitva')) return;
      if (e.key === 'Escape') zarN();
      else if (e.key === 'ArrowLeft') mutat(akt - 1);
      else if (e.key === 'ArrowRight') mutat(akt + 1);
      else if (e.key === 'Tab') {
        var f = [].slice.call(nagy.querySelectorAll('button')), i = f.indexOf(d.activeElement);
        e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
      }
    });
    var sx = null;
    nagy.addEventListener('touchstart', function (e) { sx = e.touches[0].clientX; }, { passive: true });
    nagy.addEventListener('touchend', function (e) { if (sx === null) return; var dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 50) mutat(akt + (dx < 0 ? 1 : -1)); sx = null; });
    nagy.addEventListener('click', function (e) { if (e.target === nagy.querySelector('.n-ter')) zarN(); });
  }
  /* mobil szalag lapozó gombjai */
  function lapozot(lp) {
    var sz = lp.previousElementSibling, ki = lp.querySelector('.lp-szam');
    var lepes = function (ir) { sz.scrollBy({ left: ir * sz.clientWidth * 0.8, behavior: reduce ? 'auto' : 'smooth' }); };
    lp.querySelector('.lp-elozo').addEventListener('click', function () { lepes(-1); });
    lp.querySelector('.lp-kov').addEventListener('click', function () { lepes(1); });
    var fr = function () { var db = sz.querySelectorAll('.kep').length; var i = Math.round(sz.scrollLeft / Math.max(1, sz.scrollWidth - sz.clientWidth) * (db - 1)); ki.textContent = (i + 1) + ' / ' + db; };
    sz.addEventListener('scroll', fr, { passive: true }); fr();
  }
  /* mobilon fejezetenként két szalag: a fekvő és az álló képek külön, közös magassággal,
     így egyik kép mellett sincs üres sáv. Asztalon a képek visszakerülnek a helyükre. */
  var mqMob = w.matchMedia('(max-width:860px)');
  function szalagok() {
    d.querySelectorAll('.p-gal .fejezet').forEach(function (sec) {
      var lapok = sec.querySelector('.lapok'), mob = sec.querySelector('.mob-szalagok');
      if (!lapok) return;
      if (mqMob.matches && !mob) {
        /* a fejezet kiemelt képe nem kerül szalagba: teljes szélességben a szalagok előtt áll */
        var gombok = [].slice.call(lapok.querySelectorAll('.kep:not(.kiemelt-kep)'));
        gombok.forEach(function (b) { b.__hely = b.parentNode; b.__utana = b.nextSibling; });
        sec.__gombok = gombok;
        var f = gombok.filter(function (b) { var x = +b.getAttribute('data-a'); return x >= 1 && x <= 2.2; });
        var pn = gombok.filter(function (b) { return +b.getAttribute('data-a') > 2.2; });
        var a = gombok.filter(function (b) { return +b.getAttribute('data-a') < 1; });
        mob = d.createElement('div'); mob.className = 'mob-szalagok';
        var minta = sec.querySelector('.lapozo');
        [['fekvo', f], ['allo', a], ['pano', pn]].forEach(function (par) {
          if (!par[1].length) return;
          var sz = d.createElement('div'); sz.className = 'szalag ' + par[0];
          sz.style.setProperty('--maxa', Math.max.apply(null, par[1].map(function (b) { return +b.getAttribute('data-a'); })));
          par[1].forEach(function (b) { sz.appendChild(b); });
          mob.appendChild(sz);
          if (minta && par[1].length > 1 && par[0] !== 'pano') { var lp = minta.cloneNode(true); mob.appendChild(lp); }
        });
        lapok.parentNode.insertBefore(mob, lapok.nextSibling);
        sec.classList.add('mob');
        mob.querySelectorAll('.lapozo').forEach(lapozot);
      } else if (!mqMob.matches && mob) {
        (sec.__gombok || []).slice().reverse().forEach(function (b) { b.__hely.insertBefore(b, b.__utana && b.__utana.parentNode === b.__hely ? b.__utana : null); });
        mob.parentNode.removeChild(mob);
        sec.classList.remove('mob');
      }
    });
  }
  if (d.querySelector('.p-gal')) {
    szalagok();
    if (mqMob.addEventListener) mqMob.addEventListener('change', function () { szalagok(); queueRefresh(); });
  }
  d.querySelectorAll('.p-gal .fejezet:not(.mob) > .lapozo').forEach(lapozot);

  /* ---------- foglaltság: csak valódi adatból ---------- */
  var HON = ['január', 'február', 'március', 'április', 'május', 'június', 'július', 'augusztus', 'szeptember', 'október', 'november', 'december'];
  var NAP = ['H', 'K', 'Sze', 'Cs', 'P', 'Szo', 'V'], NAPT = ['hétfő', 'kedd', 'szerda', 'csütörtök', 'péntek', 'szombat', 'vasárnap'];
  function iso(y, m, n) { return y + '-' + String(m + 1).padStart(2, '0') + '-' + String(n).padStart(2, '0'); }
  function jo(a) {
    return !!(a && typeof a === 'object' && a.frissitve && Array.isArray(a.foglalt) && a.foglalt.every(function (s) {
      return s && /^\d{4}-\d{2}-\d{2}$/.test(s.tol) && /^\d{4}-\d{2}-\d{2}$/.test(s.ig) && s.ig > s.tol;
    }));
  }
  function beagy() { var el = d.getElementById('foglaltsag-adat'); if (!el) return null; try { return JSON.parse(el.textContent); } catch (e) { return null; } }
  function adatot(cb) {
    var kesz = false, vege = function (a) { if (kesz) return; kesz = true; var b = beagy(); cb(jo(a) ? a : (jo(b) ? b : null)); };
    if (location.protocol === 'file:' || !w.fetch) { vege(null); return; }
    fetch('adat/foglaltsag.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(vege).catch(function () { vege(null); });
    setTimeout(function () { vege(null); }, 4000);
  }
  function uresNaptar(box) {
    box.innerHTML = '<p class="naptar-ures">Az aktuális szabad időpontokért hívj minket<br><a href="tel:+36203726984">+36 20 372 6984</a></p>';
  }
  function naptar(box, a) {
    var ma = new Date(); ma.setHours(0, 0, 0, 0);
    var maI = iso(ma.getFullYear(), ma.getMonth(), ma.getDate()), elt = 0, MAX = 12;
    var db = function () { return w.innerWidth < 760 ? 1 : 2; };
    var fogl = function (s) { return a.foglalt.some(function (f) { return s >= f.tol && s < f.ig; }); };
    var honap = function (y, m) {
      var e = new Date(y, m, 1), n = new Date(y, m + 1, 0).getDate(), u = (e.getDay() + 6) % 7;
      var h = '<div class="honap"><h3>' + y + '. ' + HON[m] + '</h3><table><thead><tr>';
      NAP.forEach(function (x, i) { h += '<th scope="col"><abbr title="' + NAPT[i] + '">' + x + '</abbr></th>'; });
      h += '</tr></thead><tbody><tr>';
      for (var i = 0; i < u; i++) h += '<td aria-hidden="true"></td>';
      for (var k = 1; k <= n; k++) {
        var s = iso(y, m, k), c, l;
        if (s < maI) { c = 'mult'; l = 'elmúlt nap'; } else if (fogl(s)) { c = 'foglalt'; l = 'foglalt'; } else { c = 'szabad'; l = 'szabad'; }
        if (s === maI) c += ' ma';
        h += '<td class="' + c + '"><span aria-hidden="true">' + k + '</span><span class="sr">' + HON[m] + ' ' + k + '., ' + l + '</span></td>';
        if ((u + k) % 7 === 0 && k < n) h += '</tr><tr>';
      }
      var mar = (7 - (u + n) % 7) % 7;
      for (i = 0; i < mar; i++) h += '<td aria-hidden="true"></td>';
      return h + '</tr></tbody></table></div>';
    };
    var fr = new Date(a.frissitve), frS = isNaN(fr) ? '' : fr.getFullYear() + '. ' + HON[fr.getMonth()] + ' ' + fr.getDate() + '.';
    var rajz = function () {
      var n = db(), kezd = new Date(ma.getFullYear(), ma.getMonth(), 1);
      var h = '<div class="naptar-vez"><button type="button" class="nv-e" aria-label="Előző hónap"' + (elt <= 0 ? ' disabled' : '') + '>&larr;</button><button type="button" class="nv-k" aria-label="Következő hónap"' + (elt + n >= MAX ? ' disabled' : '') + '>&rarr;</button></div><div class="naptar-honapok">';
      for (var k = 0; k < n; k++) { var dt = new Date(kezd.getFullYear(), kezd.getMonth() + elt + k, 1); h += honap(dt.getFullYear(), dt.getMonth()); }
      h += '</div><div class="naptar-jel"><span><i class="j-szabad"></i>szabad</span><span><i class="j-foglalt"></i>foglalt, ég a lámpa</span></div>';
      if (frS) h += '<p class="naptar-friss">Frissítve: ' + frS + '</p>';
      box.innerHTML = h;
      box.querySelector('.naptar-honapok').style.setProperty('--db', n);
      box.querySelector('.nv-e').addEventListener('click', function () { if (elt > 0) { elt--; rajz(); box.querySelector('.nv-e').focus(); } });
      box.querySelector('.nv-k').addEventListener('click', function () { if (elt + db() < MAX) { elt++; rajz(); box.querySelector('.nv-k').focus(); } });
      queueRefresh();
    };
    rajz();
  }
  var nbox = d.querySelectorAll('.naptar');
  if (nbox.length) adatot(function (a) { nbox.forEach(function (b) { a ? naptar(b, a) : uresNaptar(b); }); queueRefresh(); });

  /* ---------- kapcsolat: térkép (MapLibre lokálisan + OpenFreeMap), lustán ---------- */
  var tk = d.querySelector('.terkep');
  if (tk) {
    var indit = function () {
      if (typeof w.maplibregl === 'undefined' || !w.fetch) return;
      var gy = tk.getAttribute('data-gyod').split(',').map(Number), pc = tk.getAttribute('data-pecs').split(',').map(Number);
      fetch('https://tiles.openfreemap.org/styles/positron').then(function (r) { return r.json(); }).then(function (st) {
        (st.layers || []).forEach(function (l) {
          var p = l.paint || (l.paint = {}), id = l.id || '';
          if (l.type === 'background') p['background-color'] = '#DDE2D9';
          else if (l.type === 'fill' && /water/.test(id)) p['fill-color'] = '#B9C4CE';
          else if (l.type === 'fill' && /wood|forest|park|grass|landcover/.test(id)) p['fill-color'] = '#CDD3BF';
          else if (l.type === 'fill' && /building/.test(id)) p['fill-color'] = '#D2D5C9';
          else if (l.type === 'line' && /water|river/.test(id)) p['line-color'] = '#B9C4CE';
          else if (l.type === 'line' && /boundary/.test(id)) p['line-color'] = '#B3B8A6';
          else if (l.type === 'line') p['line-color'] = /primary|trunk|motorway|secondary/.test(id) ? '#FFFFFF' : '#EEF0E6';
          else if (l.type === 'symbol') { p['text-color'] = '#4C5040'; p['text-halo-color'] = '#E8EAD3'; if (l.layout && l.layout['icon-image']) p['icon-opacity'] = 0; }
        });
        var kesk = w.innerWidth < 861;
        var map = new maplibregl.Map({
          container: tk.querySelector('.map'), style: st,
          bounds: [[Math.min(gy[0], pc[0]), Math.min(gy[1], pc[1])], [Math.max(gy[0], pc[0]), Math.max(gy[1], pc[1])]],
          fitBoundsOptions: { padding: kesk ? { top: 50, bottom: 50, left: 50, right: 50 } : { top: 150, bottom: 120, left: Math.round(Math.min(560, w.innerWidth * .4) + 160), right: 140 } },
          attributionControl: { compact: true }, cooperativeGestures: w.matchMedia('(pointer:coarse)').matches
        });
        map.scrollZoom.disable();
        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
        map.on('styleimagemissing', function (e) { if (!map.hasImage(e.id)) map.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) }); });
        var jel = function (ll, nev, kis) { var j = d.createElement('div'); j.className = 'terkep-jel' + (kis ? ' kis' : ''); j.setAttribute('aria-hidden', 'true'); j.innerHTML = '<i></i><span>' + nev + '</span>'; new maplibregl.Marker({ element: j, anchor: 'left', offset: [-9, 0] }).setLngLat(ll).addTo(map); };
        jel(gy, 'HappyNest, Gyód', false); jel(pc, 'Pécs', true);
        map.on('load', function () { tk.classList.add('betoltve'); });
        w.hnMap = map;
      }).catch(function () {});
    };
    if ('IntersectionObserver' in w) { var io = new IntersectionObserver(function (es) { if (es[0].isIntersecting) { io.disconnect(); indit(); } }, { rootMargin: '200px' }); io.observe(tk); } else indit();
  }
})();
