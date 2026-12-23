'use strict';
// Ponte com o leitor do Mercado Livre Places (Operações › Escanear, "leitor externo").
//
// O que o dono fazia no celular da agência: ler o QR do entregador, o ML abria a devolução, e ele lia
// pacote por pacote. Aqui a pessoa lê na tela da GoBox e este arquivo digita o mesmo código no leitor
// do Places, no navegador do S23 que já está logado — como um leitor USB faria. O entregador nunca
// entra na conta da agência.
//
// Cuidados:
// - vem DESLIGADA; só o dono liga (painel › Entregas);
// - o QR do entregador passa direto da câmera para o ML e some: não é guardado nem registrado;
// - a tela do ML é quem manda: se ela mostrar erro ou algo inesperado, a leitura fica só na GoBox e a
//   tela avisa para receber pelo aplicativo do ML, como sempre foi;
// - quem prova que deu certo é a leitura do estoque do Places (o pacote aparece de volta), não esta ponte.
const fs = require('node:fs'); const path = require('node:path');
const PORTA = () => Number(process.env.NAVEGADOR_PORTA || 9222);
const LEITOR = process.env.PONTE_LEITOR || 'https://places.mercadolivre.com.br/operations/scanner?external_device=true'; // outro endereço só nos testes
const MODOS = ['desligada', 'equipe', 'todos'];
const OCIOSA_MS = 10 * 60_000; const MAX = 3; const CHAVE = 'ponte-ml';
const dirDados = () => process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const erro = (msg, status = 409) => Object.assign(new Error(msg), { status });

// ---------- configuração ----------
function config(db) {
  const c = require('./financeiro').ler(db, CHAVE, {}) || {};
  return { modo: MODOS.includes(c.modo) ? c.modo : 'desligada', botaoFinal: typeof c.botaoFinal === 'string' ? c.botaoFinal : null };
}
function configurar(db, m) {
  const c = config(db);
  if (m.modo !== undefined) { if (!MODOS.includes(m.modo)) throw erro('Opção desconhecida.', 400); c.modo = m.modo; }
  if (m.botaoFinal !== undefined) c.botaoFinal = m.botaoFinal ? String(m.botaoFinal).slice(0, 60) : null;
  require('./financeiro').gravar(db, CHAVE, c);
  return c;
}
const ligadaPara = (db, quem) => { const m = config(db).modo; return m === 'todos' || (m === 'equipe' && quem === 'equipe'); };

// ---------- diário: o que a tela do ML respondeu (sem QR), para o dono conferir ----------
const arqDiario = () => path.join(dirDados(), 'ponte-ml.json');
const lerJson = (a, p) => { try { return JSON.parse(fs.readFileSync(a, 'utf8')); } catch { return p; } };
function anotar(etapa, tela, extra = {}) {
  try {
    const l = lerJson(arqDiario(), []); l.push({ em: new Date().toISOString(), etapa, ...extra, endereco: tela ? tela.endereco : null, texto: tela ? tela.texto.slice(0, 400) : null, botoes: tela ? tela.botoes : null });
    fs.writeFileSync(arqDiario(), JSON.stringify(l.slice(-60), null, 1));
  } catch { /* só um registro */ }
}

// ---------- aba do navegador ----------
async function http(c, metodo = 'GET') { const r = await fetch(`http://127.0.0.1:${PORTA()}${c}`, { method: metodo, signal: AbortSignal.timeout(10_000) }); if (!r.ok) throw erro('O navegador do servidor não respondeu.', 502); return r; }
const arqAbas = () => path.join(dirDados(), 'ponte-abas.json');
const lembrarAbas = () => { try { fs.writeFileSync(arqAbas(), JSON.stringify([...sessoes.values()].map((s) => s.alvo).filter(Boolean))); } catch { /* sem disco */ } };
// O site reiniciou no meio de uma devolução: fecha só as abas que a ponte tinha aberto.
async function limparSobras() { const l = lerJson(arqAbas(), []); for (const id of l) await http(`/json/close/${id}`).catch(() => {}); if (l.length) lembrarAbas(); }

