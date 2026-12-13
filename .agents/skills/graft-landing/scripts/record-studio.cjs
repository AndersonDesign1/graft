// Crawl a running Studio and record every API response it asks for, keyed
// the way the landing demo's shim looks them up (examples/docs-site/src/
// studio-demo/shim.js, keyOf): the path after /api/studio/v1, the query
// without `branch` and sorted, and the body parsed as JSON. Gzip the output
// to src/studio-demo/fixtures.json.gz.
// Usage: node record-studio.cjs <studio origin> <out json> <screenshot dir>
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const [origin, outFile, shotDir] = process.argv.slice(2);
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
  const p = await ctx.newPage();
  const API = '/api/studio/v1';
  const rec = {};
  const writes = [];
  const skipped = [];
  p.on('response', async (r) => {
    const u = new URL(r.url());
    if (!u.pathname.startsWith('/api/')) return;
    const m = r.request().method();
    let body = null;
    try { body = await r.text(); } catch {}
    if (m === 'GET') {
      if (!u.pathname.startsWith(API + '/') || r.status() !== 200) {
        skipped.push(r.status() + ' ' + u.pathname + u.search);
        return;
      }
      const params = new URLSearchParams(u.search);
      params.delete('branch');
      params.sort();
      const query = params.toString();
      // No body, or one that is not JSON, is left out: the demo answers 404.
      let parsed = null;
      try { parsed = body === null ? null : JSON.parse(body); } catch {}
      if (parsed === null) skipped.push('no JSON body: ' + u.pathname + u.search);
      else rec[u.pathname.slice(API.length) + (query ? '?' + query : '')] = parsed;
      return;
    }
    const key = m + ' ' + u.pathname + u.search;
    writes.push({ key, status: r.status(), req: (r.request().postData() || '').slice(0, 300), body: (body || '').slice(0, 600) });
  });
  const go = async (hash, wait = 1200) => {
    await p.goto(origin + '/?branch=main#' + hash, { waitUntil: 'networkidle' })
      .catch((e) => console.log('route failed: ' + hash + ' ' + String(e).slice(0, 160)));
    await p.waitForTimeout(wait);
  };
  await go('/');
  const tree = await (await fetch(origin + '/api/studio/v1/tree')).json();
  const routes = ['/', '/inbox', '/media', '/dev/branches'];
  for (const c of tree.collections) { routes.push('/c/' + c.name); for (const d of c.documents) routes.push('/c/' + c.name + '/' + d.slug); }
  // every sidebar/developer link we can find
  for (const r of routes) await go(r, r.split('/').length > 3 ? 900 : 1200);
  const more = await p.evaluate(() => [...document.querySelectorAll('a[href^="#/"]')].map(a => a.getAttribute('href').slice(1)));
  await go('/'); await p.getByText('Developer').first().click().catch(() => {}); await p.waitForTimeout(600);
  const dev = await p.evaluate(() => [...document.querySelectorAll('a[href^="#/"]')].map(a => a.getAttribute('href').slice(1)));
  for (const r of new Set([...more, ...dev])) if (!routes.includes(r)) { routes.push(r); await go(r); }
  // shots
  await go('/c/pages/home', 2500); await p.screenshot({ path: shotDir + '/studio-entry.png' });
  await go('/c/docs', 1500); await p.screenshot({ path: shotDir + '/studio-list.png' });
  await go('/c/docs/getting-started', 2500); await p.screenshot({ path: shotDir + '/studio-doc.png' });
  fs.writeFileSync(outFile, JSON.stringify(rec));
  console.log('routes', routes.length, 'GETs', Object.keys(rec).length, 'bytes', fs.statSync(outFile).size);
  console.log('not recorded:\n' + skipped.join('\n'));
  console.log('writes', JSON.stringify(writes).slice(0, 1500));
  console.log('distinct paths:\n' + [...new Set(Object.keys(rec).map(k => k.split('?')[0]))].join('\n'));
  await b.close();
})();
