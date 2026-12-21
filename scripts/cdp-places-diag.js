'use strict';
// Diagnóstico: campos dos pacotes no ML Places (estoque e movimentos), sem dados pessoais.
process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
const SENS = /(phone|email|document|cpf|tax|token|cookie|name|address|receiver|buyer)/i;
const limpa = (o) => JSON.parse(JSON.stringify(o, (k, v) => (SENS.test(k) && typeof v === 'string' ? '•' : (typeof v === 'string' && v.length > 60 ? v.slice(0, 60) : v))));
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const p = b.contexts()[0].pages().find((x) => /places\.mercadolivre/.test(x.url()));
  const r = await p.evaluate(async (cod) => {
    const j = async (u) => { try { const x = await fetch(u, { credentials: 'include' }); const t = await x.text(); try { return { st: x.status, j: JSON.parse(t) }; } catch { return { st: x.status, t: t.slice(0, 200) }; } } catch (e) { return { erro: String(e) }; } };
    const out = {};
    out.estoque = await j('/api/reports/stock/v2/details?by_action=&cursor=1,2');
    for (const a of ['outbound', 'inbound', 'delivered', 'pick_up', 'collected']) out['acao_' + a] = await j(`/api/reports/stock/v2/details?by_action=${a}&cursor=1,2`);
    out.resumo = await j('/api/reports/stock/v2');
    if (cod) for (const u of [`/api/shipments/${cod}`, `/api/packages/${cod}`, `/api/search?query=${cod}`, `/api/reports/stock/v2/details?search=${cod}&by_action=&cursor=1,5`, `/api/tracking/${cod}`]) out[u] = await j(u);
    // rotas de API usadas pelos scripts da página
    const srcs = [...new Set(performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\.js(\?|$)/.test(n)))];
    const achados = new Set();
    for (const s of srcs) { try { const t = await (await fetch(s)).text(); for (const m of t.matchAll(/["'`](\/api\/[a-zA-Z0-9_\-\/${}.]{3,90})["'`]/g)) achados.add(m[1]); } catch {} }
    out.apis = [...achados].slice(0, 120);
    return out;
  }, process.argv[2] || '');
  console.log(JSON.stringify(limpa(r), null, 1).slice(0, 12000));
})().catch((e) => console.error('erro', e.message)).finally(() => process.exit(0));
