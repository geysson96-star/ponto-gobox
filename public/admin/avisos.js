'use strict';
// Avisos no celular: mostra o canal do ntfy (só para o dono logado), copia, assina no app e manda teste.
(function () {
  const $ = (s) => document.querySelector(s);
  const aviso = (t) => { const a = $('#av-aviso'); a.textContent = t || ''; a.hidden = !t; };
  async function api(caminho, opcoes = {}) {
    const r = await fetch('/admin/api' + caminho, { method: opcoes.method || 'GET', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' } });
    if (r.status === 401) { location.href = '/admin/assistente.html'; throw new Error('login'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.erro || 'Não deu certo agora.');
    return j;
  }
  let canal = '';
  api('/avisos').then((d) => {
    canal = d.canal;
    if (!canal) { $('#av-canal').textContent = '(ainda não configurado no S23)'; return; }
    $('#av-canal').textContent = canal;
    $('#av-abrir').href = `ntfy://${d.servidor}/${encodeURIComponent(canal)}`;
  }).catch((e) => aviso(e.message));
  $('#av-copiar').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(canal); aviso('Nome copiado. Agora cole no app ntfy.'); }
    catch { aviso('Não consegui copiar: segure o dedo no nome acima para copiar.'); }
  });
  $('#av-teste').addEventListener('click', async () => {
    try { await api('/avisos/teste', { method: 'POST' }); aviso('Aviso de teste enviado. Deve chegar em segundos.'); }
    catch (e) { aviso(e.message); }
  });
})();
