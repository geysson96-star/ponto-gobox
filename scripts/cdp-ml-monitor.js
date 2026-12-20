'use strict';
// Diagnóstico: conecta no navegador do S23 (127.0.0.1:9222), abre o Monitoramento de entregas do ML
// e lista as respostas de rede (caminho + chaves), sem dados de clientes.
process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE || 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
const SENS = /(address|street|addr|name|nome|phone|tel|receiver|buyer|lat|lng|lon|document|cpf|email|zip|cep|token|cookie|comment)/i;
function forma(v, k = '', n = 0) {
  if (n > 7) return '…';
  if (Array.isArray(v)) return [v.length, ...v.slice(0, 2).map((x) => forma(x, k, n + 1))];
  if (v && typeof v === 'object') { const o = {}; for (const [kk, x] of Object.entries(v).slice(0, 50)) o[kk] = SENS.test(kk) ? '•' : forma(x, kk, n + 1); return o; }
  if (typeof v === 'string') return SENS.test(k) ? '•' : v.slice(0, 40);
  return v;
}
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const ctx = b.contexts()[0];
  const p = await ctx.newPage();
  const vistos = [];
  p.on('response', async (r) => {
    const u = r.url(); const t = r.headers()['content-type'] || '';
    if (!/json/.test(t) || !/mercadolivre|mercadolibre/.test(u)) return;
    try { const j = await r.json(); vistos.push({ u: u.split('?')[0], q: (u.split('?')[1] || '').slice(0, 200), f: forma(j) }); } catch {}
  });
  await p.goto('https://envios.mercadolivre.com.br/logistics/dist-ops/reports/monitoring', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(4000);
  const link = p.getByText('Progresso por motorista'); if (await link.count()) { await link.first().click(); await p.waitForTimeout(6000); }
  const card = p.locator('text=/de \\d+ unidades/').first(); if (await card.count()) { await card.click(); await p.waitForTimeout(6000); }
  for (const v of vistos) { console.log('=== ' + v.u + (v.q ? ' ?' + v.q : '')); console.log(JSON.stringify(v.f).slice(0, 3000)); }
  const html = await p.content(); const m = html.match(/__PRELOADED_STATE__|window\.__[A-Z_]+__/g); console.log('estado embutido:', m ? [...new Set(m)].join(',') : 'nenhum');
  await p.close(); await b.close().catch(() => {});
})().catch((e) => { console.error('erro', e.message); process.exit(1); });
