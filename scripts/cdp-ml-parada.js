'use strict';
// Diagnóstico: abre uma rota no Monitoramento do ML, clica numa parada com falha e mostra as respostas (sem endereços).
process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE || 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
const SENS = /(address|street|addr|phone|tel|receiver|buyer|lat|lng|lon|document|cpf|email|zip|cep|token|cookie|comment|contact|name)/i;
const limpa = (o) => JSON.parse(JSON.stringify(o, (k, v) => (SENS.test(k) ? '•' : v)));
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const p = await b.contexts()[0].newPage();
  p.on('response', async (r) => {
    const u = r.url(); if (!/envios\.mercadolivre|mercadolivre\.com\.br\/.*api/.test(u) || !/json/.test(r.headers()['content-type'] || '')) return;
    if (/kraken|reports\/inbound|monitoring\/search/.test(u)) return;
    try { const j = await r.json(); console.log('=== ' + u.replace(/https:\/\/[^/]+/, '').slice(0, 160)); console.log(JSON.stringify(limpa(j)).slice(0, 2500)); } catch {}
  });
  await p.goto('https://envios.mercadolivre.com.br/logistics/dist-ops/reports/monitoring', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  await p.getByText('Progresso por motorista').first().click().catch(() => {}); await p.waitForTimeout(5000);
  await p.locator('text=/com falha/').first().click().catch(() => p.locator('text=/de \\d+ unidades/').first().click()); await p.waitForTimeout(6000);
  // procura uma parada com falha na lista e clica
  const textos = await p.locator('body').innerText();
  console.log('tela:', textos.replace(/[^\n]*\d{3,}[^\n]*/g, '').split('\n').filter((l) => /falh|insucesso|não entreg|motivo|ausente|recus/i.test(l)).slice(0, 10).join(' | '));
  const alvo = p.locator('text=/falh|Falh|insucesso|Não entreg/').first();
  if (await alvo.count()) { await alvo.click().catch(() => {}); await p.waitForTimeout(5000); }
  else { await p.locator('text=/unidades/').nth(2).click().catch(() => {}); await p.waitForTimeout(5000); }
  console.log('tela2:', (await p.locator('body').innerText()).split('\n').filter((l) => /falh|insucesso|motivo|ausente|recus|status|unidade|envio|pacote/i.test(l)).slice(0, 15).join(' | ').replace(/\d{6,}/g, (m) => m.slice(0, 2) + '…'));
  await p.close(); await b.close().catch(() => {});
})().catch((e) => { console.error('erro', e.message); process.exit(1); });
