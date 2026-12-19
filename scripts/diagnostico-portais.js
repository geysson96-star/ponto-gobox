'use strict';
// Mostra se cada aba do navegador do servidor está logada (sem mostrar senhas/cookies).
// Uso: node ~/gobox-consulta/scripts/diagnostico-portais.js
process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE || 'ubuntu24.04-arm64';
const { chromium } = require('playwright-core');
const TESTES = {
  'sp.spx.shopee.com.br': '/sp-api/current_user/list_point',
  'places.mercadolivre.com.br': '/api/reports/stock/v2/details?by_action=&cursor=',
  'correiosatende.correios.com.br': null
};
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:' + (process.env.NAVEGADOR_PORTA_DEPURACAO || 9222));
  const ctx = b.contexts()[0];
  for (const p of ctx.pages()) {
    let host = '';
    try { host = new URL(p.url()).host; } catch { continue; }
    if (!(host in TESTES)) continue;
    const titulo = await p.title().catch(() => '?');
    const nCookies = (await ctx.cookies(p.url())).length;
    let teste = '';
    if (TESTES[host]) {
      teste = await p.evaluate(async (u) => {
        try {
          const r = await fetch(u, { credentials: 'include', headers: { Accept: 'application/json' } });
          const t = await r.text();
          return `HTTP ${r.status} · ${(r.headers.get('content-type') || '').split(';')[0]} · ${t.replace(/\s+/g, ' ').slice(0, 160)}`;
        } catch (e) { return 'falhou: ' + e.message; }
      }, TESTES[host]).catch((e) => 'erro: ' + e.message);
    }
    console.log(`\n== ${host}\n   página: ${p.url()}\n   título: ${titulo}\n   cookies: ${nCookies}\n   teste: ${teste}`);
  }
  process.exit(0);
})().catch((e) => { console.error('Falhou:', e.message); process.exit(1); });
