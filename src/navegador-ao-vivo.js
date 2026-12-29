'use strict';
// Navegador do S23 ao vivo, para operar pelo iPhone (tela /admin/servidor.html).
//
// Mostra UMA aba por vez (a imagem vem do próprio Chromium, só quando muda) e repassa toque,
// texto e teclas. É a pessoa que faz o login. Só o login dos Correios e o da Shopee SPX, depois de aceitos, vão cifrados
// para os aparelhos da agência (aprender-login.js); o resto do que ela digita não é guardado nem registrado.
//
// Segurança: precisa estar logado no painel E confirmar a senha do painel (vale 30 min), porque
// quem controla essa tela controla os portais logados. Só abre os portais da lista, nunca um endereço livre.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocketServer } = require('ws');
const { PORTAIS } = require('./abas-portais');
const auth = require('./auth');

const PORTA = Number(process.env.NAVEGADOR_PORTA || 9222);
const LIBERADO_MS = 30 * 60_000;
const OCIOSO_MS = 10 * 60_000;
const EXTRAS = [
  // Entrando uma vez aqui, os sites com "Entrar com o Google" só perguntam qual conta usar.
  { id: 'google', nome: 'Conta Google', host: 'accounts.google.com', url: 'https://accounts.google.com/' },
  { id: 'loja', nome: 'Central da Shopee', host: 'seller.shopee.com.br', url: 'https://seller.shopee.com.br/portal/product/list/live/all' },
  { id: 'afiliado-shopee', nome: 'Afiliado Shopee', host: 'affiliate.shopee.com.br', url: 'https://affiliate.shopee.com.br/dashboard' },
  { id: 'afiliado-ml', nome: 'Afiliado Mercado Livre', host: 'www.mercadolivre.com.br', url: 'https://www.mercadolivre.com.br/afiliados/hub' },
  { id: 'afiliado-amazon', nome: 'Afiliado Amazon', host: 'associados.amazon.com.br', url: 'https://associados.amazon.com.br/home' }
];
const LUGARES = [...PORTAIS, ...EXTRAS];
const TECLAS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  Delete: { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 }, Home: { key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 }, End: { key: 'End', code: 'End', windowsVirtualKeyCode: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', windowsVirtualKeyCode: 33 }, PageDown: { key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 },
  Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }, Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 }, ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 }, ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 }
};

