// POST /api/foglalas
// Nyilvános foglalás. Alapból (FOGLALAS_MOD=azonnali) a napok azonnal foglaltak, a foglalás az előleg beérkezésével
// végleges; a vendég és a tulajdonos levelet kap, a Google Naptárba esemény kerül. FOGLALAS_MOD=keres esetén foglalási kérés (a tulajdonos igazolja vissza).
//
// Kérés:   { nev, email, telefon, erkezes, tavozas, felnott, gyerekek: [életkor, ...], kutya, uzenet, adatkezeles, aszf,
//            erkezesIdo, kozlekedes, autok, kutyaInfo, alkalom, szamlazasNev, szamlazasCim, weboldal (honeypot) }
// Válasz:  201 { azonosito, osszesen, eloleg, elolegHatarido (ÉÉÉÉ-HH-NN), uzenet }
// Hiba:    400 { hiba, mezo }, 409 { hiba, mezo: 'erkezes' } (foglalt időszak), 403 idegen origin, 429 túl sok foglalás

import { metodusok } from '../_lib/http.js';
import { foglalasFogad } from '../_lib/foglalas.js';

export const onRequest = metodusok({ POST: foglalasFogad });
