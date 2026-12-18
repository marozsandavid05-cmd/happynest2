// A foglalás bővített adatainak (érkezés ideje, közlekedés, autók, gyerekek életkora, kutya, alkalom, számlázás)
// olvasható sorai a levelekhez és a Google Naptár-esemény leírásához. Az ellenőrzött kérést (erkezesIdo) és az
// adatbázis sorát (erkezes_ido) is elfogadja.

export const KOZLEKEDES_SZOVEG = { auto: 'autóval', tomegkozlekedes: 'tömegközlekedéssel', egyeb: 'egyéb módon' };

const egysor = (s) => String(s ?? '').replace(/[\r\n\u2028\u2029]+/g, ' ').trim();
const ertek = (r, teve, kigyo) => (r[teve] !== undefined ? r[teve] : r[kigyo]);

/** A bővített adatok egységes alakban (a hiányzó időpont, közlekedés és autószám null). */
export function reszletek(r) {
  const autok = ertek(r, 'autok', 'autok');
  return {
    erkezesIdo: ertek(r, 'erkezesIdo', 'erkezes_ido') || null,
    kozlekedes: ertek(r, 'kozlekedes', 'kozlekedes') || null,
    autok: autok === null || autok === undefined ? null : Number(autok),
    gyerekEletkor: egysor(ertek(r, 'gyerekEletkor', 'gyerek_eletkor')),
    kutyaInfo: egysor(ertek(r, 'kutyaInfo', 'kutya_info')),
    alkalom: egysor(ertek(r, 'alkalom', 'alkalom')),
    szamlazasNev: egysor(ertek(r, 'szamlazasNev', 'szamlazas_nev')),
    szamlazasCim: egysor(ertek(r, 'szamlazasCim', 'szamlazas_cim')),
  };
}

/**
 * [címke, érték] párok, csak a megadott adatokkal. A számlázási sor akkor is megjelenik („a foglalást leadó nevére”),
 * ha a vendég a weboldalon nem adott meg külön számlázási adatot (az ilyen kérésnek mindig van közlekedése).
 */
export function reszletSorok(r) {
  const x = reszletek(r);
  const sorok = [];
  if (x.erkezesIdo) sorok.push(['Érkezés várható ideje', `${x.erkezesIdo} körül`]);
  if (x.kozlekedes) sorok.push(['Közlekedés', KOZLEKEDES_SZOVEG[x.kozlekedes] || x.kozlekedes]);
  if (x.kozlekedes === 'auto' && x.autok) sorok.push(['Autók száma', String(x.autok)]);
  if (x.gyerekEletkor) sorok.push(['Gyerekek életkora', x.gyerekEletkor]);
  if (x.kutyaInfo) sorok.push(['Kutya', x.kutyaInfo]);
  if (x.alkalom) sorok.push(['Alkalom', x.alkalom]);
  const szamla = [x.szamlazasNev, x.szamlazasCim].filter(Boolean).join(', ');
  if (szamla) sorok.push(['Számlázás', szamla]);
  else if (x.kozlekedes) sorok.push(['Számlázás', 'a foglalást leadó nevére']);
  return sorok;
}
