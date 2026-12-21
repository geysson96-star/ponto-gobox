'use strict';
// Diagnóstico: o que cada status (2, 5, 6) da lista de drop-off do SPX significa e quantos há.
process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const p = b.contexts()[0].pages().find((x) => /spx|shopee\.com\.br\/(sp|point)|sp\.spx/.test(x.url()) && !/seller\.shopee/.test(x.url()));
  console.log('aba:', p ? p.url().slice(0, 90) : 'nenhuma', b.contexts()[0].pages().map((x) => x.url().slice(0, 50)).join(' | '));
  if (!p) return;
  const r = await p.evaluate(async () => {
    const agora = Math.floor(Date.now() / 1000); const ini = agora - 30 * 86400;
    const out = {};
    for (const st of [1, 2, 4, 5, 6, 7, 8]) {
      const j = await (await fetch(`/sp-api/point/order/dropoff/list?inbound_time_start=${ini}&inbound_time_end=${agora}&pageno=1&count=2&status=${st}`, { credentials: 'include' })).json();
      const it = j.data && j.data.list && j.data.list[0];
      out[st] = { total: j.data && j.data.total, chaves: it ? Object.keys(it).join(',') : '', exemplo: it ? Object.fromEntries(Object.entries(it).filter(([k]) => /status|time|reason|fail|remark|tag/i.test(k))) : null };
    }
    out.textoFiltros = [...document.querySelectorAll('[class*=status] , [class*=tab]')].map((e) => e.innerText).filter((t) => t && t.length < 40).slice(0, 40);
    return out;
  });
  console.log(JSON.stringify(r, null, 1).slice(0, 9000));
})().catch((e) => console.error('erro', e.message)).finally(() => process.exit(0));
