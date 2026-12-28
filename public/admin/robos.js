'use strict';
// Outros números: cada um com um robô que o dono treina e testa aqui (src/robos.js). "gobox" é o do número da empresa.
(function () {
  const $ = (s) => document.querySelector(s);
  const el = (t, a, ...f) => { const n = document.createElement(t); for (const [k, v] of Object.entries(a || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v); } n.append(...f.flat().filter((x) => x != null && x !== false)); return n; };
  async function api(caminho, metodo = 'GET', corpo) {
    const r = await fetch(`/admin/api/robos${caminho}`, { method: metodo, credentials: 'same-origin', cache: 'no-store', headers: corpo ? { 'Content-Type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
    if (r.status === 401) { location.href = '/admin/'; throw new Error('Entre no painel de novo.'); }
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não deu certo agora.'); return d;
  }
  const dizer = (t, erro) => window.goboxZap.dizer(t, erro);

  // ---------- lista ----------
  let conectando = null; let antes = '';
  async function fazer(f, feito) { dizer('Fazendo…'); try { await f(); dizer(feito); } catch (e) { dizer(e.message, true); } antes = ''; window.goboxZap.ver(); }
  const situacao = (r) => (!r.treinado ? ['', 'Falta treinar'] : r.conectado ? (r.ativo ? ['ok', 'Respondendo'] : ['', 'Pausado']) : r.temSessao ? ['erro', 'Sem conexão'] : ['', 'Falta conectar']);
  function cartao(r) {
    const [cls, txt] = situacao(r); const abrindo = conectando === r.id && !r.conectado;
    const caixa = el('article', { class: 'rb', id: r.id },
      el('div', { class: 'zap-topo' }, el('h3', {}, r.nome), el('span', { class: `zap-estado ${cls}` }, txt)), r.numero ? el('p', { class: 'zap-num' }, r.numero) : null);
    if (r.conectado || r.temSessao) caixa.append(
      el('label', { class: 'zap-salvos' }, el('input', { type: 'checkbox', checked: r.ativo, disabled: !r.treinado, onchange: (e) => { const v = e.target.checked; fazer(() => api(`/${r.id}`, 'PUT', { ativo: v }), v ? `${r.nome} começou a responder.` : `${r.nome} parou de responder.`); } }), el('span', {}, 'Responder as mensagens')),
      el('label', { class: 'zap-salvos' }, el('input', { type: 'checkbox', checked: r.todos, onchange: (e) => { const v = e.target.checked; fazer(() => api(`/${r.id}`, 'PUT', { todos: v }), v ? 'Agora responde quem está salvo também.' : 'Só responde quem não está salvo na agenda.'); } }), el('span', {}, 'Responder também quem está salvo na agenda')));
    caixa.append(el('div', { class: 'zap-linha rb-acoes' },
      el('button', { type: 'button', class: `zap-bt${r.treinado ? '' : ' cheio'}`, onclick: () => abrirTreino(r.id) }, 'Treinar e testar'),
      r.conectado || r.temSessao ? null : el('button', { type: 'button', class: `zap-bt${r.treinado && !abrindo ? ' cheio' : ''}`, 'aria-expanded': String(abrindo), onclick: () => { conectando = abrindo ? null : r.id; antes = ''; mostrar(ultima); window.goboxZap.ver(); } }, abrindo ? 'Fechar' : 'Conectar')));
    if (abrindo) {
      const qr = el('div', { class: 'qr', role: 'img', 'aria-label': `QR Code para conectar ${r.nome}` }); if (r.svg) qr.append(document.importNode(new DOMParser().parseFromString(r.svg, 'image/svg+xml').documentElement, true));
      caixa.append(el('ol', { class: 'rb-passos' }, el('li', {}, 'No celular desse número, abra o WhatsApp › ', el('b', {}, 'Aparelhos conectados'), ' › ', el('b', {}, 'Conectar aparelho'), '.'), el('li', {}, 'Aponte a câmera para o código.')), qr,
        el('p', { class: 'nota rb-espera' }, r.erro === 'outro-numero' && !r.svg ? `O código foi lido pelo WhatsApp de final ${r.outro}, que já está em outro robô daqui. Desfiz. Use outro número.` : r.svg ? 'Esperando a leitura. O código muda sozinho.' : 'Gerando o código. Leva uns 20 segundos…'));
    }
    caixa.append(el('details', { class: 'zap-sair' }, el('summary', {}, 'Trocar, desconectar ou apagar'), el('div', { class: 'zap-linha' },
      r.conectado || r.temSessao ? el('button', { type: 'button', class: 'zap-bt', onclick: () => sair(r, false) }, 'Desconectar') : null,
      r.conectado || r.temSessao ? el('button', { type: 'button', class: 'zap-bt', onclick: () => sair(r, true) }, 'Trocar por outro número') : null,
      el('button', { type: 'button', class: 'zap-bt perigo', onclick: () => { if (confirm(`Apagar o robô “${r.nome}” e tudo o que ele aprendeu? O WhatsApp continua normal no celular.`)) fazer(() => api(`/${r.id}`, 'DELETE'), `${r.nome} foi apagado.`); } }, 'Apagar robô'))));
    return caixa;
  }
  function sair(r, trocar) {
    if (!confirm(trocar ? `Tirar o número de “${r.nome}” e conectar outro? O treino continua.` : `Desconectar “${r.nome}”? O treino continua, e o WhatsApp segue normal no celular.`)) return;
    fazer(async () => { await api(`/${r.id}/sair`, 'POST', { trocar }); conectando = trocar ? r.id : null; }, trocar ? 'Desconectado. O código para o número novo aparece em alguns segundos.' : 'Desconectado.');
  }
  let ultima = [];
  function mostrar(l) {
    ultima = l; const j = JSON.stringify([l, conectando]); if (j === antes) return; antes = j;
    const aberto = [...document.querySelectorAll('.rb')].filter((x) => x.querySelector('details[open]')).map((x) => x.id); // não fecha o que a pessoa abriu
    $('#rb-lista').replaceChildren(...l.map(cartao)); for (const id of aberto) { const d = document.querySelector(`#${id} details`); if (d) d.open = true; }
    if (conectando && l.some((r) => r.id === conectando && r.conectado)) { const r = l.find((x) => x.id === conectando); conectando = null; dizer(r.ativo ? `${r.nome} conectado.` : `${r.nome} conectado. Quando quiser, ligue “Responder as mensagens”.`); }
  }
  $('#rb-mais').addEventListener('click', () => { $('#rb-novo').hidden = false; $('#rb-mais').hidden = true; $('#rb-nome').focus(); });
  $('#rb-novo').addEventListener('submit', async (e) => {
    e.preventDefault(); const b = e.target.querySelector('button'); b.disabled = true;
    try { const { id } = await api('', 'POST', { nome: $('#rb-nome').value }); $('#rb-nome').value = ''; $('#rb-novo').hidden = true; $('#rb-mais').hidden = false; dizer(''); await abrirTreino(id); window.goboxZap.ver(); } catch (er) { dizer(er.message, true); }
    b.disabled = false;
  });

  // ---------- treino ----------
  const form = $('#tr-form'); let atual = null; let perguntas = []; let conversa = []; let salvo = '';
  const TEMAS = ['Produtos e preços', 'Horário', 'Endereço', 'Formas de pagamento', 'Entrega', 'Trocas'];
  const msg = (t, erro) => { $('#tr-msg').textContent = t || ''; $('#tr-msg').classList.toggle('erro', !!erro); };
  const lerForm = () => ({ quem: form.quem.value, sabe: form.sabe.value, jeito: form.jeito.value, nunca: form.nunca.value, gobox: form.gobox.checked, perguntas });
  const foto = () => JSON.stringify([form.nome.value, lerForm()]); const mudou = () => foto() !== salvo;
  $('#tr-temas').append(...TEMAS.map((t) => el('button', { type: 'button', onclick: () => { const c = form.sabe; const v = c.value.replace(/\s+$/, ''); c.value = `${v ? `${v}\n\n` : ''}${t}: `; c.focus(); c.setSelectionRange(c.value.length, c.value.length); c.scrollTop = c.scrollHeight; } }, `+ ${t}`)));
  function desenharPerguntas() {
    $('#tr-vazio').hidden = perguntas.length > 0;
    $('#tr-lista').replaceChildren(...perguntas.map((x, i) => el('li', {}, el('div', {}, el('b', {}, x.p), el('span', {}, x.r)),
      el('span', { class: 'tr-mexer' }, el('button', { type: 'button', 'aria-label': `Mudar a resposta de ${x.p}`, onclick: () => { $('#tr-p').value = x.p; $('#tr-r').value = x.r; perguntas.splice(i, 1); desenharPerguntas(); $('#tr-r').focus(); } }, 'Mudar'), el('button', { type: 'button', 'aria-label': `Apagar a resposta de ${x.p}`, onclick: () => { perguntas.splice(i, 1); desenharPerguntas(); } }, 'Apagar')))));
  }
  const igual = (a) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  function guardarPergunta(p, r) { const n = { p: p.trim(), r: r.trim() }; if (!n.p || !n.r) return false; perguntas = [...perguntas.filter((x) => igual(x.p) !== igual(n.p)), n]; desenharPerguntas(); return true; }
  $('#tr-mais').addEventListener('click', () => { if (guardarPergunta($('#tr-p').value, $('#tr-r').value)) { $('#tr-p').value = ''; $('#tr-r').value = ''; $('#tr-p').focus(); } else msg('Escreva a pergunta e a resposta.', true); });
  async function salvar(feito = 'Salvo.') {
    guardarPergunta($('#tr-p').value, $('#tr-r').value) && ($('#tr-p').value = '', $('#tr-r').value = ''); // o que ficou digitado também entra
    msg('Salvando…'); try { await api(`/${atual}`, 'PUT', { ...(atual === 'gobox' ? {} : { nome: form.nome.value }), treino: lerForm() }); salvo = foto(); msg(feito); return true; } catch (e) { msg(e.message, true); return false; }
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); salvar(); });
  async function abrirTreino(id) {
    let d; try { d = await api(`/${id}`); } catch (e) { dizer(e.message, true); return; }
    atual = id; const g = id === 'gobox'; form.reset(); for (const k of ['quem', 'sabe', 'jeito', 'nunca']) form[k].value = d.treino[k] || ''; form.nome.value = d.nome; form.gobox.checked = !!d.treino.gobox; perguntas = d.treino.perguntas.slice(); desenharPerguntas(); conversa = []; desenharConversa(); msg('');
    $('#treino').classList.toggle('da-gobox', g); $('#tr-titulo').textContent = g ? 'Treinar o robô da empresa' : `Treinar ${d.nome}`;
    $('#tr-nota').textContent = g ? 'Ele já sabe o horário, o endereço, os dias fechados e a situação dos pacotes. Aqui entra o que mais ele precisa saber.' : 'Escreva o que ele precisa saber e teste do lado. O que ele não souber, ele não inventa: diz que vai chamar alguém e o aviso chega no seu celular.';
    salvo = foto(); document.querySelector('main.colunas').hidden = true; $('#treino').hidden = false; window.scrollTo(0, 0); try { window.parent.scrollTo(0, 0); } catch { /* fora do painel */ } $('#tr-titulo').focus({ preventScroll: true });
  }
  // Sair nunca perde o que foi escrito: voltar salva, e trocar de tela também.
  $('#tr-voltar').addEventListener('click', async () => { if (mudou() && !(await salvar())) return; $('#treino').hidden = true; document.querySelector('main.colunas').hidden = false; atual = null; window.goboxZap.ver(); });
  window.addEventListener('pagehide', () => { if (atual && mudou()) fetch(`/admin/api/robos/${atual}`, { method: 'PUT', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(atual === 'gobox' || !form.nome.value.trim() ? {} : { nome: form.nome.value }), treino: lerForm() }) }); });
  $('#em-treinar').addEventListener('click', () => abrirTreino('gobox'));
  $('#tr-ir-teste').addEventListener('click', () => { $('#tr-teste').scrollIntoView({ behavior: 'smooth' }); $('#tr-texto').focus({ preventScroll: true }); });

  // ---------- teste ----------
  function corrigir(i, bolha) {
    if (bolha.querySelector('form')) return; const p = conversa.slice(0, i).reverse().find((x) => x.de === 'cliente').texto;
    const campo = el('textarea', { rows: 3, maxlength: 1000, 'aria-label': 'O certo é responder assim' }); campo.value = conversa[i].texto;
    bolha.append(el('form', { class: 'tr-corrigir', onsubmit: async (e) => { e.preventDefault(); if (!guardarPergunta(p, campo.value)) return; if (await salvar('Aprendido e salvo.')) { conversa[i].texto = campo.value.trim(); conversa[i].aprendeu = true; desenharConversa(); } } }, el('b', {}, 'O certo é responder assim:'), campo, el('button', { class: 'zap-bt cheio' }, 'Ensinar'))); campo.focus({ preventScroll: true }); if (i === conversa.length - 1) $('#tr-conversa').scrollTop = 1e6;
  }
  function desenharConversa(esperando) {
    const c = $('#tr-conversa'); $('#tr-limpar').hidden = !conversa.length;
    c.replaceChildren(...conversa.map((x, i) => { const b = el('div', { class: `tr-bolha ${x.de}${x.erro ? ' erro' : ''}` }, el('p', {}, x.texto)); if (x.de !== 'robo' || x.erro) return b;
      if (x.humano) b.append(el('small', {}, 'Aqui ele chamaria você no celular.')); b.append(x.aprendeu ? el('small', { class: 'ok' }, 'Aprendido') : el('button', { type: 'button', class: 'tr-errou', onclick: () => corrigir(i, b) }, 'Corrigir')); return b; }), ...(esperando ? [el('div', { class: 'tr-bolha robo' }, el('p', {}, 'Escrevendo…'))] : [])); c.scrollTop = c.scrollHeight;
  }
  $('#tr-limpar').addEventListener('click', () => { conversa = []; desenharConversa(); $('#tr-texto').focus(); });
  $('#tr-enviar').addEventListener('submit', async (e) => {
    e.preventDefault(); const t = $('#tr-texto').value.trim(); const b = e.target.querySelector('button'); if (!t || b.disabled) return; b.disabled = true;
    const historico = conversa.filter((x) => !x.erro).slice(-8).map(({ de, texto }) => ({ de, texto })); conversa.push({ de: 'cliente', texto: t }); $('#tr-texto').value = ''; desenharConversa(true); const id = atual;
    let r; try { const d = await api(`/${id}/testar`, 'POST', { mensagem: t, historico, nome: form.nome.value, treino: lerForm() }); r = { de: 'robo', texto: d.resposta, humano: d.humano }; } catch (er) { r = { de: 'robo', texto: er.message, erro: true }; }
    b.disabled = false; if (atual !== id) return; conversa.push(r); desenharConversa(); $('#tr-texto').focus();
  });
  window.goboxRobos = { mostrar, aberto: () => conectando };
}());
