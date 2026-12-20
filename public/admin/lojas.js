'use strict';
// Lojas Shopee: conectar lojas (API oficial), escolher a fila de reimpulsionar e impulsionar na hora.
(function () {
  const $ = (s) => document.querySelector(s);
  let lojaAtual = null; let anuncios = []; let marcados = new Set();
  async function api(caminho, opcoes = {}) {
    const r = await fetch('/admin/api' + caminho, { method: opcoes.method || 'GET', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: opcoes.body ? JSON.stringify(opcoes.body) : undefined });
    if (r.status === 401) { location.href = '/admin/assistente.html'; throw new Error('login'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.erro || 'Não deu certo agora.');
    return j;
  }
  const aviso = (t) => { const a = $('#lj-aviso'); a.textContent = t || ''; a.hidden = !t; };
  const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'nunca');

  async function listar() {
    $('#lj-loja').hidden = true; $('#lj-lista').hidden = false;
    let { lojas, retorno, app, adicionando } = await api('/lojas');
    $('#lj-retorno').textContent = new URL(retorno).origin;
    $('#lj-ver-config').hidden = Boolean(app.peloEnv);
    $('#lj-adicionar').hidden = false;
    if (app.ambiente) $('#lj-amb').value = app.ambiente;
    $('#lj-entrar').hidden = !adicionando;
    clearTimeout(listar.espera);
    if (adicionando) listar.espera = setTimeout(() => listar().catch(() => {}), 8000);
    if (!lojas.length && !listar.verificou) {
      listar.verificou = true;
      $('#lj-lista').innerHTML = '<div class="lj-vazio">Procurando a loja logada no navegador do S23…</div>';
      try { lojas = (await api('/lojas/central/verificar', { method: 'POST' })).lojas; } catch { /* nenhuma logada */ }
    }
    if (!lojas.length) { $('#lj-lista').innerHTML = '<div class="lj-vazio">Nenhuma loja ainda. Toque em “+ Adicionar loja” e entre pelo VNC com login por SMS.</div>'; return; }
    $('#lj-lista').replaceChildren(...lojas.map((l) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'lj-card';
      const ic = document.createElement('span'); ic.className = 'lj-ic'; ic.textContent = (l.nome || 'S').trim()[0].toUpperCase();
      const tx = document.createElement('span');
      const nm = document.createElement('b'); nm.textContent = l.nome;
      const st = document.createElement('span'); st.className = 'lj-st' + (l.erro ? ' erro' : '');
      const vendas = l.via === 'central' ? '' : ` · hoje ${l.vendasHoje ? l.vendasHoje.qtd : 0} venda(s), ${(l.vendasHoje ? l.vendasHoje.valor : 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`;
      st.textContent = l.erro ? `⚠️ ${l.erro}` : `${l.auto ? 'Reimpulsionando sozinho' : 'Reimpulsionar desligado'} · ${l.todos ? 'todos os anúncios' : `${l.fila} na fila`} · último impulso ${quando(l.ultimoImpulso)}${vendas}`;
      tx.append(nm, st); b.append(ic, tx);
      b.addEventListener('click', () => abrir(l));
      return b;
    }));
  }

  function desenharAnuncios() {
    const termo = $('#lj-busca').value.trim().toLowerCase();
    const lista = anuncios.filter((a) => !termo || a.nome.toLowerCase().includes(termo));
    $('#lj-fila-info').textContent = `${marcados.size} na fila · ${anuncios.filter((a) => a.impulsionado).length} de 5 impulsionados agora`;
    $('#lj-anuncios').replaceChildren(...lista.map((a) => {
      const li = document.createElement('li'); li.className = 'lj-item' + (marcados.has(a.id) ? ' marcado' : '');
      const lb = document.createElement('label');
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = marcados.has(a.id);
      cb.addEventListener('change', () => { if (cb.checked) marcados.add(a.id); else marcados.delete(a.id); li.classList.toggle('marcado', cb.checked); desenharAnuncios(); });
      const img = document.createElement('img'); img.alt = ''; if (a.imagem) img.src = a.imagem; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
      const nm = document.createElement('span'); nm.className = 'lj-nome'; nm.textContent = a.nome;
      if (a.preco !== undefined) { const d = document.createElement('small'); d.className = 'lj-sub'; d.textContent = ` ${Number(a.preco).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} · ${a.estoque} em estoque`; nm.append(document.createElement('br'), d); }
      lb.append(cb, img, nm);
      if (a.impulsionado) { const bo = document.createElement('span'); bo.className = 'lj-boost'; const m = Math.ceil((a.impulsionado.restaSeg || 0) / 60); bo.textContent = `⚡ ${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`; lb.append(bo); }
      li.append(lb); return li;
    }));
  }

  async function abrir(l) {
    lojaAtual = l; $('#lj-lista').hidden = true; $('#lj-adicionar').hidden = true; $('#lj-ver-config').hidden = true; $('#lj-config').hidden = true; $('#lj-loja').hidden = false;
    $('#lj-nome').textContent = l.nome; $('#lj-auto').checked = l.auto;
    $('#lj-anuncios').innerHTML = '<li class="lj-sub">Carregando anúncios da Shopee…</li>';
    try {
      anuncios = (await api(`/lojas/${encodeURIComponent(l.id)}/anuncios`)).anuncios;
      marcados = new Set(anuncios.filter((a) => a.naFila).map((a) => a.id));
      desenharAnuncios(); aviso('');
    } catch (e) { $('#lj-anuncios').innerHTML = ''; aviso(e.message); }
  }

  $('#lj-adicionar').addEventListener('click', async () => {
    try {
      await api('/lojas/central/adicionar', { method: 'POST' });
      aviso('Abri a janela de login da Shopee no navegador do S23. Entre pelo VNC — a loja aparece aqui sozinha.');
      await listar();
      $('#lj-entrar').scrollIntoView({ behavior: 'smooth' });
    } catch (e) { aviso(e.message); }
  });
  $('#lj-copiar').addEventListener('click', async () => {
    const t = $('#lj-retorno').textContent;
    try { await navigator.clipboard.writeText(t); $('#lj-copiar').textContent = 'Copiado ✓'; }
    catch { const r = document.createRange(); r.selectNodeContents($('#lj-retorno')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); $('#lj-copiar').textContent = 'Selecionado — copie'; }
    setTimeout(() => { $('#lj-copiar').textContent = 'Copiar'; }, 2500);
  });
  $('#lj-ver-config').addEventListener('click', () => { const c = $('#lj-config'); c.hidden = !c.hidden; if (!c.hidden) c.scrollIntoView({ behavior: 'smooth' }); });
  $('#lj-form-app').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      await api('/lojas/app', { method: 'POST', body: { partnerId: $('#lj-pid').value, partnerKey: $('#lj-pkey').value, ambiente: $('#lj-amb').value } });
      $('#lj-pkey').value = ''; $('#lj-pid').value = '';
      await listar(); aviso('App da Shopee ligado. Agora toque em “+ Adicionar loja” e entre com a conta da loja.');
    } catch (e) { aviso(e.message); }
  });
  $('#lj-voltar').addEventListener('click', () => listar().catch((e) => aviso(e.message)));
  $('#lj-busca').addEventListener('input', desenharAnuncios);
  $('#lj-salvar').addEventListener('click', async () => {
    try { await api(`/lojas/${encodeURIComponent(lojaAtual.id)}/fila`, { method: 'POST', body: { itens: [...marcados], auto: $('#lj-auto').checked } }); aviso('Fila salva. O S23 impulsiona os próximos da fila sempre que uma das 5 vagas liberar.'); }
    catch (e) { aviso(e.message); }
  });
  $('#lj-auto').addEventListener('change', async () => {
    try { await api(`/lojas/${encodeURIComponent(lojaAtual.id)}/fila`, { method: 'POST', body: { auto: $('#lj-auto').checked } }); } catch (e) { aviso(e.message); }
  });
  $('#lj-agora').addEventListener('click', async () => {
    const ids = [...marcados].filter((id) => !(anuncios.find((a) => a.id === id) || {}).impulsionado).slice(0, 5);
    if (!ids.length) { aviso('Marque anúncios que ainda não estão impulsionados.'); return; }
    try { const r = await api(`/lojas/${encodeURIComponent(lojaAtual.id)}/impulsionar`, { method: 'POST', body: { itens: ids } }); aviso(`${r.impulsionados.length} anúncio(s) impulsionado(s) agora.`); abrir(lojaAtual); }
    catch (e) { aviso(e.message); }
  });
  listar().catch((e) => aviso(e.message));
}());
