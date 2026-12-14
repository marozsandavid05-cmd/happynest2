// A repó belső fájljai ne legyenek letölthetők a weboldalról: a Pages a teljes mappát kiszolgálná
// (a pages_build_output_dir a gyökér). Az _routes.json ezeket az utakat a Functions alá küldi, itt 404.

const BELSO = [
  /^\/(functions|tests|migrations|workers|node_modules|\.wrangler|\.git)(\/|$)/i,
  /^\/(package(-lock)?\.json|wrangler\.toml|\.dev\.vars.*|\.gitignore|README[^/]*\.md|ekezet-jelentes\.json|[^/]*\.py)$/i,
];

export async function onRequest(context) {
  let ut = new URL(context.request.url).pathname;
  try { ut = decodeURIComponent(ut); } catch { /* hibás kódolás: a nyers úttal nézzük */ }
  if (BELSO.some((re) => re.test(ut))) {
    return new Response('Nem található.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
  }
  return context.next();
}
