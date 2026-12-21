'use strict';
// Diagnóstico: distribuição do fo_status dos drop-offs na agência e os nomes que o portal SPX dá a eles.
process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
(async () => {
  const b = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const p = b.contexts()[0].pages().find((x) => /sp\.spx\.shopee/.test(x.url()));
  const r = await p.evaluate(async () => {
    const agora = Math.floor(Date.now() / 1000); const ini = agora - 30 * 86400;
    const dist = {};
    for (const st of [2, 4, 5]) {
      for (let pg = 1; pg <= 3; pg++) {
        const j = await (await fetch(`/sp-api/point/order/dropoff/list?inbound_time_start=${ini}&inbound_time_end=${agora}&pageno=${pg}&count=200&status=${st}`, { credentials: 'include' })).json();
        const l = (j.data && j.data.list) || [];
        for (const it of l) { const k = `${st}/${it.fo_status}`; dist[k] = dist[k] || { n: 0, maisAntigoDias: 0, tags: new Set() }; dist[k].n++; dist[k].maisAntigoDias = Math.max(dist[k].maisAntigoDias, Math.round((agora - it.inbound_time) / 86400)); (it.tags || []).forEach((t) => dist[k].tags.add(JSON.stringify(t).slice(0, 60))); }
        if (l.length < 200) break;
      }
    }
    for (const k of Object.keys(dist)) dist[k].tags = [...dist[k].tags].slice(0, 5);
    const srcs = [...new Set(performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\.js(\?|$)/.test(n)))];
    const ctx = [];
    for (const s of srcs) { try { const t = await (await fetch(s)).text(); for (const pal of ['Pickup Failed', 'Packed', 'Packing', 'fo_status', 'FoStatus']) { let i = t.indexOf(pal); if (i >= 0 && ctx.length < 8) ctx.push(pal + ': ' + t.slice(Math.max(0, i - 300), i + 500).replace(/\s+/g, ' ')); } } catch {} }
    return { dist, ctx };
  });
  console.log(JSON.stringify(r, null, 1).slice(0, 12000));
})().catch((e) => console.error('erro', e.message)).finally(() => process.exit(0));
