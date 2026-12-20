'use strict';
// GoBox Deck: teclas grandes com luz de status (verde = ok, amarelo = atenção, vermelho = caiu).
// Para virar tecla, uma função nova só precisa entrar em STATUS ou APPS abaixo.
(function () {
  const $ = (s) => document.querySelector(s);
  const CHAVE = 'gobox-deck-v1';
  let prefs = { ocultos: [], ordem: [], meus: [] };
  try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem(CHAVE) || '{}') }; } catch { /* sem armazenamento */ }
  const salvar = () => { try { localStorage.setItem(CHAVE, JSON.stringify(prefs)); } catch { /* sem armazenamento */ } };
  let dados = null;
  let editando = false;

  function ha(iso) {
    if (!iso) return 'nunca';
    const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (min < 1) return 'agora'; if (min < 60) return `há ${min} min`;
    const h = Math.floor(min / 60); return h < 24 ? `há ${h} h` : `há ${Math.floor(h / 24)} d`;
  }
  const svc = (d, nome) => (d.servicos || []).find((s) => s.nome === nome);
  const fonte = (d, re) => (d.fontes || []).find((f) => re.test(f.id) || re.test(f.nome));
  const SIT = { atualizado: 'ok', desatualizado: 'alerta', falhou: 'erro', sem_dados: 'alerta' };
  function deServico(d, nome, ok) {
    const s = svc(d, nome);
    if (!s) return ['alerta', 'sem informação'];
    return s.online ? ['ok', ok || `no ar ${ha(s.desde)}`] : ['erro', `CAIU (${s.situacao})`];
  }
  function deFonte(d, re) {
    const f = fonte(d, re);
    if (!f) return ['alerta', 'sem dados'];
    const sessao = f.erro && /sess[aã]o|login/i.test(f.erro);
    return [SIT[f.situacao] || 'alerta', sessao ? 'Login expirou' : f.erro ? 'Falhou' : `lido ${ha(f.ultima)}`];
  }

  // ---------- teclas de status ----------
  const STATUS = [
    { id: 'site', icone: '🌐', nome: 'Site', link: '/', estado: (d) => deServico(d, 'gobox-site') },
    { id: 'whatsapp', icone: '💬', nome: 'Robô WhatsApp', estado: (d) => {
      const s = svc(d, 'robo');
      if (s && !s.online) return ['erro', 'robô parado'];
      if (!d.whatsapp) return ['alerta', 'sem informação'];
      if (d.whatsapp.precisaQr) return ['erro', 'precisa escanear o QR'];
      return d.whatsapp.conectado ? ['ok', `conectado ${ha(d.whatsapp.em)}`] : ['erro', 'desconectado'];
    } },
    { id: 'ip', icone: '📡', nome: 'Endereço público', copiar: true, estado: (d) => {
      const [c] = deServico(d, 'tunel');
      return d.enderecoPublico && c === 'ok' ? ['ok', 'toque para copiar o link'] : ['erro', 'túnel fora do ar'];
    } },
    { id: 'shopee', icone: '🟧', nome: 'Shopee SPX', estado: (d) => deFonte(d, /shopee/i) },
    { id: 'ml', icone: '🟨', nome: 'ML Places', estado: (d) => deFonte(d, /^ml$|places|mercado/i) },
    { id: 'correios', icone: '📮', nome: 'Correios', estado: (d) => deFonte(d, /correios/i) },
    { id: 'sacas', icone: '👜', nome: 'Sacas ML', link: '/admin/#sacas', estado: (d) => (d.sacas ? (d.sacas.falhas ? ['erro', `${d.sacas.falhas} aviso(s) falharam`] : ['ok', `${d.sacas.envios} hoje · avisos em dia`]) : ['alerta', 'sem dados']) },
    { id: 'navegador', icone: '🧭', nome: 'Navegador portais', estado: (d) => deServico(d, 'navegador') },
    { id: 'bateria', icone: '🔋', nome: 'Bateria S23', estado: (d) => {
      const b = d.bateria; if (!b) return ['alerta', 'sem Termux:API'];
      const t = b.temperatura != null ? ` · ${Math.round(b.temperatura)} °C` : '';
      if (b.temperatura >= 45) return ['erro', `QUENTE${t}`];
      if (!b.carregando && b.nivel < 30) return ['erro', `${b.nivel}% fora da tomada`];
      return [b.carregando ? 'ok' : 'alerta', `${b.nivel}% ${b.carregando ? 'na tomada' : 'fora da tomada'}${t}`];
    } },
    { id: 'monitor', icone: '🔔', nome: 'Alertas', estado: (d) => deServico(d, 'monitor', 'avisos ligados') },
    { id: 'loja', icone: '🛍️', nome: 'Loja Shopee', breve: true, estado: () => ['', 'em breve (passo 6.1)'] }
  ];

  // ---------- teclas de apps e funções ----------
  const APPS = [
    { id: 'gobox', icone: '🎙️', nome: 'Go Box', info: 'assistente de voz', link: '/admin/assistente.html', cor: 'laranja' },
    { id: 'faturamento', icone: '📊', nome: 'Faturamento', info: (d) => d.negocio && d.negocio.ganhoHoje != null ? `hoje ${brl(d.negocio.ganhoHoje)}` : '', link: '/admin/#financeiro', dinheiro: true },
    { id: 'entregas', icone: '🛵', nome: 'Entregadores', info: (d) => d.negocio && d.negocio.rota ? `${d.negocio.rota.entregues}/${d.negocio.rota.levados} entregues` : '', link: '/admin/#entregas' },
    { id: 'pacotes', icone: '📦', nome: 'Pacotes', info: (d) => d.negocio && d.negocio.naAgencia != null ? `${d.negocio.naAgencia} na agência` : '', link: '/admin/#pacotes' },
    { id: 'ponto', icone: '⏱️', nome: 'Ponto', link: '/admin/#ponto' },
    { id: 'notas', icone: '🧾', nome: 'Notas', link: '/admin/#notas' },
    { id: 'hoje', icone: '📱', nome: 'Hoje', info: 'resumo do dia', link: '/admin/servidor.html', cor: 'claro' },
    { id: 'consulta', icone: '🔎', nome: 'Consulta', info: 'site dos clientes', link: '/', cor: 'claro' },
    { id: 'painel', icone: '☰', nome: 'Painel', link: '/admin/', cor: 'claro' }
  ];
  const brl = (v) => (localStorage.getItem('gobox-oculto') === '1' ? 'R$ ••' : (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));

  function tecla(t, tipo) {
    const ehLink = !!t.link && !editando;
    const e = document.createElement(ehLink ? 'a' : 'button');
    if (ehLink) e.href = t.link; else e.type = 'button';
    e.dataset.id = t.id;
    let cls = 'tecla';
    let info = typeof t.info === 'function' ? (dados ? t.info(dados) : '') : (t.info || '');
    if (tipo === 'status') {
      const [c, txt] = dados ? t.estado(dados) : ['', 'carregando…'];
      cls += ` ${c}`; info = txt; if (t.breve) cls += ' breve';
    } else cls += ` app ${t.cor || ''}`;
    if (prefs.ocultos.includes(t.id)) cls += ' escondido';
    e.className = cls;
    const icone = document.createElement('span'); icone.className = 'icone'; icone.textContent = t.icone;
    const base = document.createElement('span');
    const nome = document.createElement('span'); nome.className = 'nome'; nome.textContent = t.nome;
    const inf = document.createElement('span'); inf.className = 'info'; inf.textContent = info;
    base.append(nome, inf);
    e.append(icone, base);
    if (tipo === 'status') { const l = document.createElement('span'); l.className = 'luz'; e.append(l); }
    e.setAttribute('aria-label', `${t.nome}: ${info}`);
    e.addEventListener('click', (ev) => {
      if (editando) { ev.preventDefault(); alternar(t.id); return; }
      if (t.copiar && dados && dados.enderecoPublico) { navigator.clipboard && navigator.clipboard.writeText(dados.enderecoPublico); aviso('Link copiado'); }
      if (navigator.vibrate) navigator.vibrate(12);
    });
    arrastavel(e);
    return e;
  }
  function ordenar(lista) {
    const pos = (id) => { const i = prefs.ordem.indexOf(id); return i < 0 ? 999 : i; };
    return lista.map((t, i) => [t, i]).sort((a, b) => pos(a[0].id) - pos(b[0].id) || a[1] - b[1]).map((x) => x[0]);
  }
  function desenhar() {
    $('#grade-status').replaceChildren(...ordenar(STATUS).map((t) => tecla(t, 'status')));
    const meus = prefs.meus.map((m) => ({ ...m, cor: 'claro' }));
    const mais = document.createElement('button');
    mais.type = 'button'; mais.className = 'tecla mais'; mais.innerHTML = '<span class="icone">＋</span><span class="nome">Novo botão</span>';
    mais.addEventListener('click', () => { $('#novo').hidden = false; $('#novo-icone').focus(); });
    $('#grade-apps').replaceChildren(...ordenar([...APPS, ...meus]).map((t) => tecla(t, 'app')), mais);
    if (dados) {
      const prob = STATUS.filter((t) => !prefs.ocultos.includes(t.id) && t.estado(dados)[0] === 'erro').map((t) => t.nome);
      const aten = STATUS.filter((t) => !prefs.ocultos.includes(t.id) && t.estado(dados)[0] === 'alerta').length;
      const r = $('#resumo');
      r.textContent = prob.length ? `Caiu: ${prob.join(', ')}` : aten ? `Tudo no ar · ${aten} para olhar` : 'Tudo funcionando';
      r.className = 'deck-resumo ' + (prob.length ? 'erro' : aten ? 'alerta' : 'ok');
    }
  }
  function alternar(id) {
    prefs.ocultos = prefs.ocultos.includes(id) ? prefs.ocultos.filter((x) => x !== id) : [...prefs.ocultos, id];
    if (id.startsWith('meu-') && prefs.ocultos.includes(id) && confirm('Apagar este botão seu? (Cancelar só esconde)')) {
      prefs.meus = prefs.meus.filter((m) => m.id !== id); prefs.ocultos = prefs.ocultos.filter((x) => x !== id);
    }
    salvar(); desenhar();
  }
  // Arrastar para reordenar (só no modo editar).
  let arrastado = null;
  function arrastavel(e) {
    e.addEventListener('pointerdown', (ev) => { if (!editando) return; arrastado = e; e.classList.add('arrastando'); e.setPointerCapture(ev.pointerId); });
    e.addEventListener('pointermove', (ev) => {
      if (!arrastado || arrastado !== e) return;
      const alvo = document.elementFromPoint(ev.clientX, ev.clientY);
      const t = alvo && alvo.closest('.tecla');
      if (t && t !== e && t.parentNode === e.parentNode && !t.classList.contains('mais')) {
        const r = t.getBoundingClientRect();
        e.parentNode.insertBefore(e, ev.clientX > r.left + r.width / 2 ? t.nextSibling : t);
      }
    });
    e.addEventListener('pointerup', () => {
      if (arrastado !== e) return;
      e.classList.remove('arrastando'); arrastado = null;
      prefs.ordem = [...document.querySelectorAll('.deck-grade .tecla[data-id]')].map((x) => x.dataset.id); salvar();
    });
  }
  function aviso(t) { const a = document.createElement('div'); a.className = 'deck-aviso'; a.textContent = t; document.body.append(a); setTimeout(() => a.remove(), 1800); }

  async function carregar() {
    const r = await fetch('/admin/api/servidor', { credentials: 'same-origin' });
    if (r.status === 401) { $('#deck').hidden = true; $('#login').hidden = false; $('#resumo').textContent = 'Entre para ver o Deck'; return; }
    if (!r.ok) throw new Error('O servidor respondeu ' + r.status);
    dados = await r.json();
    $('#login').hidden = true; $('#deck').hidden = false;
    if (!editando) desenhar();
  }
  function rodar() { carregar().catch(() => { const r = $('#resumo'); r.textContent = 'Sem conexão com o S23'; r.className = 'deck-resumo erro'; }); }

  $('#login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await fetch('/admin/api/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: $('#usuario').value, senha: $('#senha').value }) });
    if (!r.ok) { $('#erro-login').textContent = (await r.json().catch(() => ({}))).erro || 'Não entrou.'; return; }
    rodar();
  });
  $('#atualizar').addEventListener('click', rodar);
  $('#editar').addEventListener('click', () => {
    editando = !editando;
    document.body.classList.toggle('editando', editando);
    $('#editar').setAttribute('aria-pressed', String(editando));
    $('#dica-editar').hidden = !editando;
    desenhar();
  });
  $('#novo-cancelar').addEventListener('click', () => { $('#novo').hidden = true; });
  $('#novo').addEventListener('submit', (e) => {
    e.preventDefault();
    let link = $('#novo-link').value.trim();
    if (!/^(https?:\/\/|\/)/i.test(link)) link = 'https://' + link;
    prefs.meus.push({ id: 'meu-' + Date.now(), icone: $('#novo-icone').value.trim() || '⭐', nome: $('#novo-nome').value.trim(), link });
    salvar(); e.target.reset(); $('#novo').hidden = true; desenhar();
  });
  desenhar(); rodar(); setInterval(rodar, 20_000);
}());
