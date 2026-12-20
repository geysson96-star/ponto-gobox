'use strict';
// Recarrega a extensão GoBox no navegador do S23 (o Chromium guarda o "motor" antigo em cache).
process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE || 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
const ID = 'ahojbhbgpghblodfjebmbkinbmcflffn';
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const ctx = b.contexts()[0];
  const pg = await ctx.newPage();
  await pg.goto(`chrome-extension://${ID}/popup.html`);
  await pg.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 100); }).catch(() => {});
  await new Promise((r) => setTimeout(r, 4000));
  // Recarrega as abas dos portais para receberem a versão nova.
  for (const p of ctx.pages()) { if (/mercadolivre|shopee|correios/.test(p.url()) && !/auth\.correios/.test(p.url())) await p.reload().catch(() => {}); }
  for (const p of ctx.pages()) if (p.url().startsWith('chrome-extension://')) await p.close().catch(() => {});
  console.log('extensão recarregada');
  await b.close().catch(() => {});
})().catch((e) => { console.error('erro', e.message); process.exit(1); });
