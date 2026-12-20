'use strict';
// Mostra as opções da tela de login aberta (sem ler valores digitados).
process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const p = b.contexts()[0].pages().find((x) => /accounts\.shopee|seller\.shopee/.test(x.url()));
  if (!p) { console.log('sem aba da Shopee'); return; }
  await p.bringToFront();
  console.log('url:', p.url().slice(0, 90));
  console.log('texto:', (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 500));
  const campos = await p.$$eval('input', (l) => l.map((i) => `${i.type}|${i.name}|${i.placeholder}|max=${i.maxLength}`));
  console.log('campos:', campos.join(' ; '));
})().catch((e) => console.error('erro', e.message)).finally(() => process.exit(0));
