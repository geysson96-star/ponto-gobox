'use strict';
// Cupons para os Achadinhos, sempre num produto com o link de afiliado do dono.
// - Amazon: produtos da página "Cupons" (amazon.com.br/coupons), com o preço já com o cupom.
// - Mercado Livre: cupons "Mais usados" (mercadolivre.com.br/cupons). Só entra o cupom que apareceu
//   ("com Cupom") na página do produto ou, nos cupons de loja, no próprio link de afiliado.
// Nenhum cupom é ativado na conta: o robô só lê as páginas.
const { doProduto } = require('./achadinhos-amazon');
const { doCard } = require('./achadinhos-ml');

const HORA = 3600_000;
const FUSO = 3 * HORA; // America/Bahia
const dataBR = (t) => new Date(t - FUSO).toISOString().slice(0, 10).split('-').reverse().join('/');
// "R$ 1.100,01", "R$ 69,9", "R$ 2.500" e "R$ 17.5" (o Mercado Livre mistura os formatos).
function dinheiro(s) {
  const m = String(s || '').match(/\d[\d.,]*/); if (!m) return 0;
  const t = m[0].replace(/[.,]$/, '');
  if (t.includes(',')) return Number(t.replace(/\./g, '').replace(',', '.')) || 0;
  return Number(/\.\d{3}(\.|$)/.test(t) ? t.replace(/\./g, '') : t) || 0;
}
const brl = (v) => `R$ ${Number(v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+,)/g, '.')}`;
const limpo = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// ---------- Amazon ----------
function doProdutoCupom(x) {
  const o = doProduto(x);
  const f = ((((x.coupon || {}).label || {}).fragments) || []).find((y) => y.money) || {};
  const com = Number((f.money || {}).amount) || 0;
  if (!o.asin || !o.titulo || !(com > 0) || com >= o.preco) return null;
  const antes = Number(((x.price || {}).basisPrice || {}).price) || 0;
  const r = x.customerReviews || {};
  return { ...o, chave: `cupom:amazon:${o.asin}`, tipo: 'cupom', preco: com, preco_de: o.preco, desconto: Math.round((1 - com / Math.max(antes, o.preco)) * 100),
    so_cupom: Math.round((1 - com / o.preco) * 100), nota: dinheiro((r.rating || {}).shortDisplayString), avaliacoes: Number((r.count || {}).value) || 0,
    detalhe: 'Marque a caixinha do cupom na página antes de comprar' };
}
// O robô posta sozinho: fora bebida alcoólica, remédio e suplemento.
const FORA = /\b(vinhos?|cervejas?|whisky|vodka|gin|cacha[çc]a|espumante|licor|suplemento|vitamina|c[áa]psulas?|comprimidos?|eletr[óo]litos|creatina|whey|ferro infantil|lisina)\b/i;
const amazonVale = (o) => Boolean(o) && !FORA.test(o.titulo) && o.nota >= 4 && o.avaliacoes >= 20 && o.so_cupom >= 10;

