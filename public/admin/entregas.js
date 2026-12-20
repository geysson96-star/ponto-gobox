'use strict';
// Aba "Entregas da rota": links dos entregadores, conferência do dia e pagamento semanal.
(function () {
  const $ = (s) => document.querySelector(s);
  function el(tag, attrs, ...filhos) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const f of filhos.flat()) if (f !== null && f !== undefined && f !== false) n.append(f instanceof Node ? f : document.createTextNode(String(f)));
    return n;
  }
  async function api(path, opts = {}) {
    const o = { credentials: 'same-origin', cache: 'no-store', ...opts, headers: {} };
    if (o.body) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(o.body); }
    const r = await fetch('/admin/api' + path, o);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erro || 'Não consegui falar com o servidor.');
    return d;
  }
  const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const br = (d) => (d ? d.split('-').reverse().slice(0, 2).join('/') : '');
  const DS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const somarDias = (s, n) => { const [a, m, d] = s.split('-').map(Number); const x = new Date(Date.UTC(a, m - 1, d + n)); return x.toISOString().slice(0, 10); };
  const aviso = (msg) => { const a = $('#etg-aviso'); a.textContent = msg || ''; a.hidden = !msg; };

  let semana = null;
  let dados = null;
  let timer = null;

  async function carregar() {
    try {
      dados = await api(`/entregas${semana ? `?semana=${semana}` : ''}`);
      semana = dados.semana.inicio;
      aviso('');
      desenhar();
    } catch (e) { aviso(e.message); }
  }
  // Link pessoal do entregador sempre no endereço fixo (não no endereço em que o painel foi aberto).
  let origemFixa = location.origin;
  fetch('/api/endereco').then((r) => r.json()).then((j) => { if (j && j.fixo) { origemFixa = j.fixo; if (dados) desenhar(); } }).catch(() => {});
  function linkDe(p) { return p.token ? `${origemFixa}/rota/${p.token}` : ''; }

  function desenhar() {
    const d = dados;
    if (document.activeElement !== $('#etg-valor')) $('#etg-valor').value = d.config.valorPacote.toFixed(2);
    if (document.activeElement !== $('#etg-valor-dom')) $('#etg-valor-dom').value = d.config.valorDomingo.toFixed(2);
    $('#etg-periodo').textContent = `${br(d.semana.inicio)} a ${br(d.semana.fim)}`;
    $('#etg-prox').disabled = d.semana.fim >= d.hoje;
    const cab = el('thead', {}, el('tr', {}, el('th', {}, 'Entregador'),
      d.semana.dias.map((x) => el('th', {}, `${DS[new Date(`${x}T12:00:00`).getDay()]} ${br(x)}`)),
      el('th', {}, 'Entregues'), el('th', {}, 'Voltaram'), el('th', {}, 'A pagar'), el('th', {}, '')));
    const corpo = el('tbody', {}, d.linhas.length ? d.linhas.map((l) => el('tr', {},
      el('td', {}, el('strong', {}, l.nome), l.emRota ? el('small', {}, `${l.emRota} ainda em rota (sem baixa)`) : null),
      l.porDia.map((x) => el('td', {}, x.levou ? `${x.entregues}/${x.levou}` : '—')),
      el('td', {}, String(l.entregues)), el('td', {}, String(l.voltaram)),
      el('td', { class: 'etg-pagar' }, brl(l.aPagar)),
      el('td', {}, l.entregues ? (l.pagoEm
        ? el('button', { type: 'button', class: 'botao-texto', title: 'Desfazer', onclick: () => pagar(l.id, false) }, `Pago ${br(l.pagoEm)}`)
        : el('button', { type: 'button', class: 'botao-secundario', onclick: () => pagar(l.id, true) }, 'Marcar pago')) : '')))
      : el('tr', {}, el('td', { colspan: 12 }, 'Nenhuma entrega registrada nesta semana.')));
    $('#etg-semana').replaceChildren(cab, corpo);
    $('#etg-total').replaceChildren(
      el('span', {}, 'Entregues na semana: ', el('b', {}, String(d.total.entregues))),
      el('span', {}, 'Total a pagar: ', el('b', {}, brl(d.total.aPagar))));
    if (!$('#etg-dia').value) $('#etg-dia').value = d.conferencia.dia;
    if ($('#etg-dia').value === d.conferencia.dia) desenharConferencia(d.conferencia);
    else carregarConferencia();
    desenharPessoas(d.pessoas);
  }

  function desenharConferencia(c) {
    const grupo = (titulo, lista, fn, vazio) => el('div', { class: 'etg-grupo' }, el('h3', {}, `${titulo} (${lista.length})`),
      lista.length ? el('ul', {}, lista.slice(0, 200).map(fn)) : el('p', { class: 'nota' }, vazio));
    const a = c.automatico || {};
    const bate = a.sairamParaRota === c.pegos;
    $('#etg-conf').replaceChildren(
      el('h3', { class: 'etg-sub' }, 'Pelo Mercado Livre (automático)'),
      el('div', { class: 'etg-numeros' },
        el('div', {}, el('b', {}, String(a.entraram ?? 0)), el('span', {}, 'Delivery bipados na entrada')),
        el('div', {}, el('b', {}, String(a.sairamParaRota ?? 0)), el('span', {}, 'saíram da agência (em rota)')),
        el('div', {}, el('b', {}, String(a.voltaram ?? 0)), el('span', {}, 'voltaram para a agência')),
        el('div', {}, el('b', {}, String(a.aindaNaAgencia ?? 0)), el('span', {}, 'ainda na agência'))),
      el('p', { class: bate ? 'nota' : 'aviso-geral' }, bate
        ? 'Os entregadores registraram a mesma quantidade que saiu da agência.'
        : `Os entregadores registraram ${c.pegos} pacote(s); pelo Mercado Livre saíram ${a.sairamParaRota ?? 0}. Confira abaixo.`),
      el('h3', { class: 'etg-sub' }, 'Pelos links dos entregadores'),
      el('div', { class: 'etg-numeros' },
        el('div', {}, el('b', {}, String(c.entraram)), el('span', {}, 'Delivery deram entrada')),
        el('div', {}, el('b', {}, String(c.pegos)), el('span', {}, 'levados pelos entregadores')),
        el('div', {}, el('b', {}, String(c.entregues)), el('span', {}, 'entregues')),
        el('div', {}, el('b', {}, String(c.voltaram.length)), el('span', {}, 'voltaram')),
        el('div', {}, el('b', {}, String(c.emRota)), el('span', {}, 'ainda em rota'))),
      grupo('Deram entrada e nenhum entregador levou', c.semEntregador,
        (x) => el('li', {}, el('code', {}, x.codigo), x.naAgencia ? ' · ainda na agência' : ' · já saiu da agência'), 'Tudo que entrou foi levado.'),
      grupo('Levados, mas não aparecem no sistema', c.naoEncontrados,
        (x) => el('li', {}, el('code', {}, x.codigo), ` · ${x.entregador}`), 'Todos os códigos bipados existem no sistema.'),
      grupo('Voltaram (não entregues)', c.voltaram,
        (x) => el('li', {}, el('code', {}, x.codigo), ` · ${x.entregador}${x.naAgencia === true ? ' · de volta na agência' : x.naAgencia === false ? ' · não consta na agência' : ''}`), 'Nenhum pacote voltou.'));
  }
  async function carregarConferencia() {
    try { desenharConferencia(await api(`/entregas/conferencia?dia=${$('#etg-dia').value}`)); } catch (e) { aviso(e.message); }
  }

  function desenharPessoas(lista) {
    $('#etg-pessoas').replaceChildren(...(lista.length ? lista.map((p) => el('div', { class: 'etg-pessoa' },
      el('strong', {}, p.nome, p.ativo ? '' : ' (pausado)'),
      el('code', {}, linkDe(p)),
      el('button', { type: 'button', class: 'botao-secundario', onclick: () => copiar(linkDe(p), p.nome) }, 'Copiar link'),
      el('a', { class: 'botao-secundario', href: `https://wa.me/?text=${encodeURIComponent(`Oi, ${p.nome}! Este é o seu link da rota GoBox. Bipe os pacotes que você levar e marque entregue ou voltou: ${linkDe(p)}`)}`, target: '_blank', rel: 'noopener' }, 'WhatsApp'),
      el('button', { type: 'button', class: 'botao-texto', onclick: () => acao(() => api(`/entregas/pessoas/${p.id}`, { method: 'PUT', body: { ativo: !p.ativo } })) }, p.ativo ? 'Pausar' : 'Reativar'),
      el('button', { type: 'button', class: 'botao-texto', onclick: () => { if (confirm(`Gerar um link novo para ${p.nome}? O antigo para de funcionar.`)) acao(() => api(`/entregas/pessoas/${p.id}/link`, { method: 'POST' })); } }, 'Novo link'),
      el('button', { type: 'button', class: 'botao-texto', onclick: () => { if (confirm(`Excluir ${p.nome}? O que ele já registrou continua nas semanas.`)) acao(() => api(`/entregas/pessoas/${p.id}`, { method: 'DELETE' })); } }, 'Excluir')))
      : [el('p', { class: 'nota' }, 'Nenhum entregador ainda. Adicione acima e mande o link para ele.')]));
  }
  async function copiar(txt, nome) {
    try { await navigator.clipboard.writeText(txt); aviso(`Link de ${nome} copiado.`); } catch { prompt('Copie o link:', txt); }
  }
  async function acao(fn) { try { await fn(); await carregar(); } catch (e) { aviso(e.message); } }
  function pagar(id, pago) { acao(() => api('/entregas/pago', { method: 'PUT', body: { semana, id, pago } })); }

  $('#etg-ant').addEventListener('click', () => { semana = somarDias(semana, -7); $('#etg-dia').value = ''; carregar(); });
  $('#etg-prox').addEventListener('click', () => { semana = somarDias(semana, 7); $('#etg-dia').value = ''; carregar(); });
  $('#etg-dia').addEventListener('change', carregarConferencia);
  $('#etg-valor').addEventListener('change', () => acao(() => api('/entregas/config', { method: 'PUT', body: { valorPacote: $('#etg-valor').value } })));
  $('#etg-valor-dom').addEventListener('change', () => acao(() => api('/entregas/config', { method: 'PUT', body: { valorDomingo: $('#etg-valor-dom').value } })));
  $('#etg-nova').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const nome = $('#etg-nome').value.trim();
    if (!nome) return;
    acao(async () => { const p = await api('/entregas/pessoas', { method: 'POST', body: { nome } }); $('#etg-nome').value = ''; await copiar(linkDe(p), p.nome); });
  });

  window.goboxEntregas = {
    abrir() { carregar(); clearInterval(timer); timer = setInterval(() => { if (!document.hidden) carregar(); }, 60_000); },
    fechar() { clearInterval(timer); }
  };
}());
