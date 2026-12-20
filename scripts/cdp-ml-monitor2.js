'use strict';
process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE || 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
const SENS = /(address|street|addr|phone|tel|receiver|buyer|lat|lng|lon|document|cpf|email|zip|cep|token|cookie|comment|contact)/i;
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const p = await b.contexts()[0].newPage();
  p.on('request', (r) => { if (/api\/monitoring/.test(r.url())) console.log('PEDIDO', r.method(), r.url().replace(/https:\/\/envios[^/]+/, ''), (r.postData() || '').slice(0, 300)); });
  await p.goto('https://envios.mercadolivre.com.br/logistics/dist-ops/reports/monitoring', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(3000);
  // Busca pela API, dentro da página (mesma sessão), e mostra pacotes que não foram entregues.
  const r = await p.evaluate(async () => {
    const s = await (await fetch('/logistics/dist-ops/api/monitoring/search', { credentials: 'include' })).json().catch((e) => ({ erro: String(e) }));
    const out = { search: s, rotas: [] };
    for (const rt of (Array.isArray(s) ? s : []).slice(0, 3)) {
      const d = await (await fetch(`/logistics/dist-ops/api/monitoring/routes/${rt.routeId}`, { credentials: 'include' })).json();
      const naoEntregues = [];
      for (const st of d.stops || []) for (const u of st.transportUnits || []) if (u.status !== 'delivered') naoEntregues.push({ stopStatus: st.status, ...u });
      const exemploStop = { ...(d.stops || [])[0] };
      out.rotas.push({ chavesRota: Object.keys(d), chavesStop: Object.keys(exemploStop), chavesUnidade: Object.keys(((exemploStop.transportUnits || [])[0]) || {}), naoEntregues, statusUnidades: [...new Set((d.stops || []).flatMap((x) => (x.transportUnits || []).map((u) => u.status)))] });
    }
    return out;
  });
  const limpa = (o) => JSON.parse(JSON.stringify(o, (k, v) => (SENS.test(k) ? '•' : v)));
  console.log(JSON.stringify(limpa(r)).slice(0, 6000));
  await p.close(); await b.close().catch(() => {});
})().catch((e) => { console.error('erro', e.message); process.exit(1); });
