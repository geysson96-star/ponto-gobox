'use strict';
// Recebe os códigos lidos nas abas dos portais e envia ao site da GoBox.
// A chave da extensão fica só neste navegador (armazenamento da extensão).

const NOMES = { shopee: 'Shopee SPX', ml: 'Mercado Livre', correios: 'Correios' };

async function config() {
  const { servidor = 'https://gobox-consulta.onrender.com', chave = '' } = await chrome.storage.local.get(['servidor', 'chave']);
  return { servidor: servidor.replace(/\/+$/, ''), chave };
}

async function guardarStatus(fonte, status) {
  const { status: todos = {} } = await chrome.storage.local.get('status');
  todos[fonte] = { ...status, em: new Date().toISOString() };
  await chrome.storage.local.set({ status: todos });
  const algumErro = Object.values(todos).some((s) => s.situacao === 'falhou' || s.situacao === 'erro_envio');
  chrome.action.setBadgeText({ text: algumErro ? '!' : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#C41A05' });
}

async function enviar(msg) {
  const { servidor, chave } = await config();
  if (!chave) {
    await guardarStatus(msg.fonte, { situacao: 'erro_envio', detalhe: 'Cole a chave da extensão (gerada no painel do site).' });
    return;
  }
  let corpo;
  if (msg.erro) corpo = { fonte: msg.fonte, erro: msg.erro };
  else if (Array.isArray(msg.pacotes)) corpo = { fonte: msg.fonte, pacotes: msg.pacotes, modo: msg.modo, financeiro: msg.financeiro || null, conferencia: msg.conferencia || null };
  else corpo = { fonte: msg.fonte, codigos: msg.codigos };
  try {
    const resp = await fetch(`${servidor}/api/extensao/sincronizar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chave}` },
      body: JSON.stringify(corpo)
    });
    const dados = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      await guardarStatus(msg.fonte, { situacao: 'erro_envio', detalhe: dados.erro || `O site respondeu ${resp.status}.` });
      return;
    }
    if (msg.erro) {
      await guardarStatus(msg.fonte, { situacao: 'falhou', detalhe: msg.erro });
    } else {
      await guardarStatus(msg.fonte, {
        situacao: dados.situacao,
        codigos: dados.codigos,
        detalhe: dados.situacao === 'aguardando_confirmacao'
          ? 'A lista veio bem menor que a anterior: confirme no painel (Importações).'
          : null
      });
    }
  } catch {
    await guardarStatus(msg.fonte, { situacao: 'erro_envio', detalhe: 'Não consegui falar com o site. Ele está aberto (iniciar.bat)?' });
  }
}

// Configuração automática: se a pasta da extensão tem config-local.json
// (criado pelo site no seu computador) e ainda não há chave salva, usa ela.
// O arquivo pode ser atualizado depois (ex.: quando o site for publicado na internet):
// se ele tiver "atualizadoEm" mais novo que o já aplicado, a nova configuração vale.
async function configurarSozinha() {
  const { chave, configAplicadaEm = '' } = await chrome.storage.local.get(['chave', 'configAplicadaEm']);
  try {
    const r = await fetch(chrome.runtime.getURL('config-local.json'));
    if (!r.ok) return;
    const c = await r.json();
    if (!c || !c.chave) return;
    const novo = c.atualizadoEm && String(c.atualizadoEm) > String(configAplicadaEm);
    if (!chave || novo) {
      await chrome.storage.local.set({
        servidor: c.servidor || 'http://localhost:3000',
        chave: c.chave,
        configAplicadaEm: c.atualizadoEm || configAplicadaEm
      });
    }
  } catch { /* sem arquivo: configurar pelo popup */ }
}
chrome.runtime.onInstalled.addListener(configurarSozinha);
chrome.runtime.onStartup.addListener(configurarSozinha);
configurarSozinha();

// Ao instalar ou recarregar a extensão, coloca a versão nova nas abas dos portais
// que já estavam abertas (sem precisar apertar F5 em cada uma).
chrome.runtime.onInstalled.addListener(async () => {
  for (const cs of chrome.runtime.getManifest().content_scripts || []) {
    let abas = [];
    try { abas = await chrome.tabs.query({ url: cs.matches }); } catch { continue; }
    for (const aba of abas) {
      try {
        await chrome.scripting.executeScript({ target: { tabId: aba.id }, files: cs.js, world: cs.world || 'ISOLATED' });
      } catch { /* aba sem acesso: segue */ }
    }
  }
});

