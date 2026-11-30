'use strict';
// Painel da equipe: só funções da agência (sem valores, folha ou notas).
(function () {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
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
    const o = { credentials: 'same-origin', ...opts, headers: {} };
    if (o.body) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(o.body); }
    const r = await fetch('/equipe/api' + path, o);
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && path !== '/login') { mostrarLogin(); throw new Error('Sessão expirada. Entre novamente.'); }
    if (!r.ok) throw new Error(d.erro || 'Não consegui carregar agora. Tente de novo.');
    return d;
  }
  const num = (n) => Number(n || 0).toLocaleString('pt-BR');
  const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
  const hora = (iso) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
  const TIPO = { retirada: 'Retirada', drop_off: 'Envio', delivery: 'Delivery', nex: 'NEx', envio: 'Envio' };
  const SITUACAO = { na_agencia: 'Na agência', retirado: 'Retirado pelo cliente', enviado: 'Enviado', saiu: 'Saiu da agência', outro: 'Outro' };

  // ---------- login ----------
  function mostrarLogin() { $('#tela-equipe').hidden = true; $('#tela-login').hidden = false; $('#usuario').focus(); }
  function mostrarPainel() { $('#tela-login').hidden = true; $('#tela-equipe').hidden = false; trocarTela(location.hash.slice(1) || 'buscar'); }
  $('#form-login').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    $('#erro-login').textContent = '';
    try {
      const r = await api('/login', { method: 'POST', body: { usuario: $('#usuario').value, senha: $('#senha').value } });
      $('#quem').textContent = r.nome || '';
      $('#senha').value = '';
      mostrarPainel();
    } catch (e) { $('#erro-login').textContent = e.message; }
  });
  $('#sair').addEventListener('click', async () => { await api('/logout', { method: 'POST' }).catch(() => {}); mostrarLogin(); });

  // ---------- telas ----------
  let timer = null;
  function trocarTela(t) {
    if (!$(`#tela-${t}`)) t = 'buscar';
    for (const b of $$('[data-tela]')) { if (b.dataset.tela === t) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
    for (const s of $$('.eq-tela')) s.hidden = s.id !== `tela-${t}`;
    if (location.hash.slice(1) !== t) history.replaceState(null, '', `#${t}`);
    clearInterval(timer);
    if (t === 'buscar') $('#codigo').focus();
    if (t === 'bipar') $('#etiqueta').focus();
    if (t === 'agencia') carregarAgencia();
    if (t === 'sacas') { carregarSacas(); timer = setInterval(() => { if (!document.hidden) carregarSacas(); }, 60_000); }
  }
  for (const b of $$('[data-tela]')) b.addEventListener('click', () => trocarTela(b.dataset.tela));

  // ---------- procurar ----------
  function cartaoPacote(p) {
    return el('article', { class: `eq-pacote ${p.naAgencia ? 'ok' : 'fora'}` },
      el('div', { class: 'eq-pacote-topo' },
        el('strong', { class: 'eq-codigo' }, p.codigo),
        el('span', { class: `eq-selo ${p.naAgencia ? 'ok' : 'fora'}` }, p.naAgencia ? 'Na agência' : (SITUACAO[p.situacao] || 'Saiu'))),
      el('dl', {},
        el('div', {}, el('dt', {}, 'Empresa'), el('dd', {}, p.fonteNome)),
        p.tipo ? el('div', {}, el('dt', {}, 'Tipo'), el('dd', {}, TIPO[p.tipo] || p.tipo)) : null,
        el('div', {}, el('dt', {}, 'Chegou'), el('dd', {}, quando(p.chegouEm))),
        p.saiuEm ? el('div', {}, el('dt', {}, 'Saiu'), el('dd', {}, quando(p.saiuEm))) : null,
        p.status ? el('div', { class: 'eq-largo' }, el('dt', {}, 'Status no portal'), el('dd', {}, p.status)) : null));
  }
  $('#form-buscar').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const area = $('#resultado-busca');
    const codigo = $('#codigo').value.trim();
    if (!codigo) { area.replaceChildren(el('p', { class: 'nota erro' }, 'Digite ou bipe um código.')); return; }
    area.replaceChildren(el('p', { class: 'nota' }, 'Procurando…'));
    try {
      const { itens } = await api(`/buscar?codigo=${encodeURIComponent(codigo)}`);
      area.replaceChildren(...(itens.length ? itens.map(cartaoPacote)
        : [el('p', { class: 'eq-vazio' }, el('strong', {}, 'Não encontrado.'), ' Esse código não está no sistema. Confira o número ou veja se a empresa já sincronizou.')]));
      $('#codigo').select();
    } catch (e) { area.replaceChildren(el('p', { class: 'nota erro' }, e.message)); }
  });

  // ---------- na agência ----------
  let fonte = '';
  let pagina = 1;
  async function carregarAgencia() {
    try {
      const d = await api(`/pacotes?pagina=${pagina}${fonte ? `&fonte=${fonte}` : ''}`);
      const pf = d.porFonte || {};
      const totalTodos = Object.values(pf).reduce((s, n) => s + n, 0);
      const filtro = (id, nome, n) => el('button', { type: 'button', class: 'eq-filtro', 'aria-pressed': String(fonte === id), onclick: () => { fonte = id; pagina = 1; carregarAgencia(); } }, nome, el('b', {}, num(n)));
      $('#filtros-agencia').replaceChildren(filtro('', 'Todas', totalTodos), filtro('shopee', 'Shopee SPX', pf.shopee), filtro('ml', 'Mercado Livre', pf.ml), filtro('correios', 'Correios', pf.correios));
      $('#linhas-agencia').replaceChildren(...(d.itens.length ? d.itens.map((p) => el('tr', {},
        el('td', { class: 'eq-codigo' }, p.codigo), el('td', {}, p.fonteNome), el('td', {}, TIPO[p.tipo] || p.tipo || '—'),
        el('td', {}, p.status || 'Na agência'), el('td', {}, quando(p.chegouEm))))
        : [el('tr', {}, el('td', { colspan: '5', class: 'nota' }, 'Nenhum pacote na agência agora.'))]));
      const pags = $('#paginas-agencia');
      pags.replaceChildren(
        el('button', { type: 'button', class: 'botao-secundario', disabled: d.pagina <= 1, onclick: () => { pagina -= 1; carregarAgencia(); } }, 'Anterior'),
        el('span', { class: 'nota' }, `Página ${d.pagina} de ${d.paginas} · ${num(d.total)} pacotes`),
        el('button', { type: 'button', class: 'botao-secundario', disabled: d.pagina >= d.paginas, onclick: () => { pagina += 1; carregarAgencia(); } }, 'Próxima'));
    } catch (e) { $('#linhas-agencia').replaceChildren(el('tr', {}, el('td', { colspan: '5', class: 'nota erro' }, e.message))); }
  }

  // ---------- sacas ----------
  async function carregarSacas() {
    try {
      const d = await api('/sacas');
      $('#sacas-nota').textContent = d.ultimaLeitura ? `Atualizado às ${hora(d.ultimaLeitura)}. Atualiza sozinho a cada minuto.` : 'Ainda sem leitura do Mercado Livre hoje.';
      $('#lista-sacas').replaceChildren(...(d.envios.length ? d.envios.map((e) => {
        const chegou = e.status === 'recebido';
        return el('article', { class: `eq-saca ${chegou ? 'ok' : ''}` },
          el('div', { class: 'eq-pacote-topo' }, el('strong', {}, `Envio ${e.numero}`), el('span', { class: `eq-selo ${chegou ? 'ok' : 'caminho'}` }, chegou ? `Chegou ${hora(e.chegouEm)}` : 'A caminho')),
          el('dl', {},
            el('div', {}, el('dt', {}, 'Sacas'), el('dd', {}, e.sacas ?? '—')),
            el('div', {}, el('dt', {}, 'Delivery'), el('dd', {}, e.delivery ?? '—')),
            el('div', {}, el('dt', {}, 'Next'), el('dd', {}, e.next ?? '—')),
            el('div', {}, el('dt', {}, 'Pacotes'), el('dd', {}, e.pacotes ?? '—'))));
      }) : [el('p', { class: 'eq-vazio' }, 'Nenhum envio do Mercado Livre hoje até agora.')]));
    } catch (e) { $('#lista-sacas').replaceChildren(el('p', { class: 'nota erro' }, e.message)); }
  }

  // ---------- bipar ----------
  const TEXTO_BIPE = { baixa: 'Baixa feita', ja_bipado: 'Já tinha sido bipado', desconhecido: 'Etiqueta não encontrada' };
  $('#form-bipar').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const campo = $('#etiqueta');
    const codigo = campo.value.trim();
    if (!codigo) return;
    campo.value = '';
    const li = el('li', { class: 'eq-bipe' }, el('strong', {}, codigo), el('span', { class: 'nota' }, 'Enviando…'));
    $('#lista-bipados').prepend(li);
    try {
      const r = await api('/etiquetas/bipar', { method: 'POST', body: { codigo } });
      li.className = `eq-bipe ${r.situacao}`;
      const detalhe = r.situacao === 'baixa'
        ? `${r.cliente || 'Cliente'}${r.loja ? ` · ${r.loja}` : ''} · faltam ${num(r.faltam)}`
        : r.situacao === 'ja_bipado' ? `${r.cliente || ''} · em ${quando(r.entregueEm)}` : 'Confira se é etiqueta de cliente cadastrado.';
      li.replaceChildren(el('strong', {}, r.codigo || codigo), el('span', { class: 'eq-bipe-sit' }, TEXTO_BIPE[r.situacao] || r.situacao), el('span', { class: 'nota' }, detalhe),
        r.situacao === 'baixa' ? el('button', { type: 'button', class: 'botao-texto', onclick: async () => {
          try { await api('/etiquetas/desfazer', { method: 'POST', body: { codigo: r.codigo } }); li.className = 'eq-bipe desfeito'; li.querySelector('.eq-bipe-sit').textContent = 'Baixa desfeita'; li.querySelector('button').remove(); }
          catch (e) { window.alert(e.message); }
        } }, 'Desfazer') : null);
    } catch (e) { li.className = 'eq-bipe desconhecido'; li.querySelector('.nota').textContent = e.message; }
    campo.focus();
  });

  // ---------- início ----------
  api('/me').then((d) => { if (d.autenticado) { $('#quem').textContent = d.nome || ''; mostrarPainel(); } else mostrarLogin(); }).catch(mostrarLogin);
}());
