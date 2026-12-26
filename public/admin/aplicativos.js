'use strict';
// Aba Aplicativos: apps para instalar (com versão, link e QR) e as telas que abrem no navegador.
(function () {
  const $ = (s) => document.querySelector(s);
  const TELAS = [
    ['Celulares da agência', 'O que aparece em cada celular, travar e mandar recado', '/admin/celulares.html'],
    ['Servidor', 'Bateria, avisos e botões para religar', '/admin/servidor.html'],
    ['Assistente', 'Perguntas por voz sobre a GoBox', '/admin/assistente.html'], ['WhatsApp do robô', 'Números ligados e quem faz o quê', '/admin/whatsapp.html'],
    ['Achadinhos', 'Ofertas do grupo e ritmo das postagens', '/admin/achadinhos.html'], ['Lojas Shopee', 'Vendas e anúncios das lojas', '/admin/lojas.html'],
    ['Filmes e músicas', 'O que está guardado no servidor', '/admin/api/midia/ir'], ['Painel da equipe', 'Onde os funcionários entram', '/equipe/'],
    ['Consulta de pacotes', 'O site que os clientes usam', '/'], ['Cotação de frete', 'O cliente calcula o envio', '/frete']
  ];
  function el(tag, props, ...filhos) { const e = document.createElement(tag); for (const [k, v] of Object.entries(props || {})) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v != null) e.setAttribute(k, v); } e.append(...filhos.filter((f) => f != null)); return e; }
  const doSvg = (t) => document.importNode(new DOMParser().parseFromString(t, 'image/svg+xml').documentElement, true);
  async function copiar(b, texto) {
    const antes = b.textContent; let ok = true;
    try { await navigator.clipboard.writeText(texto); } catch { ok = false; }
    if (!ok) { window.prompt('Copie o link:', texto); return; }
    b.textContent = 'Copiado'; setTimeout(() => { b.textContent = antes; }, 1800);
  }
  function cartao(a) {
    const qr = a.qr ? el('div', { class: 'app-qr', id: `app-qr-${a.id}`, hidden: '' }, doSvg(a.qr), 'Aponte a câmera do celular onde vai instalar.') : null;
    const botoes = el('div', { class: 'app-botoes' });
    if (a.baixar) botoes.append(el('a', { class: 'botao-principal botao-medio', href: a.baixar, download: '' }, 'Baixar'));
    if (a.abrir) botoes.append(el('a', { class: 'botao-secundario', href: a.abrir }, 'Abrir no navegador'));
    if (qr) botoes.append(el('button', { type: 'button', class: 'botao-secundario', 'aria-expanded': 'false', 'aria-controls': qr.id, onclick: (e) => { qr.hidden = !qr.hidden; e.currentTarget.setAttribute('aria-expanded', String(!qr.hidden)); e.currentTarget.textContent = qr.hidden ? 'Ver QR' : 'Esconder QR'; } }, 'Ver QR'));
    if (a.link) botoes.append(el('button', { type: 'button', class: 'botao-secundario', 'aria-label': `Copiar o link do ${a.nome}`, onclick: (e) => copiar(e.currentTarget, a.link) }, 'Copiar link'));
    return el('article', { class: 'app-cartao' },
      el('div', { class: 'app-topo' }, el('img', { src: a.icone, alt: '', width: '56', height: '56' }), el('div', {}, el('h3', {}, a.nome), el('span', {}, a.versao ? `${a.onde} · versão ${a.versao}` : a.onde))),
      el('p', {}, a.texto), botoes, qr, el('p', { class: 'nota' }, a.nota));
  }
  function telas() {
    const seta = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>';
    $('#app-telas').replaceChildren(...TELAS.map(([n, t, l]) => { const s = doSvg(seta); s.setAttribute('aria-hidden', 'true'); return el('li', {}, el('a', { href: l }, el('span', {}, el('b', {}, n), el('small', {}, t)), s)); }));
  }
  async function abrir() {
    if (!$('#app-telas').children.length) telas();
    const g = $('#app-instalar'); if (!g.children.length) $('#app-msg').textContent = 'Carregando…';
    try {
      const r = await fetch('/admin/api/aplicativos', { credentials: 'same-origin', cache: 'no-store' }); if (!r.ok) throw new Error();
      g.replaceChildren(...(await r.json()).map(cartao)); $('#app-msg').textContent = '';
    } catch { $('#app-msg').textContent = 'Não consegui carregar os aplicativos agora. Abra a aba de novo.'; }
  }
  window.goboxAplicativos = { abrir, fechar() {} };
}());
