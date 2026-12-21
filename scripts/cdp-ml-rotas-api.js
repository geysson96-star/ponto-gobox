'use strict';
// Procura, nos scripts do Envios do ML, rotas de API que falem de shipment/transport unit/pacote.
process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const ctx = b.contexts()[0];
  const p = await ctx.newPage();
  const vistos = new Set();
  p.on('request', (r) => { const u = r.url(); if (/envios\.mercadolivre\.com\.br\/.*api/.test(u)) vistos.add(r.method() + ' ' + u.replace(/https:\/\/[^/]+/, '').replace(/\d{6,}/g, 'N').slice(0, 140)); });
  await p.goto('https://envios.mercadolivre.com.br/logistics/dist-ops/monitoring', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(4000);
  console.log('url:', p.url().slice(0, 100));
  const achados = await p.evaluate(async () => {
    const srcs = [...new Set(performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\.js(\?|$)/.test(n)))];
    const out = new Set();
    for (const s of srcs) {
      try {
        const t = await (await fetch(s)).text();
        for (const m of t.matchAll(/["'`]([^"'`\s]{0,80}(shipment|transport-unit|transport_unit|transportUnit|package|tracking)[^"'`\s]{0,80})["'`]/gi)) if (/\//.test(m[1])) out.add(m[1]);
      } catch {}
    }
    return [...out].slice(0, 80);
  });
  console.log('chamadas na página:\n' + [...vistos].join('\n'));
  console.log('rotas nos scripts:\n' + achados.join('\n'));
  await p.close();
})().catch((e) => console.error('erro', e.message)).finally(() => process.exit(0));
