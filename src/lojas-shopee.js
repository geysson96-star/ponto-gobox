'use strict';
// Lojas da Shopee pela API oficial (Shopee Open Platform v2, app "Seller In House System").
// - Conectar loja: o dono autoriza uma vez; o S23 guarda o token e renova sozinho (acesso 4 h,
//   renovação 30 dias), então a loja não desconecta.
// - Várias lojas: cada autorização vira uma loja na lista.
// - Reimpulsionar: a Shopee deixa impulsionar 5 produtos por loja, por 4 horas. A fila de cada loja
//   roda sozinha: quando uma vaga libera, o próximo da fila é impulsionado (revezando).
// Segredos: Partner ID/Key do .env (SHOPEE_PARTNER_ID/KEY) ou digitados na tela das lojas
// (DATA_DIR/shopee-app.json, só leitura do dono); a Key nunca volta ao navegador.
// Tokens das lojas só em DATA_DIR/lojas-shopee.json.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VAGAS = 5;

function criar({ dataDir, fetchFn = fetch, agora = () => Date.now() }) {
  const arq = dataDir ? path.join(dataDir, 'lojas-shopee.json') : null;
  let est = { lojas: {} };
  try { if (arq) est = { lojas: {}, ...JSON.parse(fs.readFileSync(arq, 'utf8')) }; } catch { /* primeiro uso */ }
  const gravar = () => { if (!arq) return; fs.writeFileSync(arq + '.tmp', JSON.stringify(est)); fs.renameSync(arq + '.tmp', arq); };
  const arqApp = dataDir ? path.join(dataDir, 'shopee-app.json') : null;
  let appCfg = {};
  try { if (arqApp) appCfg = JSON.parse(fs.readFileSync(arqApp, 'utf8')); } catch { /* ainda não configurado */ }
  const HOSTS = { producao: 'https://partner.shopeemobile.com', teste: 'https://partner.test-stable.shopeemobile.com' };
  const pid = () => Number(process.env.SHOPEE_PARTNER_ID || appCfg.partnerId || 0);
  const chave = () => process.env.SHOPEE_PARTNER_KEY || appCfg.partnerKey || '';
  const host = () => String(process.env.SHOPEE_HOST || HOSTS[appCfg.ambiente] || HOSTS.producao).replace(/\/$/, '');
  function configurarApp({ partnerId, partnerKey, ambiente } = {}) {
    const id = String(partnerId || '').trim(); const key = String(partnerKey || '').trim();
    if (!/^\d{4,12}$/.test(id)) throw Object.assign(new Error('O Partner ID tem só números.'), { status: 400 });
    if (key.length < 16 || key.length > 200 || /\s/.test(key)) throw Object.assign(new Error('A Partner Key parece incompleta. Copie de novo no Shopee Open Platform.'), { status: 400 });
    appCfg = { partnerId: Number(id), partnerKey: key, ambiente: ambiente === 'teste' ? 'teste' : 'producao', em: new Date(agora()).toISOString() };
    if (arqApp) { fs.writeFileSync(arqApp + '.tmp', JSON.stringify(appCfg), { mode: 0o600 }); fs.renameSync(arqApp + '.tmp', arqApp); }
    return infoApp();
  }
  const infoApp = () => ({ configurado: configurado(), partnerId: pid() || null, ambiente: host() === HOSTS.teste ? 'teste' : 'producao', peloEnv: Boolean(process.env.SHOPEE_PARTNER_KEY) });
  const configurado = () => Boolean(pid() && chave());

  function assinar(caminho, ts, token = '', shopId = '') {
    return crypto.createHmac('sha256', chave()).update(`${pid()}${caminho}${ts}${token}${shopId}`).digest('hex');
  }

  async function chamar(caminho, { loja = null, metodo = 'GET', query = {}, corpo = null } = {}) {
    const ts = Math.floor(agora() / 1000);
    const q = new URLSearchParams({ partner_id: String(pid()), timestamp: String(ts), ...query });
    if (loja) { q.set('access_token', loja.token); q.set('shop_id', String(loja.id)); }
    q.set('sign', assinar(caminho, ts, loja ? loja.token : '', loja ? loja.id : ''));
    const r = await fetchFn(`${host()}${caminho}?${q}`, {
      method: metodo, headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout(20_000)
    });
    const j = await r.json().catch(() => ({}));
    if (j.error) throw Object.assign(new Error(`${j.error}: ${j.message || ''}`.trim()), { codigo: j.error });
    return j;
  }

  // ---------- conectar ----------
  function linkConectar(retorno) {
    const caminho = '/api/v2/shop/auth_partner';
    const ts = Math.floor(agora() / 1000);
    return `${host()}${caminho}?${new URLSearchParams({ partner_id: String(pid()), timestamp: String(ts), sign: assinar(caminho, ts), redirect: retorno })}`;
  }

  async function concluirConexao(code, shopId) {
    const j = await chamar('/api/v2/auth/token/get', { metodo: 'POST', corpo: { code, shop_id: Number(shopId), partner_id: pid() } });
    const id = String(shopId);
    const loja = est.lojas[id] || { id, fila: [], auto: false, impulsos: 0 };
    Object.assign(loja, { token: j.access_token, refresh: j.refresh_token, expira: agora() + (j.expire_in || 14400) * 1000, conectadaEm: new Date(agora()).toISOString(), erro: null });
    est.lojas[id] = loja;
    try { const info = await chamar('/api/v2/shop/get_shop_info', { loja }); loja.nome = info.shop_name || loja.nome; } catch { /* nome depois */ }
    gravar();
    return publica(loja);
  }

  async function renovar(loja) {
    const j = await chamar('/api/v2/auth/access_token/get', { metodo: 'POST', corpo: { refresh_token: loja.refresh, shop_id: Number(loja.id), partner_id: pid() } });
    Object.assign(loja, { token: j.access_token, refresh: j.refresh_token || loja.refresh, expira: agora() + (j.expire_in || 14400) * 1000, erro: null });
  }

  async function garantirToken(loja) {
    if (agora() > loja.expira - 30 * 60_000) { await renovar(loja); gravar(); }
  }

  // ---------- anúncios ----------
  async function anuncios(id) {
    const loja = est.lojas[String(id)];
    if (!loja) throw Object.assign(new Error('Loja não encontrada.'), { status: 404 });
    await garantirToken(loja);
    const ids = [];
    for (let offset = 0, mais = true; mais && offset < 500; offset += 50) {
      const r = await chamar('/api/v2/product/get_item_list', { loja, query: { offset: String(offset), page_size: '50', item_status: 'NORMAL' } });
      const resp = r.response || {};
      for (const it of resp.item || []) ids.push(it.item_id);
      mais = Boolean(resp.has_next_page);
    }
    const itens = [];
    for (let i = 0; i < ids.length; i += 50) {
      const r = await chamar('/api/v2/product/get_item_base_info', { loja, query: { item_id_list: ids.slice(i, i + 50).join(',') } });
      for (const it of (r.response && r.response.item_list) || []) {
        itens.push({ id: it.item_id, nome: it.item_name, imagem: (it.image && it.image.image_url_list && it.image.image_url_list[0]) || '', sku: it.item_sku || '' });
      }
    }
    const impulsionados = await impulsionadosAgora(loja);
    return itens.map((it) => ({ ...it, naFila: loja.fila.includes(it.id), impulsionado: impulsionados.get(it.id) || null }));
  }

  async function impulsionadosAgora(loja) {
    const r = await chamar('/api/v2/product/get_boosted_list', { loja });
    const m = new Map();
    for (const it of (r.response && r.response.item_list) || []) m.set(it.item_id, { restaSeg: it.cool_down_second || 0 });
    return m;
  }

  async function impulsionar(loja, ids) {
    if (!ids.length) return [];
    const r = await chamar('/api/v2/product/boost_item', { loja, metodo: 'POST', corpo: { item_id_list: ids.slice(0, VAGAS) } });
    const ok = ((r.response && r.response.success_list) || []).map(Number);
    loja.impulsos += ok.length;
    loja.ultimoImpulso = new Date(agora()).toISOString();
    return ok;
  }

  // Fila automática: preenche as vagas livres com os próximos da fila (revezando).
  async function cicloLoja(loja) {
    if (!loja.auto || !loja.fila.length) return 0;
    await garantirToken(loja);
    const ativos = await impulsionadosAgora(loja);
    const livres = VAGAS - ativos.size;
    if (livres <= 0) return 0;
    const candidatos = loja.fila.filter((id) => !ativos.has(id));
    const escolhidos = candidatos.slice(0, livres);
    const ok = await impulsionar(loja, escolhidos);
    // quem foi impulsionado vai para o fim da fila (rodízio)
    loja.fila = [...loja.fila.filter((id) => !ok.includes(id)), ...ok];
    return ok.length;
  }

  async function ciclo() {
    if (!configurado()) return 0;
    let total = 0;
    for (const loja of Object.values(est.lojas)) {
      try { total += await cicloLoja(loja); loja.erro = null; }
      catch (e) { loja.erro = e.message; console.error('[lojas-shopee]', loja.nome || loja.id, e.message); }
    }
    gravar();
    return total;
  }

  // ---------- painel ----------
  // ---------- Vendas: aviso no celular quando sai pedido novo (6.2) ----------
  function avisarDono(titulo, texto) {
    let topico = '';
    try { topico = dataDir ? JSON.parse(fs.readFileSync(path.join(dataDir, 'monitor.json'), 'utf8')).topico || '' : ''; } catch { /* sem monitor */ }
    if (!topico) return;
    fetchFn(`https://ntfy.sh/${encodeURIComponent(topico)}`, { method: 'POST', headers: { Title: `=?UTF-8?B?${Buffer.from(titulo).toString('base64')}?=`, Tags: 'moneybag' }, body: texto }).catch(() => {});
  }
  const reais = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  async function vendasLoja(loja) {
    await garantirToken(loja);
    const ate = Math.floor(agora() / 1000);
    const primeira = !loja.vendasDesde;
    const desde = Math.max(loja.vendasDesde || ate - 3600, ate - 14 * 86400);
    const novos = [];
    let cursor = '';
    for (let pag = 0; pag < 10; pag++) {
      const r = await chamar('/api/v2/order/get_order_list', { loja, query: { time_range_field: 'create_time', time_from: String(desde - 120), time_to: String(ate), page_size: '50', cursor } });
      const lista = (r.response && r.response.order_list) || [];
      lista.forEach((o) => { if (!loja.vistos.includes(o.order_sn)) novos.push(o.order_sn); });
      if (!(r.response && r.response.more)) break;
      cursor = r.response.next_cursor || '';
    }
    loja.vendasDesde = ate;
    if (primeira) { loja.vistos = novos.slice(-500); gravar(); return []; } // na 1ª vez só marca o que já existia
    if (!novos.length) { gravar(); return []; }
    const pedidos = [];
    for (let i = 0; i < novos.length; i += 50) {
      const r = await chamar('/api/v2/order/get_order_detail', { loja, query: { order_sn_list: novos.slice(i, i + 50).join(','), response_optional_fields: 'total_amount,item_list' } });
      ((r.response && r.response.order_list) || []).forEach((o) => pedidos.push({
        sn: o.order_sn, total: Number(o.total_amount || 0),
        itens: (o.item_list || []).map((it) => `${it.model_quantity_purchased || 1}× ${it.item_name}`)
      }));
    }
    loja.vistos = [...loja.vistos, ...novos].slice(-500);
    loja.vendas = loja.vendas || { dia: '', qtd: 0, valor: 0 };
    const hoje = new Date(agora() - 3 * 3600_000).toISOString().slice(0, 10);
    if (loja.vendas.dia !== hoje) loja.vendas = { dia: hoje, qtd: 0, valor: 0 };
    pedidos.forEach((p) => { loja.vendas.qtd++; loja.vendas.valor += p.total; });
    loja.ultimaVenda = new Date(agora()).toISOString();
    gravar();
    const nome = loja.nome || `Loja ${loja.id}`;
    if (pedidos.length === 1) {
      const p = pedidos[0];
      avisarDono(`Venda na Shopee — ${nome}`, `${reais(p.total)} · ${p.itens.slice(0, 3).join(', ') || p.sn}\nHoje: ${loja.vendas.qtd} venda(s), ${reais(loja.vendas.valor)}`);
    } else if (pedidos.length > 1) {
      avisarDono(`${pedidos.length} vendas na Shopee — ${nome}`, `${reais(pedidos.reduce((a, p) => a + p.total, 0))} no total\nHoje: ${loja.vendas.qtd} venda(s), ${reais(loja.vendas.valor)}`);
    }
    return pedidos;
  }
  async function vendas() {
    if (!configurado()) return 0;
    let total = 0;
    for (const loja of Object.values(est.lojas)) {
      loja.vistos = loja.vistos || [];
      try { total += (await vendasLoja(loja)).length; } catch (e) { console.error('[lojas-shopee] vendas', loja.id, e.message); }
    }
    return total;
  }

  function publica(l) {
    return { id: l.id, nome: l.nome || `Loja ${l.id}`, conectadaEm: l.conectadaEm, fila: l.fila.length, auto: l.auto, impulsos: l.impulsos, ultimoImpulso: l.ultimoImpulso || null, vendasHoje: l.vendas && l.vendas.dia === new Date(agora() - 3 * 3600_000).toISOString().slice(0, 10) ? { qtd: l.vendas.qtd, valor: l.vendas.valor } : { qtd: 0, valor: 0 }, ultimaVenda: l.ultimaVenda || null, erro: l.erro || null, ok: Boolean(l.refresh) && !l.erro };
  }
  function lojas() { return Object.values(est.lojas).map(publica); }
  function salvarFila(id, { itens, auto }) {
    const loja = est.lojas[String(id)];
    if (!loja) throw Object.assign(new Error('Loja não encontrada.'), { status: 404 });
    if (Array.isArray(itens)) loja.fila = [...new Set(itens.map(Number).filter(Boolean))].slice(0, 100);
    if (typeof auto === 'boolean') loja.auto = auto;
    gravar();
    return publica(loja);
  }
  async function impulsionarAgora(id, ids) {
    const loja = est.lojas[String(id)];
    if (!loja) throw Object.assign(new Error('Loja não encontrada.'), { status: 404 });
    await garantirToken(loja);
    const ok = await impulsionar(loja, (ids || []).map(Number).filter(Boolean));
    gravar();
    return ok;
  }
  function remover(id) { delete est.lojas[String(id)]; gravar(); }

  return { configurado, configurarApp, infoApp, linkConectar, concluirConexao, anuncios, impulsionarAgora, salvarFila, ciclo, cicloLoja, vendas, lojas, remover, assinar, _estado: () => est };
}

module.exports = { criar, VAGAS };
