'use strict';
// Loja da Shopee pela Central do Vendedor aberta no navegador do S23 (a sessão em que o dono entrou
// pela tela ao vivo, no computador ou no celular). Não usa senha nem chave: só pede à própria página, pelo DevTools
// local (127.0.0.1:9222), as mesmas chamadas que os botões da Central fazem.
// - produtos(): anúncios ativos
// - impulsionados(): os que estão impulsionados agora (a Shopee deixa 5, por 4 horas)
// - impulsionar(id): o botão "Impulsionar"
const BASE = 'https://seller.shopee.com.br';
const IMG = 'https://down-br.img.susercontent.com/file/';

function erro(msg, extra = {}) { return Object.assign(new Error(msg), extra); }

function criar({ cdpUrl = process.env.CDP_URL || 'http://127.0.0.1:9222', conectar = null, pasta = null, passoMs = 3000 } = {}) {
  const cdp = require('./cdp');
  const fs = require('fs'); const path = require('path');
  // Sessões: 'principal' = a janela normal do navegador do S23; as outras lojas ficam em janelas
  // separadas (cada uma com os próprios cookies, guardados só no S23 em pasta/<id>.json, modo 600).
  const arqSessao = (id) => (pasta ? path.join(pasta, `${String(id).replace(/[^\w-]/g, '')}.json`) : null);
  const lerSessao = (id) => { try { return JSON.parse(fs.readFileSync(arqSessao(id), 'utf8')); } catch { return null; } };
  const gravarSessao = (id, estado) => {
    if (!pasta) return;
    fs.mkdirSync(pasta, { recursive: true, mode: 0o700 });
    const a = arqSessao(id); fs.writeFileSync(a + '.tmp', JSON.stringify(estado), { mode: 0o600 }); fs.renameSync(a + '.tmp', a);
  };
  const apagarSessao = (id) => { try { fs.unlinkSync(arqSessao(id)); } catch { /* já não existe */ } };
  let fila = Promise.resolve();
  const emSerie = (fn) => { const p = fila.then(fn, fn); fila = p.catch(() => {}); return p; };

  async function abrirNavegador() {
    if (conectar) return conectar();
    process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';
    process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE || 'ubuntu24.04-arm64';
    process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
    const { chromium } = require('playwright-core');
    // Com o celular ocupado a conexão pode demorar: espera mais e tenta de novo antes de desistir.
    // Navegador lento não é a Shopee que saiu da conta: o erro é temporário.
    try { return await chromium.connectOverCDP(cdpUrl, { timeout: 60_000 }); }
    catch {
      await new Promise((r) => setTimeout(r, 5000));
      try { return await chromium.connectOverCDP(cdpUrl, { timeout: 90_000 }); }
      catch { throw erro('O navegador do S23 não respondeu (serviço "navegador" ocupado ou fechado).', { temporario: true }); }
    }
  }

  const DESLOGOU = 'A Shopee saiu da conta no servidor. Entre de novo em SERVIDOR_GEYSSON › Lojas Shopee, pelo computador ou pelo celular.';
  function comPagina(sessao, fn) {
    if (sessao && sessao !== 'principal') return comSessaoSalva(sessao, fn);
    return emSerie(async () => {
      const b = await abrirNavegador();
      try {
        const ctx = b.contexts()[0];
        let p = ctx.pages().find((x) => x.url().startsWith(BASE + '/'));
        if (!p && ctx.pages().some((x) => /accounts\.shopee\.com\.br\/seller/.test(x.url()))) {
          throw erro(DESLOGOU, { desconectada: true });
        }
        if (!p) {
          p = await ctx.newPage();
          await p.goto(BASE + '/portal/product/list/live/all', { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {});
          if (!p.url().startsWith(BASE + '/')) throw erro(DESLOGOU, { desconectada: true });
        }
        const cds = ((await ctx.cookies(BASE)).find((c) => c.name === 'SPC_CDS') || {}).value || '';
        return await fn((caminho, op) => pedir(p, cds, caminho, op));
      } finally { await b.close().catch(() => {}); }
    });
  }

  // Loja extra: abre uma janela isolada com os cookies dela, faz as chamadas e guarda os cookies renovados.
  function comSessaoSalva(id, fn) {
    return emSerie(async () => {
      const estado = lerSessao(id);
      if (!estado) throw erro(DESLOGOU, { desconectada: true });
      const b = await abrirNavegador();
      let ctx = null;
      try {
        ctx = await b.newContext({ storageState: estado });
        const p = await ctx.newPage();
        await p.goto(BASE + '/portal/product/list/live/all', { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {});
        if (!p.url().startsWith(BASE + '/')) throw erro(DESLOGOU, { desconectada: true });
        const cds = ((await ctx.cookies(BASE)).find((c) => c.name === 'SPC_CDS') || {}).value || '';
        const r = await fn((caminho, op) => pedir(p, cds, caminho, op));
        gravarSessao(id, await ctx.storageState());
        return r;
      } finally { if (ctx) await ctx.close().catch(() => {}); await b.close().catch(() => {}); }
    });
  }

  // Nome e id da loja logada (tenta as rotas que a Central usa).
  async function quemSou(api) {
    for (const rota of ['/api/v2/login/', '/api/selleraccount/shop_info/', '/api/v1/shop/my_shop/']) {
      try {
        const d = await api(rota);
        const shopId = d && (d.shopid || d.shop_id || (d.shop && (d.shop.shopid || d.shop.shop_id)));
        const nome = d && (d.shop_name || d.name || (d.shop && (d.shop.name || d.shop.shop_name)) || d.username);
        if (shopId) return { shopId: String(shopId), nome: nome || `Loja ${shopId}` };
      } catch (e) { if (e.desconectada) throw e; }
    }
    return { shopId: '', nome: '' };
  }
  const identificar = (sessao) => comPagina(sessao, quemSou);

  // Entrar numa loja pela tela ao vivo (computador ou celular): abre a página de login, devolve qual aba é e espera
  // a pessoa entrar. "principal" usa a janela normal do navegador; as outras lojas, uma janela separada para cada uma.
  const LOGIN = 'https://accounts.shopee.com.br/seller/login?next=' + encodeURIComponent(BASE + '/portal/product/list/live/all');
  const NA_LOGIN = /^https:\/\/accounts\.shopee\.com\.br\/seller\//; const esperando = new Map(); // principal | nova -> { aba }
  const dormir = (ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t.unref) t.unref(); });
  async function entrar({ principal = false, aoEntrar, aoFim = () => {} }) {
    const tipo = principal ? 'principal' : 'nova'; const c = await cdp.conectar(cdpUrl); let aba; let contexto = null;
    try {
      const { browserContextIds: outras = [] } = await c.cmd('Target.getBrowserContexts'); const separada = (t) => outras.includes(t.browserContextId);
      // Janela que já estava aberta (saiu no meio, ou o site reiniciou): continua nela.
      const achada = (await c.paginas()).find((t) => (principal ? !separada(t) && (t.url.startsWith(BASE + '/') || NA_LOGIN.test(t.url)) : separada(t) && NA_LOGIN.test(t.url)));
      if (achada) { aba = achada.targetId; if (!principal) contexto = achada.browserContextId; }
      else {
        if (!principal) contexto = (await c.cmd('Target.createBrowserContext', { disposeOnDetach: false })).browserContextId;
        aba = (await c.cmd('Target.createTarget', { url: LOGIN, ...(contexto ? { browserContextId: contexto, newWindow: true } : {}) })).targetId;
      }
    } catch (e) { c.fechar(); throw erro(e.message, { status: 502 }); }
    if (esperando.get(tipo) && esperando.get(tipo).aba === aba) { c.fechar(); return { aba }; }
    const meu = { aba }; esperando.set(tipo, meu);
    (async () => {
      const fim = Date.now() + 20 * 60_000; let pronto = null;
      try {
        while (!pronto && Date.now() < fim && esperando.get(tipo) === meu) {
          await dormir(passoMs); const t = (await c.paginas()).find((x) => x.targetId === aba); if (!t) return; // a pessoa fechou
          if (!t.url.startsWith(BASE + '/')) continue;
          await dormir(passoMs); // deixa a Central terminar de abrir e gravar a sessão
          const { cookies } = await c.cmd('Storage.getCookies', contexto ? { browserContextId: contexto } : {}); const da = cookies.filter((k) => /(^|\.)shopee\.com\.br$/.test(k.domain));
          const cds = (da.find((k) => k.name === 'SPC_CDS') || {}).value || ''; const p = { evaluate: (fn, arg) => c.naPagina(aba, fn, arg) };
          const quem = await quemSou((caminho, op) => pedir(p, cds, caminho, op)).catch(() => null); if (!quem || !quem.shopId) continue;
          if (contexto) gravarSessao(quem.shopId, { cookies: da.map((k) => ({ name: k.name, value: k.value, domain: k.domain, path: k.path, expires: k.session ? -1 : k.expires, httpOnly: Boolean(k.httpOnly), secure: Boolean(k.secure), sameSite: k.sameSite || 'Lax' })), origins: [] });
          pronto = await aoEntrar({ id: quem.shopId, nome: quem.nome });
        }
      } catch (e) { console.error('[shopee-central] entrar', e.message); }
      finally {
        if (esperando.get(tipo) === meu) esperando.delete(tipo);
        aoFim(aba, pronto); // avisa a tela antes de a janela separada sumir
        if (contexto) { if (pronto) await dormir(500); await c.cmd('Target.disposeBrowserContext', { browserContextId: contexto }).catch(() => {}); } c.fechar();
      }
    })();
    return { aba };
  }

  async function pedir(p, cds, caminho, { metodo = 'GET', corpo = null } = {}) {
    const url = caminho + (caminho.includes('?') ? '&' : '?') + `SPC_CDS=${encodeURIComponent(cds)}&SPC_CDS_VER=2`;
    const r = await p.evaluate(async ({ url, metodo, corpo }) => {
      try {
        const res = await fetch(url, { method: metodo, credentials: 'include', headers: corpo ? { 'Content-Type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
        return { status: res.status, texto: await res.text() };
      } catch (e) { return { status: 0, texto: String(e && e.message) }; }
    }, { url, metodo, corpo });
    let j = null;
    try { j = JSON.parse(r.texto); } catch { /* não é JSON */ }
    if (r.status === 401 || r.status === 403 || !j) throw erro(DESLOGOU, { desconectada: true });
    if (j.code !== 0 && j.code !== undefined) throw erro(j.user_message && j.user_message !== 'success' ? j.user_message : (j.message || `erro ${j.code}`), { codigo: j.code });
    return j.data !== undefined ? j.data : j;
  }

  const produtos = (sessao) => comPagina(sessao, async (api) => {
    const lista = [];
    for (let pag = 1; pag <= 20; pag++) {
      const d = await api(`/api/v3/opt/mpsku/list/v2/get_product_list?page_number=${pag}&page_size=48&list_type=live_all&need_ads=false`);
      for (const it of d.products || []) {
        lista.push({
          id: Number(it.id), nome: it.name || `Produto ${it.id}`, imagem: it.cover_image ? IMG + it.cover_image : '',
          preco: it.price_detail ? Number(it.price_detail.selling_price_min || it.price_detail.price_min || 0) : 0,
          estoque: it.stock_detail ? Number(it.stock_detail.total_available_stock || 0) : 0
        });
      }
      const total = Number((d.page_info && d.page_info.total) || 0);
      if (!(d.products || []).length || lista.length >= total) break;
    }
    return lista;
  });

  // Lista dos impulsionados: o formato da resposta muda; pega qualquer item com id e tempo restante.
  function lerImpulsionados(d) {
    const m = new Map();
    const visitar = (v) => {
      if (Array.isArray(v)) { v.forEach(visitar); return; }
      if (!v || typeof v !== 'object') return;
      const id = Number(v.id || v.product_id || v.item_id || v.productId || 0);
      const chaveT = Object.keys(v).find((k) => /cool|remain|left|count_?down/i.test(k));
      if (id && chaveT !== undefined) { m.set(id, { restaSeg: Number(v[chaveT]) || 0 }); return; }
      if (id && Object.keys(v).length <= 3) { m.set(id, { restaSeg: 0 }); return; }
      Object.entries(v).forEach(([k, x]) => { if (k !== 'config') visitar(x); });
    };
    visitar(d);
    return m;
  }

  const impulsionados = (sessao) => comPagina(sessao, async (api) => lerImpulsionados(await api('/api/v3/opt/mpsku/list/get_bumped_product_list')));

  // Impulsiona um por um; para se as vagas acabarem.
  const impulsionar = (sessao, ids) => comPagina(sessao, async (api) => {
    const ok = []; const falhas = [];
    for (const id of ids) {
      try { await api('/api/v3/opt/product/boost_product/?version=3.1.0', { metodo: 'POST', corpo: { id: Number(id) } }); ok.push(Number(id)); }
      catch (e) { if (e.desconectada) throw e; falhas.push({ id: Number(id), erro: e.message }); if (/slot|vaga|limit/i.test(e.message)) break; }
    }
    return { ok, falhas };
  });

  // Teste rápido de que a sessão está viva.
  const status = (sessao) => comPagina(sessao, async (api) => {
    const d = await api('/api/v3/opt/mpsku/list/get_product_count_limit');
    return { conectada: true, publicados: Number(d.current_published || 0) };
  });

  return { produtos, impulsionados, impulsionar, status, identificar, entrar, apagarSessao, entrandoAgora: () => ([...esperando.values()].pop() || {}).aba || null, lerImpulsionados };
}

module.exports = { criar };
