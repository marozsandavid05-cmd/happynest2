// Az oldalkérések kapuja: www → apex, noindex a pages.dev címen, az /api és az /admin érintetlen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { onRequest as kapu } from '../functions/_middleware.js';

const APEX = 'https://happynestvendeghaz.hu';
const WWW = 'https://www.happynestvendeghaz.hu';
const PAGES = 'https://happynest-30p.pages.dev';

async function keres(cim, { status = 200, tipus = 'text/html', method = 'GET' } = {}) {
  let tovabb = 0;
  const eredeti = new Response(status === 304 ? null : 'tartalom', { status, headers: { 'Content-Type': tipus, 'X-Eredeti': '1' } });
  const valasz = await kapu({ request: new Request(cim, { method }), next: async () => { tovabb += 1; return eredeti; } });
  return { valasz, eredeti, tovabb };
}

test('www: 301 az apexre, úttal és lekérdezéssel', async () => {
  for (const [ut, cel] of [['/', '/'], ['/haz', '/haz'], ['/haz.html', '/haz'], ['/index.html', '/'], ['/foglaltsag?tol=2027-01-02', '/foglaltsag?tol=2027-01-02']]) {
    const { valasz, tovabb } = await keres(WWW + ut);
    assert.equal(valasz.status, 301, ut);
    assert.equal(valasz.headers.get('Location'), APEX + cel);
    assert.equal(tovabb, 0);
  }
});

test('www: a cím nem vihet idegen oldalra', async () => {
  const { valasz } = await keres(`${WWW}//pelda.hu/x`);
  assert.equal(new URL(valasz.headers.get('Location')).hostname, 'happynestvendeghaz.hu');
});

test('apex: nincs átirányítás és noindex, van HSTS és charset', async () => {
  const { valasz } = await keres(`${APEX}/haz`);
  assert.equal(valasz.status, 200);
  assert.equal(valasz.headers.get('X-Robots-Tag'), null);
  assert.equal(valasz.headers.get('Strict-Transport-Security'), 'max-age=31536000');
  assert.equal(valasz.headers.get('Content-Type'), 'text/html; charset=utf-8');
  assert.equal(await valasz.text(), 'tartalom');
});

test('pages.dev: noindex, de nincs átirányítás; az előnézeti címeken is', async () => {
  for (const host of [PAGES, 'https://abc123.happynest-30p.pages.dev']) {
    const { valasz } = await keres(`${host}/haz`);
    assert.equal(valasz.status, 200);
    assert.equal(valasz.headers.get('Location'), null);
    assert.equal(valasz.headers.get('X-Robots-Tag'), 'noindex');
  }
});

test('/api és /admin: minden címen változatlan válasz megy tovább', async () => {
  for (const host of [APEX, WWW, PAGES]) {
    for (const ut of ['/api/arlista', '/api/naptar.ics', '/api/admin/foglalasok', '/admin', '/admin/']) {
      const { valasz, eredeti, tovabb } = await keres(host + ut, { tipus: 'application/json' });
      assert.equal(valasz, eredeti, host + ut);
      assert.equal(tovabb, 1);
      assert.equal(valasz.headers.get('X-Robots-Tag'), null);
    }
  }
  const { valasz, eredeti } = await keres(`${WWW}/api/foglalas-keres`, { method: 'POST' });
  assert.equal(valasz, eredeti);
});

test('404 és 304 átmegy a kapun; a belső fájlok 404-et kapnak', async () => {
  assert.equal((await keres(`${APEX}/nincs`, { status: 404 })).valasz.status, 404);
  assert.equal((await keres(`${APEX}/haz`, { status: 304 })).valasz.status, 304);
  for (const ut of ['/wrangler.toml', '/functions/_middleware.js', '/.dev.vars', '/tests/kapu.test.mjs']) {
    const { valasz, tovabb } = await keres(APEX + ut);
    assert.equal(valasz.status, 404, ut);
    assert.equal(tovabb, 0);
  }
});

test('_routes.json: az oldalak a kapun mennek át, az admin és a statikus mappák nem', () => {
  const r = JSON.parse(readFileSync(new URL('../_routes.json', import.meta.url), 'utf8'));
  assert.deepEqual(r.include, ['/*']);
  for (const ut of ['/admin', '/admin/*', '/media/*', '/css/*', '/js/*', '/fonts/*']) assert.ok(r.exclude.includes(ut), ut);
  assert.ok(!r.exclude.some((x) => x.startsWith('/api')));
});
