'use strict';
// Percorre o menu do ML Places e anota as chamadas de API de cada tela (só caminhos e nomes de campos).
process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
function chaves(o, pre = '', out = new Set(), prof = 0) {
  if (prof > 4 || !o || typeof o !== 'object') return out;
  if (Array.isArray(o)) { if (o.length) chaves(o[0], pre + '[]', out, prof + 1); return out; }
  for (const [k, v] of Object.entries(o)) { out.add(pre + k); chaves(v, pre + k + '.', out, prof + 1); }
  return out;
}
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const p = await b.contexts()[0].newPage();
  const vistos = new Map();
  p.on('response', async (r) => {
    const u = r.url(); if (!/places\.mercadolivre\.com\.br\/(api|operations\/api)/.test(u)) return;
    const k = r.request().method() + ' ' + u.replace(/https:\/\/[^/]+/, '').replace(/\d{6,}/g, 'N').slice(0, 160);
    if (vistos.has(k)) return;
    try { const j = await r.json(); vistos.set(k, [...chaves(j)].slice(0, 45).join(',')); } catch { vistos.set(k, '(não json)'); }
  });
  await p.goto('https://places.mercadolivre.com.br/operations/home', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  const links = await p.$$eval('a[href]', (as) => [...new Set(as.map((a) => a.getAttribute('href')).filter((h) => h && h.startsWith('/')))]);
  console.log('links:', links.join(' '));
  for (const l of links.filter((x) => !/logout|sair|terms/i.test(x)).slice(0, 25)) {
    await p.goto('https://places.mercadolivre.com.br' + l, { waitUntil: 'networkidle', timeout: 40000 }).catch(() => {});
    await p.waitForTimeout(1500);
    console.log('== tela', l, '|', (await p.locator('h1,h2').allInnerTexts().catch(() => [])).slice(0, 3).join(' / '));
  }
  for (const [k, v] of vistos) console.log(k, '=>', v);
  await p.close();
})().catch((e) => console.error('erro', e.message)).finally(() => process.exit(0));
