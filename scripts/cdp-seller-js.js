'use strict';
// Procura, nos scripts da Central do Vendedor, as rotas de API de "impulsionar" (bump/boost).
process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const p = b.contexts()[0].pages().find((x) => /seller\.shopee\.com\.br/.test(x.url()));
  const r = await p.evaluate(async () => {
    const srcs = [...document.scripts].map((s) => s.src).filter(Boolean)
      .concat(performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\.js(\?|$)/.test(n)));
    const achados = new Set();
    for (const s of [...new Set(srcs)]) {
      try {
        const t = await (await fetch(s)).text();
        for (const m of t.matchAll(/["'`](\/api\/[a-z0-9_\/]*(bump|boost)[a-z0-9_\/]*)["'`]/gi)) achados.add(m[1]);
        for (const m of t.matchAll(/(boost_product|bump_product|boostProduct|bumpProduct)/g)) { const i = m.index; achados.add('CTX: ' + t.slice(Math.max(0, i - 300), i + 300).replace(/\s+/g, ' ')); if (achados.size > 12) break; }
      } catch {}
    }
    return [...achados];
  });
  console.log(r.join('\n').slice(0, 9000));
  const bl = await p.evaluate(async () => { const cds = (document.cookie.match(/SPC_CDS=([^;]+)/) || [])[1] || new URL(location.href).searchParams.get('SPC_CDS'); const j = await (await fetch('/api/v3/opt/mpsku/list/get_bumped_product_list?SPC_CDS_VER=2' + (cds ? '&SPC_CDS=' + cds : ''))).json(); return JSON.stringify(j).slice(0, 600); });
  console.log('bumped:', bl);
})().catch((e) => console.error('erro', e.message)).finally(() => process.exit(0));
