'use strict';
/* global L */
// Mapa ao vivo dos entregadores. Os dados chegam por uma conexão só (WebSocket).
(function () {
  const $ = (s) => document.querySelector(s);
  const el = (tag, at = {}, ...f) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(at)) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v); } for (const x of f.flat()) if (x != null && x !== false) e.append(x); return e; };
  const hora = (ms) => (ms ? new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
  const ha = (ms) => { const m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 1 ? 'agora' : m < 60 ? `há ${m} min` : `há ${Math.floor(m / 60)} h ${m % 60} min`; };
  async function api(c, o = {}) {
    if (o.body) o = { ...o, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o.body) };
    const r = await fetch(`/admin/api/rastreio${c}`, { cache: 'no-store', credentials: 'same-origin', ...o }); const d = await r.json().catch(() => ({}));
    if (r.status === 401) { window.top.location.href = '/admin/#monitoramento'; window.top.location.reload(); }
    if (!r.ok) throw new Error(d.erro || 'Não deu certo. Tente de novo.'); return d;
  }

  const mapa = L.map('mapa', { zoomControl: true }).setView([-11.1839, -37.9983], 14);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(mapa);
  mapa.attributionControl.setPrefix(false);
  const camadaRota = L.layerGroup().addTo(mapa); const camadaMotos = L.layerGroup().addTo(mapa); const camadaBase = L.layerGroup().addTo(mapa);
  const linha = L.polyline([], { color: '#FF1F06', weight: 5, opacity: 0.85 }).addTo(mapa);
  const motos = new Map(); let d = null; let sel = null; let pontos = []; let enquadrado = ''; let assinatura = ''; let marcando = false; let pedido = 0;
  const vendo = () => $('#dia').value || (d && d.dia); const deHoje = () => d && vendo() === d.dia;

  // ---------- desenho ----------
  function situacao(a) {
    const al = d.alertas.find((x) => x.aparelho === a.id && !x.fim); if (al) return [al.titulo[0].toUpperCase() + al.titulo.slice(1), 'erro'];
    if (!a.ligado) return ['Aguardando instalação', ''];
    if (!a.online) return [a.rota ? 'Sem conexão' : 'Desconectado', a.rota ? 'erro' : ''];
    if (a.modo === 'pessoal' && !a.servico) return ['Fora de serviço', ''];
    if (!a.quem) return ['Ninguém escolhido', '']; if (!a.aceito) return ['Falta aceitar o termo', 'alerta'];
    if (!a.rastreando) return ['Fora do horário', '']; return a.rota ? ['Em rota', 'ok'] : ['Disponível', 'ok'];
  }
  function lista() {
    const box = $('#lista');
    if (!d.aparelhos.length) { box.replaceChildren(el('p', { class: 'mt-vazio' }, 'Nenhum celular cadastrado ainda. Toque em “Aparelhos” para gerar o código do primeiro.')); return; }
    box.replaceChildren(...d.aparelhos.map((a) => {
      const [t, c] = situacao(a); const m = a.ml; const feito = m ? m.entregues + m.falhas : 0; const total = feito + (m ? m.pendentes : 0);
      return el('button', { type: 'button', class: 'mt-pessoa', 'aria-pressed': String(sel === a.id), onclick: () => escolher(a.id) },
        el('span', { class: 'mt-pessoa-topo' }, el('strong', {}, a.quem ? a.quem.nome : a.dono || a.nome), el('span', { class: `mt-selo ${c}` }, t)),
        total ? el('span', { class: 'mt-linha' }, `${m.entregues} de ${total} entregues${m.falhas ? ` · ${m.falhas} não entregue(s)` : ''}`) : a.quem ? el('span', { class: 'mt-linha' }, 'Sem rota do Mercado Livre hoje') : null,
        total ? el('span', { class: 'mt-barra' }, el('i', { style: `width:${Math.round(100 * feito / total)}%` })) : null,
        el('span', { class: 'mt-linha' }, [a.ponto ? `${Math.round((a.ponto.vel || 0) * 3.6)} km/h · ${ha(a.ponto.em)}` : null, a.paradoDesde && Date.now() - a.paradoDesde > 120000 ? `parado ${ha(a.paradoDesde)}` : null, a.bateria != null ? `bateria ${a.bateria}%` : null].filter(Boolean).join(' · ')));
    }));
  }
  function alertas(l, vazio) {
    $('#t-alertas').textContent = deHoje() ? 'Alertas de hoje' : 'Alertas do dia';
    $('#alertas').replaceChildren(...(l.length ? l.map((x) => el('li', { class: x.fim ? '' : 'aberto' }, el('button', { type: 'button', onclick: () => { if (x.lat != null) mapa.setView([x.lat, x.lng], 17); } },
      el('strong', {}, `${x.nome ? `${x.nome}: ` : ''}${x.titulo}`), el('small', {}, `${hora(x.inicio)}${x.fim && x.fim - x.inicio > 60000 ? ` às ${hora(x.fim)}` : ''} · ${x.texto}`)))) : [el('li', { class: 'mt-vazio' }, vazio)]));
  }
  function desenharMotos() {
    const vivos = new Set();
    if (deHoje()) for (const a of d.aparelhos) {
      if (!a.ponto) continue; vivos.add(a.id); let k = motos.get(a.id); const off = !a.online || !a.rastreando;
      if (!k) { k = L.marker([a.ponto.lat, a.ponto.lng], { icon: L.divIcon({ className: '', html: '<div class="mt-moto"></div>', iconSize: [22, 22] }), zIndexOffset: 1000, title: a.quem.nome }).addTo(camadaMotos); k.on('click', () => escolher(a.id)); k.bindTooltip(a.quem.nome, { permanent: true, direction: 'top', offset: [0, -14] }); motos.set(a.id, k); }
      k.setLatLng([a.ponto.lat, a.ponto.lng]); k.setTooltipContent(a.quem.nome); const e = k.getElement(); if (e) e.firstChild.classList.toggle('off', off);
    }
    for (const [id, k] of motos) if (!vivos.has(id)) { k.remove(); motos.delete(id); }
  }
  function desenharRota(ml) {
    const s = JSON.stringify([sel, vendo(), ml && ml.paradas]); if (s === assinatura) return; assinatura = s; camadaRota.clearLayers(); if (!ml) return;
    for (const p of ml.paradas) L.marker([p.lat, p.lng], { icon: L.divIcon({ className: '', html: `<div class="mt-pino ${['entregue', 'falhou'].includes(p.status) ? p.status : ''}" style="width:24px;height:24px">${Number(p.seq) || ''}</div>`, iconSize: [24, 24] }) })
      .bindPopup(el('div', {}, el('strong', {}, `Parada ${p.seq}`), el('br'), `${p.bairro || 'Bairro não informado'} · ${p.pacotes} pacote(s) · ${{ entregue: 'entregue', falhou: 'não entregue', pendente: 'pendente' }[p.status]}`)).addTo(camadaRota);
  }
  function base() { camadaBase.clearLayers(); if (d.config.base) L.marker([d.config.base.lat, d.config.base.lng], { icon: L.divIcon({ className: '', html: '<div class="mt-base"></div>', iconSize: [34, 34] }), title: 'GoBox' }).addTo(camadaBase); }
  function enquadrar(ml) {
    const k = `${sel}|${vendo()}`; const p = [...pontos.map((x) => [x.lat, x.lng]), ...(ml ? ml.paradas.map((x) => [x.lat, x.lng]) : [])];
    if (enquadrado === k || !p.length) return; enquadrado = k; mapa.fitBounds(L.latLngBounds(p).pad(0.12), { maxZoom: 16 });
  }
  function tudo() {
    if (!d) return; if (!$('#dia').value) $('#dia').value = d.dia; $('#dia').max = d.dia;
    lista(); desenharMotos(); base(); const a = d.aparelhos.find((x) => x.id === sel);
    if (deHoje()) { alertas(d.alertas, 'Nenhum alerta. Tudo certo por enquanto.'); desenharRota(a && a.ml); enquadrar(a && a.ml); }
    if ($('#d-aparelhos').open) aparelhos();
  }
  async function carregarTrajeto() {
    const a = d && d.aparelhos.find((x) => x.id === sel); const n = ++pedido; linha.setLatLngs([]); pontos = [];
    const pessoa = a && (a.quem ? a.quem.id : (d.pessoas.find((p) => p.nome === a.dono) || {}).id); if (!pessoa) return;
    try {
      const t = await api(`/trajeto?dia=${vendo()}&pessoa=${encodeURIComponent(pessoa)}`); if (n !== pedido) return;
      pontos = t.pontos; linha.setLatLngs(pontos.map((p) => [p.lat, p.lng])); desenharRota(t.ml); enquadrar(t.ml);
      const r = t.resumo; $('#ligacao').title = '';
      if (!deHoje()) { alertas(t.alertas, 'Nenhum alerta neste dia.'); }
      const res = $('#resumo') || el('p', { id: 'resumo', class: 'mt-vazio' }); res.textContent = r.inicio ? `${r.km.toLocaleString('pt-BR')} km · das ${hora(r.inicio)} às ${hora(r.fim)} · ${r.paradas} parada(s) de 3 min ou mais, ${r.paradoMin} min no total` : 'Sem trajeto registrado neste dia.'; $('#lista').after(res);
    } catch (e) { if (n === pedido) $('#ligacao').textContent = e.message; }
  }
  function escolher(id) { sel = id; assinatura = ''; enquadrado = ''; tudo(); carregarTrajeto(); }
  $('#dia').addEventListener('change', () => { assinatura = ''; enquadrado = ''; tudo(); carregarTrajeto(); });

  // ---------- ao vivo ----------
  let espera = 1000; let ws;
  function ligar() {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/admin/rastreio-ws`);
    ws.onopen = () => { espera = 1000; $('#ligacao').textContent = 'Ao vivo'; $('#ligacao').classList.add('ok'); if (sel) carregarTrajeto(); };
    ws.onmessage = (m) => {
      const o = JSON.parse(m.data);
      if (o.t === 'estado') { const primeira = !d; d = o; if (primeira) { const a = d.aparelhos.find((x) => x.rota) || d.aparelhos.find((x) => x.ponto) || d.aparelhos[0]; if (a) return escolher(a.id); if (d.config.base) mapa.setView([d.config.base.lat, d.config.base.lng], 15); } tudo(); }
      if (o.t === 'p' && d) { const a = d.aparelhos.find((x) => x.id === o.id); if (!a || !a.quem) return; a.ponto = o.l[o.l.length - 1]; if (deHoje()) { desenharMotos(); if (o.id === sel) { pontos.push(...o.l); pontos.sort((x, y) => x.em - y.em); linha.setLatLngs(pontos.map((p) => [p.lat, p.lng])); } } }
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

  // ---------- ajustes ----------
  const F = $('#f-ajustes');
  $('#abrir-ajustes').addEventListener('click', () => { if (!d) return; for (const [k, v] of Object.entries(d.config)) if (F.elements[k]) { if (F.elements[k].type === 'checkbox') F.elements[k].checked = v; else F.elements[k].value = v; } $('#base-nota').textContent = d.config.base ? 'A GoBox já está marcada no mapa. Ficar parado nela não gera alerta.' : 'Marque a GoBox no mapa para o sistema não alertar quando ele estiver na agência.'; $('#j-erro').textContent = ''; $('#d-ajustes').showModal(); });
  F.addEventListener('submit', async (ev) => { ev.preventDefault(); const b = { avisar: F.elements.avisar.checked }; for (const k of ['paradoMin', 'paradoEntregaMin', 'desvioM', 'semSinalMin', 'guardarDias']) b[k] = Number(F.elements[k].value); b.inicio = F.elements.inicio.value; b.fim = F.elements.fim.value; try { await api('/config', { method: 'PUT', body: b }); $('#d-ajustes').close(); } catch (e) { $('#j-erro').textContent = e.message; } });
  function marcar(v) { marcando = v; $('#marcar').hidden = !v; mapa.getContainer().style.cursor = v ? 'crosshair' : ''; }
  $('#marcar-base').addEventListener('click', () => { $('#d-ajustes').close(); marcar(true); }); $('#cancelar-marcar').addEventListener('click', () => marcar(false));
  mapa.on('click', async (e) => { if (!marcando) return; marcar(false); try { await api('/config', { method: 'PUT', body: { base: { lat: e.latlng.lat, lng: e.latlng.lng } } }); } catch (x) { $('#ligacao').textContent = x.message; } });
  new ResizeObserver(() => mapa.invalidateSize()).observe($('#mapa'));
}());
