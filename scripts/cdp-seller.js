'use strict';
// Diagnóstico da Central do Vendedor (Shopee) no navegador do S23: onde está, e as chamadas de "impulsionar".
process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE || 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
const SENS = /(phone|email|address|token|cookie|cpf|document|tax|bank|name)/i;
const limpa = (o) => JSON.parse(JSON.stringify(o, (k, v) => (SENS.test(k) ? '•' : (typeof v === 'string' && v.length > 60 ? v.slice(0, 60) : v))));
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const ctx = b.contexts()[0];
  let p = ctx.pages().find((x) => /seller\.shopee|accounts\.shopee/.test(x.url()));
  console.log('aba:', p ? p.url().slice(0, 100) : 'nenhuma');
  if (!p) { await b.close(); return; }
  const vistos = [];
  p.on('response', async (r) => {
    const u = r.url(); if (!/seller\.shopee\.com\.br\/api/.test(u)) return;
    try { const j = await r.json(); vistos.push({ u: u.replace(/https:\/\/[^/]+/, '').split('?')[0], q: (u.split('?')[1] || '').slice(0, 160), m: r.request().method(), f: JSON.stringify(limpa(j)).slice(0, 700) }); } catch {}
  });
  await p.goto('https://seller.shopee.com.br/portal/product/list/live/all', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(6000);
  console.log('url agora:', p.url().slice(0, 120));
  const t = (await p.locator('body').innerText().catch(() => '')).split('\n').filter((l) => /impulsion|boost|produto|anúncio|ativo/i.test(l)).slice(0, 15);
  console.log('textos:', t.join(' | '));
  for (const v of vistos.filter((x) => /product|boost|item|mass/i.test(x.u)).slice(0, 15)) console.log(`=== ${v.m} ${v.u} ?${v.q}\n${v.f}`);
  await b.close().catch(() => {});
})().catch((e) => { console.error('erro', e.message); process.exit(1); });
