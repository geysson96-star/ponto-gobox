'use strict';
/* global L */
// Mapa ao vivo dos entregadores. Os dados chegam por uma conexão só (WebSocket).
(function () {
  const EQUIPE = location.pathname.startsWith('/equipe/'); const RAIZ = EQUIPE ? '/equipe' : '/admin';
  const $ = (s) => document.querySelector(s); if (EQUIPE) { document.body.classList.add('equipe'); $('h1').textContent = 'Entregadores'; }
  const el = (tag, at = {}, ...f) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(at)) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v); } for (const x of f.flat()) if (x != null && x !== false) e.append(x); return e; };
  const hora = (ms) => (ms ? new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
  const ha = (ms) => { const m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 1 ? 'agora' : m < 60 ? `há ${m} min` : `há ${Math.floor(m / 60)} h ${m % 60} min`; };
  async function api(c, o = {}) {
    if (o.body) o = { ...o, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o.body) };
    const r = await fetch(`${RAIZ}/api/rastreio${c}`, { cache: 'no-store', credentials: 'same-origin', ...o }); const d = await r.json().catch(() => ({}));
    if (r.status === 401 && EQUIPE) { window.top.location.href = '/equipe/'; window.top.location.reload(); } else if (r.status === 401) { window.top.location.href = '/admin/#monitoramento'; window.top.location.reload(); }
    if (!r.ok) throw new Error(d.erro || 'Não deu certo. Tente de novo.'); return d;
  }

  const mapa = L.map('mapa', { zoomControl: true }).setView([-11.1839, -37.9983], 14);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(mapa);
  mapa.attributionControl.setPrefix(false);
  const camadaRota = L.layerGroup().addTo(mapa); const camadaMotos = L.layerGroup().addTo(mapa); const camadaBase = L.layerGroup().addTo(mapa);
  const CORES = ['#FF1F06', '#0B63C5', '#8E24AA', '#C2185B', '#00838F', '#5D4037', '#3949AB', '#9E6A00'];
  // sel: id de quem está sendo visto; 'todos' = todo mundo no mesmo mapa.
  const motos = new Map(); const linhas = new Map(); const pontos = new Map(); let d = null; let sel = null; let enquadrado = ''; let assinatura = ''; let marcando = false; let pedido = 0; let seguindo = true;
  const vendo = () => $('#dia').value || (d && d.dia); const deHoje = () => d && vendo() === d.dia;
  const itens = () => [...d.aparelhos, ...d.semApp].sort((a, b) => Boolean(b.rota) - Boolean(a.rota) || Boolean(b.ponto) - Boolean(a.ponto) || nome(a).localeCompare(nome(b), 'pt-BR'));
  const nome = (a) => (a.quem ? a.quem.nome : a.dono || a.nome);
  const vistos = () => (sel === 'todos' ? itens().filter((a) => a.quem) : itens().filter((a) => a.id === sel));
  const pessoaDe = (a) => (a.quem ? a.quem.id : (d.pessoas.find((p) => p.nome === a.dono) || {}).id);
  // Cor fixa por pessoa (pela ordem do cadastro), para não trocar quando a lista muda.
  const corDe = (a) => { const i = d.pessoas.findIndex((p) => p.id === pessoaDe(a)); return CORES[(i < 0 ? 0 : i) % CORES.length]; };
  const cor = (a) => (sel === 'todos' ? corDe(a) : '#FF1F06');

  // ---------- desenho ----------
  function situacao(a) {
    if (a.semApp) return ['Sem GPS', 'alerta'];
    const al = d.alertas.find((x) => x.aparelho === a.id && !x.fim); if (al) return [al.titulo[0].toUpperCase() + al.titulo.slice(1), 'erro'];
    if (!a.ligado) return ['Aguardando instalação', ''];
    if (!a.online) return [a.rota ? 'Sem conexão' : 'Desconectado', a.rota ? 'erro' : ''];
    if (a.modo === 'pessoal' && !a.servico) return ['Fora de serviço', ''];
    if (!a.quem) return ['Ninguém escolhido', '']; if (!a.aceito) return ['Falta aceitar o termo', 'alerta'];
    if (!a.rastreando) return ['Fora do horário', '']; return a.rota ? ['Em rota', 'ok'] : ['Disponível', 'ok'];
  }
  function lista() {
    const box = $('#lista'); const l = itens();
    if (!l.length) { box.replaceChildren(el('p', { class: 'mt-vazio' }, 'Ninguém com rota hoje. Quem pegar rota no Mercado Livre aparece aqui sozinho. ' + (EQUIPE ? 'Para entregas da agência, toque em “Lançar rota”.' : 'Para ver o GPS, toque em “Aparelhos” e gere o código do celular.'))); return; }
    const com = l.filter((a) => a.quem);
    box.replaceChildren(...(com.length > 1 ? [el('button', { type: 'button', class: 'mt-pessoa todos', 'aria-pressed': String(sel === 'todos'), onclick: () => escolher('todos') }, el('strong', {}, 'Ver todos no mapa'), el('span', { class: 'mt-selo' }, String(com.length)))] : []), ...l.map((a) => {
      const [t, c] = situacao(a); const m = a.ml; const feito = m ? m.entregues + m.falhas : 0; const total = feito + (m ? m.pendentes : 0);
      const ponta = el('i', { class: 'mt-cor' }); ponta.style.background = corDe(a); const barra = el('i'); barra.style.width = `${total ? Math.round(100 * feito / total) : 0}%`;
      return el('button', { type: 'button', class: 'mt-pessoa', 'aria-pressed': String(sel === a.id), onclick: () => escolher(a.id) },
        el('span', { class: 'mt-pessoa-topo' }, el('strong', {}, sel === 'todos' && a.quem ? ponta : null, nome(a)), el('span', { class: `mt-selo ${c}` }, t)),
        total ? el('span', { class: 'mt-linha' }, `${m.entregues} de ${total} entregues${m.falhas ? ` · ${m.falhas} não entregue(s)` : ''}`) : a.quem ? el('span', { class: 'mt-linha' }, 'Sem rota hoje') : null,
        total ? el('span', { class: 'mt-barra' }, barra) : null,
        el('span', { class: 'mt-linha' }, a.semApp ? 'Celular ainda não conectado' : [a.ponto ? `${Math.round((a.ponto.vel || 0) * 3.6)} km/h · ${ha(a.ponto.em)}` : null, a.paradoDesde && Date.now() - a.paradoDesde > 120000 ? `parado ${ha(a.paradoDesde)}` : null, a.bateria != null ? `bateria ${a.bateria}%` : null].filter(Boolean).join(' · ')));
    }));
  }
  function alertas(l, vazio) {
    $('#t-alertas').textContent = deHoje() ? 'Alertas de hoje' : 'Alertas do dia';
    $('#alertas').replaceChildren(...(l.length ? l.map((x) => el('li', { class: x.fim ? '' : 'aberto' }, el('button', { type: 'button', onclick: () => { if (x.lat != null) { seguir(false); mapa.setView([x.lat, x.lng], 17); } } },
      el('strong', {}, `${x.nome ? `${x.nome}: ` : ''}${x.titulo}`), el('small', {}, `${hora(x.inicio)}${x.fim && x.fim - x.inicio > 60000 ? ` às ${hora(x.fim)}` : ''} · ${x.texto}`)))) : [el('li', { class: 'mt-vazio' }, vazio)]));
  }
  function desenharMotos() {
    const vivos = new Set();
    if (deHoje()) for (const a of vistos()) {
      if (!a.ponto || !a.quem) continue; vivos.add(a.id); let k = motos.get(a.id);
      if (!k) { k = L.marker([a.ponto.lat, a.ponto.lng], { icon: L.divIcon({ className: '', html: '<div class="mt-moto"></div>', iconSize: [22, 22] }), zIndexOffset: 1000, title: a.quem.nome }).addTo(camadaMotos); k.on('click', () => escolher(a.id)); k.bindTooltip(a.quem.nome, { permanent: true, direction: 'top', offset: [0, -14] }); motos.set(a.id, k); }
      k.setLatLng([a.ponto.lat, a.ponto.lng]); k.setTooltipContent(a.quem.nome); const e = k.getElement();
      if (e) { const c = a.online && a.rastreando ? cor(a) : '#77777C'; e.firstChild.style.background = c; e.firstChild.style.boxShadow = `0 0 0 2px ${c}, 0 2px 8px rgba(0,0,0,.4)`; }
    }
    for (const [id, k] of motos) if (!vivos.has(id)) { k.remove(); motos.delete(id); }
  }
  function desenharRotas(l) {
    const s = JSON.stringify([sel, vendo(), l.map(([a, ml]) => [a.id, cor(a), ml && ml.paradas])]); if (s === assinatura) return; assinatura = s; camadaRota.clearLayers();
    for (const [a, ml] of l) for (const p of (ml ? ml.paradas : [])) {
      const k = L.marker([p.lat, p.lng], { icon: L.divIcon({ className: '', html: `<div class="mt-pino ${['entregue', 'falhou'].includes(p.status) ? p.status : ''}">${Number(p.seq) || ''}</div>`, iconSize: [24, 24] }) })
        .bindPopup(el('div', {}, el('strong', {}, `${nome(a)} · parada ${p.seq}`), el('br'), ...(p.nome ? [p.nome, el('br')] : []), `${p.bairro || 'Bairro não informado'} · ${p.pacotes} pacote(s) · ${{ entregue: 'entregue', falhou: 'não entregue', pendente: 'pendente' }[p.status]}${p.baixaEm ? ` às ${hora(p.baixaEm)}${p.soNoApp && !/:t\d+$/.test(p.chave) ? ' (só no app da GoBox)' : ''}` : p.passou ? ` · passou às ${hora(p.passou)}` : ''}${p.original && p.original !== p.seq ? ` · nº ${p.original} na lista original` : ''}`)).addTo(camadaRota);
      const e = k.getElement().firstChild; e.style.width = '24px'; e.style.height = '24px'; if (sel === 'todos' && p.status === 'pendente') e.style.background = corDe(a);
    }
    $('#leg-pend i').hidden = sel === 'todos'; $('#leg-pend span').textContent = sel === 'todos' ? 'Pendente: cor de cada pessoa' : 'Pendente'; $('#leg-cam').hidden = sel === 'todos';
  }
  function base() { camadaBase.clearLayers(); if (d.config.base) L.marker([d.config.base.lat, d.config.base.lng], { icon: L.divIcon({ className: '', html: '<div class="mt-base"></div>', iconSize: [34, 34] }), title: 'GoBox' }).addTo(camadaBase); }
  function enquadrar(rotas) {
    const k = `${sel}|${vendo()}`; const p = [...(deHoje() ? vistos().filter((a) => a.ponto).map((a) => [a.ponto.lat, a.ponto.lng]) : []), ...[...pontos.values()].flat().map((x) => [x.lat, x.lng]), ...rotas.flatMap(([, ml]) => (ml ? ml.paradas.map((x) => [x.lat, x.lng]) : []))];
    if (enquadrado === k || !p.length) return; enquadrado = k; mapa.fitBounds(L.latLngBounds(p).pad(0.12), { maxZoom: 16, animate: false });
  }
  // Uma pessoa em rota: se ela sair da parte visível, o mapa vai atrás. Arrastar o mapa solta.
  function seguir(v) { seguindo = v; $('#seguir').setAttribute('aria-pressed', String(v)); $('#seguir').textContent = v ? 'Seguindo' : 'Seguir'; if (v) acompanhar(true); }
  function acompanhar(ja) {
    const a = d && deHoje() && sel !== 'todos' && itens().find((x) => x.id === sel); $('#seguir').hidden = !(a && a.ponto);
    if (!a || !a.ponto || !seguindo) return; const p = [a.ponto.lat, a.ponto.lng]; if (ja || !mapa.getBounds().pad(-0.12).contains(p)) mapa.panTo(p);
  }
  $('#seguir').addEventListener('click', () => seguir(!seguindo)); mapa.on('dragstart', () => seguir(false));
  function tudo() {
    if (!d) return; if (!$('#dia').value) $('#dia').value = d.dia; $('#dia').max = d.dia;
    if (sel && sel !== 'todos' && !itens().some((a) => a.id === sel)) { const antes = sel; sel = null; const q = d.aparelhos.find((a) => a.quem && `r:${a.quem.id}` === antes); if (q) return escolher(q.id); }
    if (!sel) { const l = itens(); const r = l.filter((a) => a.rota || a.ponto); const alvo = r.length > 1 ? 'todos' : (r[0] || l.find((a) => a.quem) || l[0] || {}).id; if (alvo) return escolher(alvo); if (d.config.base && !enquadrado) { enquadrado = 'base'; mapa.setView([d.config.base.lat, d.config.base.lng], 15); } }
    lista(); desenharMotos(); base();
    if (deHoje()) { alertas(d.alertas, 'Nenhum alerta. Tudo certo por enquanto.'); const r = vistos().map((a) => [a, a.ml]); desenharRotas(r); }
    acompanhar(); if ($('#d-aparelhos').open) aparelhos(); if ($('#d-pessoas').open && document.activeElement.tagName !== 'SELECT') listaPessoas(); if ($('#d-rota').open && !['SELECT', 'INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) telaRota();
  }
  const tracar = (a) => { let k = linhas.get(a.id); if (!k) { k = L.polyline([], { weight: 5, opacity: 0.85 }).addTo(mapa); linhas.set(a.id, k); } k.setStyle({ color: cor(a) }); k.setLatLngs((pontos.get(a.id) || []).map((p) => [p.lat, p.lng])); };
  async function carregarTrajeto() {
    const n = ++pedido; for (const k of linhas.values()) k.remove(); linhas.clear(); pontos.clear(); const res = $('#resumo') || el('p', { id: 'resumo', class: 'mt-vazio' }); $('#lista').after(res); res.textContent = '';
    try {
      const l = (await Promise.all(vistos().map(async (a) => { const p = pessoaDe(a); return p ? [a, await api(`/trajeto?dia=${vendo()}&pessoa=${encodeURIComponent(p)}`)] : null; }))).filter(Boolean); if (n !== pedido) return;
      for (const [a, t] of l) { pontos.set(a.id, t.pontos); tracar(a); }
      const r = l.map(([a, t]) => [a, t.ml]); desenharRotas(r); enquadrar(r);
      if (!deHoje()) alertas(l.flatMap(([a, t]) => t.alertas.map((x) => ({ ...x, nome: nome(a) }))).sort((x, y) => y.inicio - x.inicio), 'Nenhum alerta neste dia.');
      if (l.length === 1) { const s = l[0][1].resumo; res.textContent = s.inicio ? `${s.km.toLocaleString('pt-BR')} km · das ${hora(s.inicio)} às ${hora(s.fim)} · ${s.paradas ? `${s.paradas} parada(s) de 3 min ou mais, ${s.paradoMin} min no total` : 'nenhuma parada longa'}` : l[0][0].semApp ? `O GPS aparece quando o celular dele estiver com o app GoBox Entregador.${EQUIPE ? '' : ' Gere o código em “Aparelhos”.'}` : 'Sem trajeto registrado neste dia.'; }
      acompanhar();
    } catch (e) { if (n === pedido) $('#ligacao').textContent = e.message; }
  }
  function escolher(id) { sel = id; assinatura = ''; enquadrado = ''; seguindo = true; $('#seguir').setAttribute('aria-pressed', 'true'); $('#seguir').textContent = 'Seguindo'; tudo(); carregarTrajeto(); }
  $('#dia').addEventListener('change', () => { assinatura = ''; enquadrado = ''; tudo(); carregarTrajeto(); });

  // ---------- ao vivo ----------
  let espera = 1000; let ws;
  function ligar() {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${RAIZ}/rastreio-ws`);
    ws.onopen = () => { espera = 1000; $('#ligacao').textContent = 'Ao vivo'; $('#ligacao').classList.add('ok'); if (sel) carregarTrajeto(); };
    ws.onmessage = (m) => {
      const o = JSON.parse(m.data);
      if (o.t === 'estado') { d = o; tudo(); }
      if (o.t === 'p' && d) {
        const a = d.aparelhos.find((x) => x.id === o.id); if (!a || !a.quem) return; a.ponto = o.l[o.l.length - 1]; if (!deHoje() || !vistos().includes(a)) return;
        const l = pontos.get(a.id) || []; l.push(...o.l); l.sort((x, y) => x.em - y.em); pontos.set(a.id, l); tracar(a); desenharMotos(); acompanhar();
      }
    };
    ws.onclose = () => { $('#ligacao').textContent = 'Reconectando…'; $('#ligacao').classList.remove('ok'); setTimeout(ligar, espera); espera = Math.min(60000, espera * 2); };
  }
  ligar(); setInterval(() => { if (d) lista(); }, 30000);

  // ---------- aparelhos ----------
  for (const b of document.querySelectorAll('[data-fechar]')) b.addEventListener('click', () => b.closest('dialog').close());
  const modo = () => document.querySelector('[name="modo"]:checked').value;
  for (const r of document.querySelectorAll('[name="modo"]')) r.addEventListener('change', () => { $('#n-quem').hidden = modo() !== 'pessoal'; });
  function mostrarCodigo(c, nome) {
    const link = `${location.origin}/app/`;
    $('#codigo').hidden = false; $('#codigo').replaceChildren(`Código de “${nome}” (vale 15 minutos):`, el('b', {}, `${c.slice(0, 4)} ${c.slice(4)}`), el('ol', {}, el('li', {}, 'No celular, abra ', el('a', { href: link, target: '_blank', rel: 'noopener' }, link)), el('li', {}, 'Baixe e instale o GoBox Entregador'), el('li', {}, 'Digite este código no app')));
    $('#codigo').scrollIntoView({ block: 'nearest' });
  }
  function aparelhos() {
    $('#aparelhos').replaceChildren(...(d.aparelhos.length ? d.aparelhos.map((a) => el('li', {}, el('strong', {}, a.nome), el('span', {}, `${a.modo === 'agencia' ? 'Da agência' : `Pessoal de ${a.dono || 'entregador'}`} · ${a.ligado ? (a.online ? 'conectado' : a.visto ? `visto ${ha(a.visto)}` : 'desconectado') : 'ainda não instalado'}${a.versao ? ` · versão ${a.versao}${d.apk && a.versao < d.apk.v ? ' (vai atualizar)' : ''}` : ''}`),
      el('div', {}, el('button', { type: 'button', class: 'mt-btn', onclick: async () => { try { mostrarCodigo((await api(`/aparelhos/${a.id}/codigo`, { method: 'POST' })).codigo, a.nome); } catch (e) { $('#n-erro').textContent = e.message; } } }, 'Novo código'),
        el('button', { type: 'button', class: 'mt-btn perigo', onclick: async () => { if (!confirm(`Remover “${a.nome}”? O app desse celular para de funcionar. Os trajetos já guardados continuam.`)) return; try { await api(`/aparelhos/${a.id}`, { method: 'DELETE' }); } catch (e) { $('#n-erro').textContent = e.message; } } }, 'Remover')))) : [el('li', {}, 'Nenhum celular cadastrado.')]));
  }
  $('#abrir-aparelhos').addEventListener('click', () => { if (!d) return; $('#codigo').hidden = true; $('#n-erro').textContent = ''; $('#n-pessoa').replaceChildren(...d.pessoas.map((p) => el('option', { value: p.id }, p.nome))); aparelhos(); $('#d-aparelhos').showModal(); });
  $('#f-novo').addEventListener('submit', async (ev) => {
    ev.preventDefault(); $('#n-erro').textContent = '';
    try { const nome = $('#n-nome').value; const r = await api('/aparelhos', { method: 'POST', body: { nome, modo: modo(), pessoa: modo() === 'pessoal' ? $('#n-pessoa').value : null } }); mostrarCodigo(r.codigo, nome); $('#n-nome').value = ''; } catch (e) { $('#n-erro').textContent = e.message; }
  });

  // ---------- entregadores ----------
  const opcoes = (atual, padrao) => [el('option', { value: '' }, padrao), ...d.motoristas.map((m) => el('option', { value: m, selected: m === atual }, m))];
  function listaPessoas() {
    $('#pessoas').replaceChildren(...(d.pessoas.length ? d.pessoas.map((p) => el('li', {}, el('strong', {}, p.nome), el('label', { class: 'mt-campo' }, 'Rota do Mercado Livre', el('select', { onchange: async (ev) => { try { await api(`/pessoas/${p.id}/rota`, { method: 'PUT', body: { rota: ev.target.value || null } }); } catch (e) { $('#p-erro').textContent = e.message; } } }, opcoes(p.rota, p.ml ? `A dele (${p.ml})` : 'Nenhuma, só o GPS'))))) : [el('li', {}, 'Nenhum entregador ainda.')]));
  }
  $('#abrir-pessoas').addEventListener('click', () => { if (!d) return; $('#p-erro').textContent = ''; $('#p-rota').replaceChildren(...opcoes(null, 'Nenhuma, só o GPS')); listaPessoas(); $('#d-pessoas').showModal(); });
  $('#f-pessoa').addEventListener('submit', async (ev) => { ev.preventDefault(); $('#p-erro').textContent = ''; try { await api('/pessoas', { method: 'POST', body: { nome: $('#p-nome').value, rota: $('#p-rota').value || null } }); $('#p-nome').value = ''; $('#p-rota').value = ''; } catch (e) { $('#p-erro').textContent = e.message; } });

  // ---------- lançar rota ----------
  const origem = () => document.querySelector('[name="origem"]:checked').value;
  function telaRota() {
    const ag = origem() === 'agencia'; $('#r-ml').hidden = ag; $('#r-agencia').hidden = !ag; $('#r-lancar').textContent = ag ? 'Lançar rota' : 'Salvar'; const p = d.pessoas.find((x) => x.id === $('#r-pessoa').value); if (!p) return;
    $('#r-rota').replaceChildren(...opcoes(p.rota, p.ml ? `A dele (${p.ml})` : 'Nenhuma, só o GPS'));
    const a = itens().find((x) => x.quem && x.quem.id === p.id); const l = ((a && a.ml && a.ml.paradas) || []).filter((x) => x.avulsa);
    $('#r-atuais').replaceChildren(...(l.length ? [el('h3', {}, `Já lançadas hoje (${l.length})`), el('ul', { class: 'mt-aparelhos' }, l.map((x) => el('li', { class: 'mt-atual' }, el('span', {}, x.nome ? el('strong', {}, x.nome) : null, x.nome ? el('br') : null, x.bairro || 'Sem endereço'), x.status === 'pendente' ? el('button', { type: 'button', class: 'mt-btn perigo', onclick: async () => { if (!confirm(`Tirar a parada de ${x.nome || x.bairro || 'sem nome'} da rota?`)) return; try { await api(`/rotas/${x.avulsa}`, { method: 'DELETE' }); } catch (e) { $('#r-erro').textContent = e.message; } } }, 'Tirar') : el('span', { class: 'mt-selo ok' }, x.status === 'entregue' ? 'Entregue' : 'Não entregue'))))] : []));
  }
  $('#abrir-rota').addEventListener('click', () => {
    if (!d) return; $('#r-erro').textContent = ''; $('#r-status').textContent = d.pessoas.length ? '' : 'Nenhum entregador cadastrado. O administrador precisa adicionar primeiro.';
    $('#r-pessoa').replaceChildren(...d.pessoas.map((p) => el('option', { value: p.id, selected: Boolean(sel && sel !== 'todos' && itens().some((a) => a.id === sel && a.quem && a.quem.id === p.id)) }, p.nome))); telaRota(); $('#d-rota').showModal();
  });
  $('#r-pessoa').addEventListener('change', telaRota); for (const r of document.querySelectorAll('[name="origem"]')) r.addEventListener('change', telaRota);
  function somarParada() {
    const rua = $('#r-rua').value.trim().replace(/[;|]/g, ' '); if (!rua) return false; const n = $('#r-nome').value.trim().replace(/[;|]/g, ' '); const b = $('#r-bairro').value.trim().replace(/[;|]/g, ' ');
    const t = $('#r-texto'); t.value = `${t.value.trim() ? `${t.value.trim()}\n` : ''}${n ? `${n}; ` : ''}${rua}${b ? ` - ${b}` : ''}`; for (const x of ['#r-nome', '#r-rua', '#r-bairro']) $(x).value = ''; return true;
  }
  $('#r-mais').addEventListener('click', () => { $('#r-erro').textContent = somarParada() ? '' : 'Escreva a rua e o número.'; $('#r-nome').focus(); });
  $('#f-rota').addEventListener('submit', async (ev) => {
    ev.preventDefault(); const b = $('#r-lancar'); const pessoa = $('#r-pessoa').value; $('#r-erro').textContent = ''; $('#r-status').textContent = '';
    try {
      if (origem() === 'ml') { b.disabled = true; await api(`/pessoas/${pessoa}/rota`, { method: 'PUT', body: { rota: $('#r-rota').value || null } }); $('#r-status').textContent = 'Rota salva. O app do entregador já recebeu.'; return; }
      somarParada(); const n = $('#r-texto').value.split('\n').filter((x) => x.trim()).length; if (!n) throw new Error('Informe pelo menos um endereço.');
      b.disabled = true; $('#r-status').textContent = `Procurando ${n} endereço(s) no mapa. Leva uns ${Math.ceil(n * 1.3)} segundos.`;
      const r = await api('/rotas', { method: 'POST', body: { pessoa, texto: $('#r-texto').value } });
      $('#r-texto').value = r.naoAchados.join('\n'); $('#r-status').textContent = `${r.paradas} parada(s) lançada(s) para ${r.pessoa}.`; if (r.naoAchados.length) $('#r-erro').textContent = `Não achei ${r.naoAchados.length} no mapa. Elas ficaram na lista acima: corrija e lance de novo.`;
    } catch (e) { $('#r-erro').textContent = e.message; $('#r-status').textContent = ''; } finally { b.disabled = false; }
  });

  // ---------- ajustes ----------
  const F = $('#f-ajustes');
  // ---------- rota de teste ----------
  $('#abrir-teste').addEventListener('click', () => {
    if (!d) return; $('#t-erro').textContent = ''; $('#t-status').textContent = d.motoristas.includes('TESTE AZUL') ? 'Já existe uma rota de teste hoje. Criar outra soma as duas; use “Apagar teste” para começar do zero.' : '';
    $('#t-pessoa').replaceChildren(el('option', { value: '' }, 'O próprio “TESTE AZUL” (escolha esse nome no app)'), ...d.pessoas.filter((p) => p.ml !== 'TESTE AZUL').map((p) => el('option', { value: p.id }, p.nome)));
    $('#d-teste').showModal();
  });
  $('#f-teste').addEventListener('submit', async (ev) => {
    ev.preventDefault(); const b = $('#t-criar'); b.disabled = true; $('#t-erro').textContent = '';
    const n = $('#t-texto').value.split('\n').filter((x) => x.trim()).length; $('#t-status').textContent = `Procurando ${n} endereço(s) no mapa… leva uns ${Math.ceil(n * 1.3)} segundos.`;
    try {
      const r = await api('/teste', { method: 'POST', body: { texto: $('#t-texto').value, pessoa: $('#t-pessoa').value || undefined } });
      $('#t-status').textContent = `Rota criada com ${r.paradas} parada(s), ${r.comNome} com nome.${r.naoAchados.length ? ` Não achei no mapa: ${r.naoAchados.join(' | ')}` : ''}${r.avisoLigar ? ` (${r.avisoLigar})` : ''}`;
    } catch (e) { $('#t-erro').textContent = e.message; $('#t-status').textContent = ''; } finally { b.disabled = false; }
  });
  $('#t-apagar').addEventListener('click', async () => {
    if (!confirm('Apagar a rota de teste, as paradas e o entregador TESTE AZUL?')) return; $('#t-erro').textContent = '';
    try { const r = await api('/teste', { method: 'DELETE' }); $('#t-status').textContent = r.rotas ? 'Rota de teste apagada.' : 'Não havia rota de teste.'; } catch (e) { $('#t-erro').textContent = e.message; }
  });
  $('#abrir-ajustes').addEventListener('click', () => { if (!d) return; for (const [k, v] of Object.entries(d.config)) if (F.elements[k]) { if (F.elements[k].type === 'checkbox') F.elements[k].checked = v; else F.elements[k].value = v; } $('#base-nota').textContent = d.config.base ? 'A GoBox já está marcada no mapa. Ficar parado nela não gera alerta.' : 'Marque a GoBox no mapa para o sistema não alertar quando ele estiver na agência.'; $('#j-erro').textContent = ''; $('#d-ajustes').showModal(); });
  F.addEventListener('submit', async (ev) => { ev.preventDefault(); const b = { avisar: F.elements.avisar.checked }; for (const k of ['paradoMin', 'paradoEntregaMin', 'desvioM', 'semSinalMin', 'guardarDias']) b[k] = Number(F.elements[k].value); b.inicio = F.elements.inicio.value; b.fim = F.elements.fim.value; try { await api('/config', { method: 'PUT', body: b }); $('#d-ajustes').close(); } catch (e) { $('#j-erro').textContent = e.message; } });
  function marcar(v) { marcando = v; $('#marcar').hidden = !v; mapa.getContainer().style.cursor = v ? 'crosshair' : ''; }
  $('#marcar-base').addEventListener('click', () => { $('#d-ajustes').close(); marcar(true); }); $('#cancelar-marcar').addEventListener('click', () => marcar(false));
  mapa.on('click', async (e) => { if (!marcando) return; marcar(false); try { await api('/config', { method: 'PUT', body: { base: { lat: e.latlng.lat, lng: e.latlng.lng } } }); } catch (x) { $('#ligacao').textContent = x.message; } });
  new ResizeObserver(() => mapa.invalidateSize()).observe($('#mapa'));
}());
