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

  // No celular o teclado só abre quando a pessoa toca no campo.
  const toque = window.matchMedia('(pointer: coarse)').matches; const focar = (s) => { if (!toque) $(s).focus(); };
  // ---------- login ----------
  function mostrarLogin() { document.body.classList.remove('no-mapa'); $('#mapa-frame').removeAttribute('src'); $('#tela-equipe').hidden = true; $('#tela-login').hidden = false; focar('#usuario'); }
  function mostrarPainel() { $('#tela-login').hidden = true; $('#tela-equipe').hidden = false; trocarTela(location.hash.slice(1) || 'inicio'); atualizarBadge(); }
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

  // ---------- escanear e devolver (para-devolver.js) ----------
  let esc = null; let dev = null;
  const escaner = () => esc || (esc = window.ParaDevolver.escaner({ raiz: $('#esc-raiz'), base: '/equipe/api' }));
  const lista = () => dev || (dev = window.ParaDevolver.lista({ raiz: $('#devolver-raiz'), base: '/equipe/api' }));
  $('#esc-ver-lista').addEventListener('click', () => trocarTela('devolver'));

  // ---------- telas ----------
  let timer = null;
  function trocarTela(t) {
    if (!$(`#tela-${t}`)) t = 'inicio';
    for (const b of $$('[data-tela]')) { if (b.dataset.tela === t) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
    for (const s of $$('.eq-tela')) s.hidden = s.id !== `tela-${t}`;
    if (location.hash.slice(1) !== t) history.replaceState(null, '', `#${t}`);
    clearInterval(timer);
    if (t === 'inicio') { carregarInicio(); focar('#codigo-rapido'); timer = setInterval(() => { if (!document.hidden) carregarInicio(); }, 60_000); }
    if (t === 'localizar') { carregarLocalizar(); focar('#codigo-localizar'); timer = setInterval(() => { if (!document.hidden) carregarLocalizar(); }, 60_000); }
    if (t === 'agencia') carregarAgencia();
    if (window.ParaDevolver) { if (t === 'devolver') lista().abrir(); if (t === 'escanear') escaner().abrir(); else if (esc) esc.fechar(); }
    // O mapa só fica ligado enquanto a pessoa olha.
    const mapa = $('#mapa-frame'); document.body.classList.toggle('no-mapa', t === 'entregadores');
    if (t === 'entregadores') { if (!mapa.getAttribute('src')) mapa.setAttribute('src', '/equipe/entregadores/'); } else if (mapa.getAttribute('src')) { mapa.removeAttribute('src'); try { mapa.contentWindow.location.replace('about:blank'); } catch { /* já saiu */ } }
    if (t === 'sacas') { carregarSacas(); timer = setInterval(() => { if (!document.hidden) carregarSacas(); }, 30_000); }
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
  $('#form-rapido').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const area = $('#resultado-busca');
    const codigo = $('#codigo-rapido').value.trim();
    if (!codigo) { area.replaceChildren(); return; }
    area.replaceChildren(el('p', { class: 'nota' }, 'Procurando…'));
    try {
      const { itens } = await api(`/buscar?codigo=${encodeURIComponent(codigo)}`);
      area.replaceChildren(...(itens.length ? itens.map(cartaoPacote)
        : [el('p', { class: 'eq-vazio' }, el('strong', {}, 'Não encontrado.'), ' Esse código não está no sistema. Confira o número ou veja se a empresa já sincronizou.')]));
    } catch (e) { area.replaceChildren(el('p', { class: 'nota erro' }, e.message)); }
    if (toque) $('#codigo-rapido').blur(); else $('#codigo-rapido').select();
  });

  // ---------- localizar ----------
  let locDados = null; let locGrupo = '';
  function marcarLocBadge(d) { const b = $('#badge-localizar'); b.hidden = !d.faltam; b.textContent = String(d.faltam); }
  async function carregarLocalizar() {
    try { locDados = await api('/localizar'); desenharLocalizar(); }
    catch (e) { if (!locDados) $('#loc-lista').replaceChildren(el('p', { class: 'nota erro' }, e.message)); }
  }
  async function achei(codigo, sim) {
    const msg = $('#loc-msg');
    try {
      locDados = await api('/localizar/achei', { method: 'POST', body: { codigo, achei: sim } });
      const p = locDados.pacote;
      msg.replaceChildren(sim ? el('p', { class: 'eq-loc-msg ok' }, el('strong', {}, `Achado: ${p.codigo}`), el('span', {}, `${p.empresa} · ${p.titulo}. ${p.depois}`)) : el('p', { class: 'eq-loc-msg' }, el('strong', {}, `${p.codigo} voltou para a lista.`)));
      desenharLocalizar();
    } catch (e) { msg.replaceChildren(el('p', { class: 'eq-loc-msg erro' }, el('strong', {}, e.message))); }
  }
  function linhaLocalizar(i) {
    const extra = [i.cliente, i.local ? `local ${i.local}` : null, i.chegouEm ? `chegou ${quando(i.chegouEm)}` : null].filter(Boolean).join(' · ');
    return el('li', { class: i.achadoEm ? 'achado' : null },
      el('span', { class: `eq-loc-dias${(i.dias ?? 0) >= 7 ? ' grave' : ''}` }, el('b', {}, i.dias ?? '—'), el('small', {}, i.dias === 1 ? 'dia' : 'dias')),
      el('span', { class: 'eq-loc-info' }, el('strong', { class: 'eq-codigo' }, i.codigo), extra ? el('small', {}, extra) : null,
        i.achadoEm ? el('small', { class: 'eq-loc-quem' }, `Achado${i.achadoPor ? ` por ${i.achadoPor}` : ''} ${quando(i.achadoEm)}`) : null),
      el('button', { type: 'button', class: i.achadoEm ? 'botao-texto' : 'botao-secundario botao-pequeno', onclick: () => achei(i.codigo, !i.achadoEm) }, i.achadoEm ? 'Desfazer' : 'Achei'));
  }
  function desenharLocalizar() {
    const d = locDados; marcarLocBadge(d);
    const a = [d.atualizado.ml ? `ML ${quando(d.atualizado.ml)}` : null, d.atualizado.shopee ? `Shopee ${quando(d.atualizado.shopee)}` : null].filter(Boolean);
    $('#loc-nota').textContent = a.length ? `Lido dos portais: ${a.join(' · ')}` : 'Ainda não lido dos portais.';
    const filtro = (id, nome, n) => el('button', { type: 'button', class: 'eq-filtro', 'aria-pressed': String(locGrupo === id), onclick: () => { locGrupo = id; desenharLocalizar(); } }, nome, el('b', {}, num(n)));
    $('#loc-filtros').replaceChildren(filtro('', 'Todos', d.faltam), ...d.grupos.filter((g) => g.itens.length || g.id !== 'ml-retirada').map((g) => filtro(g.id, `${g.titulo} · ${g.empresa === 'Shopee' ? 'Shopee' : 'ML'}`, g.faltam)));
    const vis = d.grupos.filter((g) => (locGrupo ? g.id === locGrupo : g.itens.length));
    $('#loc-lista').replaceChildren(...(vis.length ? vis.map((g) => {
      const falta = g.itens.filter((i) => !i.achadoEm); const ok = g.itens.filter((i) => i.achadoEm);
      return el('section', { class: `eq-loc-grupo ${g.fonte}` },
        el('header', {}, el('h2', {}, `${g.empresa}: ${g.titulo.toLowerCase()}`), el('span', { class: 'eq-selo' }, falta.length ? `${num(falta.length)} para achar` : 'Tudo achado')),
        el('p', { class: 'nota' }, g.fazer),
        falta.length ? el('ul', {}, falta.map(linhaLocalizar)) : el('p', { class: 'eq-vazio' }, g.itens.length ? 'Todos já foram achados.' : 'Nenhum pacote aqui agora.'),
        ok.length ? el('details', {}, el('summary', {}, `Já achados (${num(ok.length)})`), el('ul', {}, ok.map(linhaLocalizar))) : null);
    }) : [el('p', { class: 'eq-vazio' }, el('strong', {}, 'Nenhum pacote precisa de atenção agora.'), ' Quando um pacote falhar na coleta, vencer ou precisar ser reportado, ele aparece aqui.')]));
  }
  $('#form-localizar').addEventListener('submit', async (ev) => {
    ev.preventDefault(); const c = $('#codigo-localizar'); const v = c.value.trim(); if (!v) return;
    c.value = ''; await achei(v, true); if (toque) window.scrollTo({ top: 0 }); else c.focus();
  });

  // ---------- bipar com a câmera (só dentro do app GoBox Celular) ----------
  // Em Pendências o botão bipa um pacote achado; nas outras telas abre o "Escanear".
  const app = window.GoBoxApp;
  if (toque) {
    $('#bipar').hidden = false;
    $('#bipar').addEventListener('click', () => { if (app && app.bipar && !$('#tela-localizar').hidden) app.bipar('Bipe o pacote que você achou'); else trocarTela('escanear'); });
    window.gbxBipou = (codigo) => { if ($('#tela-localizar').hidden) return; $('#codigo-localizar').value = codigo; $('#form-localizar').requestSubmit(); };
  }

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
  const MSG = {
    nenhuma: ['Ainda não enviada', 'neutro'], na_fila: ['Na fila de envio', 'caminho'], enviada: ['Enviada', 'ok'],
    falhou: ['Não foi enviada', 'erro'], teste: ['Modo teste (não sai)', 'neutro']
  };
  let ultimoSacas = null;
  function blocoMensagem(env, grupo, dados, ligado) {
    const m = dados.mensagem;
    const [rot, cls] = MSG[m.situacao] || [m.situacao, 'neutro'];
    const quandoTxt = m.situacao === 'enviada' && m.ultimaEnviadaEm ? ` às ${hora(m.ultimaEnviadaEm)}` : '';
    const nome = grupo === 'nex' ? 'Next' : 'Delivery';
    const precisa = m.situacao === 'falhou' || (m.situacao === 'nenhuma' && env.status === 'recebido');
    const btn = el('button', {
      type: 'button', class: precisa ? 'botao-principal botao-medio' : 'botao-secundario botao-pequeno',
      disabled: !ligado || m.situacao === 'na_fila' || !env.detalhe
    }, m.situacao === 'enviada' ? 'Enviar de novo' : `Enviar mensagem ${nome}`);
    const ver = el('details', { class: 'eq-previa' }, el('summary', {}, 'Ver mensagem'), el('pre', {}, dados.texto || ''));
    btn.addEventListener('click', async () => {
      if (m.situacao === 'enviada' && !window.confirm(`A mensagem ${nome} do envio #${env.numero} já foi enviada${quandoTxt}. Mandar de novo no grupo?`)) return;
      btn.disabled = true; btn.textContent = 'Enviando…';
      try { await api('/sacas/enviar', { method: 'POST', body: { envio: env.chave, grupo } }); await carregarSacas(); }
      catch (e) { window.alert(e.message); btn.disabled = false; btn.textContent = `Enviar mensagem ${nome}`; }
    });
    return el('div', { class: 'eq-msg-linha' },
      el('span', { class: `eq-selo ${cls}` }, rot + quandoTxt),
      m.erro ? el('span', { class: 'nota erro' }, m.erro) : null,
      el('span', { class: 'eq-msg-acoes' }, ver, btn));
  }
  function cartaoEnvio(e, ligado) {
    const chegou = e.status === 'recebido';
    const topo = el('div', { class: 'eq-envio-topo' },
      el('div', {}, el('span', { class: 'nota' }, 'Envio'), el('strong', { class: 'eq-envio-num' }, `#${e.numero}`)),
      el('div', { class: 'eq-envio-sit' },
        el('span', { class: `eq-selo ${chegou ? 'ok' : 'caminho'}` }, chegou ? `Chegou ${hora(e.chegouEm)}` : e.status === 'a_caminho' ? `A caminho${e.caminhoEm ? ` · saiu ${hora(e.caminhoEm)}` : ''}` : 'Agendado'),
        e.onda ? el('span', { class: 'eq-selo neutro' }, e.onda) : null,
        e.sacas !== null ? el('span', { class: 'nota' }, `${e.sacas} ${e.sacas === 1 ? 'saca' : 'sacas'} no total`) : null));
    const partes = [];
    if (e.delivery) {
      const d = e.delivery;
      partes.push(el('div', { class: 'eq-grupo delivery' },
        el('div', { class: 'eq-grupo-cab' },
          el('span', { class: 'eq-grupo-tag' }, 'DELIVERY'),
          el('strong', {}, `${d.sacas} ${d.sacas === 1 ? 'saca' : 'sacas'} para entregar`),
          d.pacotes !== null ? el('span', { class: 'nota' }, `${num(d.pacotes)} pacotes${d.paradas !== null ? ` · ${num(d.paradas)} paradas` : ''}`) : null),
        d.zonas.length ? el('ul', { class: 'eq-zonas' }, d.zonas.map((z) => el('li', {}, el('b', {}, z.nome), el('span', {}, `${num(z.pacotes)} pacotes`), z.paradas !== null ? el('small', {}, `${num(z.paradas)} paradas`) : null)))
          : el('p', { class: 'nota' }, chegou ? 'Zonas ainda não lidas do portal.' : 'As zonas aparecem quando o portal liberar a distribuição.'),
        blocoMensagem(e, 'delivery', d, ligado)));
    }
    if (e.next) {
      partes.push(el('div', { class: 'eq-grupo next' },
        el('div', { class: 'eq-grupo-cab' }, el('span', { class: 'eq-grupo-tag' }, 'NEXT'), el('strong', {}, `${e.next.sacas} ${e.next.sacas === 1 ? 'saca' : 'sacas'} Mercado Envios Extra`)),
        blocoMensagem(e, 'nex', e.next, ligado)));
    }
    if (!partes.length) partes.push(el('p', { class: 'nota' }, e.detalhe ? 'Sem sacas neste envio.' : 'Aguardando a extensão informar quantas sacas são Delivery e quantas são Next.'));
    return el('article', { class: `eq-envio ${chegou ? 'chegou' : ''}` }, topo, ...partes);
  }
  async function carregarSacas() {
    try {
      const d = await api('/sacas');
      ultimoSacas = d;
      $('#sacas-nota').textContent = d.ultimaLeitura ? `Atualizado às ${hora(d.ultimaLeitura)}` : 'Ainda sem leitura do Mercado Livre hoje.';
      $('#sacas-desligado').hidden = d.envioLigado;
      // Os que chegaram por último aparecem primeiro.
      const lista = d.envios.slice().sort((a, b) => String(b.chegouEm || b.caminhoEm || '').localeCompare(String(a.chegouEm || a.caminhoEm || '')));
      $('#lista-sacas').replaceChildren(...(lista.length ? lista.map((e) => cartaoEnvio(e, d.envioLigado))
        : [el('p', { class: 'eq-vazio' }, 'Nenhum envio do Mercado Livre hoje até agora.')]));
      marcarBadge(d);
    } catch (e) { $('#lista-sacas').replaceChildren(el('p', { class: 'nota erro' }, e.message)); }
  }
  function pendencias(d) {
    let n = 0;
    for (const e of d.envios) for (const g of [e.delivery, e.next]) {
      if (g && (g.mensagem.situacao === 'falhou' || (g.mensagem.situacao === 'nenhuma' && e.status === 'recebido' && d.envioLigado))) n += 1;
    }
    return n;
  }
  // Entregas desligadas pelo dono: somem os entregadores; as sacas mostram só a Next.
  function mostrarEntregas(sim) {
    $('.eq-nav [data-tela="entregadores"]').hidden = !sim; if (!sim && !$('#tela-entregadores').hidden) trocarTela('inicio');
  }
  function marcarBadge(d) { mostrarEntregas(d.deliveries !== false); const n = pendencias(d); const b = $('#badge-sacas'); b.hidden = !n; b.textContent = String(n); }
  async function atualizarBadge() { try { marcarBadge(await api('/sacas')); marcarLocBadge(await api('/localizar')); } catch { /* sem contador */ } }
  setInterval(() => { if (!document.hidden && !$('#tela-equipe').hidden) atualizarBadge(); }, 60_000);

  // ---------- início ----------
  async function carregarInicio() {
    const h = new Date().getHours();
    $('#saudacao').textContent = `${h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'}${$('#quem').textContent ? `, ${$('#quem').textContent}` : ''}`;
    try {
      const [p, s, l, m, g] = await Promise.all([api('/pacotes'), api('/sacas'), api('/localizar'), api('/rastreio/resumo').catch(() => null), api('/guardados').catch(() => null)]);
      marcarBadge(s); marcarLocBadge(l);
      const pf = p.porFonte || {};
      const del = s.envios.reduce((t, e) => t + (e.delivery ? e.delivery.sacas : 0), 0);
      const nex = s.envios.reduce((t, e) => t + (e.next ? e.next.sacas : 0), 0);
      const chegaram = s.envios.filter((e) => e.status === 'recebido').length;
      const pend = pendencias(s);
      const card = (tela, titulo, valor, linhas, alerta) => el('button', { type: 'button', class: `eq-card${alerta ? ' alerta' : ''}`, onclick: () => trocarTela(tela) },
        el('span', { class: 'eq-card-tit' }, titulo), el('b', {}, valor), ...linhas.map((l) => el('small', {}, l)));
      $('#resumo').replaceChildren(
        card('agencia', 'Pacotes na agência', num(p.total), [`Shopee ${num(pf.shopee)} · ML ${num(pf.ml)} · Correios ${num(pf.correios)}`]),
        card('localizar', 'Pacotes com pendência', l.faltam ? num(l.faltam) : 'Nenhum', [l.faltam ? l.grupos.filter((g) => g.faltam).map((g) => `${g.titulo} ${num(g.faltam)}`).join(' · ') : 'Tudo em dia'], l.faltam > 0),
        ...(g ? [card('devolver', 'Para devolver', g.total ? num(g.total) : 'Nenhum', [g.total ? `${num(g.clientes)} ${g.clientes === 1 ? 'cliente' : 'clientes'}` : 'Escaneie os pacotes parados'])] : []),
        card('sacas', s.deliveries === false ? 'Sacas Next hoje' : 'Sacas Delivery hoje', num(s.deliveries === false ? nex : del), [`${s.deliveries === false ? '' : `${num(nex)} sacas Next · `}${chegaram} de ${s.envios.length} ${s.envios.length === 1 ? 'envio chegou' : 'envios chegaram'}`]),
        ...(m && s.deliveries !== false ? [card('entregadores', 'Entregadores', m.emRota ? `${num(m.emRota)} em rota` : m.comRota ? `${num(m.comRota)} com rota` : 'Lançar rota', [m.comRota ? `${num(m.entregues)} entregues · ${num(m.pendentes)} faltam` : 'Rastreamento do dia', m.alertas ? `${num(m.alertas)} ${m.alertas === 1 ? 'alerta' : 'alertas'} agora` : ''].filter(Boolean), m.alertas > 0)] : []),
        el('a', { class: 'eq-card eq-so-celular', href: '/frete' }, el('span', { class: 'eq-card-tit' }, 'Cotar frete'), el('b', {}, 'Abrir')),
        card('sacas', 'Mensagens dos grupos', pend ? `${pend} para enviar` : 'Em dia', [s.envioLigado ? 'Toque para ver e enviar' : 'Envio desligado pelo administrador'], pend > 0));
    } catch (e) { $('#resumo').replaceChildren(el('p', { class: 'nota erro' }, e.message)); }
  }
  // ---------- início ----------
  // O aplicativo fica aberto o dia todo: quando sai versão nova do painel, recarrega sozinho,
  // sem atrapalhar quem está digitando ou bipando.
  let ultimoToque = Date.now();
  for (const ev of ['keydown', 'pointerdown']) document.addEventListener(ev, () => { ultimoToque = Date.now(); }, true);
  const versaoDe = (html) => (html.match(/equipe\.(?:js|css)\?v=[\w.]+/g) || []).join();
  const minhaVersao = versaoDe(document.documentElement.outerHTML);
  setInterval(async () => {
    if (Date.now() - ultimoToque < 60_000) return;
    try { const r = await fetch('/equipe/', { cache: 'no-store', credentials: 'same-origin' }); const v = r.ok ? versaoDe(await r.text()) : ''; if (v && v !== minhaVersao) location.reload(); } catch { /* sem internet */ }
  }, 5 * 60_000);

  api('/me').then((d) => { if (d.autenticado) { $('#quem').textContent = d.nome || ''; mostrarPainel(); } else mostrarLogin(); }).catch(mostrarLogin);
}());