// ---------- liberação (confirmação da senha) ----------
// Fica num arquivo (só o hash da sessão e a validade): uma atualização do site não pede a senha de novo no meio do uso.
const pastaDados = () => process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const arqLiberados = () => path.join(pastaDados(), 'navegador-liberado.json');
let liberados = null; // hash da sessão -> validade
function lerLiberados() { if (liberados) return liberados; let d = {}; try { d = JSON.parse(fs.readFileSync(arqLiberados(), 'utf8')); } catch { /* ainda não existe */ } liberados = new Map(Object.entries(d).filter(([, v]) => Number.isFinite(v) && v <= Date.now() + LIBERADO_MS)); return liberados; }
function gravarLiberados() { try { fs.writeFileSync(arqLiberados(), JSON.stringify(Object.fromEntries(liberados)), { mode: 0o600 }); } catch { /* sem pasta: vale só na memória */ } }
const idSessao = (req) => {
  if (req.headers['x-servidor-sessao'] && require('./lados').doServidor(req)) return crypto.createHash('sha256').update(`servidor:${req.headers['x-servidor-sessao']}`).digest('hex');
  const m = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${auth.COOKIE}=([^;]+)`));
  return m ? crypto.createHash('sha256').update(m[1]).digest('hex') : null;
};
function liberar(req, agora = Date.now()) { const id = idSessao(req); if (id) { lerLiberados().set(id, agora + LIBERADO_MS); gravarLiberados(); } }
function liberado(req, agora = Date.now()) {
  for (const [k, v] of lerLiberados()) if (v < agora) liberados.delete(k);
  const id = idSessao(req); return Boolean(id && liberados.has(id));
}

// ---------- abas ----------
async function http(caminho, metodo = 'GET') {
  const r = await fetch(`http://127.0.0.1:${PORTA}${caminho}`, { method: metodo, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error('navegador respondeu ' + r.status);
  return r.json();
}
const semBusca = (u) => { try { const x = new URL(u); return x.host + (x.pathname === '/' ? '' : x.pathname); } catch { return ''; } };
function nomeAba(t) { let h = ''; try { h = new URL(t.url).host; } catch { /* sem endereço */ } const l = LUGARES.find((p) => p.host === h); return l ? l.nome : (t.title || h || 'Aba').slice(0, 60); }
async function abas() {
  return (await http('/json/list')).filter((t) => t.type === 'page' && /^https?:/.test(t.url))
    .map((t) => ({ id: t.id, nome: nomeAba(t), endereco: semBusca(t.url).slice(0, 80), lugar: (LUGARES.find((p) => { try { return p.host === new URL(t.url).host; } catch { return false; } }) || {}).id || null, login: /login|auth|signin|account/i.test(t.url) }));
}
// Tela de login de cada lugar: sem isto, cada visita a um portal deslogado abria mais uma aba.
const LOGIN_DE = {
  correios: /^https:\/\/(auth|cas|login)\.correios\.com\.br\//i, shopee: /^https:\/\/accounts?\.[a-z.]*shopee\.com\.br\/(?!seller\/)/i,
  loja: /^https:\/\/accounts?\.[a-z.]*shopee\.com\.br\/seller\//i, 'afiliado-shopee': /^https:\/\/shopee\.com\.br\/buyer\/login/i,
  ml: /^https:\/\/([a-z]+\.)?mercadolivre\.com(\.br)?\/(jms|login)/i, sacas: /^https:\/\/([a-z]+\.)?mercadolivre\.com(\.br)?\/(jms|login)/i, 'afiliado-ml': /^https:\/\/([a-z]+\.)?mercadolivre\.com(\.br)?\/(jms|login)/i,
  'afiliado-amazon': /^https:\/\/www\.amazon\.com\.br\/ap\/signin/i, google: /^https:\/\/(accounts|myaccount)\.google\.com\//i
};
async function abrirLugar(id) {
  const p = LUGARES.find((x) => x.id === id);
  if (!p) throw Object.assign(new Error('Lugar desconhecido.'), { status: 400 });
  const lista = await http('/json/list');
  const achada = lista.find((t) => { try { return t.type === 'page' && new URL(t.url).host === p.host; } catch { return false; } })
    || lista.find((t) => t.type === 'page' && Object.hasOwn(LOGIN_DE, id) && LOGIN_DE[id].test(t.url));
  return achada ? achada.id : (await http(`/json/new?${encodeURIComponent(p.url)}`, 'PUT')).id;
}

