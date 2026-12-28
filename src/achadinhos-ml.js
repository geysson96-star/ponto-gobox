'use strict';
// Ofertas do Mercado Livre para os Achadinhos, pela Central de afiliados (sem API).
// Usa o navegador do S23 já logado na conta de afiliado: a mesma busca da tela "Afiliados e criadores"
// (/affiliate-program/api/hub/search) e o mesmo "Compartilhar" que gera o link meli.la com a sua etiqueta
// (/affiliate-program/api/v2/affiliates/createLink). Nada de senha: se a conta sair, avisa.
const HUB = 'https://www.mercadolivre.com.br/afiliados/hub';

async function abrirNavegadorPadrao() {
  process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';
  process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE || 'ubuntu24.04-arm64';
  process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
  const { chromium } = require('playwright-core');
  // O navegador do S23 tem várias abas abertas: a conexão pode demorar. Tenta duas vezes.
  try { return await chromium.connectOverCDP(process.env.CDP_URL || 'http://127.0.0.1:9222', { timeout: 60_000 }); }
  catch { await new Promise((r) => setTimeout(r, 5000)); return chromium.connectOverCDP(process.env.CDP_URL || 'http://127.0.0.1:9222', { timeout: 90_000 }); }
}

// Converte um card do hub numa oferta (sem link ainda).
function doCard(c) {
  const m = c.metadata || {};
  const comp = (tipo) => (c.components || []).find((x) => x.type === tipo || x.id === tipo) || {};
  const titulo = (comp('title').title || {}).text || '';
  const preco = comp('price').price || {};
  const atual = Number((preco.current_price || {}).value) || 0;
  const antes = Number((preco.previous_price || {}).value) || 0;
  const desconto = Number(preco.discount_pct) || (antes > atual && atual ? Math.round((1 - atual / antes) * 100) : 0);
  const chip = JSON.stringify((c.components || []).filter((x) => /commission|chip/.test(x.id || '')));
  const comissao = Number((chip.match(/(\d+(?:[.,]\d+)?)\s*%/) || [])[1]?.replace(',', '.')) || 0;
  const rev = JSON.stringify(comp('review_compacted'));
  const vendidosTxt = (rev.match(/\+?(\d+(?:[.,]\d+)?)\s*(mil)?\s*vendid/i) || []);
  const vendas = vendidosTxt[1] ? Math.round(Number(vendidosTxt[1].replace(',', '.')) * (vendidosTxt[2] ? 1000 : 1)) : 0;
  const fotos = (c.pictures && c.pictures.pictures) || [];
  const foto = fotos[0] && fotos[0].id ? `https://http2.mlstatic.com/D_Q_NP_2X_${fotos[0].id}-AB.jpg` : '';
  const url = m.url ? `${m.url}${m.url_params || ''}` : '';
  return { chave: `ml:${m.id}`, id: m.id, productId: m.product_id || m.id, url, titulo, preco: atual, desconto, comissao, vendas, img: foto, loja: 'Mercado Livre', tipo: 'oferta' };
}

// Busca no hub (algumas páginas), escolhe as boas que ainda não estão na fila e gera o link de cada uma.
async function buscarMl({ jaTem = () => false, paginas = 5, limite = 25, tag = 'geyssonsantos', abrirNavegador = abrirNavegadorPadrao } = {}) {
  const b = await abrirNavegador();
  let p = null;
  try {
    const ctx = b.contexts()[0];
    p = await ctx.newPage();
    await p.goto(HUB, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {});
    if (!/mercadolivre\.com\.br\/afiliados/.test(p.url())) throw Object.assign(new Error('Mercado Livre: a conta de afiliado saiu no S23. Entre de novo em SERVIDOR_GEYSSON › Contas conectadas.'), { desconectada: true });
    const cards = [];
    for (const sort of ['relevance']) {
      for (let i = 0; i < paginas; i += 1) {
        const j = await p.evaluate(async ({ sort, offset }) => {
          const r = await fetch('/affiliate-program/api/hub/search?is_affiliate=true&device=desktop', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ search: '', sort, filters: [], offset }) });
          return r.ok ? r.json() : { erro: r.status };
        }, { sort, offset: i * 18 });
        if (j.erro) throw new Error(`Mercado Livre respondeu ${j.erro} na busca de afiliados.`);
        const lista = (j.polycard_client_model && j.polycard_client_model.polycards) || [];
        cards.push(...lista);
        if (!lista.length || !j.next_offset) break;
      }
    }
    const vistas = cards.map(doCard).filter((o) => o.id && o.url && o.titulo);
    // Só as melhores e que ainda não estão na fila: desconto bom ou comissão boa.
    const boas = vistas.filter((o) => !jaTem(o.chave) && o.comissao > 0 && (o.desconto >= 15 || o.comissao >= 8))
      .sort((a, b2) => (b2.desconto * 2 + b2.comissao) - (a.desconto * 2 + a.comissao)).slice(0, limite);
    const ofertas = [];
    for (const o of boas) {
      const r = await p.evaluate(async ({ o, tag }) => {
        const resp = await fetch('/affiliate-program/api/v2/affiliates/createLink', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ itemId: o.productId, type: 'product', extraCommission: 'false', itemAddToList: o.id, tag, urls: [o.url] }) });
        return resp.ok ? resp.json() : { erro: resp.status };
      }, { o, tag });
      const link = r && r.urls && r.urls[0] && r.urls[0].short_url;
      if (link && /^https:\/\/meli\.la\//.test(link)) ofertas.push({ ...o, link });
      await p.waitForTimeout(800);
    }
    return { vistas: vistas.length, ofertas };
  } finally {
    if (p) await p.close().catch(() => {});
    await b.close().catch(() => {});
  }
}

module.exports = { buscarMl, doCard };
