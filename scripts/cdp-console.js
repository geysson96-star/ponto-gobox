'use strict';
// Diagnóstico: mostra erros do console de uma aba do navegador do S23 (recarrega a aba e espera).
process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE || 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
(async () => {
  const filtro = process.argv[2] || 'reports/inbound'; const espera = Number(process.argv[3] || 40000);
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const p = b.contexts()[0].pages().find((x) => x.url().includes(filtro));
  if (!p) { console.log('aba não encontrada'); process.exit(0); }
  p.on('console', (m) => { const t = m.text(); if (/gobox|erro|error|rotas|monitor/i.test(t)) console.log('[console]', m.type(), t.slice(0, 300)); });
  p.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 300)));
  p.on('request', (r) => { if (/monitoring|extensao/.test(r.url())) console.log('[pedido]', r.method(), r.url().slice(0, 120)); });
  await p.reload().catch(() => {});
  await p.waitForTimeout(espera);
  await b.close().catch(() => {});
})().catch((e) => { console.error('erro', e.message); process.exit(1); });
