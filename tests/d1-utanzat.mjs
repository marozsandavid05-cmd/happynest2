// A Cloudflare D1 felületének memóriabeli utánzata a node:sqlite fölött, a tesztekhez.
// Csak azt valósítja meg, amit a kód használ: prepare().bind().first()/all()/run(), batch(), exec().
import { DatabaseSync } from 'node:sqlite';
import { SEMA } from '../functions/_lib/sema.js';

class Utasitas {
  constructor(db, sql, ertekek = []) {
    this.db = db;
    this.sql = sql;
    this.ertekek = ertekek;
  }

  bind(...ertekek) {
    return new Utasitas(this.db, this.sql, ertekek.map((v) => (typeof v === 'boolean' ? Number(v) : v === undefined ? null : v)));
  }

  _futtat() {
    const st = this.db.prepare(this.sql);
    if (/^\s*(select|with)\b/i.test(this.sql) || /\breturning\b/i.test(this.sql)) {
      const sorok = st.all(...this.ertekek).map((r) => ({ ...r }));
      return { results: sorok, meta: { changes: /^\s*(select|with)\b/i.test(this.sql) ? 0 : sorok.length } };
    }
    const r = st.run(...this.ertekek);
    return { results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }

  async all() {
    return { success: true, ...this._futtat() };
  }

  async run() {
    return { success: true, ...this._futtat() };
  }

  async first(oszlop) {
    const { results } = this._futtat();
    const sor = results[0] ?? null;
    if (sor && oszlop) return sor[oszlop] ?? null;
    return sor;
  }
}

export function d1Utanzat() {
  const db = new DatabaseSync(':memory:');
  return {
    _db: db,
    prepare: (sql) => new Utasitas(db, sql),
    async batch(utasitasok) {
      db.exec('BEGIN');
      try {
        const ki = utasitasok.map((u) => ({ success: true, ...u._futtat() }));
        db.exec('COMMIT');
        return ki;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    async exec(sql) {
      db.exec(sql);
      return { count: 1 };
    },
  };
}

/**
 * A mai naptól számolt dátumú tesztek (vegpontok, gnaptar, import-cron-level) a hét bármely napjára eshetnek, ezért a
 * hétvégi szabályt (a péntek és a szombat éjszaka csak együtt foglalható) bennük kikapcsoljuk: az admin által
 * kikapcsolt állapotot írjuk be előre (modositva = 1, a sema() alapértéke nem írja felül). A szabályt a
 * tests/kiemelt.test.mjs rögzített dátumokkal vizsgálja.
 */
export function hetvegiSzabalyNelkul(d1) {
  d1._db.exec(SEMA.find((s) => s.includes('TABLE IF NOT EXISTS beallitasok')));
  d1._db.exec(`INSERT OR REPLACE INTO beallitasok (kulcs, ertek, modositva) VALUES ('hetvegeEgyutt', 'false', 1)`);
  return d1;
}
