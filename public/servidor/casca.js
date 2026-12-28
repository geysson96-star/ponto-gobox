'use strict';
// Casca do site do servidor: login, menu e as telas (cada uma é uma página de /admin/, aberta num quadro).
// Para uma tela nova: uma linha em QUADROS, o botão no menu e o nome dela em src/lados.js.
if (window.top !== window.self) window.top.location.replace(`/${location.hash}`);
(function () {
  if (window.top !== window.self) return;
  const $ = (s) => document.querySelector(s); const $$ = (s) => [...document.querySelectorAll(s)];
  const QUADROS = { servidor: ['/admin/servidor.html', 'Servidor'], tecnico: ['/admin/tecnico.html', 'IA do servidor'], cameras: ['/admin/cameras.html', 'Monitoramento'], achadinhos: ['/admin/achadinhos.html', 'Achadinhos'], lojas: ['/admin/lojas.html', 'Lojas Shopee'], assistente: ['/admin/assistente.html', 'Assistente de voz'],
    avisos: ['/admin/avisos.html', 'Avisos no celular'], contas: ['/admin/contas.html', 'Contas conectadas'], manual: ['/admin/manual', 'Manual'] };
  const MODULOS = { senhas: 'goboxSenhas', aplicativos: 'goboxAplicativos' };
  let gobox = 'https://goboxtobias.com.br'; let abaAtual = ''; let passo = 0; let propria = true; // já criou a senha só daqui?

  async function api(c, metodo = 'GET', corpo) {
    const r = await fetch(`/admin/api${c}`, { method: metodo, credentials: 'same-origin', cache: 'no-store', headers: corpo ? { 'Content-Type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
    const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(d.erro || 'Não deu certo agora.'), { status: r.status }); return d;
  }
  function mostrarLogin() { $('#tela-painel').hidden = true; $('#tela-login').hidden = false; $('#aba-quadro').replaceChildren(); abaAtual = ''; $('#senha').focus(); }

  // ---------- telas ----------
  function irPara(id) { let n = 0; const t = () => { const x = document.getElementById(id); if (!x || x.offsetParent === null) { if ((n += 1) < 10) setTimeout(t, 200); return; } x.scrollIntoView({ block: 'start' }); }; setTimeout(t, 150); }
  function trocarAba(alvo, { voltando = false } = {}) {
    if (String(alvo) === 'senha') { history.replaceState(history.state, '', `#${abaAtual || 'servidor'}`); if (!abaAtual) trocarAba('servidor', { voltando: true }); abrirSenha(); return; }
    let [aba, ...resto] = String(alvo || '').split('/'); let ancora = resto.join('/').replace(/[^\w=.-]/g, '');
    if (aba === 'inicio' || !aba) { aba = 'servidor'; ancora = ''; }
    const quadro = Object.hasOwn(QUADROS, aba);
    if (!quadro && !Object.hasOwn(MODULOS, aba)) { if (/^[a-z-]+$/.test(aba)) window.open(`${gobox}/admin/#${alvo}`, '_blank', 'noopener'); if (abaAtual) return; aba = 'servidor'; ancora = ''; } // tela da empresa: abre no painel da GoBox
    const eQuadro = Object.hasOwn(QUADROS, aba); const inteiro = aba + (ancora ? `/${ancora}` : ''); const mudou = inteiro !== abaAtual; abaAtual = inteiro;
    for (const b of $$('.item-menu[data-aba], [data-ir]')) { if ((b.dataset.aba || b.dataset.ir) === aba) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
    for (const s of $$('.aba')) s.hidden = s.id !== `aba-${eQuadro ? 'quadro' : aba}`;
    if (voltando) { if (location.hash !== `#${inteiro}` || !history.state) history.replaceState({ gb: passo }, '', `#${inteiro}`); } else if (mudou) { passo += 1; history.pushState({ gb: passo }, '', `#${inteiro}`); }
    $('#sv-propria').hidden = propria || aba !== 'servidor';
    $('#voltar-painel').hidden = aba === 'servidor' && passo === 0; document.title = `${eQuadro ? QUADROS[aba][1] : $(`.item-menu[data-aba="${aba}"]`).textContent} · SERVIDOR_GEYSSON`;
    const caixa = $('#aba-quadro'); const f = caixa.querySelector('iframe');
    if (!eQuadro) { caixa.replaceChildren(); if (ancora) irPara(ancora); } else if (!f || f.dataset.aba !== aba || ancora || !mudou) { const n = document.createElement('iframe'); n.className = 'ponto-frame'; n.title = QUADROS[aba][1]; n.dataset.aba = aba; n.allow = 'microphone; autoplay'; n.src = QUADROS[aba][0] + (ancora ? `#${ancora}` : ''); caixa.replaceChildren(n); }
    for (const [nome, mod] of Object.entries(MODULOS)) if (window[mod]) window[mod][nome === aba ? 'abrir' : 'fechar']();
    if (aba === 'aplicativos') carregarTeclas(); window.scrollTo(0, 0);
  }
  window.goboxTrocarAba = trocarAba;
  const aoAndar = () => { if ($('#tela-painel').hidden) return; const alvo = location.hash.slice(1) || 'servidor'; const st = history.state; if (st && Number.isInteger(st.gb)) passo = st.gb; else if (alvo !== abaAtual && alvo !== 'senha') { passo += 1; history.replaceState({ gb: passo }, ''); } if (alvo !== abaAtual) trocarAba(alvo, { voltando: true }); };
  window.addEventListener('popstate', aoAndar); window.addEventListener('hashchange', aoAndar);
  $('#voltar-painel').addEventListener('click', () => { if (passo > 0) history.back(); else trocarAba('servidor', { voltando: true }); });
  function menu(abrir) { const l = $('.lateral'); const sim = abrir === undefined ? !l.classList.contains('aberto') : abrir; l.classList.toggle('aberto', sim); document.body.classList.toggle('menu-aberto', sim); $('#abrir-menu').setAttribute('aria-expanded', String(sim)); }
  for (const b of $$('#abrir-menu, #barra-menu')) b.addEventListener('click', () => menu());
  for (const b of $$('.item-menu[data-aba]')) b.addEventListener('click', () => { trocarAba(b.dataset.aba); menu(false); });
  for (const b of $$('[data-ir]')) b.addEventListener('click', () => { trocarAba(b.dataset.ir); menu(false); });

  // ---------- entrar, sair e senha ----------
  function entrou(d) {
    $('#tela-login').hidden = true; $('#tela-painel').hidden = false; propria = d.senhaPropria !== false; $('#trocar-senha').textContent = d.senhaPropria ? 'Trocar a senha' : 'Criar a senha';
    if (d.gobox) { gobox = d.gobox; $('#ir-gobox').href = `${gobox}/admin/`; }
    trocarAba(location.hash.slice(1) || 'servidor', { voltando: true });
  }
  $('#form-login').addEventListener('submit', async (e) => {
    e.preventDefault(); const b = e.target.querySelector('button'); b.disabled = true; $('#erro-login').textContent = '';
    try { await api('/login', 'POST', { usuario: $('#usuario').value, senha: $('#senha').value }); $('#senha').value = ''; entrou(await api('/me')); } catch (er) { $('#erro-login').textContent = er.message; }
    b.disabled = false;
  });
  $('#botao-sair').addEventListener('click', async () => { await api('/logout', 'POST').catch(() => {}); mostrarLogin(); });
  const dlg = $('#dlg-senha'); function abrirSenha() { menu(false); $('#ds-form').reset(); $('#ds-erro').textContent = ''; dlg.showModal(); }
  for (const b of $$('#trocar-senha, [data-senha]')) b.addEventListener('click', abrirSenha);
  $('#ds-fechar').addEventListener('click', () => dlg.close());
  $('#ds-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target; const b = f.querySelector('[type=submit]'); b.disabled = true; $('#ds-erro').textContent = '';
    try { await api('/minha-senha', 'POST', { atual: f.atual.value, nova: f.nova.value, repetida: f.repetida.value }); f.reset(); dlg.close(); propria = true; $('#sv-propria').hidden = true; $('#trocar-senha').textContent = 'Trocar a senha'; } catch (er) { $('#ds-erro').textContent = er.message; }
    b.disabled = false;
  });

  // ---------- teclas do widget ----------
  let teclas = []; const el = (t, a, ...f) => { const n = document.createElement(t); for (const [k, v] of Object.entries(a || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v); } n.append(...f.flat().filter((x) => x != null)); return n; };
  const seta = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p); return s; };
  let some; const dizer = (t) => { $('#tc-msg').textContent = t; clearTimeout(some); if (t) some = setTimeout(() => { $('#tc-msg').textContent = ''; }, 5000); };
  function desenharTeclas(foco) {
    $('#tc-lista').replaceChildren(...teclas.map((t, i) => el('li', {}, el('label', { class: 'fin-chave' }, el('input', { type: 'checkbox', checked: t.aparece, 'aria-label': `Mostrar ${t.nome}`, onchange: (e) => { t.aparece = e.target.checked; salvar(); } }), el('span', { class: 'fin-chave-trilho', 'aria-hidden': 'true' })), el('span', { class: t.aparece ? '' : 'fora' }, t.nome),
      el('span', { class: 'sv-mover' }, t.minha ? el('button', { type: 'button', class: 'botao-texto perigo', 'aria-label': `Apagar ${t.nome}`, onclick: () => { if (!confirm(`Apagar o botão “${t.nome}”?`)) return; teclas.splice(i, 1); salvar(); } }, 'Apagar') : null,
        el('button', { type: 'button', 'data-q': `s${t.id}`, 'aria-label': `Subir ${t.nome}`, disabled: i === 0, onclick: () => mover(i, -1, 's') }, seta('M6 15l6-6 6 6')), el('button', { type: 'button', 'data-q': `d${t.id}`, 'aria-label': `Descer ${t.nome}`, disabled: i === teclas.length - 1, onclick: () => mover(i, 1, 'd') }, seta('M6 9l6 6 6-6'))))));
    if (foco) { const b = $(`#tc-lista [data-q="${foco}"]`); if (b) b.focus(); }
  }
  function mover(i, d, lado) { const [t] = teclas.splice(i, 1); teclas.splice(i + d, 0, t); salvar(lado + t.id); }
  let fila = Promise.resolve(); let foco = null;
  function salvar(f) {
    foco = f || null; desenharTeclas(foco); const corpo = { teclas: teclas.map((t) => ({ id: t.id, aparece: t.aparece })), meus: teclas.filter((t) => t.minha).map((t) => ({ id: t.id, nome: t.nome, link: t.link })) };
    fila = fila.then(() => api('/teclas', 'PUT', corpo)).then(() => dizer('Salvo. O widget muda na próxima leitura, em até 15 minutos.'), (e) => { dizer(e.message); return carregarTeclas(); }); return fila;
  }
  async function carregarTeclas() { try { teclas = (await api('/teclas')).teclas; desenharTeclas(); } catch (e) { dizer(e.message); } }
  $('#tc-nova').addEventListener('submit', async (e) => { e.preventDefault(); const f = e.target; const id = `meu-${Date.now().toString(36)}`; teclas.push({ id, nome: f.nome.value.trim(), link: f.link.value.trim(), minha: true, aparece: true }); await salvar(); if (teclas.some((t) => t.id === id)) f.reset(); });

  api('/me').then((d) => (d.autenticado ? entrou(d) : mostrarLogin()), mostrarLogin);
}());
