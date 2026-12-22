// Az oldalkérések közös kapuja.
// 1. A repó belső fájljai ne legyenek letölthetők a weboldalról: a Pages a teljes mappát kiszolgálná
//    (a pages_build_output_dir a gyökér), ezért ezek itt 404-et kapnak.
// 2. Az /api és az /admin válaszához egyik címen sem nyúlunk: a pages.dev címen él az admin, az iCal és a cron végpontja.
// 3. www → apex 301, HSTS és charset az oldalakon, noindex a pages.dev címeken (átirányítás ott nincs).

const FO_CIM = 'happynestvendeghaz.hu';

const BELSO = [
  /^\/(functions|tests|migrations|workers|node_modules|\.wrangler|\.git)(\/|$)/i,
  /^\/(package(-lock)?\.json|wrangler\.toml|\.dev\.vars.*|\.gitignore|README[^/]*\.md|ekezet-jelentes\.json|[^/]*\.py)$/i,
];

const ERINTETLEN = /^\/(api|admin)(\/|$)/i;

export async function onRequest(context) {
  const url = new URL(context.request.url);
  let ut = url.pathname;
  try { ut = decodeURIComponent(ut); } catch { /* hibás kódolás: a nyers úttal nézzük */ }
  if (BELSO.some((re) => re.test(ut))) {
    return new Response('Nem található.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
  }
  if (ERINTETLEN.test(ut)) return context.next();

  if (url.hostname === `www.${FO_CIM}`) {
    // egy lépésben a végleges, tiszta címre, hogy ne legyen átirányítás-lánc
    const tiszta = url.pathname.replace(/\/index(\.html)?$/, '/').replace(/\.html$/, '');
    return new Response(null, { status: 301, headers: { Location: `https://${FO_CIM}${tiszta}${url.search}`, 'Strict-Transport-Security': 'max-age=31536000' } });
  }

  const eredeti = await context.next();
  const valasz = new Response(eredeti.body, eredeti);
  if (url.hostname === FO_CIM) valasz.headers.set('Strict-Transport-Security', 'max-age=31536000');
  if (url.hostname.endsWith('.pages.dev')) valasz.headers.set('X-Robots-Tag', 'noindex');
  if (/^text\/html\s*$/i.test(valasz.headers.get('Content-Type') || '')) valasz.headers.set('Content-Type', 'text/html; charset=utf-8');
  return valasz;
}
