'use strict';
if (!Object.hasOwn) Object.hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k); // navegador interno de Android antigo: sem isto o painel voltava para o login
// Aberto por engano dentro de um quadro (ex.: a sessão venceu numa tela embutida): volta para a janela inteira.
if (window.top !== window.self) window.top.location.replace(location.pathname + location.hash);
(function () {
  if (window.top !== window.self) return;
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  // Cria elementos com texto seguro (nunca innerHTML com dados).
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v === null || v === undefined) continue;
      if (k === 'class') node.className = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  const fmtData = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };
  const fmtNum = (n) => Number(n || 0).toLocaleString('pt-BR');

  const NOMES_SITUACAO = {
    na_agencia: 'Na agência', retirado: 'Retirado', enviado: 'Enviado', saiu: 'Saiu', outro: 'Outro'
  };
  const PILULA_SITUACAO = {
    na_agencia: 'atualizado', retirado: 'sem_dados', enviado: 'sem_dados', saiu: 'sem_dados', outro: 'desatualizado'
  };
  const NOMES_SITUACAO_FONTE = {
    atualizado: 'Atualizado', desatualizado: 'Desatualizado', falhou: 'Falhou', sem_dados: 'Sem dados'
  };
  const NOMES_SITUACAO_IMPORTACAO = {
    processando: 'Processando', aguardando_confirmacao: 'Aguardando confirmação',
    sucesso: 'Sucesso', falhou: 'Falhou', cancelada: 'Cancelada'
  };
  const PILULA_IMPORTACAO = {
    processando: 'sem_dados', aguardando_confirmacao: 'desatualizado',
    sucesso: 'atualizado', falhou: 'falhou', cancelada: 'sem_dados'
  };

  async function api(path, options = {}) {
    const opts = { credentials: 'same-origin', ...options, headers: { ...(options.headers || {}) } };
    if (opts.body && !(opts.body instanceof FormData)) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    const resp = await fetch('/admin/api' + path, opts);
    const dados = await resp.json().catch(() => ({}));
    if (resp.status === 401 && path !== '/login') {
      mostrarLogin();
      throw new Error(dados.erro || 'Sessão expirada.');
    }
    if (!resp.ok) {
      const e = new Error(dados.erro || 'Algo deu errado. Tente novamente.');
      e.dados = dados;
      e.status = resp.status;
      throw e;
    }
    return dados;
  }

  // ---------- Login ----------
  function mostrarLogin() {
    $('#tela-painel').hidden = true;
    $('#tela-login').hidden = false;
    $('#usuario').focus();
  }
  function mostrarPainel() {
    $('#tela-login').hidden = true;
    $('#tela-painel').hidden = false;
    // Volta para a aba que estava aberta (o endereço guarda a aba, ex.: /admin/#fretes).
    abaAtual = ''; trocarAba(location.hash.slice(1) || 'inicio', { voltando: true });
    window.dispatchEvent(new Event('gobox:painel'));
  }

  // Aplicativo do administrador (Android) ou ícone na tela de início (iPhone e Android): entra uma vez e fica conectado.
  const NO_APP = /GoBoxADM\//.test(navigator.userAgent) || navigator.standalone === true || (/Android/.test(navigator.userAgent) && matchMedia('(display-mode: standalone)').matches);
  if (NO_APP) { const m = $('.item-menu[data-aba="aplicativos"]'); if (m) m.remove(); const s = $('#aba-aplicativos'); if (s) s.remove(); } // baixar aplicativo é coisa do navegador e do computador
  $('#form-login').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    $('#erro-login').textContent = '';
    const botao = ev.submitter || $('#form-login button[type="submit"]');
    botao.disabled = true;
    try {
      await api('/login', { method: 'POST', body: { usuario: $('#usuario').value, senha: $('#senha').value, noApp: NO_APP } });
      $('#senha').value = '';
      mostrarPainel();
    } catch (e) {
      $('#erro-login').textContent = e.message;
    } finally {
      botao.disabled = false;
    }
  });

  $('#botao-sair').addEventListener('click', async () => {
    await api('/logout', { method: 'POST' }).catch(() => {});
    mostrarLogin();
  });

  // ---------- Abas ----------
  // Abas que não estão no menu: aparecem destacadas em Configurações.
  const MENU_DE = { site: 'ajustes', importacoes: 'ajustes', configuracoes: 'ajustes', acessos: 'ajustes' };
  // Folha de pagamento e Notas fiscais são a mesma tela (contabilidade), abertas na parte certa.
  const PARTE_DE = { folha: 'cc', notas: 'nf' };
  // Páginas próprias que abrem dentro do painel, com o menu à vista (public/admin/topo.js cuida do outro lado).
  const QUADROS = { contas: ['/admin/contas.html', 'Contas conectadas'], whatsapp: ['/admin/whatsapp.html', 'WhatsApp da empresa'], celulares: ['/admin/celulares.html', 'Celulares da agência'] };
  // Estas ficam no site do servidor: /servidor leva para lá, já na tela certa.
  const DO_SERVIDOR = ['servidor', 'tecnico', 'cameras', 'achadinhos', 'lojas', 'avisos', 'manual', 'assistente'];
  function abrirQuadro(aba, ancora) {
    const caixa = $('#aba-quadro'); const f = caixa.querySelector('iframe');
    if (f && f.dataset.aba === aba && !ancora) return;
    // Quadro novo a cada troca: não cria passos no botão voltar do celular e para o que rodava no anterior.
    caixa.replaceChildren(el('iframe', { class: 'ponto-frame', title: QUADROS[aba][1], 'data-aba': aba, src: QUADROS[aba][0] + (ancora ? `#${ancora}` : '') }));
  }
  // Uma parte da tela (ex.: #acesso-equipe/ms-form): rola até ela e destaca por um instante.
  function irPara(id) {
    let n = 0; const tentar = () => { const x = document.getElementById(id); if (!x || x.offsetParent === null) { if ((n += 1) < 10) setTimeout(tentar, 200); return; } if (x.tagName === 'DETAILS') x.open = true; x.scrollIntoView({ block: 'start' }); x.classList.add('achado'); setTimeout(() => x.classList.remove('achado'), 2200); };
    setTimeout(tentar, 150);
  }
  // O voltar do celular, o do navegador e o do painel andam pelas abas abertas.
  let abaAtual = ''; let passo = 0;
  const aoAndar = () => {
    if ($('#tela-painel').hidden) return; const alvo = location.hash.slice(1) || 'inicio'; const st = history.state;
    if (st && Number.isInteger(st.gb)) passo = st.gb; else if (alvo !== abaAtual) { passo += 1; history.replaceState({ gb: passo }, ''); }
    if (alvo !== abaAtual) trocarAba(alvo, { voltando: true });
  };
  window.addEventListener('popstate', aoAndar); window.addEventListener('hashchange', aoAndar);
  $('#voltar-painel').addEventListener('click', () => { if (passo > 0) history.back(); else trocarAba('inicio', { voltando: true }); });
  function trocarAba(alvo, { voltando = false } = {}) {
    let [aba, ...resto] = String(alvo || '').split('/'); let ancora = resto.join('/').replace(/[^\w=.-]/g, '');
    if (aba === 'contabilidade') aba = 'folha';
    if (DO_SERVIDOR.includes(aba)) { if (voltando || !abaAtual) location.replace(`/servidor#${alvo}`); else location.href = `/servidor#${alvo}`; return; }
    if (!Object.hasOwn(QUADROS, aba) && !Object.hasOwn(PARTE_DE, aba) && (aba === 'quadro' || !document.getElementById(`aba-${aba}`))) { aba = 'inicio'; ancora = ''; }
    const quadro = Object.hasOwn(QUADROS, aba); const parte = PARTE_DE[aba]; const secao = quadro ? 'quadro' : parte ? 'contabilidade' : aba;
    const inteiro = aba + (ancora ? `/${ancora}` : ''); const mudou = inteiro !== abaAtual; abaAtual = inteiro;
    const noMenu = MENU_DE[aba] || aba;
    for (const b of $$('.item-menu')) {
      if (b.dataset.aba === noMenu) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    for (const g of $$('.grupo-menu')) g.open = Boolean(g.querySelector('[aria-current]'));
    for (const b of $$('[data-ir]')) {
      if (b.dataset.ir === aba) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    for (const s of $$('.aba')) s.hidden = s.id !== `aba-${secao}`;
    if (voltando) { if (location.hash !== `#${inteiro}` || !history.state) history.replaceState({ gb: passo }, '', `#${inteiro}`); } else if (mudou) { passo += 1; history.pushState({ gb: passo }, '', `#${inteiro}`); }
    $('#voltar-painel').hidden = aba === 'inicio'; document.body.classList.toggle('no-inicio', aba === 'inicio');
    if (quadro) abrirQuadro(aba, ancora); else { $('#aba-quadro').replaceChildren(); if (ancora) irPara(ancora); }
    window.scrollTo(0, 0);
    if (aba === 'inicio') carregarFontes();
    if (aba === 'pacotes') { carregarPacotes(); if (window.goboxRelatorioPacotes) window.goboxRelatorioPacotes.abrir(); }
    if (aba === 'importacoes') carregarImportacoes();
    if (aba === 'configuracoes') carregarConfiguracoes();
    for (const [nome, mod] of [['financeiro', 'goboxFinanceiro'], ['sacas', 'goboxSacas'], ['atencao', 'goboxAtencao'], ['devolver', 'goboxDevolver'], ['acessos', 'goboxAcessos'], ['fretes', 'goboxFretes'],
      ['inicio', 'goboxInicio'], ['motoboys', 'goboxEntregadores'], ['entregas', 'goboxEntregas'], ['site', 'goboxSite'], ['acesso-equipe', 'goboxAcessoEquipe'], ['aplicativos', 'goboxAplicativos'], ['ajustes', 'goboxAjustes'], ['senhas', 'goboxSenhas']]) {
      if (window[mod]) window[mod][aba === nome ? 'abrir' : 'fechar']();
    }
    // Ponto e Folha: carregam só quando abertas pela primeira vez (entram sozinhas, sem login).
    if (aba === 'ponto' && !$('#ponto-frame').getAttribute('src')) $('#ponto-frame').setAttribute('src', '/admin/ponto/');
    // O mapa só fica aberto (e recebendo GPS) enquanto a aba está na tela.
    const mapa = $('#monitoramento-frame');
    if (aba === 'monitoramento') { if (!mapa.getAttribute('src')) mapa.setAttribute('src', '/admin/monitoramento/'); } else if (mapa.getAttribute('src')) { mapa.removeAttribute('src'); try { mapa.contentWindow.location.replace('about:blank'); } catch { /* já fechado */ } }
    if (parte) {
      const f = $('#contabilidade-frame');
      if (!f.getAttribute('src')) f.setAttribute('src', `/admin/contabilidade/#${parte}`);
      else { try { f.contentWindow.location.hash = parte; } catch { f.setAttribute('src', `/admin/contabilidade/#${parte}`); } }
    }
  }
  window.goboxTrocarAba = trocarAba;
  for (const b of $$('[data-ir]')) b.addEventListener('click', () => trocarAba(b.dataset.ir));
  for (const b of $$('button.item-menu[data-aba]')) b.addEventListener('click', () => { trocarAba(b.dataset.aba); fecharMenu(); });
  // Um grupo aberto por vez. A bolinha mostra que há aviso dentro de um grupo fechado.
  for (const g of $$('.grupo-menu')) {
    g.querySelector('summary').addEventListener('click', () => { if (!g.open) for (const o of $$('.grupo-menu')) if (o !== g) o.open = false; });
    const bolinha = g.querySelector('.ponto-grupo'); const ver = () => { bolinha.hidden = !g.querySelector('.contador:not([hidden])'); }; ver();
    for (const c of g.querySelectorAll('.contador')) new MutationObserver(ver).observe(c, { attributes: true, attributeFilter: ['hidden'] });
  }
  // Celular: o menu abre e fecha pelo botão ☰; a barra de baixo tem os atalhos mais usados.
  function fecharMenu() { const l = $('.lateral'); if (l) { l.classList.remove('aberto'); document.body.classList.remove('menu-aberto'); const b = $('#abrir-menu'); if (b) b.setAttribute('aria-expanded', 'false'); } }
  for (const b of $$('#abrir-menu, #barra-menu')) b.addEventListener('click', () => {
    const l = $('.lateral'); const aberto = l.classList.toggle('aberto');
    $('#abrir-menu').setAttribute('aria-expanded', String(aberto));
    document.body.classList.toggle('menu-aberto', aberto);
  });
  window.goboxFecharMenu = fecharMenu;

  // ---------- Fontes ----------
  async function carregarFontes() {
    const area = $('#cartoes-fontes');
    try {
      const { fontes } = await api('/fontes');
      area.replaceChildren(...fontes.map(cartaoFonte));
    } catch (e) {
      area.replaceChildren(el('p', { class: 'nota erro' }, e.message));
    }
  }

  function cartaoFonte(f) {
    let nota;
    let classeNota = 'nota';
    if (f.state === 'falhou' && f.lastImport) {
      nota = `A última leitura falhou: ${f.lastImport.error_message || 'erro desconhecido.'}`;
      classeNota = 'nota erro';
    } else if (f.state === 'desatualizado') {
      nota = `Sem leitura nova há mais de ${f.staleHours} h. Quase sempre é login vencido no portal: na central do servidor, abra o navegador e entre de novo.`;
      classeNota = 'nota alerta';
    } else if (f.state === 'sem_dados') {
      nota = 'Ainda sem leitura do portal.';
    } else {
      nota = 'Lido direto do portal, sem precisar importar.';
    }
    if (f.pendingConfirmations > 0) {
      nota += ` ${f.pendingConfirmations} importação(ões) aguardando sua confirmação.`;
      classeNota = 'nota alerta';
    }
    return el('article', { class: 'cartao-fonte' },
      el('div', { class: 'cartao-topo' },
        el('h2', {}, f.name),
        el('span', { class: `pilula ${f.state}` }, NOMES_SITUACAO_FONTE[f.state] || f.state)),
      el('div', { class: 'dado' }, el('span', {}, 'Última atualização'), el('span', {}, fmtData(f.lastSuccessAt))),
      el('div', { class: 'dado' }, el('span', {}, 'Pacotes na consulta'), el('span', {}, fmtNum(f.activePackages))),
      el('p', { class: classeNota }, nota),
      el('div', { class: 'cartao-acoes' },
        el('button', {
          type: 'button', class: 'botao-texto',
          onclick: () => { $('#filtro-importacoes').value = f.id; trocarAba('importacoes'); }
        }, 'Ver histórico')));
  }

  const NOMES_FONTE = { shopee: 'Shopee SPX', ml: 'Mercado Livre', correios: 'Correios' };

  // ---------- Pacotes ----------
  const filtro = { fonte: '', situacao: 'ativos', busca: '', pagina: 1, paginas: 1 };

  for (const chip of $$('.chip[data-fonte]')) {
    chip.addEventListener('click', () => {
      for (const c of $$('.chip')) c.setAttribute('aria-pressed', String(c === chip));
      filtro.fonte = chip.dataset.fonte;
      filtro.pagina = 1;
      carregarPacotes();
    });
  }
  $('#filtro-situacao').addEventListener('change', (e) => { filtro.situacao = e.target.value; filtro.pagina = 1; carregarPacotes(); });
  let espera;
  $('#filtro-busca').addEventListener('input', (e) => {
    clearTimeout(espera);
    espera = setTimeout(() => { filtro.busca = e.target.value.trim(); filtro.pagina = 1; carregarPacotes(); }, 300);
  });
  $('#pagina-anterior').addEventListener('click', () => { if (filtro.pagina > 1) { filtro.pagina -= 1; carregarPacotes(); } });
  $('#pagina-proxima').addEventListener('click', () => { if (filtro.pagina < filtro.paginas) { filtro.pagina += 1; carregarPacotes(); } });

  async function carregarPacotes() {
    const corpo = $('#corpo-pacotes');
    const qs = new URLSearchParams({ fonte: filtro.fonte, situacao: filtro.situacao, busca: filtro.busca, pagina: filtro.pagina });
    try {
      const d = await api(`/pacotes?${qs}`);
      filtro.paginas = d.paginas;
      if (!d.itens.length) {
        corpo.replaceChildren(el('tr', {}, el('td', { colspan: '6', class: 'tabela-vazia' }, 'Nenhum pacote encontrado com esses filtros.')));
      } else {
        corpo.replaceChildren(...d.itens.map((p) => el('tr', {},
          el('td', { class: 'codigo' }, p.codigo),
          el('td', {}, el('span', { class: 'tag' }, p.fonteNome)),
          el('td', {},
            el('span', { class: `pilula ${PILULA_SITUACAO[p.situacao] || 'sem_dados'}` }, NOMES_SITUACAO[p.situacao] || p.situacao),
            p.status ? el('div', { class: 'nota' }, p.status) : null),
          el('td', {}, fmtData(p.recebidoEm || p.primeiraImportacao)),
          el('td', {}, fmtData(p.saidaEm)),
          el('td', {}, fmtData(p.ultimaAtualizacao)))));
      }
      $('#info-paginacao').textContent = `${fmtNum(d.total)} pacote(s) · página ${d.pagina} de ${d.paginas}`;
      $('#pagina-anterior').disabled = d.pagina <= 1;
      $('#pagina-proxima').disabled = d.pagina >= d.paginas;
    } catch (e) {
      corpo.replaceChildren(el('tr', {}, el('td', { colspan: '6', class: 'tabela-vazia' }, e.message)));
    }
  }

  // ---------- Importações ----------
  $('#filtro-importacoes').addEventListener('change', carregarImportacoes);

  async function carregarImportacoes() {
    const corpo = $('#corpo-importacoes');
    const fonte = $('#filtro-importacoes').value;
    try {
      const { importacoes } = await api(`/importacoes?fonte=${encodeURIComponent(fonte)}`);
      if (!importacoes.length) {
        corpo.replaceChildren(el('tr', {}, el('td', { colspan: '8', class: 'tabela-vazia' }, 'Nenhuma importação ainda.')));
        return;
      }
      corpo.replaceChildren(...importacoes.map(linhaImportacao));
    } catch (e) {
      corpo.replaceChildren(el('tr', {}, el('td', { colspan: '8', class: 'tabela-vazia' }, e.message)));
    }
  }

  function linhaImportacao(i) {
    const detalhe = i.situacao === 'falhou'
      ? i.erro
      : [i.arquivo, i.colunaCodigo ? `coluna "${i.colunaCodigo}"` : null].filter(Boolean).join(' · ');
    const acoes = i.situacao === 'aguardando_confirmacao'
      ? el('div', { class: 'acoes-linha' },
        el('button', { type: 'button', class: 'botao-principal', onclick: () => confirmarImportacao(i) }, 'Confirmar'),
        el('button', { type: 'button', class: 'botao-secundario', onclick: () => cancelarImportacao(i.id) }, 'Cancelar'))
      : '';
    return el('tr', {},
      el('td', {}, fmtData(i.inicio)),
      el('td', {}, i.fonteNome),
      el('td', {}, { entrada: 'Pasta de entrada', robo: 'Robô antigo', extensao: 'Automático (S23)' }[i.origem] || 'Envio pelo painel'),
      el('td', {}, el('span', { class: `pilula ${PILULA_IMPORTACAO[i.situacao] || 'sem_dados'}` }, NOMES_SITUACAO_IMPORTACAO[i.situacao] || i.situacao)),
      el('td', {}, i.situacao === 'falhou' ? '—' : fmtNum(i.codigosValidos)),
      el('td', {}, i.situacao === 'falhou' ? '—' : `${fmtNum(i.novos)} / ${fmtNum(i.atualizados)} / ${fmtNum(i.removidos)}`),
      el('td', {}, detalhe || '—'),
      el('td', {}, acoes));
  }

  async function confirmarImportacao(i) {
    if (i.removidos > 0) {
      const ok = window.confirm(`Esta importação vai tirar ${fmtNum(i.removidos)} pacote(s) da consulta de ${i.fonteNome}. Confirmar?`);
      if (!ok) return;
    }
    try {
      await api(`/importacoes/${i.id}/confirmar`, { method: 'POST' });
    } catch (e) {
      window.alert(e.message);
    }
    carregarImportacoes();
  }
  async function cancelarImportacao(id) {
    try { await api(`/importacoes/${id}/cancelar`, { method: 'POST' }); } catch (e) { window.alert(e.message); }
    carregarImportacoes();
  }

  // ---------- Diálogo de importação ----------
  const dialogo = $('#dialogo-importacao');
  let importacaoAtual = null;

  function abrirImportacao(fonte) {
    importacaoAtual = null;
    $('#importacao-fonte').value = fonte || '';
    $('#importacao-arquivo').value = '';
    $('#passo-arquivo').hidden = false;
    $('#passo-previa').hidden = true;
    $('#passo-previa').replaceChildren();
    $('#erro-importacao').textContent = '';
    $('#importacao-ler').hidden = false;
    $('#importacao-confirmar').hidden = true;
    $('#importacao-fechar').textContent = 'Cancelar';
    dialogo.showModal();
  }
  for (const b of $$('[data-abrir-importacao]')) b.addEventListener('click', () => abrirImportacao(''));

  $('#importacao-fechar').addEventListener('click', async () => {
    if (importacaoAtual && importacaoAtual.situacao === 'aguardando_confirmacao') {
      await api(`/importacoes/${importacaoAtual.id}/cancelar`, { method: 'POST' }).catch(() => {});
    }
    dialogo.close();
  });

  $('#importacao-ler').addEventListener('click', async (ev) => {
    const b = ev.currentTarget;
    $('#erro-importacao').textContent = '';
    const fonte = $('#importacao-fonte').value;
    const arquivo = $('#importacao-arquivo').files[0];
    if (!fonte) { $('#erro-importacao').textContent = 'Escolha a empresa do relatório.'; return; }
    if (!arquivo) { $('#erro-importacao').textContent = 'Escolha o arquivo exportado.'; return; }
    const fd = new FormData();
    fd.append('fonte', fonte);
    fd.append('arquivo', arquivo);
    b.disabled = true;
    b.textContent = 'Lendo…';
    try {
      const { importacao } = await api('/importacoes', { method: 'POST', body: fd });
      importacaoAtual = importacao;
      mostrarPrevia(importacao);
    } catch (e) {
      const imp = e.dados && e.dados.importacao;
      const detalhe = e.dados && e.dados.detalhe ? ` ${e.dados.detalhe}` : '';
      $('#erro-importacao').textContent = (imp && imp.erro ? imp.erro : e.message) + detalhe;
    } finally {
      b.disabled = false;
      b.textContent = 'Ler arquivo';
    }
  });

  function mostrarPrevia(i) {
    $('#passo-arquivo').hidden = true;
    const previa = $('#passo-previa');
    const itens = [
      ['Empresa', i.fonteNome],
      ['Coluna de código usada', i.colunaCodigo],
      ['Linhas lidas', fmtNum(i.linhasLidas)],
      ['Códigos válidos', fmtNum(i.codigosValidos)],
      ['Pacotes novos', fmtNum(i.novos)],
      ['Pacotes já existentes (atualizados)', fmtNum(i.atualizados)],
      ['Saem da consulta', fmtNum(i.removidos)]
    ];
    const partes = [el('div', { class: 'previa' }, itens.flatMap(([k, v]) => [el('span', {}, k), el('strong', {}, v)]))];
    if (i.removidos > 0) {
      partes.push(el('p', { class: 'alerta-remocao' },
        `${fmtNum(i.removidos)} pacote(s) que estão na consulta hoje não aparecem neste relatório e deixarão de ser encontrados. ` +
        'Confirme só se o relatório estiver completo.'));
    }
    previa.replaceChildren(...partes);
    previa.hidden = false;
    $('#importacao-ler').hidden = true;
    $('#importacao-confirmar').hidden = false;
    $('#importacao-confirmar').focus();
  }

  $('#importacao-confirmar').addEventListener('click', async (ev) => {
    if (!importacaoAtual) return;
    const b = ev.currentTarget;
    b.disabled = true;
    try {
      await api(`/importacoes/${importacaoAtual.id}/confirmar`, { method: 'POST' });
      importacaoAtual = null;
      dialogo.close();
      const aviso = $('#aviso-geral');
      aviso.textContent = 'Importação concluída. A consulta pública já usa os novos dados.';
      aviso.hidden = false;
      carregarFontes();
      carregarPacotes();
    } catch (e) {
      $('#erro-importacao').textContent = e.message;
    } finally {
      b.disabled = false;
    }
  });

  // ---------- Configurações ----------
  async function carregarConfiguracoes() {
    const area = $('#lista-configuracoes');
    try {
      const { fontes } = await api('/configuracoes');
      area.replaceChildren(await cartaoExtensao(), ...fontes.map(formConfig));
    } catch (e) {
      area.replaceChildren(el('p', { class: 'nota erro' }, e.message));
    }
  }

  async function cartaoExtensao() {
    const info = await api('/extensao');
    const situacao = el('p', { class: 'ajuda' },
      info.configurada
        ? `Chave criada em ${fmtData(info.criadaEm)}. Último envio da extensão: ${fmtData(info.ultimoEnvio)}.`
        : 'Nenhuma chave criada ainda.');
    const saida = el('div', { role: 'status' });
    const botao = el('button', { type: 'button', class: 'botao-principal botao-medio' },
      info.configurada ? 'Gerar nova chave' : 'Gerar chave da extensão');
    botao.addEventListener('click', async () => {
      if (info.configurada && !window.confirm('A chave atual deixa de funcionar. Gerar uma nova?')) return;
      const { chave } = await api('/extensao/chave', { method: 'POST' });
      const campo = el('input', { type: 'text', readonly: true, value: chave });
      const copiar = el('button', { type: 'button', class: 'botao-secundario' }, 'Copiar');
      copiar.addEventListener('click', async () => {
        await navigator.clipboard.writeText(chave).catch(() => campo.select());
        copiar.textContent = 'Copiada';
      });
      saida.replaceChildren(
        el('p', { class: 'nota alerta' }, 'Copie agora e cole na extensão (ícone GoBox no navegador → Configurar). Ela não aparece de novo.'),
        campo, copiar);
      campo.select();
    });
    return el('section', { class: 'form-config' },
      el('h2', {}, 'Extensão GoBox'),
      el('p', { class: 'ajuda' }, 'No S23 ela já vem configurada. A chave só é preciso para usar a extensão também em um PC.'),
      situacao, botao, saida);
  }

  function formConfig(f) {
    const id = (n) => `cfg-${f.id}-${n}`;
    const salvo = el('p', { class: 'salvo', role: 'status' });
    const modo = el('select', { id: id('modo') },
      el('option', { value: 'snapshot' }, 'Relatório completo'),
      el('option', { value: 'incremental' }, 'Só adicionar (nunca remove)'));
    modo.value = f.mode;
    const colCodigo = el('input', { id: id('col'), type: 'text', value: f.codeColumn || '', placeholder: 'Detectar automaticamente', maxlength: '100' });
    const colId = el('input', { id: id('colid'), type: 'text', value: f.idColumn || '', placeholder: 'Opcional', maxlength: '100' });
    const horas = el('input', { id: id('horas'), type: 'number', min: '1', max: '720', value: String(f.staleHours) });
    const pct = el('input', { id: id('pct'), type: 'number', min: '0', max: '100', value: String(f.maxDeactivatePercent) });

    const form = el('form', { class: 'form-config' },
      el('h2', {}, f.nome),
      el('label', { for: id('col') }, 'Nome da coluna com o código'), colCodigo,
      el('p', { class: 'ajuda' }, 'Igual ao cabeçalho do relatório exportado. Em branco, o sistema tenta reconhecer sozinho.'),
      el('label', { for: id('colid') }, 'Coluna com o ID da fonte'), colId,
      el('label', { for: id('modo') }, 'Tipo de relatório'), modo,
      el('p', { class: 'ajuda' }, 'Relatório completo: quem não aparece no arquivo sai da consulta.'),
      el('label', { for: id('horas') }, 'Considerar desatualizado após (horas)'), horas,
      el('label', { for: id('pct') }, 'Pedir confirmação se remover mais de (%)'), pct,
      el('p', { class: 'ajuda' }, 'Proteção contra relatório incompleto colocado na pasta de entrada.'),
      salvo,
      el('button', { type: 'submit', class: 'botao-principal botao-medio' }, 'Salvar'));

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      salvo.textContent = '';
      try {
        await api(`/configuracoes/${f.id}`, {
          method: 'PUT',
          body: {
            codeColumn: colCodigo.value, idColumn: colId.value, mode: modo.value,
            staleHours: Number(horas.value), maxDeactivatePercent: Number(pct.value)
          }
        });
        salvo.textContent = 'Configuração salva.';
      } catch (e) {
        salvo.textContent = e.message;
      }
    });
    return form;
  }

  // ---------- Início ----------
  api('/me').then((d) => (d.autenticado ? mostrarPainel() : mostrarLogin())).catch(mostrarLogin);
})();
