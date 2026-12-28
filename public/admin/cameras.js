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
    $('#falta').hidden = d.existe; for (const s of ['#agora', '#chegadas', '#telegram']) $(s).hidden = !d.existe; $('#ultima').hidden = !d.ultima; if (!d.existe) return;
    const s = $('#cm-selo'); s.textContent = d.online ? 'Programa no ar' : 'Programa parado'; s.classList.toggle('fora', !d.online);
    $('#cm-estado').textContent = !d.online ? 'O vigia está parado' : d.hoje ? 'Vigiando hoje' : 'Hoje ele não está vigiando';
    $('#cm-texto').textContent = !d.online ? 'Em Servidor, toque em “Religar tudo”.' : `${d.hoje ? 'Você recebe no Telegram a foto de cada entrega que chegar.' : 'As fotos da câmera chegam, mas ninguém é avisado.'} ${d.fotosHoje ? `${d.fotosHoje} ${d.fotosHoje === 1 ? 'foto recebida' : 'fotos recebidas'} hoje.` : ''}${d.amanha && !d.hoje ? ' Amanhã ele vigia.' : ''}`;
    const fixo = d.modo === 'todos' || d.domingo; $('[data-ordem="vigiar hoje"]').hidden = d.hoje; $('[data-ordem="nao vigiar hoje"]').hidden = !d.hoje || fixo; $('[data-ordem="vigiar amanha"]').hidden = d.amanha; $('#cm-modo').value = d.modo === 'todos' ? 'vigiar todos' : 'so domingo';
    if (d.ultima) { foto($('#cm-ultima'), 'ultima.jpg', d.ultima.texto || 'Última foto', d.ultima.em); $('#cm-ultima-txt').textContent = `${quando(d.ultima.em)}. ${d.ultima.texto || ''} ${d.ultima.titulo ? 'Virou aviso.' : 'Não virou aviso.'}`; }
    $('#cm-vazio').hidden = d.eventos.length > 0;
    $('#cm-lista').replaceChildren(...d.eventos.map((e) => { const li = el('li'); const b = el('button'); b.type = 'button'; b.className = 'cm-foto'; foto(b, e.foto, `${e.titulo}. ${e.texto || ''}`); li.append(b, el('b', e.titulo), el('small', quando(e.em)), el('small', e.texto || '')); return li; }));
    const t = d.telegram; const q = $('#tg-quem'); q.replaceChildren(); if (t && t.quem) q.append('Hoje quem recebe é ', el('b', `${t.quem}${t.usuario ? ` (@${t.usuario})` : ''}`), ', pelo robô ', el('b', `@${t.bot}`), '.'); else q.textContent = 'Ainda não li o nome de quem recebe. Ele aparece aqui quando o vigia reiniciar.';
    const p = d.trocando; $('#tg-espera').hidden = !p; $('#tg-cancelar').hidden = !p; $('#tg-trocar').hidden = Boolean(p); $('#tg-teste').hidden = Boolean(p); $('#tg-abrir').hidden = !(p && p.bot);
    if (p) { $('#tg-codigo').textContent = p.codigo; $('#tg-abrir').href = `https://t.me/${p.bot}`; $('#tg-abrir').textContent = `Abrir @${p.bot}`; const m = Math.max(1, Math.round((Date.parse(p.ate) - Date.now()) / 60000)); $('#tg-ate').textContent = `Vale por mais ${m} ${m === 1 ? 'minuto' : 'minutos'}. Esta tela muda sozinha quando o código chegar.`; }
  }
  async function carregar() {
    const antes = d; d = await api(''); desenhar(); clearTimeout(relogio); relogio = setTimeout(() => { if (document.hidden) { relogio = setTimeout(rodar, 5000); return; } rodar(); }, d.trocando ? 4000 : 60_000);
    if (antes && antes.trocando && !d.trocando) { const mudou = JSON.stringify(antes.telegram) !== JSON.stringify(d.telegram); dizer(mudou ? 'Pronto. Os avisos agora vão para esse Telegram.' : 'A troca não foi concluída. O Telegram de antes continua valendo.'); }
  }
  const rodar = () => carregar().catch((e) => dizer(e.message));
  async function ordem(o, feito) { try { await api('/ordem', 'POST', { ordem: o }); dizer(feito); setTimeout(rodar, 5000); } catch (e) { dizer(e.message); } }
  for (const b of document.querySelectorAll('[data-ordem]')) b.addEventListener('click', () => ordem(b.dataset.ordem, 'Combinado. A tela muda em alguns segundos.'));
  $('#cm-modo').addEventListener('change', (e) => ordem(e.target.value, 'Combinado. A tela muda em alguns segundos.'));
  $('#tg-teste').addEventListener('click', () => ordem('testar', 'Pedi o teste. Ele chega no Telegram em até 20 segundos.'));

  // ---------- troca do Telegram ----------
  const j = $('#janela'); const modo = () => document.querySelector('[name=modo]:checked').value; const ver = () => { $('#j-novo').hidden = modo() !== 'novo'; };
  for (const r of document.querySelectorAll('[name=modo]')) r.addEventListener('change', ver);
  $('#tg-trocar').addEventListener('click', () => { $('#j-form').reset(); $('#j-erro').hidden = true; ver(); j.showModal(); });
  $('#j-nao').addEventListener('click', () => j.close()); j.addEventListener('close', () => $('#j-form').reset());
  $('#j-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const b = $('#j-sim'); const er = $('#j-erro'); er.hidden = true; const chave = modo() === 'novo' ? $('#j-chave').value.trim() : '';
    if (modo() === 'novo' && !chave) { er.textContent = 'Cole a chave do robô.'; er.hidden = false; return; }
    b.disabled = true; try { await api('/telegram', 'POST', { senha: $('#j-senha').value, chave }); j.close(); await carregar(); $('#telegram').scrollIntoView({ block: 'start' }); } catch (x) { er.textContent = x.message; er.hidden = false; } b.disabled = false;
  });
  $('#tg-cancelar').addEventListener('click', async () => { try { await api('/telegram', 'DELETE'); d.trocando = null; await carregar(); dizer('Troca cancelada. Nada mudou.'); } catch (e) { dizer(e.message); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) rodar(); }); rodar();
}());
