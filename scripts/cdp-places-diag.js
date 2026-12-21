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
    const srcs = [...new Set(performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\.js(\?|$)/.test(n)))];
    out.ctx = [];
    for (const s of srcs) { try { const t = await (await fetch(s)).text(); let i = -1; while ((i = t.indexOf('/api/operations', i + 1)) >= 0 && out.ctx.length < 6) out.ctx.push(t.slice(Math.max(0, i - 500), i + 400).replace(/\s+/g, ' ')); } catch {} }
    for (const u of ['/api/operations', '/api/operations/', `/api/operations/${cod}`, `/api/operations?search=${cod}`, `/api/operations?query=${cod}`, `/api/operations?shipment_id=${cod}`, `/api/operations/?id=${cod}`]) out[u] = await j(u);
    return out;
  }, process.argv[2] || '');
  console.log(JSON.stringify(limpa(r), null, 1).slice(0, 12000));
})().catch((e) => console.error('erro', e.message)).finally(() => process.exit(0));
