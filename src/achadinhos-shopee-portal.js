'use strict';
// Ofertas da Shopee para os Achadinhos pelo portal de afiliados (affiliate.shopee.com.br), sem a Open API:
// usa o navegador do S23 já logado na conta de afiliado. Mesma lista da tela "Oferta de produto"
// (/api/v3/offer/product/list) e o mesmo "Obter link" (gql productOfferLinks), que devolve o link
// s.shopee.com.br com a sua conta. Nada de senha: se a conta sair, avisa.
const BASE = 'https://affiliate.shopee.com.br';

async function abrirNavegadorPadrao() {
  process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';
  process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE || 'ubuntu24.04-arm64';
  process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
  const { chromium } = require('playwright-core');
  // O navegador do S23 tem várias abas abertas: a conexão pode demorar. Tenta duas vezes.
  try { return await chromium.connectOverCDP(process.env.CDP_URL || 'http://127.0.0.1:9222', { timeout: 60_000 }); }
  catch { await new Promise((r) => setTimeout(r, 5000)); return chromium.connectOverCDP(process.env.CDP_URL || 'http://127.0.0.1:9222', { timeout: 90_000 }); }
}

const pct = (v) => Number(String(v || '').replace('%', '').replace(',', '.')) || 0;
function doItem(it) {
  const c = it.batch_item_for_item_card_full || {};
  const preco = Number(c.price_min || c.price) / 100000 || 0;
  return {
    chave: `shopee:${c.itemid || it.item_id}`, itemId: String(c.itemid || it.item_id), shopId: String(c.shopid || ''),
    titulo: String(c.name || ''), preco: Math.round(preco * 100) / 100, desconto: Number(c.raw_discount) || 0,
    vendas: Number(c.historical_sold || c.sold) || 0, comissao: pct(it.default_commission_rate),
    img: c.image ? `https://down-br.img.susercontent.com/file/${c.image}` : '', loja: 'Shopee', tipo: 'oferta'
  };
}

async function buscarShopeePortal({ jaTem = () => false, paginas = 4, porPagina = 50, limite = 25, abrirNavegador = abrirNavegadorPadrao } = {}) {
  const b = await abrirNavegador();
  let p = null; let nova = false;
  try {
    const ctx = b.contexts()[0];
    p = ctx.pages().find((x) => x.url().startsWith(BASE + '/'));
    if (!p) { p = await ctx.newPage(); nova = true; await p.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {}); }
    const itens = [];
    for (let i = 0; i < paginas; i += 1) {
      // A página ainda pode estar trocando de endereço ou renovando o acesso: espera e tenta de novo antes de dizer que saiu da conta.
      let j = null;
      for (let vez = 0; vez < 3; vez += 1) {
        if ((nova && i === 0 && vez === 0) || vez) await p.waitForTimeout(vez ? 6000 : 4000);
        j = await p.evaluate(async ({ off, lim }) => {
          const r = await fetch(`/api/v3/offer/product/list?list_type=0&sort_type=1&page_offset=${off}&page_limit=${lim}`, { credentials: 'include' });
          return r.ok ? r.json() : { erro: r.status };
        }, { off: i * porPagina, lim: porPagina }).catch((e) => ({ erro: e.message }));
        if (!j.erro && j.code === 0) break;
      }
      if (/login|verify|captcha/i.test(p.url())) throw Object.assign(new Error(/verify|captcha/i.test(p.url()) ? 'Shopee: o portal de afiliado barrou o robô (verificação de tráfego). Parei de buscar por enquanto para não prejudicar a sua conta. O caminho certo é a API oficial.' : 'Shopee: a conta de afiliado saiu no S23. Na central do servidor, abra o navegador e entre de novo.'), { desconectada: true });
      if (j.erro || j.code !== 0) throw Object.assign(new Error(`Shopee: o portal de afiliado não respondeu à busca (${String(j.erro || j.code).slice(0, 80)}).`), { passageiro: true });
      itens.push(...(j.data.list || []));
      if (!j.data.has_more) break;
    }
    const vistas = itens.map(doItem).filter((o) => o.itemId && o.shopId && o.titulo);
    // Só as melhores e que ainda não estão na fila: vende bem e tem desconto ou comissão boa.
    const boas = vistas.filter((o) => !jaTem(o.chave) && o.comissao > 0 && o.vendas >= 100 && (o.desconto >= 15 || o.comissao >= 10))
      .sort((a, b2) => (b2.desconto * 2 + b2.comissao + Math.log10(b2.vendas + 1) * 5) - (a.desconto * 2 + a.comissao + Math.log10(a.vendas + 1) * 5)).slice(0, limite);
    const ofertas = [];
    for (let i = 0; i < boas.length; i += 10) {
      const lote = boas.slice(i, i + 10);
      const r = await p.evaluate(async (params) => {
        const x = await fetch('/api/v3/gql?q=productOfferLinks', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ operationName: 'getProductOfferLinksFromWebsite',
            query: 'query getProductOfferLinksFromWebsite($sourceCaller: SourceCaller!, $productOfferLinkParams: [ProductOfferLinkParam!]!) { productOfferLinks(productOfferLinkParams: $productOfferLinkParams, sourceCaller: $sourceCaller) { productOfferLink } }',
            variables: { sourceCaller: 'WEB_SITE_CALLER', productOfferLinkParams: params } }) });
        return x.ok ? x.json() : { erro: x.status };
      }, lote.map((o) => ({ itemId: o.itemId, shopId: o.shopId })));
      const links = (r && r.data && r.data.productOfferLinks) || [];
      lote.forEach((o, k) => { const l = links[k] && links[k].productOfferLink; if (l && /^https:\/\/s\.shopee\.com\.br\//.test(l)) ofertas.push({ ...o, link: l }); });
      await p.waitForTimeout(1000);
    }
    return { vistas: vistas.length, ofertas };
  } finally {
    if (p && nova) await p.close().catch(() => {});
    await b.close().catch(() => {});
  }
}

module.exports = { buscarShopeePortal, doItem };