// ---------- sessão ao vivo ----------
const num = (v, max) => Math.max(0, Math.min(max, Number(v) || 0));
// Tamanho em que a página do portal é desenhada, a partir da área livre na tela de quem está vendo.
// Computador: ponto por ponto, a página preenche a janela. Celular: 480 de largura nas telas de login ("ajustar ao celular")
// ou a largura de computador reduzida, sempre na mesma proporção da área, para não sobrar faixa nem cortar.
function medidas(area, celular) {
  const w = num(area && area.w, 4000); const h = num(area && area.h, 4000);
  if (w < 200 || h < 150) return celular ? { width: 480, height: 860, escala: 1.5 } : { width: 1366, height: 800, escala: 1 };
  if (celular && w > h) return { width: Math.min(1400, Math.round(340 * w / h)), height: 340, escala: 1.5 }; // celular deitado
  const largura = celular ? 480 : w >= 700 ? Math.max(1024, Math.min(1600, Math.round(w))) : 1366;
  const altura = Math.round(largura * h / w);
  return { width: largura, height: Math.max(celular ? 420 : 480, Math.min(celular ? 1100 : w >= 700 ? 1400 : 1700, altura)), escala: celular ? 1.5 : 1 };
}
const estreita = (area) => !area || !(Number(area.w) >= 700);
const naTela = new Set(); let ultima = null; // telas ao vivo abertas agora, e a última que a pessoa usou
// O login terminou (loja da Shopee): a tela que estava nessa aba agradece e fecha sozinha.
function avisarFim(aba, texto) { if (texto) for (const t of naTela) if (t.atual() === aba || t.mae() === aba) t.fim(texto); }
function sessao(cliente, portais = null) {
  let cdp = null; let seq = 0; const espera = new Map(); let quadro = null; let mandando = false; let vista = { w: 1366, h: 800 }; let ocioso; let atual = null; let area = null; let noCelular = false;
  // Janelas: "Entrar com o Google" (Facebook, Apple…) abre uma janela separada, e o site fica esperando ela fechar.
  // A tela passa para essa janela e, quando ela fecha, volta para a página que a abriu.
  let nav = null; const maes = new Map(); let mae = null;
  const json = (o) => { if (cliente.readyState === 1) cliente.send(JSON.stringify(o)); };
  const cmd = (method, params = {}) => new Promise((ok) => {
    if (!cdp || cdp.readyState !== 1) return ok(null);
    const id = ++seq; espera.set(id, ok); setTimeout(() => { if (espera.delete(id)) ok(null); }, 15_000).unref();
    cdp.send(JSON.stringify({ id, method, params }));
  });
  let url = ''; // endereço da aba de agora
  const aprendiz = portais ? require('./aprender-login').criar({
    avaliar: async (expression) => { const r = await cmd('Runtime.evaluate', { returnByValue: true, expression }); return (r && r.result && r.result.value) || null; },
    guardar: (id, l) => portais.aprender(id, l), avisar: () => json({ t: 'salvo', msg: 'Login salvo. Os aparelhos da agência usam este quando o deles cair.' })
  }) : null;
  const antes = () => (aprendiz && url ? aprendiz.antes(url).catch(() => {}) : undefined);
  const vivo = () => { clearTimeout(ocioso); ocioso = setTimeout(() => { json({ t: 'fim', motivo: 'Fechei por ficar 10 minutos sem uso.' }); cliente.close(); }, OCIOSO_MS); };
  // Aba fechada não responde mais: libera quem estava esperando, senão a fila de comandos para.
  const soltarEspera = () => { const l = [...espera.values()]; espera.clear(); for (const ok of l) ok(null); };
  const fecharCdp = () => { if (cdp) { try { cdp.close(); } catch { /* já fechou */ } } cdp = null; soltarEspera(); };
  // Manda o quadro mais novo; se o iPhone estiver lento, descarta os antigos em vez de enfileirar.
  function entregar() {
    if (!quadro || mandando || cliente.readyState !== 1 || cliente.bufferedAmount > 400_000) return;
    mandando = true; const q = quadro; quadro = null;
    cliente.send(q, { binary: true }, () => { setTimeout(() => { mandando = false; entregar(); }, 180); });
  }
  async function observar() {
    if (nav && nav.readyState <= 1) return;
    maes.clear(); const v = await http('/json/version'); const meu = new WebSocket(v.webSocketDebuggerUrl); nav = meu; let pronto = false;
    await new Promise((ok) => {
      const t = setTimeout(ok, 4000); meu.onerror = () => { clearTimeout(t); ok(); };
      meu.onopen = () => meu.send(JSON.stringify({ id: 1, method: 'Target.setDiscoverTargets', params: { discover: true } }));
      meu.onmessage = (m) => {
        let d; try { d = JSON.parse(m.data); } catch { return; }
        if (d.id === 1) { pronto = true; clearTimeout(t); ok(); return; }
        const i = d.params && d.params.targetInfo;
        if (d.method === 'Target.targetCreated' && i.type === 'page' && i.openerId) { maes.set(i.targetId, i.openerId); if (pronto && i.openerId === atual) seguir(i.targetId); }
        if (d.method === 'Target.targetDestroyed') maes.delete(d.params.targetId);
      };
    });
  }
  const paginas = async () => (await http('/json/list')).filter((x) => x.type === 'page');
  function seguir(id) {
    fila = fila.then(async () => {
      // A janela nasce vazia e só depois recebe o endereço: espera um pouco, para já abrir no tamanho certo.
      for (let i = 0; i < 15; i += 1) { const j = (await paginas()).find((x) => x.id === id); if (!j && i > 2) return undefined; if (j && /^https?:/.test(j.url)) break; await new Promise((r) => setTimeout(r, 200)); }
      return entrar(id);
    }).catch((e) => json({ t: 'erro', msg: e.message }));
  }
  async function entrar(abaId, celular) {
    fecharCdp(); await observar();
    const lista = await paginas(); const t = lista.find((x) => x.id === abaId);
    if (!t) { json({ t: 'erro', msg: 'Essa aba foi fechada. Escolha outra.' }); return; }
    url = t.url; atual = abaId; mae = lista.find((x) => x.id === maes.get(abaId)) || null; const daqui = mae;
    if (celular == null) celular = estreita(area) && /login|auth|signin|account/i.test(t.url); // login visto no celular: já abre no tamanho dele
    const meu = new WebSocket(t.webSocketDebuggerUrl); cdp = meu;
    meu.onmessage = (m) => {
      let d; try { d = JSON.parse(m.data); } catch { return; }
      if (d.id) { const f = espera.get(d.id); if (f) { espera.delete(d.id); f(d.result || null); } return; }
      if (d.method === 'Page.screencastFrame') {
        quadro = Buffer.from(d.params.data, 'base64');
        entregar(); cmd('Page.screencastFrameAck', { sessionId: d.params.sessionId });
      }
      // Outra aba veio para a frente (o robô das ofertas, por exemplo): a imagem congelaria. Traz de volta a que a pessoa está usando.
      if (d.method === 'Page.screencastVisibilityChanged' && !d.params.visible && ultima === eu) setTimeout(() => { if (cdp === meu && ultima === eu) cmd('Page.bringToFront').then(foto); }, 400);
      if (d.method === 'Page.frameNavigated' && !d.params.frame.parentId) url = d.params.frame.url;
      if (d.method === 'Page.frameNavigated' && !d.params.frame.parentId) json({ t: 'pagina', endereco: semBusca(d.params.frame.url) });
      if (d.method === 'Page.javascriptDialogOpening') json({ t: 'dialogo', msg: String(d.params.message || '').slice(0, 300) });
    };
    meu.onclose = () => {
      if (cdp !== meu) return; soltarEspera(); if (!daqui) { json({ t: 'erro', msg: 'A aba fechou ou o navegador reiniciou.' }); return; }
      fila = fila.then(() => (cdp === meu ? entrar(daqui.id) : undefined)).catch((e) => json({ t: 'erro', msg: e.message }));
    };
    await new Promise((ok, falha) => { meu.onopen = ok; meu.onerror = () => falha(new Error('Não consegui abrir a aba.')); });
    await cmd('Page.enable'); await cmd('Page.bringToFront');
    await modo(celular);
    json({ t: 'aberta', id: abaId, nome: nomeAba(t), endereco: semBusca(t.url), celular: Boolean(celular), mae: mae ? nomeAba(mae) : null });
    await foto();
  }
  async function modo(celular) {
    noCelular = Boolean(celular); const d = medidas(area, noCelular);
    await cmd('Emulation.setDeviceMetricsOverride', { width: d.width, height: d.height, deviceScaleFactor: d.escala, mobile: false });
    vista = { w: d.width, h: d.height }; // a medida é a que pedimos: a que vem no quadro muda com a densidade da tela
    json({ t: 'tamanho', ...vista });
    await cmd('Page.stopScreencast');
    await cmd('Page.startScreencast', { format: 'jpeg', quality: 60, maxWidth: Math.round(d.width * d.escala), maxHeight: Math.round(d.height * d.escala), everyNthFrame: 1 });
  }
  async function foto() { const r = await cmd('Page.captureScreenshot', { format: 'jpeg', quality: 60 }); if (r && r.data) { quadro = Buffer.from(r.data, 'base64'); entregar(); } }
  async function campo() {
    const r = await cmd('Runtime.evaluate', { returnByValue: true, expression: '(()=>{let e=document.activeElement;while(e&&e.shadowRoot&&e.shadowRoot.activeElement)e=e.shadowRoot.activeElement;if(!e)return null;if(e.tagName==="INPUT")return /^(button|submit|checkbox|radio|image)$/.test(e.type)?null:e.type;return e.tagName==="TEXTAREA"||e.isContentEditable?"text":null})()' });
    json({ t: 'campo', tipo: (r && r.result && r.result.value) || null });
  }
  async function tecla(k, shift) {
    const d = Object.hasOwn(TECLAS, k) ? TECLAS[k] : null; if (!d) return; const modifiers = shift ? 8 : 0;
    await cmd('Input.dispatchKeyEvent', { type: d.text ? 'keyDown' : 'rawKeyDown', ...d, modifiers }); await cmd('Input.dispatchKeyEvent', { type: 'keyUp', key: d.key, code: d.code, windowsVirtualKeyCode: d.windowsVirtualKeyCode, modifiers });
  }
  let fila = Promise.resolve();
  cliente.on('message', (dados, binario) => {
    if (binario || dados.length > 4000) return;
    let m; try { m = JSON.parse(dados.toString()); } catch { return; }
    vivo(); ultima = eu;
    if (m.area && typeof m.area === 'object') area = { w: num(m.area.w, 4000), h: num(m.area.h, 4000) };
    fila = fila.then(async () => {
      if (m.t === 'aba') return entrar(String(m.id || ''), m.celular);
      if (m.t === 'lugar') { // se a página está esperando uma janela de login, vai direto para ela
        const id = await abrirLugar(String(m.id || '')); await observar(); const abertas = await paginas(); const janela = abertas.find((x) => maes.get(x.id) === id);
        return entrar(janela ? janela.id : id, m.celular);
      }
      if (m.t === 'fecharJanela') return mae ? cmd('Page.close') : undefined;
      if (m.t === 'modo') { await modo(m.celular); return foto(); }
      if (m.t === 'area') { if (!cdp) return undefined; await modo(noCelular); return foto(); } // a janela mudou de tamanho ou o celular virou
      // Segurar e arrastar (barra de rolagem, seleção, peça de encaixe): quem arrasta é a pessoa; aqui só repassa.
      if (m.t === 'aperta' || m.t === 'arrasta' || m.t === 'solta') {
        const x = num(m.x, vista.w); const y = num(m.y, vista.h);
        if (m.t === 'aperta') await antes();
        if (m.t === 'aperta') await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await cmd('Input.dispatchMouseEvent', { type: { aperta: 'mousePressed', arrasta: 'mouseMoved', solta: 'mouseReleased' }[m.t], x, y, button: 'left', buttons: m.t === 'solta' ? 0 : 1, clickCount: m.t === 'arrasta' ? 0 : m.duplo ? 2 : 1 });
        return m.t === 'solta' ? campo() : undefined;
      }
      if (m.t === 'toque') {
        const x = num(m.x, vista.w); const y = num(m.y, vista.h); await antes();
        await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: m.duplo ? 2 : 1 });
        await cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: m.duplo ? 2 : 1 });
        await new Promise((r) => setTimeout(r, 150)); return campo();
      }
      if (m.t === 'rolar') return cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', x: num(m.x, vista.w), y: num(m.y, vista.h), deltaX: 0, deltaY: Math.max(-2000, Math.min(2000, Number(m.dy) || 0)) });
      if (m.t === 'texto') { await cmd('Input.insertText', { text: String(m.v || '').slice(0, 1000) }); return; }
      if (m.t === 'tecla') { if (m.k === 'Enter') await antes(); await tecla(String(m.k), Boolean(m.shift)); return /^(Tab|Enter)$/.test(m.k) ? campo() : undefined; }
      if (m.t === 'tudo') return cmd('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2, commands: ['selectAll'] });
      if (m.t === 'limpar') { await cmd('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2, commands: ['selectAll'] }); return tecla('Backspace'); }
      if (m.t === 'recarregar') return cmd('Page.reload');
      if (m.t === 'voltar') { const h = await cmd('Page.getNavigationHistory'); if (h && h.currentIndex > 0) await cmd('Page.navigateToHistoryEntry', { entryId: h.entries[h.currentIndex - 1].id }); else if (mae) await cmd('Page.close'); return; }
      if (m.t === 'dialogo') return cmd('Page.handleJavaScriptDialog', { accept: Boolean(m.ok) });
      if (m.t === 'foto') return foto();
    }).catch((e) => json({ t: 'erro', msg: e.message }));
  });
  // Página parada não manda nada, e o caminho da internet derruba conexão muda em 100 s: este sinal mantém viva.
  const sinal = setInterval(() => json({ t: 'oi' }), 30_000);
  cliente.on('close', () => { clearTimeout(ocioso); clearInterval(sinal); if (aprendiz) aprendiz.parar(); naTela.delete(eu); if (ultima === eu) ultima = null; fecharCdp(); if (nav) { try { nav.close(); } catch { /* já fechou */ } } });
  cliente.on('error', () => {});
  vivo();
  const eu = { atual: () => atual, mae: () => (mae ? mae.id : null), fim: (msg) => { mae = null; fecharCdp(); json({ t: 'pronto', msg }); } }; naTela.add(eu);
  return eu;
}

