'use strict';
// Navegador do S23 ao vivo: imagem da aba, toque, texto e teclas.
// - Computador: a página preenche a janela, o mouse clica, rola e arrasta, e o teclado digita direto nela.
// - Celular: a página se ajusta à tela; o dedo toca e rola, e o texto vai pela caixa de baixo.
(function () {
  const $ = (s) => document.querySelector(s);
  const vivo = $('#vivo'); const tela = $('#vivo-tela'); const area = $('#vivo-area'); const ctx = tela.getContext('2d');
  let ws = null; let vista = { w: 1366, h: 800 }; let celular = null; let zoom = 1; let pedido = null; let ultimoToque = 0; let fechando = false; let depois = null; let aberta = null; let tentativas = 0; let relogio = null; let volta = null;
  const msg = (t) => { $('#vivo-msg').textContent = t || ''; };
  // Mouse e teclado de verdade numa tela larga; o resto é tratado como celular.
  const mouse = window.matchMedia('(any-hover: hover) and (any-pointer: fine)'); const teclado = $('#vivo-teclado');
  const noComputador = () => mouse.matches && window.innerWidth >= 700;
  const jeito = () => { vivo.classList.toggle('pc', noComputador()); };
  const manda = (o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); else if (!relogio) { tentativas = 0; religar(); } };
  const api = async (url, corpo) => {
    const r = await fetch(url, corpo ? { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) } : { credentials: 'same-origin' });
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não deu certo. Tente de novo.'); return d;
  };

  async function abrir(lugar, telaDeVolta) {
    if (telaDeVolta) volta = telaDeVolta; pedido = lugar || pedido; vivo.hidden = false; document.body.classList.add('com-vivo'); if (window.goboxCheio) window.goboxCheio(true); fechando = false; msg('Abrindo…');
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
    if (pedido) ligar(pedido.startsWith('aba-') ? { t: 'aba', id: pedido.slice(4) } : { t: 'lugar', id: pedido }); else if (s.options.length) ligar(deValor(s.value));
    else msg('Nenhuma aba aberta no servidor.');
  }
  const deValor = (v) => { const i = v.indexOf(':'); return { t: v.slice(0, i), id: v.slice(i + 1) }; };

  // Área livre para a página: o servidor desenha o portal nesse tamanho.
  let medida = { w: 0, h: 0 };
  const medir = () => ({ w: Math.round(area.clientWidth), h: Math.round(area.clientHeight) });
  function ligar(primeira) {
    jeito(); area.hidden = false; $('#vivo-base').hidden = false; medida = medir();
    primeira.celular = celular; primeira.area = medida;
    if (ws && ws.readyState === 1) { msg('Abrindo…'); manda(primeira); return; }
    const meu = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/admin/ao-vivo`);
    ws.binaryType = 'blob';
    ws.onopen = () => manda(primeira);
    ws.onclose = () => { if (ws === meu && !fechando && !vivo.hidden && !area.hidden) religar(); };
    ws.onmessage = async (m) => {
      if (typeof m.data !== 'string') {
        try { const b = await createImageBitmap(m.data); if (tela.width !== b.width || tela.height !== b.height) { tela.width = b.width; tela.height = b.height; } ctx.drawImage(b, 0, 0); if (b.close) b.close(); } catch { /* quadro perdido */ }
        return;
      }
      const d = JSON.parse(m.data);
      if (d.t === 'aberta') {
        msg(''); pedido = null; aberta = d.id; tentativas = 0; $('#vivo-janela').hidden = !d.mae; if (d.mae) $('#vivo-janela b').textContent = d.mae; if (noComputador()) teclado.focus({ preventScroll: true });
        if (celular === null) $('[data-f=modo]').setAttribute('aria-pressed', String(d.celular));
        const o = [...$('#vivo-aba').options].find((x) => x.value === 'aba:' + d.id); if (o) o.selected = true; else { const n = new Option(d.nome, 'aba:' + d.id); $('#vivo-aba').firstChild.append(n); n.selected = true; }
      }
      if (d.t === 'tamanho') vista = { w: d.w, h: d.h };
      if (d.t === 'campo') { const t = $('#vivo-texto'); t.type = d.tipo === 'password' ? 'password' : 'text'; t.placeholder = d.tipo ? (d.tipo === 'password' ? 'Digite a senha aqui' : 'Digite aqui e toque em Digitar') : 'Toque num campo da tela e digite aqui'; vivo.classList.toggle('no-campo', Boolean(d.tipo)); }
      if (d.t === 'erro' || d.t === 'fim') msg(d.msg || d.motivo);
      if (d.t === 'salvo') msg(d.msg);
      if (d.t === 'fim') fechando = true; // parou por falta de uso: só volta se a pessoa escolher a aba
      if (d.t === 'pronto') { fechando = true; msg(d.msg); setTimeout(() => { if (!vivo.hidden) fechar(); }, 1500); }
      if (d.t === 'dialogo') { $('#vivo-dialogo p').textContent = d.msg; $('#vivo-dialogo').hidden = false; }
    };
  }
  // A conexão caiu (internet, tela do celular apagada, site atualizando): volta sozinha para a mesma aba.
  function religar() {
    clearTimeout(relogio); if (tentativas >= 10) { relogio = null; msg('Sem conexão com o servidor. Escolha a aba de novo.'); return; }
    msg('Reconectando…'); tentativas += 1;
    relogio = setTimeout(async () => {
      relogio = null; if (fechando || vivo.hidden) return; let d; try { d = await api('/admin/api/navegador'); } catch { religar(); return; }
      if (!d.liberado) { abrir(); return; } ligar(aberta && d.abas.some((a) => a.id === aberta) ? { t: 'aba', id: aberta } : deValor($('#vivo-aba').value));
    }, Math.min(6000, 900 * tentativas));
  }
  function fechar() { fechando = true; clearTimeout(relogio); relogio = null; aberta = null; $('#vivo-janela').hidden = true; depois = null; $('#vivo-senha').hidden = true; if (ws) ws.close(); ws = null; vivo.hidden = true; document.body.classList.remove('com-vivo'); if (window.goboxCheio) window.goboxCheio(false); pedido = null; $('#vivo-texto').value = ''; teclado.value = ''; vivo.style.height = ''; vivo.style.top = ''; if (location.hash.startsWith('#ver=')) history.replaceState(null, '', location.pathname); document.dispatchEvent(new Event('gobox-atualizar'));
    if (volta) { const a = document.createElement('a'); a.href = `/admin/${volta}.html`; volta = null; document.body.append(a); a.click(); a.remove(); } }

  const aplicarZoom = () => { vivo.classList.toggle('ampliado', zoom > 1); tela.style.width = zoom > 1 ? `${zoom * 100}%` : ''; };
  // Onde o ponto da tela cai na página (a imagem fica inteira dentro da área, então pode haver uma beirada).
  function lugarDe(e) {
    const r = tela.getBoundingClientRect(); const k = Math.min(r.width / vista.w, r.height / vista.h) || 1; const w = vista.w * k; const h = vista.h * k;
    const x = (e.clientX - r.left - (r.width - w) / 2) / k; const y = (e.clientY - r.top) / k; const dentro = x >= 0 && y >= 0 && x <= vista.w && y <= vista.h;
    return { x: Math.round(Math.max(0, Math.min(vista.w, x))), y: Math.round(Math.max(0, Math.min(vista.h, y))), dentro, k };
  }
  const marcar = (e) => { const p = document.createElement('i'); p.className = 'toque'; const a = area.getBoundingClientRect(); p.style.left = `${e.clientX - a.left + area.scrollLeft}px`; p.style.top = `${e.clientY - a.top + area.scrollTop}px`; area.append(p); setTimeout(() => p.remove(), 450); };
  // Rolagem: junta os passos e manda no máximo um a cada 60 ms.
  let rolo = null; const rolar = (dy, p) => { if (rolo) { rolo.dy += dy; rolo.x = p.x; rolo.y = p.y; return; } rolo = { t: 'rolar', dy, x: p.x, y: p.y }; setTimeout(() => { const m = rolo; rolo = null; if (Math.abs(m.dy) >= 1) manda(m); }, 60); };
  area.addEventListener('wheel', (e) => { if (zoom > 1 || e.ctrlKey) return; e.preventDefault(); rolar(e.deltaY * (e.deltaMode === 1 ? 32 : 1), lugarDe(e)); }, { passive: false });
  let dedo = null; let arrastar = false; let ultimoMovimento = 0;
  tela.addEventListener('pointerdown', (e) => {
    if (e.button || dedo) return; const p = lugarDe(e); if (!p.dentro) return;
    const segura = e.pointerType === 'mouse' || arrastar; const agora = Date.now(); const duplo = agora - ultimoToque < 350; ultimoToque = agora;
    dedo = { id: e.pointerId, x: e.clientX, y: e.clientY, uy: e.clientY, segura, duplo, andou: false, p }; try { tela.setPointerCapture(e.pointerId); } catch { /* ponteiro já solto */ }
    if (segura) { e.preventDefault(); manda({ t: 'aperta', x: p.x, y: p.y, duplo }); if (noComputador()) teclado.focus({ preventScroll: true }); }
  });
  tela.addEventListener('pointermove', (e) => {
    if (!dedo || e.pointerId !== dedo.id) return; if (Math.hypot(e.clientX - dedo.x, e.clientY - dedo.y) > 8) dedo.andou = true; if (!dedo.andou) return; const p = lugarDe(e);
    if (dedo.segura) { const agora = Date.now(); if (agora - ultimoMovimento > 35) { ultimoMovimento = agora; manda({ t: 'arrasta', x: p.x, y: p.y }); } } else if (zoom === 1 && !vivo.classList.contains('digitando')) { rolar((dedo.uy - e.clientY) / p.k, dedo.p); dedo.uy = e.clientY; }
  });
  tela.addEventListener('pointerup', (e) => {
    if (!dedo || e.pointerId !== dedo.id) return; const d = dedo; dedo = null; const p = lugarDe(e);
    if (d.segura) { if (d.andou) manda({ t: 'arrasta', x: p.x, y: p.y }); manda({ t: 'solta', x: p.x, y: p.y, duplo: d.duplo }); if (e.pointerType !== 'mouse') marcar(e); } else if (!d.andou) { manda({ t: 'toque', x: p.x, y: p.y, duplo: d.duplo }); marcar(e); ultimoY = p.y; }
  });
  tela.addEventListener('pointercancel', (e) => { if (dedo && dedo.segura) { const p = lugarDe(e); manda({ t: 'solta', x: p.x, y: p.y }); } dedo = null; });
  tela.addEventListener('contextmenu', (e) => e.preventDefault());

  // Teclado do computador: uma caixa invisível recebe o que se digita (acentos e colar inclusive) e repassa na hora. Nada fica guardado nela.
  const repassar = () => { const v = teclado.value; teclado.value = ''; if (v) manda({ t: 'texto', v }); };
  teclado.addEventListener('input', (e) => { if (!e.isComposing) repassar(); }); teclado.addEventListener('compositionend', repassar);
  const TECLAS = new Set(['Enter', 'Tab', 'Backspace', 'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Escape']);
  teclado.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'a') { e.preventDefault(); manda({ t: 'tudo' }); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || !TECLAS.has(e.key)) return;
    e.preventDefault(); e.stopPropagation(); manda({ t: 'tecla', k: e.key, shift: e.shiftKey }); if (e.key === 'Escape') $('#vivo-fechar').focus(); // Esc solta o teclado da página
  });
  // A janela mudou, ou o celular virou: a página do portal acompanha. Com o teclado do celular aberto, não mexe nela.
  let ultimoY = 0; let espera = null; const texto = $('#vivo-texto');
  const reajustar = () => { clearTimeout(espera); espera = setTimeout(() => { if (vivo.hidden || area.hidden || document.activeElement === texto) return; jeito(); const n = medir(); if (Math.abs(n.w - medida.w) < 6 && Math.abs(n.h - medida.h) < 6) return; medida = n; manda({ t: 'area', area: n }); }, 250); };
  if (window.ResizeObserver) new ResizeObserver(reajustar).observe(area);
  const naTela = () => { if (!vivo.classList.contains('digitando')) return; const k = tela.getBoundingClientRect().height / vista.h; area.scrollTop = Math.max(0, ultimoY * k - area.clientHeight / 2); };
  texto.addEventListener('focus', () => { vivo.classList.add('digitando'); setTimeout(naTela, 350); }); texto.addEventListener('blur', () => { vivo.classList.remove('digitando'); area.scrollTop = 0; reajustar(); });
  // O teclado do celular cobre a parte de baixo: a tela encolhe junto, para a caixa de texto ficar à vista.
  let vv = null; try { vv = window.top.visualViewport; } catch { vv = window.visualViewport; }
  const caber = () => { if (!vv || vivo.hidden || vv.scale > 1.01 || noComputador()) { vivo.style.height = ''; vivo.style.top = ''; return; } const cobre = window.innerHeight - vv.height > 80; vivo.style.height = cobre ? `${Math.round(vv.height)}px` : ''; vivo.style.top = cobre ? `${Math.round(vv.offsetTop)}px` : ''; if (cobre) setTimeout(naTela, 60); };
  if (vv) { vv.addEventListener('resize', caber); vv.addEventListener('scroll', caber); }
  $('#vivo-digitar').addEventListener('submit', (e) => { e.preventDefault(); const t = $('#vivo-texto'); if (t.value) { manda({ t: 'texto', v: t.value }); t.value = ''; } });
  document.querySelectorAll('#vivo [data-k], #vivo [data-f]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.k) return manda({ t: 'tecla', k: b.dataset.k });
    const f = b.dataset.f; const meio = { x: vista.w / 2, y: vista.h / 2 };
    if (f === 'cima') manda({ t: 'rolar', dy: -vista.h * 0.6, ...meio });
    if (f === 'baixo') manda({ t: 'rolar', dy: vista.h * 0.6, ...meio });
    if (f === 'voltar' || f === 'limpar') manda({ t: f });
    if (f === 'arrastar') { arrastar = !arrastar; b.setAttribute('aria-pressed', String(arrastar)); vivo.classList.toggle('arrastando', arrastar); }
    if (f === 'zoom') { zoom = zoom >= 3 ? 1 : zoom + 1; b.textContent = zoom === 1 ? 'Zoom' : `Zoom ${zoom}×`; aplicarZoom(); }
    if (f === 'modo') { celular = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(celular)); manda({ t: 'modo', celular }); }
  }));
  $('#vivo-janela button').addEventListener('click', () => manda({ t: 'fecharJanela' }));
  $('#vivo-aba').addEventListener('change', (e) => { fechando = false; tentativas = 0; clearTimeout(relogio); relogio = null; zoom = 1; celular = null; aplicarZoom(); ligar(deValor(e.target.value)); });
  $('#vivo-recarregar').addEventListener('click', () => { manda({ t: 'recarregar' }); if (noComputador()) teclado.focus({ preventScroll: true }); });
  $('#vivo-fechar').addEventListener('click', fechar);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !vivo.hidden && document.activeElement !== $('#vivo-texto') && document.activeElement !== teclado) fechar(); });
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
