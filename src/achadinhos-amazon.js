'use strict';
// Ofertas da Amazon para os Achadinhos pela página "Ofertas do dia" (amazon.com.br/deals), com o
// navegador do S23 logado na conta de associado. O link é o produto com a etiqueta de associado do
// dono (?tag=…), o formato oficial de link de associado.
const TAG = process.env.AMAZON_TAG || 'achadinh07e7d-20';

async function abrirNavegadorPadrao() {
  process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';
  process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE || 'ubuntu24.04-arm64';
  process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
  const { chromium } = require('playwright-core');
  try { return await chromium.connectOverCDP(process.env.CDP_URL || 'http://127.0.0.1:9222', { timeout: 60_000 }); }
  catch { await new Promise((r) => setTimeout(r, 5000)); return chromium.connectOverCDP(process.env.CDP_URL || 'http://127.0.0.1:9222', { timeout: 90_000 }); }
}

function doProduto(x) {
  const pr = x.price || {};
  const atual = Number((pr.priceToPay || {}).price) || 0;
  const antes = Number((pr.basisPrice || {}).price) || 0;
  const desconto = antes > atual && atual ? Math.round((1 - atual / antes) * 100) : 0;
  const foto = [x.image, (x.image || {}).hiRes, (x.image || {}).lowRes].find((i) => i && i.baseUrl);
  const img = foto ? `${foto.baseUrl}.${foto.extension || 'jpg'}` : '';
  return { chave: `amazon:${x.asin}`, asin: x.asin, titulo: String(x.title || ''), preco: atual, desconto, vendas: 0, comissao: 0,
    img, loja: 'Amazon', tipo: 'oferta', link: `https://www.amazon.com.br/dp/${x.asin}?tag=${TAG}` };
}

async function buscarAmazon({ jaTem = () => false, paginas = 5, limite = 25, abrirNavegador = abrirNavegadorPadrao } = {}) {
  const b = await abrirNavegador();
  let p = null;
  try {
    const ctx = b.contexts()[0];
    p = await ctx.newPage();
    await p.goto('https://www.amazon.com.br/deals', { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {});
    await p.waitForTimeout(3000);
    const produtos = [];
    for (let i = 0; i < paginas; i += 1) {
      const j = await p.evaluate(async (inicio) => {
        const rc = encodeURIComponent(JSON.stringify({ pageTypeId: 'deals', rankGroup: 'PARENT_ASIN_RANKING' }));
        const f = encodeURIComponent(JSON.stringify({ includedDepartments: [], excludedDepartments: [], includedTags: [], excludedTags: [], promotionTypes: ['LIGHTNING_DEAL', 'BEST_DEAL'], accessTypes: [], brandIds: [], unifiedIds: [] }));
        const r = await fetch(`/d2b/api/v1/products/search?pageSize=30&startIndex=${inicio}&calculateRefinements=false&rankingContext=${rc}&filters=${f}`, { credentials: 'include' });
        return r.ok ? r.json() : { erro: r.status };
      }, i * 30);
      if (j.erro) throw new Error(`Amazon respondeu ${j.erro} nas Ofertas do dia.`);
      produtos.push(...(j.products || []));
      if (!j.products || !j.products.length || !j.nextIndex) break;
    }
    const vistas = produtos.map(doProduto).filter((o) => o.asin && o.titulo && o.preco);
    const ofertas = vistas.filter((o) => !jaTem(o.chave) && o.desconto >= 20).sort((a, c) => c.desconto - a.desconto).slice(0, limite);
    return { vistas: vistas.length, ofertas };
  } finally {
    if (p) await p.close().catch(() => {});
    await b.close().catch(() => {});
  }
}

module.exports = { buscarAmazon, doProduto };
