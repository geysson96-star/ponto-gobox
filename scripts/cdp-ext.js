'use strict';
// Diagnóstico: lê o status guardado pela extensão GoBox (service worker) no navegador do S23.
process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE || 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const ctx = b.contexts()[0];
  const id = 'ahojbhbgpghblodfjebmbkinbmcflffn';
  const pg = await ctx.newPage();
  await pg.goto(`chrome-extension://${id}/popup.html`).catch((e) => console.log('popup', e.message));
  console.log('storage:', JSON.stringify(await pg.evaluate(async () => { const s = await chrome.storage.local.get(['status']); return { status: s.status, v: chrome.runtime.getManifest().version }; }).catch((e) => e.message)).slice(0, 1500));
  if (process.argv[2] === 'teste') {
    console.log('envio teste:', await pg.evaluate(async () => { try { await chrome.runtime.sendMessage({ tipo: 'gobox-rotas', dia: '2026-12-20', rotas: [{ routeId: 1, driverName: 'Teste', status: 'open', unidades: [] }] }); return 'ok'; } catch (e) { return 'erro ' + e.message; } }));
    await pg.waitForTimeout(4000);
    console.log('depois:', JSON.stringify(await pg.evaluate(async () => (await chrome.storage.local.get('status')).status.rotas || null)));
  }
  await pg.close();
  const sws = ctx.serviceWorkers();
  console.log('service workers:', sws.map((w) => w.url()));
  for (const w of sws) {
    console.log('funções no background:', await w.evaluate(() => [typeof enviarRotas, typeof enviarDiagnostico, typeof enviarSacas].join(',')).catch((e) => e.message));
    const r = await w.evaluate(async () => { const s = await chrome.storage.local.get(['status', 'servidor']); return { status: s.status, servidor: s.servidor, versao: chrome.runtime.getManifest().version }; }).catch((e) => 'erro: ' + e.message);
    console.log(JSON.stringify(r).slice(0, 2000));
  }
  await b.close().catch(() => {});
})().catch((e) => { console.error('erro', e.message); process.exit(1); });