// Avisa o vigia das abas (outro processo) para não trocar a aba da frente enquanto o dono usa.
function emUso() { try { fs.writeFileSync(path.join(pastaDados(), 'navegador-em-uso'), ''); } catch { /* sem pasta */ } }
function criar({ db, portais = null }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8192 });
  let ativos = 0;
  function upgrade(req, socket, head) {
    const negar = (c) => { socket.write(`HTTP/1.1 ${c} \r\nConnection: close\r\n\r\n`); socket.destroy(); };
    let origem = null; try { origem = new URL(String(req.headers.origin || '')).host; } catch { /* sem origem */ }
    if (origem !== (req.headers['x-forwarded-host'] || req.headers.host) && origem !== req.headers.host) return negar('403 Forbidden');
    if (!auth.isAuthenticated(db, req)) return negar('401 Unauthorized');
    if (!liberado(req)) return negar('403 Forbidden');
    if (ativos >= 3) return negar('429 Too Many Requests');
    wss.handleUpgrade(req, socket, head, (ws) => { ativos += 1; emUso(); const t = setInterval(emUso, 60_000); ws.on('close', () => { ativos -= 1; clearInterval(t); }); sessao(ws, portais); });
  }
  return { upgrade };
}

// ---------- sair de um portal (para entrar com outra conta) ----------
const DO_PORTAL = {
  shopee: ['https://sp.spx.shopee.com.br/', 'https://accounts.shopee.com.br/'],
  ml: ['https://places.mercadolivre.com.br/', 'https://envios.mercadolivre.com.br/', 'https://www.mercadolivre.com.br/', 'https://www.mercadolivre.com/', 'https://www.mercadolibre.com/'],
  correios: ['https://correiosatende.correios.com.br/', 'https://auth.correios.com.br/', 'https://cas.correios.com.br/'],
  loja: ['https://seller.shopee.com.br/', 'https://accounts.shopee.com.br/'],
  'afiliado-shopee': ['https://affiliate.shopee.com.br/', 'https://accounts.shopee.com.br/'],
  'afiliado-amazon': ['https://associados.amazon.com.br/', 'https://www.amazon.com.br/']
};
async function sair(id) {
  const urls = Object.hasOwn(DO_PORTAL, id) ? DO_PORTAL[id] : null; const lugar = LUGARES.find((x) => x.id === id);
  if (!urls || !lugar) throw Object.assign(new Error('Portal desconhecido.'), { status: 400 });
  let alvo; try { const aba = await abrirLugar(id); alvo = (await http('/json/list')).find((t) => t.id === aba); if (!alvo) throw new Error('aba'); } catch { throw Object.assign(new Error('O navegador do S23 não respondeu. Toque em “Religar o navegador”, em Servidor.'), { status: 502 }); }
  const { WebSocket } = require('ws'); const c = new WebSocket(alvo.webSocketDebuggerUrl); let n = 0; const espera = new Map();
  await new Promise((ok, nao) => { c.once('open', ok); c.once('error', nao); });
  c.on('message', (m) => { const d = JSON.parse(m); const f = espera.get(d.id); if (f) { espera.delete(d.id); f(d); } });
  const cmd = (method, params = {}) => new Promise((ok, nao) => { const i = (n += 1); const t = setTimeout(() => { espera.delete(i); nao(Object.assign(new Error('O navegador do S23 demorou demais. Tente de novo.'), { status: 502 })); }, 15_000); espera.set(i, (d) => { clearTimeout(t); if (d.error) nao(new Error(d.error.message)); else ok(d.result || {}); }); c.send(JSON.stringify({ id: i, method, params })); });
  try {
    const { cookies = [] } = await cmd('Network.getCookies', { urls });
    for (const k of cookies) await cmd('Network.deleteCookies', { name: k.name, domain: k.domain, path: k.path });
    for (const u of urls) await cmd('Storage.clearDataForOrigin', { origin: new URL(u).origin, storageTypes: 'local_storage,session_storage,indexeddb' }).catch(() => {});
    await cmd('Page.navigate', { url: lugar.url }).catch(() => {});
    console.log(`[navegador] saiu de ${lugar.nome} pelo painel (${cookies.length} cookies)`); return { ok: true, apagados: cookies.length };
  } finally { c.close(); }
}

module.exports = { sair, criar, sessao, avisarFim, abas, liberar, liberado, medidas, LUGARES };
