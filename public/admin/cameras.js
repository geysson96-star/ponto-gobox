'use strict';
// Monitoramento: o que o vigia das câmeras viu, os dias de vigia e a troca do Telegram dos avisos.
(function () {
  const $ = (s) => document.querySelector(s); const el = (t, x) => { const e = document.createElement(t); if (x !== undefined) e.textContent = x; return e; };
  let d = null; let some = null; let relogio = null;
  const dizer = (t) => { const m = $('#msg'); clearTimeout(some); m.textContent = t; m.hidden = !t; some = setTimeout(() => { m.hidden = true; }, 6000); };
  async function api(c, metodo = 'GET', corpo) {
    const r = await fetch(`/admin/api/cameras${c}`, { method: metodo, credentials: 'same-origin', cache: 'no-store', headers: corpo ? { 'Content-Type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
    if (r.status === 401) { location.href = '/'; throw new Error('Entre de novo.'); } const x = await r.json().catch(() => ({})); if (!r.ok) throw new Error(x.erro || 'Não deu certo agora.'); return x;
  }
  const quando = (iso) => { const x = new Date(iso); const hora = x.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); return x.toDateString() === new Date().toDateString() ? `hoje, ${hora}` : `${x.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })}, ${hora}`; };
  function foto(b, nome, legenda, v) { const i = el('img'); i.src = `/admin/api/cameras/foto/${nome}${v ? `?v=${encodeURIComponent(v)}` : ''}`; i.alt = legenda; i.loading = 'lazy'; b.replaceChildren(i); b.onclick = () => { $('#g-img').src = i.src; $('#g-img').alt = legenda; $('#g-txt').textContent = legenda; $('#grande').showModal(); }; }
  $('#g-fechar').addEventListener('click', () => $('#grande').close());

  function desenhar() {
    $('#falta').hidden = d.existe; for (const s of ['#agora', '#chegadas', '#pedidos', '#telegram']) $(s).hidden = !d.existe; $('#ultima').hidden = !d.ultima; if (!d.existe) return;
    const s = $('#cm-selo'); s.textContent = d.online ? 'Programa no ar' : 'Programa parado'; s.classList.toggle('fora', !d.online);
    $('#cm-estado').textContent = !d.online ? 'O vigia está parado' : d.hoje ? 'Vigiando hoje' : 'Hoje ele não está vigiando';
    $('#cm-texto').textContent = !d.online ? 'Em Servidor, toque em “Religar tudo”.' : `${d.hoje ? 'Você recebe no Telegram a foto de cada entrega que chegar.' : 'As fotos da câmera chegam, mas ninguém é avisado.'} ${d.fotosHoje ? `${d.fotosHoje} ${d.fotosHoje === 1 ? 'foto recebida' : 'fotos recebidas'} hoje.` : ''}${d.amanha && !d.hoje ? ' Amanhã ele vigia.' : ''}`;
    const fixo = d.fixo; $('[data-ordem="vigiar hoje"]').hidden = d.hoje; $('[data-ordem="nao vigiar hoje"]').hidden = !d.hoje || fixo; $('[data-ordem="vigiar amanha"]').hidden = d.amanha;
    if (!mexendo) { $('#cm-prog-txt').textContent = `${d.entregas.texto.charAt(0).toUpperCase()}${d.entregas.texto.slice(1)}.`; for (const c of $('.cm-chips').querySelectorAll('input')) c.checked = d.entregas.dias.includes(c.value); $('[name=de]').value = d.entregas.de; $('[name=ate]').value = d.entregas.ate; $('#cm-salvar').hidden = true; }
    $('#cm-pedidos').replaceChildren(...d.pedidos.map(linhaPedido));
    if (d.ultima) { foto($('#cm-ultima'), 'ultima.jpg', d.ultima.texto || 'Última foto', d.ultima.em); $('#cm-ultima-txt').textContent = `${quando(d.ultima.em)}. ${d.ultima.texto || ''} ${d.ultima.titulo ? 'Virou aviso.' : 'Não virou aviso.'}`; }
    $('#cm-vazio').hidden = d.eventos.length > 0;
    $('#cm-lista').replaceChildren(...d.eventos.map((e) => { const li = el('li'); const b = el('button'); b.type = 'button'; b.className = 'cm-foto'; foto(b, e.foto, `${e.titulo}. ${e.texto || ''}`); li.append(b, el('b', e.titulo), el('small', quando(e.em)), el('small', e.texto || '')); return li; }));
    const t = d.telegram; const q = $('#tg-quem'); q.replaceChildren(); if (t && t.quem) q.append('Saem pelo robô ', el('b', `@${t.bot}`), '.'); else q.textContent = 'Ainda não li o nome de quem recebe. Ele aparece aqui quando o vigia reiniciar.';
    const nomeDe = (x) => `${x.quem || x.nome}${x.usuario ? ` (@${x.usuario})` : ''}`;
    const linhaQuem = (...n) => { const li = el('li'); li.append(...n); return li; };
    $('#tg-lista').replaceChildren(...(t && t.quem ? [linhaQuem(el('span', nomeDe(t))), ...(t.mais || []).map((x) => { const b = el('button', 'Tirar'); b.type = 'button'; b.className = 'b'; b.setAttribute('aria-label', `Tirar ${x.nome}`); b.addEventListener('click', async () => { if (!confirm(`${x.nome} para de receber os avisos?`)) return; b.disabled = true; try { await api(`/telegram/quem/${x.id}`, 'DELETE'); await carregar(); dizer(`${x.nome} não recebe mais.`); } catch (e) { dizer(e.message); b.disabled = false; } }); return linhaQuem(el('span', nomeDe(x)), b); })] : []));
    const p = d.trocando; $('#tg-espera').hidden = !p; $('#tg-cancelar').hidden = !p; $('#tg-trocar').hidden = Boolean(p); $('#tg-somar').hidden = Boolean(p) || !(t && t.quem); $('#tg-cancelar').textContent = p && p.somar ? 'Cancelar' : 'Cancelar a troca'; $('#tg-teste').hidden = Boolean(p); $('#tg-abrir').hidden = !(p && p.bot);
    if (p) { $('#tg-codigo').textContent = p.codigo; $('#tg-abrir').href = `https://t.me/${p.bot}?start=${p.codigo}`; $('#tg-abrir').textContent = 'Abrir o robô neste celular'; // o código vai junto no Iniciar const m = Math.max(1, Math.round((Date.parse(p.ate) - Date.now()) / 60000)); $('#tg-ate').textContent = `Vale por mais ${m} ${m === 1 ? 'minuto' : 'minutos'}. Esta tela muda sozinha quando o código chegar.`; }
  }
  async function carregar() {
    const antes = d; d = await api(''); desenhar(); clearTimeout(relogio); relogio = setTimeout(() => { if (document.hidden) { relogio = setTimeout(rodar, 5000); return; } rodar(); }, d.trocando ? 4000 : 60_000);
    if (antes && antes.trocando && !d.trocando) { const mudou = JSON.stringify(antes.telegram) !== JSON.stringify(d.telegram); dizer(antes.trocando.somar ? (mudou ? 'Pronto. Esse celular também recebe os avisos.' : 'Ninguém foi adicionado. O código venceu ou esse Telegram já recebia.') : mudou ? 'Pronto. Os avisos agora vão para esse Telegram.' : 'A troca não foi concluída. O Telegram de antes continua valendo.'); }
  }
  const rodar = () => carregar().catch((e) => dizer(e.message));
  async function ordem(o, feito) { try { await api('/ordem', 'POST', { ordem: o }); dizer(feito); setTimeout(rodar, 5000); } catch (e) { dizer(e.message); } }
  for (const b of document.querySelectorAll('[data-ordem]')) b.addEventListener('click', () => ordem(b.dataset.ordem, 'Combinado. A tela muda em alguns segundos.'));
  // ---------- dias e horas ----------
  let mexendo = false;
  $('.cm-chips').append(...[['dom', 'Dom'], ['seg', 'Seg'], ['ter', 'Ter'], ['qua', 'Qua'], ['qui', 'Qui'], ['sex', 'Sex'], ['sab', 'Sáb']].map(([v, n]) => { const l = el('label'); const i = el('input'); i.type = 'checkbox'; i.value = v; l.append(i, el('span', n)); return l; }));
  $('#cm-prog').addEventListener('input', () => { mexendo = true; $('#cm-salvar').hidden = false; });
  $('#cm-prog').addEventListener('submit', async (e) => {
    e.preventDefault(); const b = $('#cm-salvar'); b.disabled = true;
    try { const r = await api('/entregas', 'PUT', { dias: [...$('.cm-chips').querySelectorAll(':checked')].map((x) => x.value), datas: d.entregas.datas, de: $('[name=de]').value, ate: $('[name=ate]').value }); mexendo = false; b.hidden = true; dizer(r.texto); setTimeout(rodar, 5000); } catch (x) { dizer(x.message); } b.disabled = false;
  });

  // ---------- outros pedidos e relatório ----------
  function linhaPedido(p) {
    const li = el('li'); const q = el('div'); q.append(el('b', p.nome), el('small', p.texto)); const r = el('button', 'Relatório'); r.type = 'button'; r.className = 'b'; r.addEventListener('click', () => abrirRelatorio(p));
    const x = el('button', 'Apagar'); x.type = 'button'; x.className = 'b sair'; x.addEventListener('click', async () => { if (!confirm(`Apagar o pedido “${p.nome}”?`)) return; try { await api(`/pedidos/${p.id}`, 'DELETE'); dizer('Pedido apagado.'); rodar(); } catch (e) { dizer(e.message); } }); li.append(q, r, x); return li;
  }
  let doRelatorio = null; const hojeBahia = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  async function verRelatorio() {
    const p = doRelatorio; const h = $('#r-horas'); h.replaceChildren(); $('#r-nota').textContent = 'Lendo…';
    try {
      const r = await api(`/relatorio?id=${encodeURIComponent(p.id)}&dia=${$('#r-dia').value}`); const pessoas = p.tipo === 'pessoas'; const maior = Math.max(1, ...r.horas.map((x) => (pessoas ? x.maximo : x.com)));
      h.replaceChildren(...r.horas.map((x) => { const v = pessoas ? x.maximo : x.com; const l = el('div'); l.className = 'r-linha'; const c = el('span'); const i = el('i'); i.style.width = `${Math.round(100 * v / maior)}%`; c.append(i); l.append(el('b', x.hora), c, el('em', pessoas ? `até ${v} numa foto · ${x.com} de ${x.fotos} fotos com gente` : `${x.com} de ${x.fotos} fotos`)); return l; }));
      $('#r-nota').textContent = r.fotos ? 'A conta é por foto. A câmera manda foto quando há movimento, então a mesma pessoa pode aparecer em várias.' : 'Nada anotado nesse dia. Para um dia que já passou, peça o relatório para a IA.';
    } catch (e) { $('#r-nota').textContent = e.message; }
  }
  function abrirRelatorio(p) { doRelatorio = p; $('#r-titulo').textContent = p.nome; $('#r-dia').value = hojeBahia(); $('#r-dia').max = hojeBahia(); $('#relatorio').showModal(); verRelatorio(); }
  $('#r-dia').addEventListener('change', verRelatorio); $('#r-fechar').addEventListener('click', () => $('#relatorio').close());
  $('#tg-teste').addEventListener('click', () => ordem('testar', 'Pedi o teste. Ele chega no Telegram em até 20 segundos.'));

  // ---------- troca do Telegram ----------
  const j = $('#janela'); const modo = () => document.querySelector('[name=modo]:checked').value; let somar = false; const ver = () => { $('#j-novo').hidden = somar || modo() !== 'novo'; $('#j-somar').hidden = !somar; for (const l of j.querySelectorAll('.cm-op')) l.hidden = somar; $('#j-titulo').textContent = somar ? 'Adicionar quem recebe' : 'Trocar o Telegram'; };
  for (const r of document.querySelectorAll('[name=modo]')) r.addEventListener('change', ver);
  const abrirJanela = (mais) => { somar = mais; $('#j-form').reset(); $('#j-erro').hidden = true; ver(); j.showModal(); if (mais) $('#j-senha').focus(); };
  $('#tg-trocar').addEventListener('click', () => abrirJanela(false)); $('#tg-somar').addEventListener('click', () => abrirJanela(true));
  $('#j-nao').addEventListener('click', () => j.close()); j.addEventListener('close', () => $('#j-form').reset());
  $('#j-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const b = $('#j-sim'); const er = $('#j-erro'); er.hidden = true; const novo = !somar && modo() === 'novo'; const chave = novo ? $('#j-chave').value.trim() : '';
    if (novo && !chave) { er.textContent = 'Cole a chave do robô.'; er.hidden = false; return; }
    b.disabled = true; try { await api('/telegram', 'POST', { senha: $('#j-senha').value, chave, somar }); j.close(); await carregar(); $('#telegram').scrollIntoView({ block: 'start' }); } catch (x) { er.textContent = x.message; er.hidden = false; } b.disabled = false;
  });
  $('#tg-cancelar').addEventListener('click', async () => { try { await api('/telegram', 'DELETE'); d.trocando = null; await carregar(); dizer('Cancelado. Nada mudou.'); } catch (e) { dizer(e.message); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) rodar(); }); rodar();
}());
