'use strict';
// GoBox Deck (estilo Stream Deck): teclas coloridas com ícone branco e luz de status,
// e a barra de luz embaixo, que vira espectro de áudio quando o GoBox fala.
// Usado em /admin/assistente.html. Para uma função nova virar tecla: entra em TECLAS.
(function () {
  if (/GoBoxApp/.test(navigator.userAgent)) document.documentElement.classList.add('no-app'); // no S23 o Deck já é a tela inicial
  const $ = (s) => document.querySelector(s);
  const grade = $('#deck-teclas');
  if (!grade) return;
  const CHAVE = 'gobox-deck-v3';
  let prefs = { ocultos: [], ordem: [], meus: [] };
  try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem(CHAVE) || '{}') }; } catch { /* sem armazenamento */ }
  const salvar = () => { try { localStorage.setItem(CHAVE, JSON.stringify(prefs)); } catch { /* sem armazenamento */ } };
  let dados = null; let editando = false;

  // Ícones de linha (traço branco), 24×24.
  const I = {
    mic: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    grafico: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    moto: '<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M9 17h6l-2-6H8M15 6h3l3 8M13 11h4"/>',
    caixa: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
    sacola: '<path d="M6 7h12l1 14H5z"/><path d="M9 10V6a3 3 0 0 1 6 0v4"/>',
    relogio: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    nota: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
    lupa: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    painel: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    sol: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5"/>',
    globo: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 10h.01M12 10h.01M16 10h.01"/>',
    antena: '<path d="M5 12a7 7 0 0 1 14 0M8 12a4 4 0 0 1 8 0"/><circle cx="12" cy="12" r="1.5"/><path d="M12 14v7"/>',
    midia: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/>',
    loja: '<path d="M4 9 6 4h12l2 5M4 9v11h16V9M4 9h16M9 20v-6h6v6"/>',
    carta: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    bussola: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
    bateria: '<rect x="2" y="7" width="18" height="10" rx="2"/><path d="M22 11v2M6 10v4M10 10v4"/>',
    sino: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
    mais: '<path d="M12 5v14M5 12h14"/>',
    estrela: '<path d="m12 3 2.7 5.6 6.3.9-4.5 4.3 1 6.2L12 17l-5.5 3 1-6.2L3 9.5l6.3-.9z"/>',
    lapis: '<path d="M4 20h4L20 8l-4-4L4 16z"/>',
    insta: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5h.01"/>'
  };
  const svg = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n] || I.estrela}</svg>`;

  function ha(iso) {
    if (!iso) return 'nunca';
    const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (min < 1) return 'agora'; if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60); return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d`;
  }
  const svc = (d, nome) => (d.servicos || []).find((s) => s.nome === nome);
  const fonte = (d, re) => (d.fontes || []).find((f) => re.test(f.id) || re.test(f.nome));
  const SIT = { atualizado: 'ok', desatualizado: 'alerta', falhou: 'erro', sem_dados: 'alerta' };
  const deServico = (d, nome) => { const s = svc(d, nome); if (!s) return ['alerta', 'sem info']; return s.online ? ['ok', 'no ar'] : ['erro', 'caiu']; };
  function deFonte(d, re) {
    const f = fonte(d, re); if (!f) return ['alerta', 'sem dados'];
    if (f.erro && /sess[aã]o|login/i.test(f.erro)) return ['erro', 'login venceu'];
    return [SIT[f.situacao] || 'alerta', f.erro ? 'falhou' : `há ${ha(f.ultima)}`];
  }
  const brl = (v) => (localStorage.getItem('gobox-oculto') === '1' ? 'R$ ••' : (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }));
  const neg = (d) => (d && d.negocio) || {};

  // cor: fundo da tecla. estado(d) → [ok|alerta|erro, texto curto]. info(d) → linha pequena.
  const TECLAS = [
    { id: 'gobox', nome: 'GoBox', icone: 'mic', cor: 'laranja', acao: 'falar' },
    { id: 'faturamento', nome: 'Faturamento', icone: 'grafico', cor: 'azul', link: '/admin/#financeiro', info: (d) => (neg(d).ganhoHoje != null ? `hoje ${brl(neg(d).ganhoHoje)}` : '') },
    { id: 'entregas', nome: 'Entregas', icone: 'moto', cor: 'verde', link: '/admin/#entregas', info: (d) => (neg(d).rota && neg(d).rota.rotas ? `${neg(d).rota.entregues}/${neg(d).rota.entregues + neg(d).rota.falhas + neg(d).rota.pendentes}` : 'sem rota') },
    { id: 'pacotes', nome: 'Pacotes', icone: 'caixa', cor: 'roxo', link: '/admin/#pacotes', info: (d) => (neg(d).naAgencia != null ? `${neg(d).naAgencia} na loja` : '') },
    { id: 'sacas', nome: 'Sacas', icone: 'sacola', cor: 'magenta', link: '/admin/#sacas', estado: (d) => (d.sacas ? (d.sacas.falhas ? ['erro', `${d.sacas.falhas} falha(s)`] : ['ok', `${d.sacas.envios} hoje`]) : ['alerta', 'sem dados']) },
    { id: 'ponto', nome: 'Ponto', icone: 'relogio', cor: 'ciano', link: '/admin/#ponto' },
    { id: 'notas', nome: 'Notas', icone: 'nota', cor: 'rosa', link: '/admin/#notas' },
    { id: 'hoje', nome: 'Servidor', icone: 'antena', cor: 'ambar', link: '/admin/servidor.html' },
    { id: 'consulta', nome: 'Consulta', icone: 'lupa', cor: 'teal', link: '/' },
    { id: 'painel', nome: 'Painel', icone: 'painel', cor: 'marinho', link: '/admin/' },
    { id: 'site', nome: 'Site', icone: 'globo', cor: 'marinho', link: '/', estado: (d) => deServico(d, 'gobox-site') },
    { id: 'whatsapp', nome: 'WhatsApp', icone: 'chat', cor: 'verde', estado: (d) => {
      const s = svc(d, 'robo'); if (s && !s.online) return ['erro', 'robô parado'];
      if (!d.whatsapp) return ['alerta', 'sem info'];
      if (d.whatsapp.precisaQr) return ['erro', 'pede QR'];
      return d.whatsapp.conectado ? ['ok', 'conectado'] : ['erro', 'desconectado'];
    } },
    { id: 'instagram', nome: 'Instagram', icone: 'insta', cor: 'rosa', estado: (d) => {
      const ig = d.instagram; if (!ig || !ig.configurado) return ['alerta', 'não ligado'];
      const t = svc(d, 'ngrok'); if (t && !t.online) return ['erro', 'túnel caiu'];
      if (ig.erro) return ['erro', 'falhou'];
      return ['ok', ig.ultima ? `respondeu há ${ha(ig.ultima)}` : 'esperando mensagem'];
    } },
    { id: 'ip', nome: 'Link público', icone: 'antena', cor: 'azul', acao: 'copiar', estado: (d) => {
      if (!d.enderecoPublico) return ['erro', 'fora do ar'];
      const dm = d.dominio || {}; // domínio próprio: o endereço oficial; o do ngrok é a reserva
      if (dm.emUso) return deServico(d, 'dominio')[0] === 'ok' ? ['ok', dm.dominio] : ['erro', 'domínio caiu'];
      if (dm.voltou) return deServico(d, 'ngrok')[0] === 'ok' ? ['alerta', 'no endereço reserva'] : ['erro', 'fora do ar'];
      const fixo = /ngrok/.test(d.enderecoPublico);
      return deServico(d, fixo ? 'ngrok' : 'tunel')[0] === 'ok' ? ['ok', fixo ? 'fixo · tocar copia' : 'tocar copia'] : ['erro', 'fora do ar'];
    } },
    { id: 'shopee', nome: 'Shopee SPX', icone: 'sacola', cor: 'shopee', estado: (d) => deFonte(d, /shopee/i) },
    { id: 'ml', nome: 'Mercado Livre', icone: 'caixa', cor: 'ml', estado: (d) => deFonte(d, /^ml$|places|mercado/i) },
    { id: 'correios', nome: 'Correios', icone: 'carta', cor: 'correios', estado: (d) => deFonte(d, /correios/i) },
    { id: 'navegador', nome: 'Navegador', icone: 'bussola', cor: 'grafite', estado: (d) => deServico(d, 'navegador') },
    { id: 'bateria', nome: 'Bateria', icone: 'bateria', cor: 'grafite', estado: (d) => {
      const b = d.bateria; if (!b) return ['alerta', 'sem API'];
      const t = b.temperatura != null ? ` ${Math.round(b.temperatura)}°` : '';
      if (b.temperatura >= 45) return ['erro', `quente${t}`];
      if (!b.carregando && b.nivel < 30) return ['erro', `${b.nivel}% sem tomada`];
      return [b.carregando ? 'ok' : 'alerta', `${b.nivel}%${t}`];
    } },
    { id: 'alertas', nome: 'Alertas', icone: 'sino', cor: 'grafite', estado: (d) => deServico(d, 'monitor') },
    { id: 'claude', nome: 'Pedir ao Claude', icone: 'lapis', cor: 'marinho', acao: 'pedir', info: (d) => (d.pedidosPendentes ? `${d.pedidosPendentes} na fila` : 'sem pedidos') },
    { id: 'midia', nome: 'Filmes e músicas', icone: 'midia', cor: 'azul', link: '/admin/api/midia/ir', estado: (d) => {
      const j = svc(d, 'jellyfin'); if (!j) return ['alerta', 'não instalado'];
      if (!j.online) return ['erro', 'caiu'];
      const t = svc(d, 'tunel-midia'); return t && t.online ? ['ok', 'no ar'] : ['alerta', 'só na rede de casa'];
    } },
    { id: 'achadinhos', nome: 'Achadinhos', icone: 'loja', cor: 'azul', link: '/admin/achadinhos.html', estado: (d) => {
      const a = d.achadinhos; if (!a) return ['alerta', 'sem dados'];
      if (!a.ativo) return ['alerta', 'desligado'];
      if (a.falhou) return ['erro', 'última falhou'];
      return [a.fila ? 'ok' : 'alerta', `${a.hoje} hoje · ${a.fila} na fila`];
    } },
    { id: 'loja', nome: 'Lojas Shopee', icone: 'loja', cor: 'shopee', link: '/admin/lojas.html', estado: (d) => {
      const l = d.lojasShopee; if (!l) return ['alerta', 'sem dados'];
      if (!l.lojas.length) return ['alerta', 'nenhuma loja'];
      if (l.lojas.some((x) => x.erro)) return ['erro', 'loja com erro'];
      const v = l.lojas.reduce((a, x) => a + ((x.vendasHoje && x.vendasHoje.qtd) || 0), 0);
      const auto = l.lojas.filter((x) => x.auto).length;
      return ['ok', v ? `${v} venda(s) hoje` : `${l.lojas.length} loja(s) · ${auto} no automático`];
    } }
  ];

  function ordenar(lista) {
    const pos = (id) => { const i = prefs.ordem.indexOf(id); return i < 0 ? 999 : i; };
    return lista.map((t, i) => [t, i]).sort((a, b) => pos(a[0].id) - pos(b[0].id) || a[1] - b[1]).map((x) => x[0]);
  }
  function tecla(t) {
    const ehLink = !!t.link && !editando;
    const e = document.createElement(ehLink ? 'a' : 'button');
    if (ehLink) e.href = t.link; else e.type = 'button';
    e.dataset.id = t.id;
    let cls = `tecla c-${t.cor || 'marinho'}`;
    let sub = typeof t.info === 'function' ? (dados ? t.info(dados) : '') : '';
    let luz = null;
    if (t.estado) { const [c, txt] = dados ? t.estado(dados) : ['', '…']; luz = c; sub = txt; if (c === 'erro') cls += ' caiu'; }
    if (t.breve) cls += ' breve';
    if (prefs.ocultos.includes(t.id)) cls += ' escondido';
    e.className = cls;
    e.innerHTML = `${svg(t.icone)}<span class="rotulo"></span><span class="sub"></span>${t.estado && !t.breve ? `<i class="luz ${luz || ''}"></i>` : ''}`;
    e.querySelector('.rotulo').textContent = t.nome;
    e.querySelector('.sub').textContent = sub;
    e.setAttribute('aria-label', `${t.nome}${sub ? ': ' + sub : ''}`);
    e.addEventListener('click', (ev) => {
      if (navigator.vibrate) navigator.vibrate(10);
      if (editando) { ev.preventDefault(); alternar(t.id); return; }
      if (t.acao === 'falar') { if (window.GoBoxFalar) window.GoBoxFalar(); else { const o = $('#orbe'); if (o) o.click(); } }
      if (t.acao === 'pedir' && window.GoBoxPedir) window.GoBoxPedir();
      if (t.acao === 'copiar' && dados && dados.enderecoPublico) { if (navigator.clipboard) navigator.clipboard.writeText(dados.enderecoPublico); aviso('Link copiado'); }
    });
    arrastavel(e);
    return e;
  }
  function desenhar() {
    const meus = prefs.meus.map((m) => ({ ...m, icone: 'estrela', cor: m.cor || 'marinho' }));
    const extra = [];
    if (editando) {
      const mais = document.createElement('button'); mais.type = 'button'; mais.className = 'tecla c-vazia';
      mais.innerHTML = `${svg('mais')}<span class="rotulo">Novo</span>`;
      mais.addEventListener('click', novoBotao); extra.push(mais);
    }
    grade.replaceChildren(...ordenar([...TECLAS, ...meus]).map(tecla), ...extra);
    ajustar();
    const r = $('#deck-resumo');
    if (r && dados) {
      const vis = TECLAS.filter((t) => t.estado && !t.breve && !prefs.ocultos.includes(t.id));
      const caiu = vis.filter((t) => t.estado(dados)[0] === 'erro').map((t) => t.nome);
      const aten = vis.filter((t) => t.estado(dados)[0] === 'alerta').length;
      r.textContent = caiu.length ? `Caiu: ${caiu.join(', ')}` : aten ? `Tudo no ar · ${aten} para olhar` : 'Tudo funcionando';
      r.className = 'deck-resumo ' + (caiu.length ? 'erro' : aten ? 'alerta' : 'ok');
    }
  }
  // Teclas sempre quadradas e centralizadas: acha o número de colunas que deixa a tecla
  // maior possível no espaço da tela. Poucas teclas = teclas grandes; muitas = menores.
  function ajustar() {
    const n = [...grade.children].filter((e) => getComputedStyle(e).display !== 'none').length;
    if (!n) return;
    const gap = innerWidth < 480 ? 10 : 14;
    const W = grade.clientWidth;
    const topo = grade.getBoundingClientRect().top;
    const H = Math.max(200, innerHeight - topo - 44);
    let melhor = { s: 0, c: 1 };
    for (let c = 1; c <= Math.min(n, 8); c += 1) {
      const r = Math.ceil(n / c);
      const t = Math.floor(Math.min((W - gap * (c - 1)) / c, (H - gap * (r - 1)) / r));
      if (t > melhor.s) melhor = { s: t, c };
    }
    const tam = Math.min(melhor.s, 220);
    grade.style.setProperty('--tam', tam + 'px');
    grade.style.gridTemplateColumns = `repeat(${melhor.c}, ${tam}px)`;
    grade.style.gridAutoRows = tam + 'px';
    grade.style.gap = gap + 'px';
  }
  addEventListener('resize', () => ajustar());

  function alternar(id) {
    prefs.ocultos = prefs.ocultos.includes(id) ? prefs.ocultos.filter((x) => x !== id) : [...prefs.ocultos, id];
    if (id.startsWith('meu-') && prefs.ocultos.includes(id) && confirm('Apagar este botão? (Cancelar só esconde)')) {
      prefs.meus = prefs.meus.filter((m) => m.id !== id); prefs.ocultos = prefs.ocultos.filter((x) => x !== id);
    }
    salvar(); desenhar();
  }
  function novoBotao() {
    const nome = (prompt('Nome do botão') || '').trim(); if (!nome) return;
    let link = (prompt('Endereço (ex.: https://… ou /admin/#sacas)') || '').trim(); if (!link) return;
    if (!/^(https?:\/\/|\/)/i.test(link)) link = 'https://' + link;
    const cores = ['azul', 'verde', 'roxo', 'magenta', 'ciano', 'rosa', 'teal', 'ambar'];
    prefs.meus.push({ id: 'meu-' + Date.now(), nome: nome.slice(0, 22), link, cor: cores[prefs.meus.length % cores.length] });
    salvar(); desenhar();
  }
  let arrastado = null;
  function arrastavel(e) {
    e.addEventListener('pointerdown', (ev) => { if (!editando || !e.dataset.id) return; arrastado = e; e.classList.add('arrastando'); e.setPointerCapture(ev.pointerId); });
    e.addEventListener('pointermove', (ev) => {
      if (arrastado !== e) return;
      const alvo = document.elementFromPoint(ev.clientX, ev.clientY); const t = alvo && alvo.closest('.tecla[data-id]');
      if (t && t !== e) { const r = t.getBoundingClientRect(); grade.insertBefore(e, ev.clientX > r.left + r.width / 2 ? t.nextSibling : t); }
    });
    e.addEventListener('pointerup', () => {
      if (arrastado !== e) return; e.classList.remove('arrastando'); arrastado = null;
      prefs.ordem = [...grade.querySelectorAll('.tecla[data-id]')].map((x) => x.dataset.id); salvar();
    });
  }
  function aviso(t) { const a = document.createElement('div'); a.className = 'deck-aviso'; a.textContent = t; document.body.append(a); setTimeout(() => a.remove(), 1800); }

  async function atualizar() {
    try {
      const r = await fetch('/admin/api/servidor', { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok) return;
      dados = await r.json();
      if (!editando) desenhar();
    } catch { const r = $('#deck-resumo'); if (r) { r.textContent = 'Sem conexão com o S23'; r.className = 'deck-resumo erro'; } }
  }
  const bEditar = $('#deck-editar');
  if (bEditar) bEditar.addEventListener('click', () => {
    editando = !editando; document.body.classList.toggle('editando', editando);
    bEditar.setAttribute('aria-pressed', String(editando)); bEditar.textContent = editando ? 'Pronto' : 'Editar';
    const dica = $('#deck-dica'); if (dica) dica.hidden = !editando;
    desenhar();
  });

  // ---------- barra de luz / espectro ----------
  const tela = $('#barra-espectro');
  const ctx2d = tela ? tela.getContext('2d') : null;
  let analisador = null; let audioCtx = null; let quadro = 0; let modoAtual = null; const dadosFreq = new Uint8Array(64);
  function conectarAudio(el) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const fonteAudio = audioCtx.createMediaElementSource(el);
      analisador = audioCtx.createAnalyser(); analisador.fftSize = 128; analisador.smoothingTimeConstant = 0.75;
      fonteAudio.connect(analisador); analisador.connect(audioCtx.destination);
      // Terminou a fala: desliga a saída de som. Aberta à toa, ela deixa um chiado baixo no alto-falante.
      const an = analisador; const soltar = () => { try { fonteAudio.disconnect(); an.disconnect(); } catch { /* já solto */ } setTimeout(() => { if (audioCtx && (!analisador || analisador === an)) audioCtx.suspend().catch(() => {}); }, 120); };
      el.addEventListener('ended', soltar, { once: true }); el.addEventListener('pause', () => { if (!el.ended) soltar(); }, { once: true });
    } catch { analisador = null; }
  }
  // Barra mexendo com o som do microfone: dá para ver se ele está ouvindo.
  function analisar(an) { analisador = an || null; }
  function desenharEspectro(t) {
    if (!ctx2d) return;
    const dpr = window.devicePixelRatio || 1; const w = tela.clientWidth; const h = tela.clientHeight;
    if (tela.width !== Math.round(w * dpr)) { tela.width = Math.round(w * dpr); tela.height = Math.round(h * dpr); }
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0); ctx2d.clearRect(0, 0, w, h);
    const n = Math.min(72, Math.floor(w / 4)); const passo = w / n; const larg = 1.5;
    ctx2d.fillStyle = '#8A90A0';
    if (analisador) analisador.getByteFrequencyData(dadosFreq);
    for (let i = 0; i < n; i += 1) {
      // espelhado do centro para as pontas, como um equalizador
      const k = Math.abs(i - (n - 1) / 2) / (n / 2);
      let v;
      if (analisador) v = dadosFreq[Math.min(dadosFreq.length - 1, Math.floor(k * 44))] / 255;
      else if (modoAtual === 'falando') v = 0.35 + 0.45 * Math.abs(Math.sin(t / 140 + i * 0.9)) * (1 - k * 0.6);
      else if (modoAtual === 'ouvindo') v = 0.25 + 0.2 * Math.sin(t / 300 + k * 3);
      else v = 0.18 + 0.12 * Math.sin(t / 220 + i * 0.5);
      const bh = Math.max(3, v * h);
      const x = i * passo + (passo - larg) / 2; const y = (h - bh) / 2;
      ctx2d.beginPath(); ctx2d.rect(x, y, larg, bh); ctx2d.fill();
    }
    quadro = requestAnimationFrame(desenharEspectro);
  }
  function modo(m) {
    modoAtual = m;
    document.body.classList.toggle('barra-ativa', !!m);
    cancelAnimationFrame(quadro);
    if (m && ctx2d && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) quadro = requestAnimationFrame(desenharEspectro);
    if (m !== 'falando') analisador = null;
  }

  window.GoBoxDeck = { atualizar, modo, conectarAudio, analisar };
  desenhar(); atualizar(); setInterval(atualizar, 20_000);
}());