async function abrirAba() {
  const t = await (await http(`/json/new?${encodeURIComponent('about:blank')}`, 'PUT')).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl); let n = 0; const espera = new Map();
  await new Promise((ok, falha) => { ws.onopen = ok; ws.onerror = () => falha(erro('O navegador do servidor não respondeu.', 502)); });
  ws.onmessage = (m) => { try { const d = JSON.parse(m.data); const f = espera.get(d.id); if (f) { espera.delete(d.id); f(d.result || {}); } } catch { /* ignora */ } };
  ws.onclose = () => { for (const f of espera.values()) f(null); espera.clear(); };
  const cmd = (method, params = {}) => new Promise((ok) => { if (ws.readyState !== 1) return ok(null); const id = ++n; espera.set(id, ok); setTimeout(() => { if (espera.delete(id)) ok(null); }, 12_000).unref(); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expression) => { const r = await cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); return r && r.result ? r.result.value : undefined; };
  // Marca a aba: a extensão que lê o estoque não trabalha nela.
  await cmd('Page.enable'); await cmd('Page.addScriptToEvaluateOnNewDocument', { source: "try{sessionStorage.setItem('gobox-ponte','1');localStorage.setItem('externalDevice','true')}catch{}" });
  await cmd('Emulation.setFocusEmulationEnabled', { enabled: true });
  await cmd('Page.navigate', { url: LEITOR });
  return { id: t.id, cmd, ev, fechar: async () => { try { ws.close(); } catch { /* já */ } await http(`/json/close/${t.id}`).catch(() => {}); } };
}
const VER = `(()=>{const v=(e)=>e.offsetParent!==null&&!e.disabled;const t=(document.body?document.body.innerText:'').replace(/\\s+/g,' ').trim();
  const i=[...document.querySelectorAll('input')].find(x=>x.type==='text'||x.type==='search');
  return JSON.stringify({host:location.host,endereco:location.pathname.replace(/[0-9a-f-]{20,}/gi,'…'),caminho:location.pathname,texto:t.slice(0,1500),leitor:Boolean(i),valor:i?i.value.length:0,pronto:document.readyState==='complete',
  botoes:[...new Set([...document.querySelectorAll('button,[role=button],a.andes-button')].filter(v).map(b=>(b.innerText||'').replace(/\\s+/g,' ').trim()).filter(x=>x&&x.length<=60))].slice(0,12)})})()`;
async function ver(aba) { try { return JSON.parse(await aba.ev(VER)); } catch { return null; } }
async function esperar(aba, cond, ms) { const fim = Date.now() + ms; let t = null; do { t = await ver(aba); if (t && cond(t)) return t; await dorme(250); } while (Date.now() < fim); return t; }

