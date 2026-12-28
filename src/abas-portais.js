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
// (O login em /seller/ é o da Central do Vendedor, não o do SPX.)
// Telas de login: a aba existe, mas espera a pessoa entrar. Nunca recarregar nem abrir outra por cima.
const LOGINS = [
  { id: 'correios', re: /^https:\/\/(auth|cas|login)\.correios\.com\.br\//i },
  { id: 'shopee', re: /^https:\/\/(accounts?\.[a-z.]*shopee\.com\.br\/(?!seller\/)|sp\.spx\.shopee\.com\.br\/(login|account))/i },
  { id: 'ml', re: /^https:\/\/([a-z]+\.)?mercadolivre\.com(\.br)?\/(jms|login|ap\/|gz\/checkpoint)/i }
];
// Aba leve que fica na frente quando ninguém está usando o navegador: a página visível é desenhada o tempo
// todo, e a da Shopee gastava um núcleo inteiro do celular (23/12: carga 9,3 → 3,5 só trocando de aba).
const LEVE = 'ml'; const NA_FRENTE_MS = 10 * 60_000;
// Abas que o próprio sistema abre por instantes (ofertas dos Achadinhos, impulsionar anúncios: esta chegava a 700 MB).
// Se ficaram para trás, fecha; ele abre de novo quando precisa.
const PASSAGEIRAS = /^https:\/\/www\.(amazon\.com\.br\/deals|mercadolivre\.com\.br\/afiliados\/hub)|^https:\/\/seller\.shopee\.com\.br\/portal\/product\/list/i; const PASSAGEIRA_MS = 10 * 60_000;
const semBusca = (u) => String(u || '').replace(/[?#].*$/, '');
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
    if (situacao[p.id]) { if (memoria.fechadaEm) delete memoria.fechadaEm[p.id]; continue; }
    // O login do ML e das sacas é o mesmo: esperando login em um, não abre o outro.
    if (p.id === 'sacas' && situacao.ml === 'login') { situacao.sacas = 'login'; continue; }
    situacao[p.id] = 'fechada';
    // Navegador acabando de abrir: as abas ainda não apareceram. Confirma na passada seguinte, para não abrir em dobro.
    const f = memoria.fechadaEm = memoria.fechadaEm || {}; if (!f[p.id]) { f[p.id] = agora; continue; }
    if (agora - (memoria.abertaEm[p.id] || 0) > REABRIR_MS) { memoria.abertaEm[p.id] = agora; acoes.push({ tipo: 'abrir', portal: p.id, url: p.url }); }
  }
  sobrando(abas, memoria, agora, acoes, situacao);
  return { acoes, situacao };
}
// Repetida: o mesmo endereço do portal em duas abas (acontece quando o navegador reinicia). Confirma em duas passadas.
function sobrando(abas, memoria, agora, acoes, situacao) {
  const visto = memoria.vistoEm = memoria.vistoEm || {}; const mexendo = new Set(acoes.map((a) => a.id)); const primeiro = {}; const agoraVi = new Set();
  const marcar = (k) => { agoraVi.add(k); visto[k] = visto[k] || agora; return agora - visto[k]; };
  for (const a of abas) {
    const url = semBusca(a.href || a.url); const p = doPortal(url);
    if (PASSAGEIRAS.test(url)) { if (marcar(`passou:${a.id}`) >= PASSAGEIRA_MS && !a.visivel && !a.emUso) { acoes.push({ tipo: 'fechar', id: a.id, portal: 'ofertas' }); mexendo.add(a.id); } continue; }
    if (!p || !a.respondeu || mexendo.has(a.id) || LOGINS.some((l) => l.re.test(url))) continue;
    if (!primeiro[url]) primeiro[url] = a.id;
    else if (marcar(`dupla:${a.id}`) > 0) { acoes.push({ tipo: 'fechar', id: a.id, portal: p.id }); mexendo.add(a.id); }
  }
  // Quem está na frente há 10 min, sem ninguém mexendo, dá lugar à aba leve. Nunca tira da frente uma tela de login.
  const frente = abas.find((a) => a.visivel && !mexendo.has(a.id)); const leve = abas.find((a) => a.respondeu && !mexendo.has(a.id) && (doPortal(a.href || a.url) || {}).id === LEVE);
  if (frente && leve && frente.id !== leve.id && situacao[LEVE] === 'ok' && !frente.emUso && !LOGINS.some((l) => l.re.test(frente.href || frente.url))
    && marcar(`frente:${frente.id}`) >= NA_FRENTE_MS && agora - (frente.usoEm || 0) >= NA_FRENTE_MS) acoes.push({ tipo: 'ativar', id: leve.id, portal: LEVE });
  for (const k of Object.keys(visto)) if (!agoraVi.has(k)) delete visto[k];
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
// O dono está com o navegador aberto na central (src/navegador-ao-vivo.js grava a hora enquanto a tela está ligada).
const pastaDados = () => process.env.DATA_DIR || require('node:path').join(__dirname, '..', 'data');
function aoVivo() { try { return Date.now() - require('node:fs').statSync(require('node:path').join(pastaDados(), 'navegador-em-uso')).mtimeMs < 3 * 60_000; } catch { return false; } }
async function vigiar() {
  const ponte = daPonte();
  const lista = (await (await http('/json/list')).json()).filter((t) => t.type === 'page' && t.webSocketDebuggerUrl && !ponte.includes(t.id));
  const abas = []; const emUso = aoVivo();
  for (const t of lista) {
    const r = await comando(t.webSocketDebuggerUrl, 'Runtime.evaluate', { returnByValue: true, expression: "[location.href, document.visibilityState, (document.documentElement && document.documentElement.dataset.goboxUso) || 0]" });
    const v = r && r.result && Array.isArray(r.result.value) ? r.result.value : null;
    abas.push({ id: t.id, url: t.url, ws: t.webSocketDebuggerUrl, href: v ? String(v[0]) : '', visivel: Boolean(v && v[1] === 'visible'), usoEm: v ? Number(v[2]) || 0 : 0, emUso, respondeu: Boolean(v) });
  }
  const d = decidir(abas, memoria);
  for (const a of d.acoes) {
    try {
      if (a.tipo === 'recarregar') await comando(abas.find((x) => x.id === a.id).ws, 'Page.navigate', { url: a.url });
      if (a.tipo === 'trocar') await http(`/json/close/${a.id}`);
      if (a.tipo === 'trocar' || a.tipo === 'abrir') await http(`/json/new?${encodeURIComponent(a.url)}`, 'PUT');
      if (a.tipo === 'fechar') await http(`/json/close/${a.id}`);
      if (a.tipo === 'ativar') await http(`/json/activate/${a.id}`);
      a.ok = true;
    } catch (e) { a.ok = false; a.erro = e.message; }
  }
  return d;
}

module.exports = { PORTAIS, decidir, vigiar };
