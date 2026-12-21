'use strict';
// Diagnóstico: o que a tela "Pacotes para reportar" (inventory-hub) do ML Places consulta. Nunca abre link de sair.
process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
const SENS = /(phone|email|document|cpf|tax|token|cookie|name|address|receiver|buyer)/i;
const limpa = (o) => JSON.parse(JSON.stringify(o, (k, v) => (SENS.test(k) && typeof v === 'string' ? '•' : (typeof v === 'string' && v.length > 70 ? v.slice(0, 70) : v))));
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const ctx = b.contexts()[0];
  for (const p of ctx.pages()) console.log('aba:', p.url().slice(0, 90));
  // segue: a aba de login pode ter ficado aberta mesmo com a conta já entrando
  const p = await ctx.newPage();
  const vistos = [];
  p.on('response', async (r) => {
    const u = r.url(); if (!/mercadolivre\.com\.br\/.*(api|processes)/.test(u) || /\.(js|css|png|svg|woff)/.test(u)) return;
    let corpo = ''; try { corpo = JSON.stringify(limpa(await r.json())).slice(0, 1500); } catch { corpo = '(não json)'; }
    vistos.push(`${r.request().method()} ${u.replace(/https:\/\/[^/]+/, '').slice(0, 200)}\n  ${corpo}`);
  });
  for (const u of ['https://places.mercadolivre.com.br/operations/inventory-hub']) {
    await p.goto(u, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
    await p.waitForTimeout(3000);
    console.log('url após abrir:', p.url().slice(0, 100));
    if (/login/.test(p.url())) { console.log('PLACES DESLOGADO'); break; }
    const links = await p.$$eval('a[href]', (as) => as.map((a) => a.href)).catch(() => []);
    console.log('links:', links.filter((h) => !/logout|sair/i.test(h)).slice(0, 15).join(' '));
    for (const l of links.filter((h) => /inventory|criticality|report/i.test(h) && !/logout|sair/i.test(h)).slice(0, 4)) {
      await p.goto(l, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
      await p.waitForTimeout(4000);
      console.log('== tela', l.slice(0, 160), '|', (await p.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300));
    }
  }
  console.log(vistos.join('\n').slice(0, 12000));
  await p.close();
})().catch((e) => console.error('erro', e.message)).finally(() => process.exit(0));
