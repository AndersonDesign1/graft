// Screenshot each page one section at a time and print section heights.
// Usage: node shoot-sections.cjs <out-dir> <json array of {v,theme,w,h,dpr,max,motion}>
// v is the page's path: "" for the home page, "start", "compare", or a
// "lab/<name>" draft. SITE_ORIGIN (or LAB_ORIGIN) overrides the dev server.
const { chromium } = require('playwright');
const out = process.argv[2];
const jobs = JSON.parse(process.argv[3]);
const origin = process.env.SITE_ORIGIN || process.env.LAB_ORIGIN || 'http://127.0.0.1:4321';
(async () => {
  const b = await chromium.launch();
  try {
  for (const j of jobs) {
    const w = j.w || 1440, h = j.h || 900;
    const theme = j.theme || 'dark';
    const name = (j.v || 'home').replace(/\//g, '-');
    let ctx;
    try {
    ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: j.dpr || 1, colorScheme: theme, reducedMotion: j.motion ? 'no-preference' : 'reduce' });
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(String(e).slice(0, 160)));
    p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
    // The site remembers a chosen scheme under this key.
    await p.addInitScript((t) => { try { localStorage.setItem('graft-theme', t); } catch {} }, theme);
    const res = await p.goto(origin + '/' + (j.v || ''), { waitUntil: 'networkidle' });
    if (!res || !res.ok()) throw new Error('HTTP ' + (res ? res.status() : 'no response') + ' for /' + (j.v || ''));
    await p.addStyleTag({ content: 'astro-dev-toolbar{display:none!important}' }); await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(1800);
    const info = await p.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      sections: [...document.querySelectorAll('main > section, footer.closing')].map(s => Math.round(s.getBoundingClientRect().height)),
      live: [...document.querySelectorAll('[data-studio]')].map(f => f.dataset.live || 'no'),
    }));
    console.log(name, w, theme, JSON.stringify(info), errs.length ? 'ERR ' + errs.join(' | ') : '');
    const tops = await p.evaluate(() => [...document.querySelectorAll('main > section, footer.closing')].map(s => Math.round(s.getBoundingClientRect().top + scrollY)));
    let i = 0;
    for (const top of tops) {
      await p.evaluate((y) => scrollTo(0, y), top);
      await p.waitForTimeout(1500);
      await p.screenshot({ path: `${out}/${name}-${w}-${theme}-${i++}.png` });
      if (j.max && i >= j.max) break;
    }
    } catch (e) { console.log(name, w, theme, 'FAILED ' + String(e).slice(0, 200)); }
    finally { await ctx?.close(); }
  }
  } finally { await b.close(); }
})();
