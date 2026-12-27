'use strict';
// Navegador do S23 ao vivo no celular: imagem da aba, toque, texto e teclas.
(function () {
  const $ = (s) => document.querySelector(s);
  const vivo = $('#vivo'); const tela = $('#vivo-tela'); const area = $('#vivo-area'); const ctx = tela.getContext('2d');
  let ws = null; let vista = { w: 1366, h: 800 }; let celular = null; let zoom = 1; let pedido = null; let ultimoToque = 0; let fechando = false; let depois = null;
  const msg = (t) => { $('#vivo-msg').textContent = t || ''; };
  const manda = (o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); else msg('A conexão caiu. Escolha a aba de novo.'); };
  const api = async (url, corpo) => {
    const r = await fetch(url, corpo ? { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) } : { credentials: 'same-origin' });
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não deu certo. Tente de novo.'); return d;
  };

  async function abrir(lugar) {
    pedido = lugar || pedido; vivo.hidden = false; document.body.classList.add('com-vivo'); if (window.goboxCheio) window.goboxCheio(true); fechando = false; msg('Abrindo…');
    let d; try { d = await api('/admin/api/navegador'); } catch (e) { msg(e.message); return; }
    if (!d.liberado) { $('#vivo-senha').hidden = false; area.hidden = true; $('#vivo-base').hidden = true; msg(''); $('#vivo-pw').focus(); return; }
    $('#vivo-senha').hidden = true;
    const s = $('#vivo-aba'); s.replaceChildren();
    const g1 = document.createElement('optgroup'); g1.label = 'Abertas agora';
    for (const a of d.abas) g1.append(new Option(a.nome + (a.login ? ' (pede login)' : ''), 'aba:' + a.id));
    const abertos = new Set(d.abas.map((a) => a.lugar));
    const g2 = document.createElement('optgroup'); g2.label = 'Abrir';
    for (const l of d.lugares) if (!abertos.has(l.id)) g2.append(new Option(l.nome, 'lugar:' + l.id));
    s.append(g1); if (g2.children.length) s.append(g2);
    if (pedido) ligar({ t: 'lugar', id: pedido }); else if (s.options.length) ligar(deValor(s.value));
    else msg('Nenhuma aba aberta no servidor.');
  }
  const deValor = (v) => { const i = v.indexOf(':'); return { t: v.slice(0, i), id: v.slice(i + 1) }; };

  function ligar(primeira) {
    primeira.celular = celular;
    if (ws && ws.readyState === 1) { msg('Abrindo…'); manda(primeira); return; }
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/admin/ao-vivo`);
    ws.binaryType = 'blob';
    ws.onopen = () => manda(primeira);
    ws.onclose = () => { if (!fechando && !vivo.hidden && !$('#vivo-msg').textContent) msg('A conexão caiu. Escolha a aba de novo.'); };
    ws.onmessage = async (m) => {
      if (typeof m.data !== 'string') {
        try { const b = await createImageBitmap(m.data); if (tela.width !== b.width || tela.height !== b.height) { tela.width = b.width; tela.height = b.height; } ctx.drawImage(b, 0, 0); if (b.close) b.close(); } catch { /* quadro perdido */ }
        return;
      }
      const d = JSON.parse(m.data);
      if (d.t === 'aberta') {
        area.hidden = false; $('#vivo-base').hidden = false; msg(''); pedido = null;
        if (celular === null) $('[data-f=modo]').setAttribute('aria-pressed', String(d.celular));
        const o = [...$('#vivo-aba').options].find((x) => x.value === 'aba:' + d.id); if (o) o.selected = true; else { const n = new Option(d.nome, 'aba:' + d.id); $('#vivo-aba').firstChild.append(n); n.selected = true; }
      }
      if (d.t === 'tamanho') vista = { w: d.w, h: d.h };
      if (d.t === 'campo') { const t = $('#vivo-texto'); t.type = d.tipo === 'password' ? 'password' : 'text'; t.placeholder = d.tipo ? (d.tipo === 'password' ? 'Digite a senha aqui' : 'Digite aqui e toque em Digitar') : 'Toque num campo da tela e digite aqui'; vivo.classList.toggle('no-campo', Boolean(d.tipo)); }
      if (d.t === 'erro' || d.t === 'fim') msg(d.msg || d.motivo);
      if (d.t === 'dialogo') { $('#vivo-dialogo p').textContent = d.msg; $('#vivo-dialogo').hidden = false; }
    };
  }
  function fechar() { fechando = true; depois = null; $('#vivo-senha').hidden = true; if (ws) ws.close(); ws = null; vivo.hidden = true; document.body.classList.remove('com-vivo'); if (window.goboxCheio) window.goboxCheio(false); pedido = null; $('#vivo-texto').value = ''; if (location.hash.startsWith('#ver=')) history.replaceState(null, '', location.pathname); document.dispatchEvent(new Event('gobox-atualizar')); }

  const aplicarZoom = () => { tela.style.width = `${zoom * 100}%`; };
  tela.addEventListener('click', (e) => {
    const r = tela.getBoundingClientRect(); const agora = Date.now();
    manda({ t: 'toque', x: Math.round((e.clientX - r.left) / r.width * vista.w), y: Math.round((e.clientY - r.top) / r.height * vista.h), duplo: agora - ultimoToque < 300 });
    ultimoToque = agora;
    const p = document.createElement('i'); p.className = 'toque'; const a = area.getBoundingClientRect();
    p.style.left = `${e.clientX - a.left + area.scrollLeft}px`; p.style.top = `${e.clientY - a.top + area.scrollTop}px`; area.append(p); setTimeout(() => p.remove(), 450);
  });
  $('#vivo-digitar').addEventListener('submit', (e) => { e.preventDefault(); const t = $('#vivo-texto'); if (t.value) { manda({ t: 'texto', v: t.value }); t.value = ''; } });
  document.querySelectorAll('.vivo-teclas button').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.k) return manda({ t: 'tecla', k: b.dataset.k });
    const f = b.dataset.f; const meio = { x: vista.w / 2, y: vista.h / 2 };
    if (f === 'cima') manda({ t: 'rolar', dy: -vista.h * 0.6, ...meio });
    if (f === 'baixo') manda({ t: 'rolar', dy: vista.h * 0.6, ...meio });
    if (f === 'voltar' || f === 'limpar') manda({ t: f });
    if (f === 'zoom') { zoom = zoom >= 3 ? 1 : zoom + 1; b.textContent = zoom === 1 ? 'Zoom' : `Zoom ${zoom}×`; aplicarZoom(); }
    if (f === 'modo') { celular = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(celular)); manda({ t: 'modo', celular }); }
  }));
  $('#vivo-aba').addEventListener('change', (e) => { zoom = 1; celular = null; aplicarZoom(); ligar(deValor(e.target.value)); });
  $('#vivo-recarregar').addEventListener('click', () => manda({ t: 'recarregar' }));
  $('#vivo-fechar').addEventListener('click', fechar);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !vivo.hidden && document.activeElement !== $('#vivo-texto')) fechar(); });
  document.querySelectorAll('#vivo-dialogo button').forEach((b) => b.addEventListener('click', () => { manda({ t: 'dialogo', ok: b.dataset.ok === '1' }); $('#vivo-dialogo').hidden = true; }));
  $('#vivo-senha').addEventListener('submit', async (e) => {
    e.preventDefault(); $('#vivo-erro').textContent = '';
    try { await api('/admin/api/navegador/liberar', { senha: $('#vivo-pw').value }); $('#vivo-pw').value = ''; if (depois) { const f = depois; depois = null; $('#vivo-senha').hidden = true; fechar(); f(); } else abrir(); } catch (er) { $('#vivo-erro').textContent = er.message; }
  });
  $('#abrir-navegador').addEventListener('click', () => abrir(null));
  window.goboxVer = abrir;
  // Outras partes da central que também pedem a senha (baixar cópia).
  window.goboxConfirmarSenha = (f) => { depois = f; vivo.hidden = false; document.body.classList.add('com-vivo'); if (window.goboxCheio) window.goboxCheio(true); area.hidden = true; $('#vivo-base').hidden = true; $('#vivo-senha').hidden = false; msg(''); $('#vivo-pw').focus(); };
}());
