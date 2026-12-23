'use strict';
// Vigia das abas dos portais no navegador do S23 (Chromium, porta 9222 só local).
//
// Por que existe: quando a internet do celular cai por alguns segundos, o Chromium troca a aba
// pela página de erro dele ("sem internet"). Nessa página a extensão não roda, então a aba nunca
// se recarrega sozinha e o portal fica parado até alguém mexer (22/12: 4 h sem Shopee e ML).
// Aqui a aba volta para o portal sozinha, e dá para saber se o motivo é internet ou login vencido.

const PORTA = Number(process.env.NAVEGADOR_PORTA || 9222);
const PORTAIS = [
  { id: 'shopee', nome: 'Shopee SPX', host: 'sp.spx.shopee.com.br', url: 'https://sp.spx.shopee.com.br/order-management/drop-off' },
  { id: 'ml', nome: 'Mercado Livre', host: 'places.mercadolivre.com.br', url: 'https://places.mercadolivre.com.br/' },
  { id: 'sacas', nome: 'ML Envios', host: 'envios.mercadolivre.com.br', url: 'https://envios.mercadolivre.com.br/logistics/dist-ops/reports/inbound' },
  { id: 'correios', nome: 'Correios', host: 'correiosatende.correios.com.br', url: 'https://correiosatende.correios.com.br/app/' }
];
// Telas de login: a aba existe, mas espera a pessoa entrar. Nunca recarregar nem abrir outra por cima.
const LOGINS = [
  { id: 'correios', re: /^https:\/\/(auth|cas|login)\.correios\.com\.br\//i },
  { id: 'shopee', re: /^https:\/\/(accounts?\.[a-z.]*shopee\.com\.br|sp\.spx\.shopee\.com\.br\/(login|account))/i },
  { id: 'ml', re: /^https:\/\/([a-z]+\.)?mercadolivre\.com(\.br)?\/(jms|login|ap\/|gz\/checkpoint)/i }
];
const REABRIR_MS = 30 * 60_000; // aba fechada: tenta abrir de novo no máximo a cada 30 min
const SEM_RESPOSTA_MAX = 3;

const doPortal = (url) => PORTAIS.find((p) => { try { return new URL(url).host === p.host; } catch { return false; } });

// Decide o que fazer. abas: [{ id, url, href, respondeu }]; url = endereço pedido, href = o que está aberto.
function decidir(abas, memoria, agora = Date.now()) {
  const acoes = []; const situacao = {};
  memoria.semResposta = memoria.semResposta || {}; memoria.abertaEm = memoria.abertaEm || {};
  const vivos = new Set();
  for (const a of abas) {
    const login = LOGINS.find((l) => l.re.test(a.href || a.url));
    if (login) { situacao[login.id] = 'login'; continue; }
    const p = doPortal(a.url) || doPortal(a.href || '');
    if (!p) continue;
    vivos.add(a.id);
    if (!a.respondeu) {
      const n = memoria.semResposta[a.id] = (memoria.semResposta[a.id] || 0) + 1;
      if (n >= SEM_RESPOSTA_MAX) { acoes.push({ tipo: 'trocar', id: a.id, portal: p.id, url: p.url }); delete memoria.semResposta[a.id]; }
      situacao[p.id] = situacao[p.id] || 'sem_resposta';
      continue;
    }
    delete memoria.semResposta[a.id];
    if (/^chrome-error:/i.test(a.href || '')) {
      acoes.push({ tipo: 'recarregar', id: a.id, portal: p.id, url: p.url });
      if (situacao[p.id] !== 'ok') situacao[p.id] = 'sem_internet';
    } else situacao[p.id] = 'ok';
  }
  for (const id of Object.keys(memoria.semResposta)) if (!vivos.has(id)) delete memoria.semResposta[id];
  for (const p of PORTAIS) {
    if (situacao[p.id]) continue;
    // O login do ML e das sacas é o mesmo: esperando login em um, não abre o outro.
    if (p.id === 'sacas' && situacao.ml === 'login') { situacao.sacas = 'login'; continue; }
    situacao[p.id] = 'fechada';
    if (agora - (memoria.abertaEm[p.id] || 0) > REABRIR_MS) { memoria.abertaEm[p.id] = agora; acoes.push({ tipo: 'abrir', portal: p.id, url: p.url }); }
  }
  return { acoes, situacao };
}

// ---------- navegador ----------
async function http(caminho, metodo = 'GET') {
  const r = await fetch(`http://127.0.0.1:${PORTA}${caminho}`, { method: metodo, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`navegador respondeu ${r.status}`);
  return r;
}
function comando(ws, method, params = {}, ms = 12_000) {
  return new Promise((ok) => {
    let s; const fim = (v) => { clearTimeout(t); try { s.close(); } catch { /* já fechou */ } ok(v); };
    const t = setTimeout(() => fim(null), ms);
    try { s = new WebSocket(ws); } catch { return fim(null); }
    s.onopen = () => s.send(JSON.stringify({ id: 1, method, params }));
    s.onmessage = (m) => { try { const d = JSON.parse(m.data); if (d.id === 1) fim(d.result || {}); } catch { fim(null); } };
    s.onerror = () => fim(null);
  });
}
const memoria = {};
// Abas da ponte de devolução (src/ponte-ml.js) são de uso rápido: o vigia não conta nem mexe nelas.
function daPonte() { try { return JSON.parse(require('node:fs').readFileSync(require('node:path').join(process.env.DATA_DIR || require('node:path').join(__dirname, '..', 'data'), 'ponte-abas.json'), 'utf8')); } catch { return []; } }
async function vigiar() {
  const ponte = daPonte();
  const lista = (await (await http('/json/list')).json()).filter((t) => t.type === 'page' && t.webSocketDebuggerUrl && !ponte.includes(t.id));
  const abas = [];
  for (const t of lista) {
    if (!doPortal(t.url) && !LOGINS.some((l) => l.re.test(t.url))) continue;
    const r = await comando(t.webSocketDebuggerUrl, 'Runtime.evaluate', { returnByValue: true, expression: 'location.href' });
    abas.push({ id: t.id, url: t.url, ws: t.webSocketDebuggerUrl, href: r && r.result ? String(r.result.value || '') : '', respondeu: Boolean(r && r.result) });
  }
  const d = decidir(abas, memoria);
  for (const a of d.acoes) {
    try {
      if (a.tipo === 'recarregar') await comando(abas.find((x) => x.id === a.id).ws, 'Page.navigate', { url: a.url });
      if (a.tipo === 'trocar') await http(`/json/close/${a.id}`);
      if (a.tipo === 'trocar' || a.tipo === 'abrir') await http(`/json/new?${encodeURIComponent(a.url)}`, 'PUT');
      a.ok = true;
    } catch (e) { a.ok = false; a.erro = e.message; }
  }
  return d;
}

module.exports = { PORTAIS, decidir, vigiar };