// Botões e textos da própria tela que nunca são resposta de leitura.
const NEUTROS = /use o leitor para escanear|qual c[oó]digo|usar um leitor externo|qual clave|qué c[oó]digo/i;
const RUIM = /(n[ãa]o (pertence|encontr|[ée] v[áa]lid|foi poss|reconhec|corresponde|est[áa]|pode)|inv[áa]lid|venc(eu|ido)|expir|\berro\b|problema|tente (de novo|novamente)|outra ag[êe]ncia|sem conex)/i;
// O que apareceu de novo na tela depois da leitura.
const FIXOS = /use o leitor para escanear|qual c[oó]digo (qr )?devo (escanear|digitar|inserir)|usar um leitor externo, conectado por bluetooth ou usb\.?/gi;
function novidade(antesBruto, depoisBruto) {
  const [antes, depois] = [antesBruto, depoisBruto].map((t) => t.replace(FIXOS, ' . '));
  const quebrar = (t) => t.split(/(?<=[.!?:])\s+|\s{2,}|(?=[A-ZÁÉÍÓÚÂÊÔÃÕ][a-záéíóúâêôãõ]+ )/).map((x) => x.trim()).filter(Boolean);
  const a = new Set(quebrar(antes)); return quebrar(depois).filter((x) => !a.has(x) && /[\p{L}\d]/u.test(x)).join(' ').replace(/[.\s]+$/, '').slice(0, 220);
}
async function digitar(s, codigo) {
  const antes = await esperar(s.aba, (t) => t.leitor && t.pronto, 15_000);
  if (!antes) throw erro('O navegador do servidor não respondeu.', 502);
  if (/login|jms/i.test(antes.caminho) || antes.host !== new URL(LEITOR).host) throw erro('O Mercado Livre pediu login no servidor. O dono precisa entrar de novo.');
  if (!antes.leitor) throw Object.assign(erro('A tela do Mercado Livre não está esperando uma leitura.'), { tela: antes });
  await s.aba.ev("(()=>{const i=[...document.querySelectorAll('input')].find(x=>x.type==='text'||x.type==='search');i.focus();i.value='';})()");
  await s.aba.cmd('Input.insertText', { text: codigo });
  const tecla = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
  await s.aba.cmd('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...tecla }); await s.aba.cmd('Input.dispatchKeyEvent', { type: 'keyUp', ...tecla });
  // Respondeu = mudou de tela ou apareceu texto novo.
  const depois = await esperar(s.aba, (t) => t.pronto && (t.caminho !== antes.caminho || t.texto !== antes.texto), 12_000);
  await dorme(700); const fim = (await ver(s.aba)) || depois;
  const novo = novidade(antes.texto, fim.texto) || novidade(antes.texto, depois.texto);
  return { antes, tela: fim, mudou: Boolean(depois && (depois.caminho !== antes.caminho || depois.texto !== antes.texto)), novo: NEUTROS.test(novo) && novo.length < 60 ? '' : novo, ruim: RUIM.test(novo) };
}

// ---------- devolução em andamento (uma por entregador) ----------
const sessoes = new Map();
const publico = (s) => (s ? { estado: s.estado, mensagem: s.mensagem, titulo: s.tela ? s.tela.texto.slice(0, 220) : null, botoes: s.tela && s.estado === 'aberta' ? s.tela.botoes.filter((b) => !NEUTROS.test(b)) : [], pacotes: Object.fromEntries(s.pacotes) } : null);
const situacao = (motorista) => publico(sessoes.get(motorista));
function vivo(s) { clearTimeout(s.t); s.t = setTimeout(() => encerrar(s.motorista, 'parada'), OCIOSA_MS); s.t.unref(); }
const naFila = (s, fn) => { s.fila = s.fila.then(fn, fn); return s.fila; };

function eQrDoMl(texto) { try { const j = JSON.parse(texto); return Boolean(j && j.driver_id && j.hash_code); } catch { return false; } }
function geradoHa(texto, agora = Date.now()) { try { const t = Number(JSON.parse(texto).timestamp); return Number.isFinite(t) && t > 1e12 ? agora - t : null; } catch { return null; } }

// Começa em segundo plano: a tela da GoBox não espera o ML.
function iniciar(motorista, qr) {
  if (!eQrDoMl(qr)) return null;
  const velha = sessoes.get(motorista); if (velha && ['abrindo', 'aberta'].includes(velha.estado)) { vivo(velha); return publico(velha); }
  if (velha) encerrar(motorista, 'nova');
  if ([...sessoes.values()].filter((s) => ['abrindo', 'aberta'].includes(s.estado)).length >= MAX) return { estado: 'ocupada', mensagem: 'Há outras devoluções abertas agora. Leia de novo em um minuto para dar entrada no Mercado Livre.', botoes: [], pacotes: {} };
  const s = { motorista, estado: 'abrindo', mensagem: 'Abrindo a devolução no Mercado Livre…', pacotes: new Map(), fila: Promise.resolve(), aba: null, alvo: null, tela: null, t: null };
  sessoes.set(motorista, s); vivo(s);
  naFila(s, async () => {
    try {
      s.aba = await abrirAba(); s.alvo = s.aba.id; lembrarAbas();
      const r = await digitar(s, qr); s.tela = r.tela; anotar('entregador', r.tela, { motorista, mudou: r.mudou, novo: r.novo });
      if (!r.mudou || r.ruim || r.tela.caminho === r.antes.caminho) throw erro(r.novo ? `O Mercado Livre respondeu: ${r.novo}` : 'O Mercado Livre não aceitou o QR. Abra de novo o QR no aplicativo do entregador e leia outra vez.');
      s.estado = 'aberta'; s.mensagem = 'Devolução aberta no Mercado Livre.';
    } catch (e) { falhar(s, e); }
  });
  return publico(s);
}
function falhar(s, e) {
  s.estado = 'falhou'; s.mensagem = e.status ? e.message : 'Não consegui abrir o Mercado Livre agora.'; if (!e.status) console.warn('[ponte ML]', e.message);
  if (e.tela) anotar('falhou', e.tela, { motorista: s.motorista });
  const a = s.aba; s.aba = null; s.alvo = null; if (a) a.fechar().then(lembrarAbas, () => {});
}
function pacote(motorista, codigo) {
  const s = sessoes.get(motorista); if (!s || !/^4\d{10}$/.test(codigo)) return publico(s || null);
  if (!['abrindo', 'aberta'].includes(s.estado) || (s.pacotes.has(codigo) && s.pacotes.get(codigo).situacao !== 'erro')) return publico(s);
  vivo(s); s.pacotes.set(codigo, { situacao: 'enviando', texto: '' });
  naFila(s, async () => {
    if (s.estado !== 'aberta') { s.pacotes.set(codigo, { situacao: 'erro', texto: 'A devolução não abriu no Mercado Livre' }); return; }
    try {
      const r = await digitar(s, codigo); s.tela = r.tela; anotar('pacote', r.tela, { motorista, codigo, mudou: r.mudou, novo: r.novo });
      s.pacotes.set(codigo, r.ruim || !r.mudou ? { situacao: 'erro', texto: r.novo || 'O Mercado Livre não respondeu a esta leitura' } : { situacao: 'enviado', texto: r.novo });
    } catch (e) { s.pacotes.set(codigo, { situacao: 'erro', texto: e.status ? e.message : 'Não consegui enviar' }); if (e.tela) { s.tela = e.tela; anotar('pacote', e.tela, { motorista, codigo }); } }
  });
  return publico(s);
}
// Toca num botão que está na tela do ML agora (só pela equipe/dono, ou o "botão final" escolhido por ele).
function apertar(motorista, rotulo) {
  const s = sessoes.get(motorista); if (!s || s.estado !== 'aberta') throw erro('Não há devolução aberta no Mercado Livre para este entregador.');
  vivo(s);
  return naFila(s, async () => {
    const antes = await ver(s.aba); if (!antes || !antes.botoes.includes(rotulo) || NEUTROS.test(rotulo)) throw erro('Esse botão não está mais na tela do Mercado Livre.');
    await s.aba.ev(`[...document.querySelectorAll('button,[role=button],a.andes-button')].find(b=>b.offsetParent!==null&&!b.disabled&&(b.innerText||'').replace(/\\s+/g,' ').trim()===${JSON.stringify(rotulo)}).click()`);
    await esperar(s.aba, (t) => t.pronto && (t.caminho !== antes.caminho || t.texto !== antes.texto), 12_000); await dorme(700);
    s.tela = (await ver(s.aba)) || antes; anotar('botão', s.tela, { motorista, botao: rotulo });
    if (/^\/operations\/?(home|scanner)?$/.test(s.tela.caminho)) { s.estado = 'terminada'; s.mensagem = 'Devolução terminada no Mercado Livre.'; const a = s.aba; s.aba = null; s.alvo = null; a.fechar().then(lembrarAbas, () => {}); }
    return publico(s);
  });
}
// O entregador terminou no autoatendimento: aperta o botão final, se o dono já escolheu qual é.
async function terminar(db, motorista) {
  const s = sessoes.get(motorista); if (!s) return null;
  await s.fila.catch(() => {}); if (s.estado !== 'aberta') return publico(s);
  const { botaoFinal } = config(db); s.tela = (await ver(s.aba)) || s.tela;
  if (botaoFinal && s.tela.botoes.includes(botaoFinal)) return apertar(motorista, botaoFinal);
  return { ...publico(s), faltaTerminar: true };
}
function encerrar(motorista, motivo = 'fechada') {
  const s = sessoes.get(motorista); if (!s) return; clearTimeout(s.t); sessoes.delete(motorista);
  if (motivo === 'parada' && s.estado === 'aberta') { try { require('./avisar').avisar(dirDados(), `Devolução de ${motorista} ficou aberta no Mercado Livre`, 'Ninguém terminou em 10 minutos. Confira no aplicativo do Mercado Livre se os pacotes entraram.'); } catch { /* sem aviso */ } }
  if (s.aba) s.aba.fechar().then(lembrarAbas, () => {});
}
module.exports = { MODOS, config, configurar, ligadaPara, iniciar, pacote, apertar, terminar, encerrar, situacao, eQrDoMl, geradoHa, limparSobras, diario: () => lerJson(arqDiario(), []).slice(-30).reverse(), _: { sessoes, novidade } };