// Sacas do Mercado Livre Envios (tela "Entrada de unidades").
async function enviarSacas(envios) {
  const { servidor, chave } = await config();
  if (!chave) {
    await guardarStatus('sacas', { situacao: 'erro_envio', detalhe: 'Cole a chave da extensão (gerada no painel do site).' });
    return;
  }
  try {
    const resp = await fetch(`${servidor}/api/extensao/sacas`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chave}` },
      body: JSON.stringify({ envios })
    });
    const dados = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      await guardarStatus('sacas', { situacao: 'erro_envio', detalhe: dados.erro || `O site respondeu ${resp.status}.` });
      return;
    }
    await guardarStatus('sacas', {
      situacao: 'sucesso',
      detalhe: `${dados.envios} envio(s) de hoje${dados.novosAvisos ? ` · ${dados.novosAvisos} aviso(s) novo(s)` : ''}`
    });
  } catch {
    await guardarStatus('sacas', { situacao: 'erro_envio', detalhe: 'Não consegui falar com o site.' });
  }
}

async function enviarDiagnostico(amostra) {
  const { servidor, chave } = await config();
  if (!chave) return;
  try {
    await fetch(`${servidor}/api/extensao/diagnostico`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chave}` }, body: JSON.stringify({ amostra })
    });
  } catch { /* sem site */ }
}

async function enviarAtencao(fonte, itens, erro, resumo) {
  const { servidor, chave } = await config();
  if (!chave) return;
  try {
    await fetch(`${servidor}/api/extensao/atencao`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chave}` }, body: JSON.stringify({ fonte, itens, erro, resumo })
    });
  } catch { /* tenta de novo na próxima leitura */ }
}

// Loja que deixou cada pacote. Devolve se chegou, para a página não repetir o que já foi.
async function enviarRemetentes(fonte, itens) {
  const { servidor, chave } = await config(); if (!chave) return false;
  try { return (await fetch(`${servidor}/api/extensao/remetentes`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chave}` }, body: JSON.stringify({ fonte, itens }) })).ok; } catch { return false; }
}

async function enviarRotas(dia, rotas) {
  const { servidor, chave } = await config();
  await guardarStatus('rotas', { situacao: 'enviando', detalhe: `${rotas.length} rota(s) para ${servidor}` });
  if (!chave) return;
  try {
    const resp = await fetch(`${servidor}/api/extensao/rotas`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chave}` }, body: JSON.stringify({ dia, rotas })
    });
    const d = await resp.json().catch(() => ({}));
    await guardarStatus('rotas', resp.ok ? { situacao: 'sucesso', detalhe: `${d.rotas} rota(s), ${d.unidades} pacote(s)` } : { situacao: 'erro_envio', detalhe: d.erro || `O site respondeu ${resp.status}.` });
  } catch { await guardarStatus('rotas', { situacao: 'erro_envio', detalhe: 'Não consegui falar com o site.' }); }
}

chrome.runtime.onMessage.addListener((msg, _de, responder) => {
  if (msg && msg.tipo === 'gobox-remetentes' && Array.isArray(msg.itens)) { enviarRemetentes(msg.fonte, msg.itens.slice(0, 3000)).then((ok) => responder({ ok })); return true; }
  if (msg && msg.tipo === 'gobox-atencao' && Array.isArray(msg.itens)) enviarAtencao(msg.fonte, msg.itens.slice(0, 3000), msg.erro, msg.resumo);
  if (msg && msg.tipo === 'gobox-rotas' && Array.isArray(msg.rotas)) enviarRotas(msg.dia, msg.rotas.slice(0, 40));
  if (msg && msg.tipo === 'gobox-diagnostico' && msg.amostra) enviarDiagnostico(msg.amostra);
  if (msg && msg.tipo === 'gobox-sincronizar' && NOMES[msg.fonte]) enviar(msg);
  if (msg && msg.tipo === 'gobox-sacas' && Array.isArray(msg.envios)) enviarSacas(msg.envios.slice(0, 60));
});
