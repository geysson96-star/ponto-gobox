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
// Caminho sem app oficial (via 'central'): a Central do Vendedor logada no navegador do S23
// (src/shopee-central.js). Uma janela/sessão por loja; o dono entra pela tela ao vivo, no computador ou no celular.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VAGAS = 5;

function criar({ dataDir, fetchFn = fetch, agora = () => Date.now(), central = null }) {
  const ehCentral = (l) => l && l.via === 'central';
  const QUATRO_H = 4 * 3600_000;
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
    if (ehCentral(loja)) return;
    if (agora() > loja.expira - 30 * 60_000) { await renovar(loja); gravar(); }
  }

  // ---------- anúncios ----------
  async function anuncios(id) {
    const loja = est.lojas[String(id)];
    if (!loja) throw Object.assign(new Error('Loja não encontrada.'), { status: 404 });
    if (ehCentral(loja)) {
      const lista = await central.produtos(loja.sessao);
      loja.erro = null;
      const imp = await impulsionadosAgora(loja);
      return lista.map((it) => ({ ...it, naFila: loja.fila.includes(it.id), impulsionado: imp.get(it.id) || null }));
    }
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
    if (ehCentral(loja)) {
      // O que a Shopee diz + o que o S23 impulsionou nas últimas 4 h (caso a lista venha vazia).
      const m = await central.impulsionados(loja.sessao);
      for (const [id, ts] of Object.entries(loja.bumps || {})) {
        const resta = Math.round((ts + QUATRO_H - agora()) / 1000);
        if (resta > 0 && !m.has(Number(id))) m.set(Number(id), { restaSeg: resta });
        if (resta <= 0) delete loja.bumps[id];
      }
      return m;
    }
    const r = await chamar('/api/v2/product/get_boosted_list', { loja });
    const m = new Map();
    for (const it of (r.response && r.response.item_list) || []) m.set(it.item_id, { restaSeg: it.cool_down_second || 0 });
    return m;
  }

  async function impulsionar(loja, ids) {
    if (!ids.length) return [];
    if (ehCentral(loja)) {
      const { ok, falhas } = await central.impulsionar(loja.sessao, ids.slice(0, VAGAS));
      loja.bumps = loja.bumps || {};
      ok.forEach((id) => { loja.bumps[id] = agora(); });
      loja.impulsos += ok.length;
      if (ok.length) loja.ultimoImpulso = new Date(agora()).toISOString();
      if (falhas.length) console.error('[lojas-shopee] impulsionar', loja.nome || loja.id, JSON.stringify(falhas).slice(0, 300));
      return ok;
    }
    const r = await chamar('/api/v2/product/boost_item', { loja, metodo: 'POST', corpo: { item_id_list: ids.slice(0, VAGAS) } });
    const ok = ((r.response && r.response.success_list) || []).map(Number);
    loja.impulsos += ok.length;
    loja.ultimoImpulso = new Date(agora()).toISOString();
    return ok;
  }

  // Fila automática: preenche as vagas livres com os próximos da fila (revezando).
  async function cicloLoja(loja) {
    if (ehCentral(loja) && loja.auto && loja.todos) {
      // "Todos os anúncios": produto novo entra sozinho no fim da fila.
      try { const ids = (await central.produtos(loja.sessao)).map((p) => p.id); loja.fila = [...loja.fila.filter((id) => ids.includes(id)), ...ids.filter((id) => !loja.fila.includes(id))].slice(0, 100); } catch (e) { if (e.desconectada) throw e; }
    }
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
    await verificarCentral().catch(() => {});
    let total = 0;
    for (const loja of Object.values(est.lojas)) {
      if (!ehCentral(loja) && !configurado()) continue;
      const tinhaErro = Boolean(loja.erro);
      const nome = loja.nome || loja.id;
      try {
        total += await cicloLoja(loja);
        // Com o reimpulsionar desligado o ciclo não fala com a Shopee: confere a conexão mesmo assim.
        if (ehCentral(loja) && !(loja.auto && loja.fila.length)) await central.status(loja.sessao);
        loja.erro = null; loja.falhasSeguidas = 0;
        if (tinhaErro && loja.avisadoEm) { loja.avisadoEm = null; avisarDono(`Loja voltou a funcionar — ${nome}`, 'A loja da Shopee está conectada de novo e o reimpulsionar voltou a rodar.', 'white_check_mark'); }
      } catch (e) {
        loja.erro = e.message; console.error('[lojas-shopee]', nome, e.message);
        loja.falhasSeguidas = (loja.falhasSeguidas || 0) + 1;
        // Problema passageiro (navegador do S23 ocupado): só avisa se continuar por 3 voltas (~30 min).
        if (e.temporario && loja.falhasSeguidas < 3) continue;
        // Avisa na hora em que quebra e repete a cada 6 h enquanto continuar com problema.
        if (!loja.avisadoEm || agora() - loja.avisadoEm > 6 * 3600_000) {
          loja.avisadoEm = agora();
          const titulo = e.desconectada ? `Shopee desconectou — ${nome}` : `Loja com problema — ${nome}`;
          const texto = e.desconectada ? `${e.message}\nO reimpulsionar está parado até você entrar de novo.` : `${e.message}\nO reimpulsionar está parado; o S23 tenta de novo a cada 10 minutos.`;
          avisarDono(titulo, texto, 'warning', '4');
        }
      }
    }
    gravar();
    return total;
  }

  // ---------- painel ----------
  // ---------- Vendas: aviso no celular quando sai pedido novo (6.2) ----------
  function avisarDono(titulo, texto, tag = 'moneybag', prioridade = '3') {
    let topico = '';
    try { topico = dataDir ? JSON.parse(fs.readFileSync(path.join(dataDir, 'monitor.json'), 'utf8')).topico || '' : ''; } catch { /* sem monitor */ }
    if (!topico) return;
    fetchFn(`https://ntfy.sh/${encodeURIComponent(topico)}`, { method: 'POST', headers: { Title: `=?UTF-8?B?${Buffer.from(titulo).toString('base64')}?=`, Tags: tag, Priority: prioridade }, body: texto }).catch(() => {});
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
      if (ehCentral(loja)) continue;
      loja.vistos = loja.vistos || [];
      try { total += (await vendasLoja(loja)).length; } catch (e) { console.error('[lojas-shopee] vendas', loja.id, e.message); }
    }
    return total;
  }

  // ---------- Central do Vendedor (navegador do S23) ----------
  async function novaLojaCentral({ id, nome, sessao }) {
    const loja = est.lojas[id] || { id, fila: [], auto: true, todos: true, impulsos: 0 };
    Object.assign(loja, { via: 'central', sessao, nome: nome || loja.nome || 'Loja Shopee', conectadaEm: loja.conectadaEm || new Date(agora()).toISOString(), erro: null });
    est.lojas[id] = loja;
    if (!loja.fila.length) { try { loja.fila = (await central.produtos(sessao)).map((p) => p.id).slice(0, 100); } catch { /* fila depois */ } }
    gravar();
    return loja;
  }
  // A janela principal do navegador vira uma loja assim que tiver alguém logado nela.
  async function verificarCentral() {
    if (!central) return null;
    const jaTem = Object.values(est.lojas).find((l) => ehCentral(l) && l.sessao === 'principal');
    if (jaTem) return publica(jaTem);
    const quem = await central.identificar('principal'); if ((est.fora || []).includes(quem.shopId)) return null; // o dono tirou esta loja daqui
    const loja = await novaLojaCentral({ id: quem.shopId || 'principal', nome: quem.nome, sessao: 'principal' });
    return publica(loja);
  }
  // Entrar numa loja (id) de novo, ou numa nova (sem id). A primeira usa a janela normal do navegador.
  async function entrarCentral(id, aoFim) {
    if (!central) throw Object.assign(new Error('O navegador do servidor não está disponível.'), { status: 503 });
    const daJanela = () => Object.values(est.lojas).find((l) => ehCentral(l) && l.sessao === 'principal'); const l = id ? est.lojas[String(id)] : null;
    if (id && !ehCentral(l)) throw Object.assign(new Error('Loja não encontrada.'), { status: 404 });
    const principal = l ? l.sessao === 'principal' : !daJanela() && !(est.fora || []).length;
    return central.entrar({ principal, aoFim, aoEntrar: async (q) => {
      // Entrou com outra loja na janela normal: a anterior continua na lista, esperando o login dela.
      const antes = principal ? daJanela() : null; if (antes && antes.id !== q.id) Object.assign(antes, { sessao: antes.id, erro: 'Entre de novo nesta loja.' });
      const loja = await novaLojaCentral({ id: q.id, nome: q.nome, sessao: principal ? 'principal' : q.id }); loja.falhasSeguidas = 0; loja.avisadoEm = null; est.fora = (est.fora || []).filter((x) => x !== q.id); gravar();
      avisarDono(`Loja conectada — ${loja.nome}`, 'O reimpulsionar já está rodando nela.', 'white_check_mark'); return loja.nome;
    } });
  }

  function publica(l) {
    return { id: l.id, via: l.via || 'api', nome: l.nome || `Loja ${l.id}`, conectadaEm: l.conectadaEm, fila: l.fila.length, auto: l.auto, impulsos: l.impulsos, ultimoImpulso: l.ultimoImpulso || null, vendasHoje: l.vendas && l.vendas.dia === new Date(agora() - 3 * 3600_000).toISOString().slice(0, 10) ? { qtd: l.vendas.qtd, valor: l.vendas.valor } : { qtd: 0, valor: 0 }, ultimaVenda: l.ultimaVenda || null, todos: Boolean(l.todos), erro: l.erro || null, ok: Boolean(l.refresh) && !l.erro };
  }
  function lojas() { return Object.values(est.lojas).map(publica); }
  function salvarFila(id, { itens, auto }) {
    const loja = est.lojas[String(id)];
    if (!loja) throw Object.assign(new Error('Loja não encontrada.'), { status: 404 });
    if (Array.isArray(itens)) { loja.fila = [...new Set(itens.map(Number).filter(Boolean))].slice(0, 100); loja.todos = false; }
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
  function remover(id) {
    const l = est.lojas[String(id)];
    if (ehCentral(l) && central && l.sessao !== 'principal') central.apagarSessao(l.sessao);
    if (ehCentral(l) && l.sessao === 'principal') est.fora = [...new Set([...(est.fora || []), l.id])]; // continua logada no navegador: sem isto voltava sozinha para a lista
    delete est.lojas[String(id)]; gravar();
  }

  return { verificarCentral, entrarCentral, entrando: () => (central ? central.entrandoAgora() : null), configurado, configurarApp, infoApp, linkConectar, concluirConexao, anuncios, impulsionarAgora, salvarFila, ciclo, cicloLoja, vendas, lojas, remover, assinar, _estado: () => est };
}

module.exports = { criar, VAGAS };
