'use strict';
// Assistente por voz: ouve (reconhecimento de fala do navegador), pergunta ao servidor e fala a resposta.
(function () {
  const $ = (s) => document.querySelector(s);
  const historico = [];
  let ocupado = false;

  async function api(caminho, opcoes = {}) {
    const o = { credentials: 'same-origin', cache: 'no-store', ...opcoes, headers: {} };
    if (o.body) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(o.body); }
    const r = await fetch('/admin/api' + caminho, o);
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { mostrarLogin(); throw new Error('Entre de novo.'); }
    if (!r.ok) throw new Error(d.erro || `O servidor respondeu com erro ${r.status}. Tente de novo em instantes.`);
    return d;
  }
  const quando = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  function mostrarLogin() { $('#chat').hidden = true; $('#login').hidden = false; }
  function msg(de, texto, extra) {
    const d = document.createElement('div'); d.className = `as-msg ${de}`; d.textContent = texto;
    if (extra) { const s = document.createElement('small'); s.textContent = extra; d.append(s); }
    $('#mensagens').append(d); d.scrollIntoView({ block: 'end', behavior: 'smooth' });
    return d;
  }
  function estado(t) { $('#estado').textContent = t; }

  // ---------- voz ----------
  const Reconhecer = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null; let ouvindo = false;
  function falar(texto) {
    if (!$('#falar').checked || !('speechSynthesis' in window)) return Promise.resolve();
    return new Promise((ok) => {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(texto.replace(/[*_#]/g, ''));
      u.lang = 'pt-BR';
      const voz = speechSynthesis.getVoices().find((v) => v.lang && v.lang.toLowerCase().startsWith('pt-br'));
      if (voz) u.voice = voz;
      u.onend = ok; u.onerror = ok;
      speechSynthesis.speak(u);
    });
  }
  function ouvir() {
    if (!Reconhecer) { estado('Este navegador não reconhece voz. Use o Chrome no celular ou digite.'); return; }
    if (ouvindo) { rec.stop(); return; }
    speechSynthesis && speechSynthesis.cancel();
    rec = new Reconhecer(); rec.lang = 'pt-BR'; rec.interimResults = true; rec.maxAlternatives = 1;
    let final = '';
    rec.onstart = () => { ouvindo = true; $('#mic').classList.add('ouvindo'); estado('Ouvindo…'); };
    rec.onresult = (ev) => {
      let parcial = '';
      for (const r of ev.results) { if (r.isFinal) final = r[0].transcript; else parcial += r[0].transcript; }
      $('#pergunta').value = final || parcial;
    };
    rec.onerror = (ev) => { estado(ev.error === 'not-allowed' ? 'Permita o microfone para este site.' : 'Não entendi. Tente de novo.'); };
    rec.onend = () => { ouvindo = false; $('#mic').classList.remove('ouvindo'); if (final.trim()) perguntar(final.trim()); else estado('Toque no microfone e fale'); };
    rec.start();
  }

  async function perguntar(texto) {
    if (ocupado || !texto) return;
    ocupado = true; $('#pergunta').value = ''; $('#sugestoes').hidden = true;
    msg('voce', texto);
    const espera = msg('assistente pensando', 'Pensando…');
    estado('Pensando…');
    try {
      const r = await api('/assistente/perguntar', { method: 'POST', body: { pergunta: texto, historico } });
      espera.remove();
      msg('assistente', r.resposta, r.lembrados && r.lembrados.length ? `Guardei na memória: ${r.lembrados.join(' · ')}` : null);
      historico.push({ de: 'voce', texto }, { de: 'assistente', texto: r.resposta });
      estado('Respondendo…');
      await falar(r.resposta);
      estado('Toque no microfone e fale');
      if ($('#continuo').checked && Reconhecer) setTimeout(ouvir, 300);
    } catch (e) { espera.remove(); msg('assistente', /fetch|network/i.test(e.message) ? 'Sem internet ou o endereço do servidor mudou. Abra o link mais recente.' : e.message); estado('Toque no microfone e fale'); }
    finally { ocupado = false; }
  }

  // ---------- memória ----------
  async function abrirMemoria() {
    const d = await api('/assistente/memoria');
    const lm = $('#lista-memoria'); lm.replaceChildren();
    for (const m of d.memoria.slice().reverse()) {
      const li = document.createElement('li'); const t = document.createElement('span'); t.textContent = m.texto;
      const b = document.createElement('button'); b.textContent = '✕'; b.setAttribute('aria-label', 'Esquecer');
      b.onclick = async () => { if (confirm('Esquecer isso?')) { await api(`/assistente/memoria/${m.id}`, { method: 'DELETE' }); abrirMemoria(); } };
      li.append(t, b); lm.append(li);
    }
    if (!d.memoria.length) lm.innerHTML = '<li>Nada ainda.</li>';
    const ld = $('#lista-diario'); ld.replaceChildren();
    for (const x of d.diario) { const li = document.createElement('li'); const t = document.createElement('span'); t.textContent = x.texto; const s = document.createElement('small'); s.textContent = quando(x.em); li.append(t, s); ld.append(li); }
    if (!d.diario.length) ld.innerHTML = '<li>Nada ainda.</li>';
    if (!$('#memoria').open) $('#memoria').showModal();
  }

  async function iniciar() {
    try {
      const d = await api('/assistente/memoria');
      $('#login').hidden = true; $('#chat').hidden = false;
      if (!d.configurado) { $('#aviso').textContent = 'Falta a chave do Gemini no servidor. No celular, rode: bash scripts/configurar-assistente-s23.sh'; $('#aviso').hidden = false; }
      if (!Reconhecer) $('#mic').hidden = true;
    } catch { /* login aparece */ }
  }
  $('#login').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      const r = await fetch('/admin/api/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: $('#usuario').value, senha: $('#senha').value }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.erro || 'Não entrou.');
      $('#erro-login').textContent = ''; iniciar();
    } catch (e) { $('#erro-login').textContent = e.message; }
  });
  $('#form').addEventListener('submit', (ev) => { ev.preventDefault(); perguntar($('#pergunta').value.trim()); });
  $('#mic').addEventListener('click', ouvir);
  for (const b of document.querySelectorAll('#sugestoes button')) b.addEventListener('click', () => perguntar(b.textContent));
  $('#abrir-memoria').addEventListener('click', () => abrirMemoria().catch((e) => alert(e.message)));
  $('#fechar-memoria').addEventListener('click', () => $('#memoria').close());
  $('#form-memoria').addEventListener('submit', async (ev) => {
    ev.preventDefault(); const t = $('#novo-fato').value.trim(); if (!t) return;
    try { await api('/assistente/memoria', { method: 'POST', body: { texto: t } }); $('#novo-fato').value = ''; abrirMemoria(); } catch (e) { alert(e.message); }
  });
  if ('speechSynthesis' in window) speechSynthesis.getVoices();
  iniciar();
}());
