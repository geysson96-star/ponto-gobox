'use strict';
// Diagnóstico: abas do navegador do S23 (Correios logado?) e campos de um pacote no Monitoramento do ML.
process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
const SENS = /(phone|email|document|cpf|tax|token|cookie|receiver_name|full_name|first_name|last_name)/i;
const limpa = (o) => JSON.parse(JSON.stringify(o, (k, v) => (SENS.test(k) ? '•' : (typeof v === 'string' && v.length > 50 ? v.slice(0, 50) : v))));
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const pages = b.contexts()[0].pages();
  for (const p of pages) console.log('aba:', p.url().slice(0, 110));
  const c = pages.find((p) => /correios/.test(p.url()));
  if (c) console.log('correios texto:', (await c.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200));
  const ml = pages.find((p) => /envios\.mercadolivre/.test(p.url()));
  if (!ml) { console.log('sem aba ML envios'); return; }
  const r = await ml.evaluate(async () => {
    const s = await (await fetch('/logistics/dist-ops/api/monitoring/search', { credentials: 'include' })).json();
    const rotas = Array.isArray(s) ? s : (s.results || s.routes || []);
    if (!rotas.length) return { s: JSON.stringify(s).slice(0, 300) };
    const det = await (await fetch(`/logistics/dist-ops/api/monitoring/routes/${rotas[0].routeId}`, { credentials: 'include' })).json();
    const stop = (det.stops || [])[0];
    const tu = stop && stop.transportUnits && stop.transportUnits[0];
    const tentativas = {};
    if (tu) for (const u of [`/logistics/dist-ops/api/monitoring/routes/${rotas[0].routeId}/stops/${stop.id}`, `/logistics/dist-ops/api/monitoring/transport-units/${tu.id}`, `/logistics/dist-ops/api/monitoring/routes/${rotas[0].routeId}/transport-units/${tu.id}`, `/logistics/dist-ops/api/monitoring/stops/${stop.id}`]) {
      try { const x = await fetch(u, { credentials: 'include' }); tentativas[u.replace(/\d{6,}/g, 'N')] = x.status + ' ' + (await x.text()).slice(0, 600); } catch (e) { tentativas[u] = 'erro'; }
    }
    return { rota: rotas[0], detTopo: Object.keys(det), stop, tentativas };
  });
  console.log(JSON.stringify(limpa(r), null, 1).slice(0, 7000));
})().catch((e) => console.error('erro', e.message)).finally(() => process.exit(0));