async function cuponsAmazon(p, { ignorar = () => false, paginas = 5, limite = 25, agora = Date.now() } = {}) {
  await p.goto('https://www.amazon.com.br/deals', { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {});
  await p.waitForTimeout(3000);
  const produtos = [];
  for (let i = 0; i < paginas; i += 1) {
    const j = await p.evaluate(async (inicio) => {
      const rc = encodeURIComponent(JSON.stringify({ pageTypeId: 'deals', rankGroup: 'PARENT_ASIN_RANKING' }));
      const f = encodeURIComponent(JSON.stringify({ includedDepartments: [], excludedDepartments: [], includedTags: [], excludedTags: [], promotionTypes: ['COUPON'], accessTypes: [], brandIds: [], unifiedIds: [] }));
      const r = await fetch(`/d2b/api/v1/products/search?pageSize=30&startIndex=${inicio}&calculateRefinements=false&rankingContext=${rc}&filters=${f}`, { credentials: 'include' });
      return r.ok ? r.json() : { erro: r.status };
    }, i * 30);
    if (j.erro) throw new Error(`Amazon respondeu ${j.erro} nos cupons.`);
    produtos.push(...(j.products || []));
    if (!j.products || !j.products.length || !j.nextIndex) break;
  }
  const vistos = produtos.map(doProdutoCupom).filter(Boolean);
  const cupons = vistos.filter((o) => amazonVale(o) && !ignorar(o.chave)).sort((a, b) => (b.so_cupom * 2 + b.desconto) - (a.so_cupom * 2 + a.desconto)).slice(0, limite)
    .map((o) => ({ ...o, vence_em: new Date(agora + 6 * HORA).toISOString() })); // só vale enquanto aparece nas buscas
  return { vistos: vistos.length, cupons };
}

// ---------- Mercado Livre ----------
const NOMES = [[/\bUD\b/, 'utilidades para casa'], [/\b3C\b/, 'eletrônicos'], [/\bLRP\b/, 'La Roche-Posay'], [/\bFashion\b/i, 'moda'], [/\bSNEAKERS\b/i, 'tênis'], [/OFF m[óo]veis (para|pra) casa/i, 'OFF em móveis para casa']];
function doCupomMl(c, agora = Date.now()) {
  const tx = (x) => limpo((x && x.text) || (typeof x === 'string' ? x : ''));
  const id = String(c.campaignId || c.campaign_id || ''); const nome = tx(c.title);
  if (!/^\d+$/.test(id) || !nome) return null;
  const am = c.amount || {}; const pct = Number(((nome.match(/(\d+(?:[.,]\d+)?)\s*%/) || [])[1] || '0').replace(',', '.'));
  const valor = pct ? 0 : dinheiro((nome.match(/R\$\s*[\d.,]+/) || [])[0]);
  if (!pct && !valor) return null;
  const sub = tx(c.initialSubtitle || c.initial_subtitle || c.subtitle); const loja = limpo((sub.match(/^Em produtos de (.+)$/i) || [])[1]).replace(/_/g, ' ');
  let titulo = NOMES.reduce((t, [de, para]) => t.replace(de, para), nome);
  if (loja) titulo = `${titulo} na loja ${loja}`;
  const min = am.minAmount || am.min_amount || ''; const cap = am.capAmount || am.cap_amount || '';
  const fim = Date.parse(((c.futureCouponInfo || c.future_coupon_info || {}).expiration_date) || '');
  const lista = String((c.action || {}).value || '');
  return { id, chave: `cupom:ml:${id}`, titulo, pct, valor, minimo: /sem compra/i.test(min) ? 0 : dinheiro(min), teto: dinheiro(cap), fim: Number.isFinite(fim) ? fim : agora + 24 * HORA,
    lista: /^https:\/\/lista\.mercadolivre\.com\.br\//.test(lista) ? lista : '', itens: (c.items || []).map((i) => limpo(i.altText || i.alt_text)).filter(Boolean) };
}
const aba = (c, preco) => { const d = c.pct ? preco * c.pct / 100 : c.valor; return Math.round((preco - Math.min(d, c.teto || d)) * 100) / 100; };
// O que a página do produto escreve ("R$ 15 com Cupom", "15% OFF com Cupom") tem que bater com este cupom.
function confere(c, preco, texto) {
  if (!(preco > 0) || preco < c.minimo) return false;
  const t = limpo(texto); const final = aba(c, preco);
  for (const m of t.matchAll(/(\d+)\s*% OFF com cupom/gi)) if (c.pct && Number(m[1]) === c.pct) return true;
  for (const m of t.matchAll(/R\$\s*([\d.]+)(?:\s*,\s*(\d{2}))? OFF com cupom/gi)) if (c.valor && Math.abs(dinheiro(m[1]) - c.valor) < 1) return true;
  for (const m of t.matchAll(/R\$\s*([\d.]+)(?:\s*,\s*(\d{2}))? com cupom/gi)) if (Math.abs(dinheiro(m[1]) + Number(m[2] || 0) / 100 - final) < 1) return true;
  return false;
}
function montarMl(c, prod, link, agora = Date.now()) {
  return { chave: c.chave, tipo: 'cupom', loja: 'Mercado Livre', titulo: c.titulo, produto: prod.titulo, link, img: prod.img || '',
    // Só escreve o preço com cupom quando a página do produto confirmou.
    preco: prod.conferido ? aba(c, prod.preco) : 0, preco_de: prod.conferido ? prod.preco : 0,
    desconto: Math.round((1 - aba(c, prod.preco) / prod.preco) * 100), vendas: 0, comissao: prod.comissao || 0, validade: dataBR(c.fim), vence_em: new Date(Math.min(c.fim, agora + 36 * HORA)).toISOString(),
    detalhe: [[c.minimo ? `Compra mínima de ${brl(c.minimo)}` : '', c.teto && c.pct ? `desconto de até ${brl(c.teto)}` : ''].filter(Boolean).join(' · '),
      c.lista ? 'O desconto entra sozinho no produto' : 'No produto, toque em *Ver cupons* e em *Aplicar*'].filter(Boolean).join('\n✂️ ') };
}

// Lê os cupons do estado da página (roda dentro do navegador).
function lerCupons() {
  const s = document.getElementById('__NORDIC_RENDERING_CTX__'); if (!s) return null;
  const t = s.textContent; const i = t.indexOf('{'); let n = 0; let q = false; let e = false; let f = i;
  for (; f < t.length; f += 1) { const ch = t[f]; if (q) { if (e) e = false; else if (ch === '\\') e = true; else if (ch === '"') q = false; } else if (ch === '"') q = true; else if (ch === '{') n += 1; else if (ch === '}') { n -= 1; if (!n) break; } }
  const fora = []; const anda = (o) => { if (!o || typeof o !== 'object') return; if ((o.campaignId || o.campaign_id) && o.title && o.items) { fora.push(JSON.parse(JSON.stringify(o))); return; } Object.values(o).forEach(anda); };
  anda(JSON.parse(t.slice(i, f + 1))); return fora;
}
// Produtos da lista de um cupom de loja que aparecem "com Cupom" (roda dentro do navegador).
function lerLista() {
  return [...document.querySelectorAll('.poly-card')].filter((c) => /com cupom/i.test(c.innerText)).slice(0, 24).map((c) => {
    const a = c.querySelector('a.poly-component__title, h2 a, h3 a'); const v = c.querySelector('.poly-price__current'); const im = c.querySelector('img');
    const f = v && v.querySelector('.andes-money-amount__fraction'); const ct = v && v.querySelector('.andes-money-amount__cents');
    const src = im ? [im.src, im.dataset.src].find((x) => /^https:/.test(x || '')) : '';
    return { titulo: a ? a.innerText.trim() : '', url: a ? a.href.split('#')[0] : '', preco: f ? Number(f.textContent.replace(/\./g, '')) + Number(ct ? ct.textContent : 0) / 100 : 0, img: src || '' };
  }).filter((x) => x.titulo && /^https:\/\/(www|produto)\.mercadolivre\.com\.br\//.test(x.url));
}
const linkDe = (p, corpo) => p.evaluate(async (corpo) => {
  const r = await fetch('https://www.mercadolivre.com.br/affiliate-program/api/v2/affiliates/createLink', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const j = r.ok ? await r.json() : {}; return ((j.urls || [])[0] || {}).short_url || '';
}, corpo);

async function cuponsMl(p, { ignorar = () => false, limite = 10, paginasProduto = 12, tag = 'geyssonsantos', agora = Date.now(), log = () => {} } = {}) {
  const ir = async (u, ms = 3000) => { await p.goto(u, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {}); await p.waitForTimeout(ms); };
  await ir('https://www.mercadolivre.com.br/cupons/filter?most_used=true');
  const lidos = await p.evaluate(lerCupons).catch(() => null);
  if (!lidos) throw new Error('Mercado Livre: a página de cupons não abriu como esperado.');
  const porId = new Map(); for (const c of lidos.map((x) => doCupomMl(x, agora)).filter(Boolean)) if (!porId.has(c.id)) porId.set(c.id, c);
  const bons = [...porId.values()].filter((c) => c.fim > agora + 2 * HORA && (c.pct >= 10 || c.valor >= 10) && (!c.lista || c.pct >= 15 || c.valor) && !/internacional/i.test(c.titulo) && !ignorar(c.chave));
  const achados = []; // [cupom, produto, pedido do link]
  const pagina = () => p.evaluate(() => ({ t: document.body.innerText, preco: Number((document.querySelector('meta[itemprop=price]') || {}).content) || 0 })).catch(() => null);
  // 1. Cupons de loja: a própria lista mostra quais produtos têm o desconto.
  for (const c of bons.filter((x) => x.lista).slice(0, 4)) {
    await ir(c.lista); const prods = await p.evaluate(lerLista).catch(() => []);
    const x = prods.find((y) => y.preco >= Math.max(c.minimo, 20)); if (!x) { log(`sem produto: ${c.titulo}`); continue; }
    achados.push([c, { ...x, conferido: true }, { tag, urls: [x.url] }, true]);
  }
  // 2. Cupons por marca ou categoria: procura na Central de afiliados e confere na página do produto.
  const porProcurar = bons.filter((x) => !x.lista).slice(0, 14);
  if (porProcurar.length) {
    await ir('https://www.mercadolivre.com.br/afiliados/hub', 1500);
    if (!/mercadolivre\.com\.br\/afiliados/.test(p.url())) throw Object.assign(new Error('Mercado Livre: a conta de afiliado saiu no S23. Entre de novo em SERVIDOR_GEYSSON › Contas conectadas.'), { desconectada: true });
  }
  const candidatos = [];
  for (const c of porProcurar) {
    const buscas = [...new Set([limpo((c.titulo.match(/OFF em (.+)$/i) || [])[1])].concat(c.itens.slice(0, 2).map((t) => t.split(' ').slice(0, 3).join(' '))))].filter(Boolean).slice(0, 3);
    const cards = new Map();
    for (const b of buscas) {
      const l = await p.evaluate(async (s) => { const r = await fetch('/affiliate-program/api/hub/search?is_affiliate=true&device=desktop', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ search: s, sort: 'relevance', filters: [], offset: 0 }) }); const j = r.ok ? await r.json() : {}; return ((j.polycard_client_model || {}).polycards || []).slice(0, 8); }, b).catch(() => []);
      for (const o of l.map(doCard)) if (o.id && o.url && o.titulo && o.comissao > 0 && o.preco >= c.minimo && !cards.has(o.id)) cards.set(o.id, o);
      await p.waitForTimeout(500);
    }
    // Primeiro os que mais se parecem com os produtos que o cupom mostra.
    const pal = new Set(c.itens.join(' ').toLowerCase().split(/[^a-zà-ú0-9]+/).filter((w) => w.length > 2));
    const nota = (o) => o.titulo.toLowerCase().split(/[^a-zà-ú0-9]+/).filter((w) => pal.has(w)).length;
    const l = [...cards.values()].map((o) => [nota(o), o]).filter(([n]) => n >= 2).sort((a, b) => b[0] - a[0]).slice(0, 2).map(([, o]) => o);
    log(`${c.titulo}: ${cards.size} no hub, ${l.length} parecidos`); if (l.length) candidatos.push([c, l]);
  }
  let abertas = 0;
  for (const [c, l] of candidatos) for (const o of l) {
    if (achados.length >= limite || abertas >= paginasProduto || achados.some(([x]) => x === c)) break;
    abertas += 1; await ir(`https://${o.url.replace(/^https?:\/\//, '')}`, 2500);
    const pg = await pagina();
    const ok = pg && confere(c, pg.preco, pg.t); log(`${c.titulo} | ${o.titulo.slice(0, 50)} | ${pg && pg.preco} | ${ok ? 'confere' : (limpo(pg && pg.t).match(/.{0,25}com cupom/i) || ['sem cupom'])[0]}`);
    if (ok) achados.push([c, { ...o, preco: pg.preco, conferido: true }, { itemId: o.productId, type: 'product', extraCommission: 'false', itemAddToList: o.id, tag, urls: [o.url] }]);
  }
  if (achados.length) await ir('https://www.mercadolivre.com.br/afiliados/hub', 1500);
  const cupons = [];
  const comLink = [];
  for (const [c, prod, corpo, abrir] of achados) { const link = await linkDe(p, corpo).catch(() => ''); if (/^https:\/\/meli\.la\//.test(link)) comLink.push([c, prod, link, abrir]); await p.waitForTimeout(700); }
  for (const [c, prod, link, abrir] of comLink) {
    // O link de afiliado pode abrir o mesmo produto de outro vendedor, sem o cupom da loja: abre e confere.
    if (abrir) { await ir(link); const t = await p.evaluate(() => document.body.innerText.split(/Ir para (o )?produto/i)[0]).catch(() => ''); const ok = confere(c, prod.preco, t); log(`${c.titulo} | ${prod.titulo.slice(0, 50)} | link ${ok ? 'confere' : 'sem o cupom'}`); if (!ok) continue; }
    cupons.push(montarMl(c, prod, link, agora));
  }
  return { vistos: porId.size, cupons };
}

async function comPagina(abrirNavegador, fn) {
  const b = await abrirNavegador(); let p = null;
  try {
    p = await b.contexts()[0].newPage();
    await p.route('**/*', (r) => (/^(image|media|font)$/.test(r.request().resourceType()) ? r.abort() : r.continue())).catch(() => {}); // só precisa do texto
    return await fn(p);
  } finally { if (p) await p.close().catch(() => {}); await b.close().catch(() => {}); }
}
async function abrirNavegadorPadrao() {
  process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';
  process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE || 'ubuntu24.04-arm64';
  process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
  return require('playwright-core').chromium.connectOverCDP(process.env.CDP_URL || 'http://127.0.0.1:9222', { timeout: 90_000 });
}
const buscar = (loja, o = {}) => comPagina(o.abrirNavegador || abrirNavegadorPadrao, (p) => (loja === 'amazon' ? cuponsAmazon : cuponsMl)(p, o));

module.exports = { buscar, doProdutoCupom, amazonVale, doCupomMl, confere, montarMl, dinheiro, dataBR, brl, FORA };
