// A migrations/0001_alap.sql és a kódban lévő séma (functions/_lib/sema.js) egyezik, és a séma idempotens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SEMA, sema } from '../functions/_lib/sema.js';
import { d1Utanzat } from './d1-utanzat.mjs';

const norm = (s) => s.replace(/\s+/g, ' ').trim();

test('a migráció pontosan a kódbeli séma utasításait tartalmazza', () => {
  const sql = readFileSync(new URL('../migrations/0001_alap.sql', import.meta.url), 'utf8')
    .split('\n').filter((s) => !s.trim().startsWith('--')).join('\n');
  const utasitasok = sql.split(';').map(norm).filter(Boolean);
  assert.deepEqual(utasitasok, SEMA.map(norm));
});

test('a séma kétszer futtatva sem hibázik, és a meglévő adat megmarad', async () => {
  const db = d1Utanzat();
  await sema(db);
  await db.prepare(`INSERT INTO beallitasok (kulcs, ertek, modositva) VALUES ('minEj', '2', 1)`).run();
  await db.batch(SEMA.map((s) => db.prepare(s)));
  assert.equal(await db.prepare(`SELECT ertek FROM beallitasok WHERE kulcs = 'minEj'`).first('ertek'), '2');
});

test('az ejszakak tábla elsődleges kulcsa megakadályozza a kettős foglalást', async () => {
  const db = d1Utanzat();
  await sema(db);
  await db.prepare(`INSERT INTO ejszakak (ejszaka, forras) VALUES ('2027-01-05', 'f:A')`).run();
  await assert.rejects(db.prepare(`INSERT INTO ejszakak (ejszaka, forras) VALUES ('2027-01-05', 'f:B')`).run(), /UNIQUE/);
});

const BELSO_UTAK = ['/tests/vegpontok.test.mjs', '/functions/_lib/sema.js', '/migrations/0001_alap.sql', '/workers/ical-cron/wrangler.toml',
  '/package.json', '/package-lock.json', '/wrangler.toml', '/.dev.vars', '/.gitignore', '/README-FOGLALO.md', '/ekezet-jelentes.json',
  '/.git/config', '/.wrangler/cache/cf.json', '/node_modules/x/index.js'];

test('belső fájlok 404-et kapnak, a statikus oldal és az API átmegy', async () => {
  const { onRequest } = await import('../functions/_middleware.js');
  const hiv = (ut) => onRequest({ request: new Request(`http://localhost:8788${ut}`), next: async () => new Response('ok') });
  for (const ut of [...BELSO_UTAK, '/%2E%64ev.vars']) {
    assert.equal((await hiv(ut)).status, 404, ut);
  }
  for (const ut of ['/', '/foglaltsag.html', '/api/naptar', '/admin/', '/css/hn.css']) {
    assert.equal((await hiv(ut)).status, 200, ut);
  }
});

// A Pages a statikus fájlt a Functions nélkül szolgálja ki, ha az útja nincs az _routes.json include-listáján:
// ilyenkor a fenti middleware le sem fut. Minden belső útnak benne kell lennie.
test('az _routes.json minden belső utat a Functions alá küld, a statikus mappákat nem', () => {
  const { include, exclude } = JSON.parse(readFileSync(new URL('../_routes.json', import.meta.url), 'utf8'));
  // a Pages-minta: a csillag bármilyen karaktersort jelent (perjelet is), minden más betű szerint értendő
  const illik = (minta, ut) => {
    const darabok = minta.split('*');
    if (darabok.length === 1) return minta === ut;
    let poz = 0;
    for (const [i, d] of darabok.entries()) {
      if (i === 0) { if (!ut.startsWith(d)) return false; poz = d.length; continue; }
      if (i === darabok.length - 1) return ut.length - d.length >= poz && ut.endsWith(d);
      const talalat = ut.indexOf(d, poz);
      if (talalat < 0) return false;
      poz = talalat + d.length;
    }
    return false;
  };
  const funkcio = (ut) => include.some((m) => illik(m, ut)) && !exclude.some((m) => illik(m, ut));
  for (const ut of BELSO_UTAK) assert.ok(funkcio(ut), `${ut} nincs az _routes.json include-listáján`);
  for (const ut of ['/', '/foglaltsag.html', '/css/hn.css', '/js/hn.js', '/media/x.jpg', '/admin/admin.js']) assert.ok(!funkcio(ut), ut);
  assert.ok(funkcio('/api/naptar'));
});
