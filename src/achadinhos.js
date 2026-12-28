'use strict';
// Achadinhos do Dia: fila de ofertas de afiliado e postagem automática no grupo do WhatsApp.
// - Ofertas entram por planilha/links (painel) ou pela API de afiliados da Shopee (automática).
// - O robô do WhatsApp do S23 pergunta /api/achadinhos/proximo a cada minuto; o site decide se é
//   hora de postar (intervalo de 30 a 60 min, só entre o início e o fim do dia) e qual oferta.
// - Escolha: ofertas novas primeiro (melhor pontuação), alternando as lojas; um cupom a cada
//   `cupomCada` ofertas (o mesmo cupom só volta depois de um dia); sem novas, repete a mais antiga já postada (há 3+ dias).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const GRUPO_PADRAO = '120363431704608762@g.us'; // Achadinhos do Dia
const CONFIG_PADRAO = { ativo: false, intervaloMin: 30, intervaloMax: 60, inicio: 7, fim: 22, cupomCada: 4, grupo: GRUPO_PADRAO, repetirDias: 3 };
const FUSO = 3 * 3600_000; // America/Bahia

function garantir(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS ach_ofertas (
      chave TEXT PRIMARY KEY, tipo TEXT NOT NULL DEFAULT 'oferta', loja TEXT, titulo TEXT, link TEXT NOT NULL,
      preco REAL, vendas REAL, comissao REAL, desconto REAL, img TEXT, codigo TEXT, validade TEXT,
      score REAL NOT NULL DEFAULT 0, origem TEXT, criado_em TEXT NOT NULL, postado_vezes INTEGER NOT NULL DEFAULT 0,
      ultimo_post_em TEXT, ativo INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS ach_posts (id INTEGER PRIMARY KEY, chave TEXT, em TEXT NOT NULL, ok INTEGER, erro TEXT);
    CREATE TABLE IF NOT EXISTS ach_estado (k TEXT PRIMARY KEY, v TEXT);`);
  const colunas = new Set(db.prepare('PRAGMA table_info(ach_ofertas)').all().map((x) => x.name));
  for (const [c, t] of [['produto', 'TEXT'], ['preco_de', 'REAL'], ['detalhe', 'TEXT'], ['vence_em', 'TEXT']]) if (!colunas.has(c)) db.exec(`ALTER TABLE ach_ofertas ADD COLUMN ${c} ${t}`);
}
const ler = (db, k, padrao) => { const r = db.prepare('SELECT v FROM ach_estado WHERE k = ?').get(k); try { return r ? JSON.parse(r.v) : padrao; } catch { return padrao; } };
const gravar = (db, k, v) => db.prepare('INSERT OR REPLACE INTO ach_estado (k, v) VALUES (?, ?)').run(k, JSON.stringify(v));

function config(db) { garantir(db); return { ...CONFIG_PADRAO, ...ler(db, 'config', {}) }; }
function salvarConfig(db, c = {}) {
  const atual = config(db);
  const n = { ...atual }; delete n.cupomHoras; // era um cupom às 12h e outro às 19h
  if (typeof c.ativo === 'boolean') n.ativo = c.ativo;
  const int = (v, a, b) => Math.min(b, Math.max(a, Math.round(Number(v))));
  if (c.intervaloMin !== undefined) n.intervaloMin = int(c.intervaloMin, 10, 240);
  if (c.intervaloMax !== undefined) n.intervaloMax = int(c.intervaloMax, n.intervaloMin, 360);
  if (n.intervaloMax < n.intervaloMin) n.intervaloMax = n.intervaloMin;
  if (c.inicio !== undefined) n.inicio = int(c.inicio, 0, 23);
  if (c.fim !== undefined) n.fim = int(c.fim, 1, 24);
  if (c.cupomCada !== undefined && Number.isFinite(Number(c.cupomCada))) n.cupomCada = int(c.cupomCada, 0, 30); // 0 = sem cupons
  if (c.repetirDias !== undefined) n.repetirDias = int(c.repetirDias, 1, 60);
  if (typeof c.grupo === 'string' && /^\d{10,30}@g\.us$/.test(c.grupo)) n.grupo = c.grupo;
  gravar(db, 'config', n);
  return n;
}

// ---------- entrada de ofertas ----------
function parseCSV(t) {
  const rows = []; let r = []; let f = ''; let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',' || c === ';') { r.push(f); f = ''; }
    else if (c === '\n') { r.push(f); rows.push(r); r = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || r.length) { r.push(f); rows.push(r); }
  return rows;
}
function num(v) {
  if (v == null) return 0;
  let s = String(v).replace(/[^0-9.,kmil]/gi, ''); let mult = 1;
  if (/mil|k/i.test(s)) mult = 1000;
  s = s.replace(/[a-z]/gi, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  return (parseFloat(s) || 0) * mult;
}
function lojaDoLink(link) {
  if (/meli\.la|mercadoli/i.test(link)) return 'Mercado Livre';
  if (/shopee/i.test(link)) return 'Shopee';
  if (/amazon|amzn/i.test(link)) return 'Amazon';
  if (/shein/i.test(link)) return 'Shein';
  if (/aliexpress|s\.click\.ali/i.test(link)) return 'AliExpress';
  if (/magazineluiza|magalu/i.test(link)) return 'Magalu';
  return 'Loja';
}
const pontuar = (o) => (o.desconto || 0) * 2 + Math.log10((o.vendas || 0) + 1) * 10 + (o.comissao || 0);

// Mesmo formato das planilhas do n8n (Shopee "Obter link em massa" e as montadas para ML/Amazon/Shein/cupons).
function lerPlanilha(texto) {
  const txt = String(texto || '').replace(/^\uFEFF/, '');
  const rows = parseCSV(txt).filter((r) => r.some((c) => c.trim()));
  // Lista de links, um por linha.
  if (rows.length && rows.every((r) => r.length === 1 && /^https?:\/\//.test(r[0].trim()))) {
    return rows.map((r) => { const link = r[0].trim(); return { chave: link, link, loja: lojaDoLink(link), tipo: 'oferta', titulo: '' }; });
  }
  if (rows.length < 2) return [];
  const h = rows[0].map((x) => x.toLowerCase().trim());
  const pick = (keys) => h.findIndex((x) => keys.some((k) => x.includes(k)));
  const iId = pick(['item id', 'itemid', 'id do item', 'id do produto']); const iNome = pick(['item name', 'nome', 'product name', 'titulo', 'título']);
  const iPreco = pick(['price', 'preço', 'preco']); const iVendas = pick(['sales', 'vendas', 'sold']); const iCom = pick(['commission rate', 'taxa de comiss', 'comissão (%)']);
  const iDesc = pick(['discount', 'desconto']); const iImg = pick(['image', 'imagem']); const iMkt = pick(['marketplace']); const iTipo = pick(['tipo']);
  const iCod = pick(['cupom', 'código do cupom', 'codigo do cupom']); const iVal = pick(['validade']); const iLoja = pick(['nome da loja', 'shop name']);
  const iLink = pick(['offer link', 'link da oferta', 'short link', 'link de oferta', 'link curto']);
  const out = [];
  for (const r of rows.slice(1)) {
    let link = iLink >= 0 ? r[iLink] : (r.find((c) => /^https?:\/\//.test(c.trim())) || '');
    if (!link || !/^https?:/.test(link.trim())) continue;
    link = link.trim();
    const loja = iMkt >= 0 && r[iMkt] && r[iMkt].trim() ? r[iMkt].trim() : lojaDoLink(link);
    const idv = iId >= 0 && r[iId] ? r[iId].trim() : '';
    const o = {
      chave: idv ? (idv.includes(':') ? idv : `${loja.toLowerCase().replace(/\s+/g, '')}:${idv}`) : link,
      titulo: iNome >= 0 ? r[iNome].trim() : '', link, loja, tipo: iTipo >= 0 && r[iTipo] ? r[iTipo].trim().toLowerCase() : 'oferta',
      validade: iVal >= 0 && r[iVal] ? r[iVal].trim() : '', codigo: iCod >= 0 && r[iCod] ? r[iCod].trim() : '',
      preco: iPreco >= 0 ? num(r[iPreco]) : 0, vendas: iVendas >= 0 ? num(r[iVendas]) : 0, comissao: iCom >= 0 ? num(r[iCom]) : 0,
      desconto: iDesc >= 0 ? num(r[iDesc]) : 0, img: iImg >= 0 ? (r[iImg] || '').trim() : '', lojaNome: iLoja >= 0 ? (r[iLoja] || '').trim() : ''
    };
    if (o.tipo !== 'cupom') o.tipo = 'oferta';
    out.push(o);
  }
  return out;
}

function adicionar(db, ofertas, origem = 'planilha', agora = Date.now()) {
  garantir(db);
  const em = new Date(agora).toISOString();
  const up = db.prepare(`INSERT INTO ach_ofertas (chave, tipo, loja, titulo, link, preco, vendas, comissao, desconto, img, codigo, validade, score, origem, criado_em, produto, preco_de, detalhe, vence_em)
    VALUES (@chave, @tipo, @loja, @titulo, @link, @preco, @vendas, @comissao, @desconto, @img, @codigo, @validade, @score, @origem, @criado_em, @produto, @preco_de, @detalhe, @vence_em)
    ON CONFLICT(chave) DO UPDATE SET titulo = COALESCE(NULLIF(excluded.titulo, ''), titulo), link = excluded.link, preco = excluded.preco,
      vendas = excluded.vendas, comissao = excluded.comissao, desconto = excluded.desconto, img = COALESCE(NULLIF(excluded.img, ''), img),
      validade = excluded.validade, codigo = excluded.codigo, score = excluded.score, ativo = 1,
      produto = excluded.produto, preco_de = excluded.preco_de, detalhe = excluded.detalhe, vence_em = excluded.vence_em`);
  let novas = 0; let atualizadas = 0; let ignoradas = 0;
  for (const o of ofertas) {
    if (!o || !o.link || !/^https?:\/\//.test(o.link)) continue;
    if (!linkDeAfiliado(o.link)) { ignoradas += 1; continue; }
    const antes = db.prepare('SELECT 1 FROM ach_ofertas WHERE chave = ?').get(String(o.chave || o.link).slice(0, 300));
    up.run({
      chave: String(o.chave || o.link).slice(0, 300), tipo: o.tipo === 'cupom' ? 'cupom' : 'oferta', loja: String(o.loja || lojaDoLink(o.link)).slice(0, 40),
      titulo: String(o.titulo || '').slice(0, 300), link: String(o.link).slice(0, 600), preco: Number(o.preco) || 0, vendas: Number(o.vendas) || 0,
      comissao: Number(o.comissao) || 0, desconto: Number(o.desconto) || 0, img: String(o.img || '').slice(0, 600), codigo: String(o.codigo || '').slice(0, 60),
      validade: String(o.validade || '').slice(0, 40), score: pontuar(o), origem: String(origem).slice(0, 40), criado_em: em,
      produto: String(o.produto || '').slice(0, 300), preco_de: Number(o.preco_de) || 0, detalhe: String(o.detalhe || '').slice(0, 300), vence_em: String(o.vence_em || '').slice(0, 30)
    });
    if (antes) atualizadas += 1; else novas += 1;
  }
  return { novas, atualizadas, ignoradas };
}

// ---------- só link de afiliado que paga ----------
// Só vai para o grupo link que é de afiliado da conta do dono (rende comissão):
// ML meli.la (gerado na Central de afiliados), Shopee s.shopee.com.br / shope.ee (gerado no portal de
// afiliados), Amazon com a etiqueta de associado do dono, Shein onelink com o código de afiliado.
const TAG_AMAZON = process.env.AMAZON_TAG || 'achadinh07e7d-20';
function linkDeAfiliado(link) {
  let u; try { u = new URL(String(link)); } catch { return false; }
  const h = u.hostname.toLowerCase();
  if (h === 'meli.la' || (/(^|\.)mercadolivre\.com$/.test(h) && u.pathname.startsWith('/sec/'))) return true;
  if (h === 's.shopee.com.br' || h === 'shope.ee') return true;
  if (/(^|\.)amazon\.com\.br$/.test(h)) return u.searchParams.get('tag') === TAG_AMAZON;
  if (h === 'amzn.to') return true; // encurtador do próprio painel de associados
  if (h === 'onelink.shein.com') return /_KOC/i.test(u.searchParams.get('ismg_ol') || '');
  return false;
}

// ---------- escolha e texto ----------
function vencida(o, agora) {
  if (o.vence_em && Date.parse(o.vence_em) < agora) return true; // cupom que não apareceu mais nas buscas
  const m = String(o.validade || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? new Date(+m[3], +m[2] - 1, +m[1], 23, 59, 59).getTime() < agora : false;
}
const horaLocal = (agora) => new Date(agora - FUSO).getUTCHours();
const diaLocal = (agora) => new Date(agora - FUSO).toISOString().slice(0, 10);

function escolher(db, agora = Date.now()) {
  const cfg = config(db);
  const todas = db.prepare('SELECT * FROM ach_ofertas WHERE ativo = 1').all().filter((o) => !vencida(o, agora) && linkDeAfiliado(o.link));
  if (cfg.cupomCada && ler(db, 'desdeCupom', cfg.cupomCada) >= cfg.cupomCada) {
    const ontem = new Date(agora - 24 * 3600_000).toISOString(); const lojaCupom = ler(db, 'ultimaLojaCupom', '');
    const cupons = todas.filter((o) => o.tipo === 'cupom' && !(o.ultimo_post_em > ontem))
      .sort((a, b) => (a.postado_vezes - b.postado_vezes) || (b.score - a.score));
    if (cupons.length) return { oferta: cupons.find((o) => o.loja !== lojaCupom) || cupons[0] };
  }
  const ofertas = todas.filter((o) => o.tipo !== 'cupom');
  const ultimaLoja = ler(db, 'ultimaLoja', '');
  const novas = ofertas.filter((o) => !o.postado_vezes).sort((a, b) => (Boolean(b.img) - Boolean(a.img)) || (b.score - a.score)); // com foto primeiro
  if (novas.length) return { oferta: novas.find((o) => o.loja !== ultimaLoja && (o.img || !novas[0].img)) || novas[0] };
  const limite = new Date(agora - cfg.repetirDias * 86400_000).toISOString();
  const repetir = ofertas.filter((o) => o.ultimo_post_em && o.ultimo_post_em < limite)
    .sort((a, b) => String(a.ultimo_post_em).localeCompare(String(b.ultimo_post_em)) || b.score - a.score);
  if (repetir.length) return { oferta: repetir.find((o) => o.loja !== ultimaLoja) || repetir[0] };
  return null;
}

function texto(o) {
  const { brl } = require('./achadinhos-cupons');
  const titulo = o.titulo ? (o.titulo.length > 90 ? `${o.titulo.slice(0, 87)}...` : o.titulo) : 'Achadinho do dia';
  if (o.tipo === 'cupom') {
    let t = `🎟️ *CUPOM ${String(o.loja || '').toUpperCase()}*\n\n*${titulo}*\n`;
    if (o.produto) t += `Exemplo: ${o.produto.length > 90 ? `${o.produto.slice(0, 87)}...` : o.produto}\n`;
    if (o.preco && o.preco_de > o.preco) t += `\n💰 De ${brl(o.preco_de)} por *${brl(o.preco)}* com o cupom\n`;
    if (o.detalhe) t += `✂️ ${o.detalhe}\n`;
    if (o.codigo) t += `\n🔑 Código: *${o.codigo}*\n`;
    if (o.validade) t += `⏳ Válido até ${o.validade}\n`;
    return `${t}\n👉 Resgate aqui: ${o.link}\n\n_Cupons são limitados e podem acabar a qualquer momento._`;
  }
  let t = `🔥 *${titulo}*\n\n`;
  if (o.preco) t += `💰 Por *${brl(o.preco)}*${o.desconto ? ` (${Math.round(o.desconto)}% OFF)` : ''}\n`;
  if (o.vendas) t += `⭐ ${o.vendas >= 1000 ? `${Math.floor(o.vendas / 1000)} mil+` : Math.round(o.vendas)} vendidos\n`;
  return `${t}🛍️ ${o.loja}\n\n🛒 Compre aqui: ${o.link}\n\n_Preço e estoque podem mudar a qualquer momento._`;
}

// O robô pergunta a cada minuto. Devolve a mensagem quando é hora de postar.
function proximo(db, agora = Date.now(), { forcar = false } = {}) {
  const cfg = config(db);
  if (!forcar) {
    if (!cfg.ativo) return null;
    const h = horaLocal(agora);
    if (h < cfg.inicio || h >= cfg.fim) return null;
    const prox = ler(db, 'proximoEm', 0);
    if (agora < prox) return null;
    if (ler(db, 'emEnvio', null) && agora - ler(db, 'emEnvio', null).em < 10 * 60_000) return null;
  }
  const e = escolher(db, agora);
  if (!e) return null;
  gravar(db, 'emEnvio', { chave: e.oferta.chave, em: agora, cupom: e.oferta.tipo === 'cupom' });
  return { chave: e.oferta.chave, grupo: cfg.grupo, texto: texto(e.oferta), imagem: e.oferta.img || null, loja: e.oferta.loja };
}

// `ritmo` espaça mais as postagens (3 = três vezes mais devagar), para o número novo não ser bloqueado.
function resultado(db, chave, { ok, erro, ritmo = 1 } = {}, agora = Date.now()) {
  garantir(db);
  const cfg = config(db);
  const em = new Date(agora).toISOString();
  db.prepare('INSERT INTO ach_posts (chave, em, ok, erro) VALUES (?, ?, ?, ?)').run(String(chave), em, ok ? 1 : 0, erro ? String(erro).slice(0, 200) : null);
  const env = ler(db, 'emEnvio', null);
  gravar(db, 'emEnvio', null);
  if (ok) {
    db.prepare('UPDATE ach_ofertas SET postado_vezes = postado_vezes + 1, ultimo_post_em = ? WHERE chave = ?').run(em, String(chave));
    const o = db.prepare('SELECT loja, tipo FROM ach_ofertas WHERE chave = ?').get(String(chave));
    if (o && o.tipo === 'cupom') { gravar(db, 'desdeCupom', 0); gravar(db, 'ultimaLojaCupom', o.loja); }
    else if (o) { gravar(db, 'ultimaLoja', o.loja); gravar(db, 'desdeCupom', ler(db, 'desdeCupom', cfg.cupomCada) + 1); }
    const espera = (cfg.intervaloMin + Math.random() * (cfg.intervaloMax - cfg.intervaloMin)) * 60_000 * ritmo;
    gravar(db, 'proximoEm', agora + espera);
  } else {
    gravar(db, 'proximoEm', agora + 10 * 60_000); // tenta de novo em 10 min
  }
  return { ok: true };
}

function resumo(db, agora = Date.now()) {
  garantir(db);
  const cfg = config(db);
  const todas = db.prepare('SELECT * FROM ach_ofertas WHERE ativo = 1').all().filter((o) => !vencida(o, agora));
  const porLoja = {};
  for (const o of todas) { const l = porLoja[o.loja] = porLoja[o.loja] || { total: 0, novas: 0, cupons: 0 }; l.total += 1; if (o.tipo === 'cupom') l.cupons += 1; else if (!o.postado_vezes) l.novas += 1; }
  const fila = todas.filter((o) => o.tipo !== 'cupom' && !o.postado_vezes).sort((a, b) => b.score - a.score).slice(0, 30)
    .map((o) => ({ chave: o.chave, loja: o.loja, titulo: o.titulo, preco: o.preco, desconto: o.desconto, vendas: o.vendas, comissao: o.comissao, img: o.img, link: o.link }));
  const cupons = todas.filter((o) => o.tipo === 'cupom' && linkDeAfiliado(o.link)).sort((a, b) => (a.postado_vezes - b.postado_vezes) || (b.score - a.score)).slice(0, 40)
    .map((o) => ({ chave: o.chave, loja: o.loja, titulo: o.titulo, produto: o.produto, preco: o.preco, precoDe: o.preco_de, codigo: o.codigo, validade: o.validade, img: o.img, link: o.link, postado: o.ultimo_post_em }));
  const ultimos = db.prepare(`SELECT p.em, p.ok, p.erro, o.titulo, o.loja, o.chave, o.tipo FROM ach_posts p LEFT JOIN ach_ofertas o ON o.chave = p.chave ORDER BY p.id DESC LIMIT 15`).all();
  const hoje = diaLocal(agora);
  const postadosHoje = db.prepare("SELECT COUNT(*) AS n FROM ach_posts WHERE ok = 1 AND em >= ?").get(new Date(Date.parse(`${hoje}T00:00:00-03:00`)).toISOString()).n;
  return { config: cfg, proximoEm: ler(db, 'proximoEm', 0) || null, porLoja, fila, cupons, cuponsBusca: ler(db, 'cuponsBusca', null), ultimos, postadosHoje, shopeeApi: infoShopee(db), mlBusca: ler(db, 'mlBusca', null), shopeePortalBusca: ler(db, 'shopeePortalBusca', null), amazonBusca: ler(db, 'amazonBusca', null) };
}

function remover(db, chave) { garantir(db); db.prepare('UPDATE ach_ofertas SET ativo = 0 WHERE chave = ?').run(String(chave)); return { ok: true }; }

// ---------- Shopee: API oficial de afiliados (automática) ----------
let pastaDados = null;
const arqShopee = () => (pastaDados ? path.join(pastaDados, 'shopee-afiliados.json') : null);
function credShopee() { try { return JSON.parse(fs.readFileSync(arqShopee(), 'utf8')); } catch { return null; } }
function configurarShopee(appId, segredo) {
  if (!/^\d{5,20}$/.test(String(appId || '').trim())) throw Object.assign(new Error('O App ID tem só números.'), { status: 400 });
  if (String(segredo || '').trim().length < 16) throw Object.assign(new Error('A chave secreta parece incompleta.'), { status: 400 });
  fs.writeFileSync(arqShopee(), JSON.stringify({ appId: String(appId).trim(), segredo: String(segredo).trim() }), { mode: 0o600 });
  return { ok: true };
}
function infoShopee(db) {
  const c = credShopee();
  return { configurada: Boolean(c), ultimaBusca: db ? ler(db, 'shopeeBusca', null) : null };
}
async function chamarShopee(query, fetchFn = fetch) {
  const c = credShopee();
  if (!c) throw new Error('API de afiliados da Shopee não configurada.');
  const ts = Math.floor(Date.now() / 1000);
  const corpo = JSON.stringify({ query });
  const assinatura = crypto.createHash('sha256').update(`${c.appId}${ts}${corpo}${c.segredo}`).digest('hex');
  const r = await fetchFn('https://open-api.affiliate.shopee.com.br/graphql', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `SHA256 Credential=${c.appId}, Timestamp=${ts}, Signature=${assinatura}` }, body: corpo
  });
  const j = await r.json();
  if (j.errors && j.errors.length) throw new Error(`Shopee: ${j.errors[0].message}`);
  return j.data;
}
// Mais vendidos e maior comissão (algumas páginas), já com o link de afiliado.
async function buscarShopee(db, { paginas = 2, fetchFn = fetch } = {}) {
  const ofertas = [];
  for (const sortType of [2, 5]) {
    for (let page = 1; page <= paginas; page += 1) {
      const d = await chamarShopee(`{ productOfferV2(sortType: ${sortType}, page: ${page}, limit: 50) { nodes { itemId productName priceMin priceDiscountRate sales commissionRate imageUrl offerLink shopName ratingStar } pageInfo { hasNextPage } } }`, fetchFn);
      const p = d && d.productOfferV2;
      for (const n of (p && p.nodes) || []) {
        if (!n.offerLink) continue;
        ofertas.push({ chave: `shopee:${n.itemId}`, titulo: n.productName, link: n.offerLink, loja: 'Shopee', tipo: 'oferta',
          preco: Number(n.priceMin) || 0, vendas: Number(n.sales) || 0, comissao: (Number(n.commissionRate) || 0) * 100,
          desconto: Number(n.priceDiscountRate) || 0, img: n.imageUrl || '' });
      }
      if (!p || !p.pageInfo || !p.pageInfo.hasNextPage) break;
    }
  }
  // Só os melhores: corta os de pouca venda ou sem desconto nem comissão.
  const boas = ofertas.filter((o) => o.vendas >= 100 && (o.desconto >= 10 || o.comissao >= 8));
  const r = adicionar(db, boas, 'shopee-api');
  gravar(db, 'shopeeBusca', { em: new Date().toISOString(), vistas: ofertas.length, ...r });
  return r;
}

// Falha técnica do navegador do S23 vira uma frase que dá para entender.
const claro = (e) => { const m = String((e && e.message) || ''); return /connectOverCDP|browserType|ECONNREFUSED|ECONNRESET|Timeout \d+|has been closed|page\.|locator\./i.test(m) ? 'O navegador do S23 não respondeu agora. Ele tenta de novo sozinho.' : m.split('\n')[0]; };
// Mercado Livre pela Central de afiliados (navegador do S23 logado na conta de afiliado).
async function buscarMercadoLivre(db, opcoes = {}) {
  garantir(db);
  const jaTem = (chave) => Boolean(db.prepare('SELECT 1 FROM ach_ofertas WHERE chave = ?').get(chave));
  try {
    const r0 = await require('./achadinhos-ml').buscarMl({ jaTem, ...opcoes });
    const r = adicionar(db, r0.ofertas, 'ml-afiliados');
    gravar(db, 'mlBusca', { em: new Date().toISOString(), vistas: r0.vistas, ...r });
    return r;
  } catch (e) {
    gravar(db, 'mlBusca', { em: new Date().toISOString(), erro: claro(e) });
    throw e;
  }
}

// Cupons da Amazon e do Mercado Livre (navegador do S23). Uma loja com problema não impede a outra.
let buscandoCupons = null;
function buscarCupons(db, opcoes = {}) {
  garantir(db);
  if (!buscandoCupons) buscandoCupons = (async () => {
    const agora = Date.now(); const s = { em: new Date(agora).toISOString(), novas: 0, erros: [] };
    for (const [loja, nome] of [['amazon', 'Amazon'], ['ml', 'Mercado Livre']]) {
      // Fora: o que você tirou da lista e, no Mercado Livre, o que acabou de ser conferido.
      const ignorar = (chave) => { const o = db.prepare('SELECT ativo, vence_em FROM ach_ofertas WHERE chave = ?').get(chave); return Boolean(o) && (!o.ativo || (loja === 'ml' && Date.parse(o.vence_em) > agora + 18 * 3600_000)); };
      try { const r = await require('./achadinhos-cupons').buscar(loja, { ignorar, ...opcoes }); const a = adicionar(db, r.cupons, `cupons-${loja}`); s.novas += a.novas; s[loja] = { vistos: r.vistos, bons: r.cupons.length }; }
      catch (e) { s.erros.push(`${nome}: ${e.message.split('\n')[0]}`); console.error('[achadinhos] cupons', nome, e.message); }
    }
    gravar(db, 'cuponsBusca', s); return s;
  })().finally(() => { buscandoCupons = null; });
  return buscandoCupons;
}
// Cupom que você achou (Shopee, Shein, um código): só com link de afiliado da sua conta.
function adicionarCupom(db, c = {}) {
  const erro = (m) => Object.assign(new Error(m), { status: 400 });
  const titulo = String(c.titulo || '').trim(); const link = String(c.link || '').trim(); const m = String(c.validade || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!titulo) throw erro('Escreva o que o cupom dá. Exemplo: R$ 20 OFF acima de R$ 99.');
  if (!linkDeAfiliado(link)) throw erro('Esse link não é de afiliado da sua conta. Gere o link no portal de afiliados da loja e cole aqui.');
  const o = { chave: `cupom:meu:${link}:${String(c.codigo || '').trim()}`, tipo: 'cupom', titulo, link, loja: lojaDoLink(link), codigo: String(c.codigo || '').trim(), validade: m ? `${m[3]}/${m[2]}/${m[1]}` : '', desconto: 50 };
  if (vencida(o, Date.now())) throw erro('Essa validade já passou.');
  return adicionar(db, [o], 'cupom-manual');
}

// Amazon pelas Ofertas do dia (navegador do S23 logado na conta de associado).
async function buscarAmazonOfertas(db, opcoes = {}) {
  garantir(db);
  const jaTem = (chave) => Boolean(db.prepare("SELECT 1 FROM ach_ofertas WHERE chave = ? AND img <> ''").get(chave));
  try {
    const r0 = await require('./achadinhos-amazon').buscarAmazon({ jaTem, ...opcoes });
    const r = adicionar(db, r0.ofertas, 'amazon-ofertas');
    gravar(db, 'amazonBusca', { em: new Date().toISOString(), vistas: r0.vistas, ...r });
    return r;
  } catch (e) {
    gravar(db, 'amazonBusca', { em: new Date().toISOString(), erro: claro(e) });
    throw e;
  }
}

// Shopee pelo portal de afiliados (sem a Open API), com o navegador do S23 logado.
// Quando a Shopee pede verificação ("tráfego incomum"), insistir pode custar a conta de afiliado: para por 1 dia (3 dias se repetir).
const PAUSA_SHOPEE = 24 * 3600_000;
async function buscarShopeePeloPortal(db, opcoes = {}, agora = Date.now()) {
  garantir(db); const pausa = ler(db, 'shopeePausa', null); if (pausa && pausa.ate > agora) return { novas: 0, pausada: true };
  const jaTem = (chave) => Boolean(db.prepare('SELECT 1 FROM ach_ofertas WHERE chave = ?').get(chave));
  try {
    const r0 = await require('./achadinhos-shopee-portal').buscarShopeePortal({ jaTem, ...opcoes });
    const r = adicionar(db, r0.ofertas, 'shopee-portal'); if (pausa) gravar(db, 'shopeePausa', null);
    gravar(db, 'shopeePortalBusca', { em: new Date().toISOString(), vistas: r0.vistas, ...r });
    return r;
  } catch (e) {
    if (e.desconectada) gravar(db, 'shopeePausa', { ate: agora + (pausa ? 3 : 1) * PAUSA_SHOPEE });
    gravar(db, 'shopeePortalBusca', { em: new Date().toISOString(), erro: claro(e) });
    throw e;
  }
}

function iniciar({ db, dataDir, intervaloShopeeMin = 180, intervaloMlMin = 90 } = {}) {
  pastaDados = dataDir;
  garantir(db);
  const buscaMl = async () => {
    const h = horaLocal(Date.now()); if (h < 6 || h >= 22) return;
    try { const r = await buscarMercadoLivre(db); console.log(`[achadinhos] Mercado Livre: ${r.novas} nova(s)`); } catch (e) { console.error('[achadinhos] Mercado Livre', e.message); }
  };
  const buscaShopeePortal = async () => {
    const h = horaLocal(Date.now()); if (h < 6 || h >= 22 || credShopee()) return; // com a Open API, ela é usada
    try { const r = await buscarShopeePeloPortal(db); if (!r.pausada) console.log(`[achadinhos] Shopee (portal): ${r.novas} nova(s)`); } catch (e) { console.error('[achadinhos] Shopee (portal)', e.message); }
  };
  const buscaAmazon = async () => {
    const h = horaLocal(Date.now()); if (h < 6 || h >= 22) return;
    try { const r = await buscarAmazonOfertas(db); console.log(`[achadinhos] Amazon: ${r.novas} nova(s)`); } catch (e) { console.error('[achadinhos] Amazon', e.message); }
  };
  const buscaCupons = async () => {
    const h = horaLocal(Date.now()); if (h < 6 || h >= 22 || !config(db).cupomCada) return;
    try { const r = await buscarCupons(db); console.log(`[achadinhos] cupons: ${r.novas} novo(s)`); } catch (e) { console.error('[achadinhos] cupons', e.message); }
  };
  setTimeout(buscaCupons, 13 * 60_000).unref();
  setInterval(buscaCupons, 4 * 3600_000).unref();
  setTimeout(buscaAmazon, 9 * 60_000).unref();
  setInterval(buscaAmazon, 120 * 60_000).unref();
  setTimeout(buscaShopeePortal, 6 * 60_000).unref();
  setInterval(buscaShopeePortal, 90 * 60_000).unref();
  setTimeout(buscaMl, 3 * 60_000).unref();
  setInterval(buscaMl, intervaloMlMin * 60_000).unref();
  const busca = async () => { if (!credShopee()) return; try { const r = await buscarShopee(db); console.log(`[achadinhos] Shopee: ${r.novas} nova(s), ${r.atualizadas} atualizada(s)`); } catch (e) { console.error('[achadinhos] Shopee', e.message); gravar(db, 'shopeeBusca', { em: new Date().toISOString(), erro: e.message }); } };
  setTimeout(busca, 60_000).unref();
  setInterval(busca, intervaloShopeeMin * 60_000).unref();
  return { buscarShopeeAgora: busca, buscarMlAgora: buscaMl };
}

module.exports = { claro, buscarCupons, adicionarCupom, buscarAmazonOfertas, linkDeAfiliado, buscarShopeePeloPortal, buscarMercadoLivre, garantir, config, salvarConfig, lerPlanilha, adicionar, escolher, texto, proximo, resultado, resumo, remover, configurarShopee, infoShopee, buscarShopee, iniciar, _set: (d) => { pastaDados = d; } };
