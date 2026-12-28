'use strict';
// Assistente por voz: ouve (reconhecimento de fala do navegador), pergunta ao servidor e fala a resposta.
(function () {
  const $ = (s) => document.querySelector(s);
  const historico = [];
  let gobox = 'https://goboxtobias.com.br';
  fetch('/admin/api/me', { credentials: 'same-origin' }).then((r) => r.json()).then((d) => { if (d.gobox) gobox = d.gobox; }).catch(() => {});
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
  function modo(m) { document.body.classList.remove('ouvindo', 'pensando', 'falando'); if (m) document.body.classList.add(m); }
  // Linha em cima do microfone: ouvindo, pensando ou um erro. A resposta fica na conversa.
  let ultimaT = null;
  function ultima(t) {
    const u = $('#ultima'); u.textContent = t || ''; clearTimeout(ultimaT);
    if (t && t !== 'Ouvindo…' && t !== '…') ultimaT = setTimeout(() => { if (!document.body.classList.contains('falando')) u.textContent = ''; }, 12000);
  }
  // Comandos de voz que abrem telas, sem passar pelo Gemini.
  const TELAS = [
    [/entreg|motoboy|rota/, '/admin/#entregas', 'Abrindo as entregas'],
    [/fatura|financ|ganh|lucro|dinheiro/, '/admin/#financeiro', 'Abrindo o faturamento'],
    [/saca/, '/admin/#sacas', 'Abrindo as sacas'],
    [/pacote|agência|agencia/, '/admin/#pacotes', 'Abrindo os pacotes'],
    [/ponto|hora/, '/admin/#ponto', 'Abrindo o ponto'],
    [/nota|contador/, '/admin/#notas', 'Abrindo as notas'],
    [/consulta|site/, '/', 'Abrindo a consulta'],
    [/hoje|resumo|servidor/, '/admin/servidor.html', 'Abrindo o resumo de hoje'],
    [/painel/, '/admin/', 'Abrindo o painel'],
    [/achadinho|oferta/, '/admin/achadinhos.html', 'Abrindo os Achadinhos']
  ];
  function navegar(texto) {
    // "abre as entregas", "mostra o faturamento" ou só "sacas" (até 3 palavras).
    const t = texto.trim().toLowerCase().replace(/[.!?]+$/, '');
    const m = /^(?:me\s+)?(?:abr[aei]r?|abre|mostr[aei]r?|ir (?:para|pra)|vai (?:para|pra)|v[aá] (?:para|pra)|entrar? (?:em|no|na)|ver)\s+(.+)/i.exec(t);
    const resto = m ? m[1] : (t.split(/\s+/).length <= 3 ? t : null);
    if (!resto) return false;
    const alvo = TELAS.find(([re]) => re.test(resto));
    if (!alvo) return false;
    ultima(alvo[2] + '…');
    // As telas da empresa abrem no painel da GoBox; as do servidor, aqui.
    falar(alvo[2]).finally(() => { const a = document.createElement('a'); a.href = /^\/admin\/(#|$)/.test(alvo[1]) || alvo[1] === '/' ? gobox + alvo[1] : alvo[1]; document.body.append(a); a.click(); a.remove(); });
    return true;
  }

  // ---------- voz ----------
  const Reconhecer = window.SpeechRecognition || window.webkitSpeechRecognition;
  // Dentro do app GoBox (APK do S23) a voz vem do Android, pela ponte GoBoxApp.
  const APP = !!(window.GoBoxApp && window.GoBoxApp.noApp && window.GoBoxApp.noApp());
  let rec = null; let ouvindo = false;
  // Voz do Gemini (natural): o servidor gera o áudio e o navegador toca pelo próprio site.
  // Se falhar, usa a voz do celular.
  let audioAtual = null;
  async function falar(texto) {
    if (!$('#falar').checked) return;
    if (APP) { try { window.GoBoxApp.falando(true); } catch { /* app antigo */ } }
    try { return await falarDeFato(texto); } finally { if (APP) { try { window.GoBoxApp.falando(false); } catch { /* app antigo */ } } }
  }
  async function falarDeFato(texto) {
    const voz = $('#voz').value;
    if (voz !== 'celular') {
      falando = true; pararDeOuvir();
      try {
        const r = await api('/assistente/voz', { method: 'POST', body: { texto, voz } });
        await new Promise((ok, falhou) => {
          if (audioAtual) audioAtual.pause();
          audioAtual = new Audio(`/admin/api/assistente/audio/${encodeURIComponent(r.id)}`);
          modo('falando');
          audioAtual.onended = ok; audioAtual.onerror = falhou;
          audioAtual.play().catch(falhou);
        });
        falando = false; modo(null);
        return;
      } catch { falando = false; /* cai na voz do celular */ }
    }
    return falarCelular(texto);
  }
  function falarCelular(texto) {
    if (!('speechSynthesis' in window)) return Promise.resolve();
    falando = true; pararDeOuvir();
    return new Promise((ok0) => {
      modo('falando');
      const ok = () => { falando = false; modo(null); ok0(); };
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(texto.replace(/[*_#]/g, ''));
      u.lang = 'pt-BR';
      const voz = speechSynthesis.getVoices().find((v) => v.lang && v.lang.toLowerCase().startsWith('pt-br'));
      if (voz) u.voice = voz;
      u.onend = ok; u.onerror = ok;
      speechSynthesis.speak(u);
    });
  }
  // Saudação ("Pode perguntar") na voz escolhida; o áudio fica guardado para ser instantâneo.
  const saudacoes = {};
  async function prepararSaudacao(voz) {
    const r = await api('/assistente/voz', { method: 'POST', body: { texto: 'Pode perguntar.', voz } });
    const b = await (await fetch(`/admin/api/assistente/audio/${encodeURIComponent(r.id)}`, { credentials: 'same-origin' })).blob();
    saudacoes[voz] = URL.createObjectURL(b);
  }
  // Deixa a saudação da voz escolhida pronta assim que a página abre.
  async function saudar() {
    const voz = $('#voz').value;
    if (voz === 'celular' || !$('#falar').checked) return;
    try {
      if (!saudacoes[voz]) {
        // Primeira vez com esta voz: busca o áudio (no máximo 6 s); depois fica guardado.
        const pronto = await Promise.race([prepararSaudacao(voz).then(() => true), new Promise((r) => setTimeout(() => r(false), 6000))]);
        if (!pronto) return;
      }
      await new Promise((ok) => {
        const a = new Audio(saudacoes[voz]); a.onended = ok; a.onerror = ok;
        setTimeout(ok, 3500); // nunca trava a tecla esperando o áudio
        modo('falando'); a.play().catch(ok);
      });
    } catch { /* sem saudação */ } finally { modo(null); }
  }
  // Tecla GoBox do widget: começa sempre do zero (para áudio, limpa estados presos), saúda e ouve.
  window.GoBoxFalar = async () => {
    if (ouvindo && window.GoBoxOuvido && window.GoBoxOuvido.ouvindo()) { window.GoBoxOuvido.parar(); return; } // segundo toque: terminei de falar
    if (ouvindo) { ouvindo = false; if (APP) try { window.GoBoxApp.parar(); } catch { /* */ } else if (rec) try { rec.stop(); } catch { /* */ } modo(null); ultima(''); return; }
    if (audioAtual) { audioAtual.pause(); audioAtual = null; }
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    falando = false; ocupado = false;
    ouvir(); // sem saudação falada: só o bipe normal do microfone
  };
  // O serviço do app ouviu "GoBox, …" com a tela aberta: pergunta por aqui.
  window.GoBoxAppComando = (texto) => { if (!ocupado) perguntar(String(texto || '').trim()); };
  async function ouvirApp() {
    const O = window.GoBoxOuvido;
    if (ouvindo) { if (O && O.ouvindo()) O.parar(); else window.GoBoxApp.parar(); return; }
    if (O && O.pode()) {
      if ('speechSynthesis' in window) speechSynthesis.cancel(); if (audioAtual) audioAtual.pause();
      try { window.GoBoxApp.falando(true); } catch { /* app antigo */ } // a escuta em segundo plano solta o microfone
      const solto = () => { ouvindo = false; $('#mic').classList.remove('ouvindo'); modo(null); };
      try {
        const t = await O.ouvir({
          aoOuvir: (an) => { ouvindo = true; $('#mic').classList.add('ouvindo'); estado('Ouvindo…'); modo('ouvindo'); ultima('Ouvindo…'); if (navigator.vibrate) navigator.vibrate(40); },
          aoParar: () => { solto(); estado('Entendendo…'); modo('pensando'); ultima('…'); }
        });
        solto(); try { window.GoBoxApp.falando(false); } catch { /* app antigo */ }
        if (t) await perguntar(t); else { ultima(''); estado('Toque no microfone e fale'); }
        return;
      } catch (e) {
        solto(); try { window.GoBoxApp.falando(false); } catch { /* app antigo */ }
        if (!e.semMicrofone) { ultima(`Não consegui ouvir (${e.message}). Toque de novo.`); estado('Toque no microfone e fale'); return; }
      } // sem microfone na página: tenta o reconhecimento do Android
    }
    if ('speechSynthesis' in window) speechSynthesis.cancel(); if (audioAtual) audioAtual.pause();
    window.GoBoxAppVoz = async (tipo, texto) => {
      if (tipo === 'ouvindo') { ouvindo = true; $('#mic').classList.add('ouvindo'); estado('Ouvindo…'); modo('ouvindo'); ultima('Ouvindo…'); }
      else if (tipo === 'parcial') $('#pergunta').value = texto;
      else if (tipo === 'final') { ouvindo = false; $('#mic').classList.remove('ouvindo'); modo(null); if (texto.trim()) await perguntar(texto.trim()); else estado('Não entendi. Tente de novo.'); }
      else { ouvindo = false; $('#mic').classList.remove('ouvindo'); modo(null); ultima(texto ? `Não consegui ouvir (${texto}). Toque de novo.` : ''); estado('Toque no microfone e fale'); }
    };
    window.GoBoxApp.ouvir();
  }
  function ouvir() {
    if (APP) { ouvirApp(); return; }
    if (!Reconhecer) { estado('Este navegador não reconhece voz. Use o Chrome no celular ou digite.'); return; }
    if (ouvindo) { rec.stop(); return; }
    if ('speechSynthesis' in window) speechSynthesis.cancel(); if (audioAtual) audioAtual.pause();
    rec = new Reconhecer(); rec.lang = 'pt-BR'; rec.interimResults = true; rec.maxAlternatives = 1;
    let final = '';
    rec.onstart = () => { ouvindo = true; $('#mic').classList.add('ouvindo'); estado('Ouvindo…'); modo('ouvindo'); ultima('Ouvindo…'); };
    rec.onresult = (ev) => {
      let parcial = '';
      for (const r of ev.results) { if (r.isFinal) final = r[0].transcript; else parcial += r[0].transcript; }
      $('#pergunta').value = final || parcial;
    };
    rec.onerror = (ev) => { estado(ev.error === 'not-allowed' ? 'Permita o microfone para este site.' : 'Não entendi. Tente de novo.'); };
    rec.onend = async () => {
      ouvindo = false; $('#mic').classList.remove('ouvindo'); if (document.body.classList.contains('ouvindo')) modo(null);
      if (final.trim()) await perguntar(final.trim()); else estado(alexa ? 'Diga “Olá, GoBox” e a pergunta' : 'Toque no microfone e fale');
      if (alexa) ouvirSempre();
    };
    rec.start();
  }

  // ---------- modo Alexa: ouve sempre e só responde quando ouve "Box" ----------
  // Usa o reconhecimento de voz do Chrome em modo contínuo; quando ele para (silêncio,
  // rede), religa sozinho. Enquanto o assistente fala, não ouve (para não ouvir a si mesmo).
  const ACORDAR = /\b(?:ok\s+|oi\s+|olá\s+|ola\s+|ei\s+|e\s+aí\s+|go\s*)?b[oó]x\b[\s,.:!?-]*/i;
  let alexa = false; let recAlexa = null; let aguardandoComando = false; let travaTela = null; let falando = false;
  async function manterTelaLigada() {
    try { if ('wakeLock' in navigator) travaTela = await navigator.wakeLock.request('screen'); } catch { /* sem trava de tela */ }
  }
  document.addEventListener('visibilitychange', () => { if (alexa && document.visibilityState === 'visible') { manterTelaLigada(); ouvirSempre(); } });
  function bip() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)(); const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = 880; g.gain.value = 0.08; o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.12); o.onended = () => ctx.close().catch(() => {});
    } catch { /* sem áudio */ }
  }
  function ouvirSempre() {
    if (!alexa || falando || ocupado || recAlexa) return;
    recAlexa = new Reconhecer(); recAlexa.lang = 'pt-BR'; recAlexa.continuous = true; recAlexa.interimResults = false;
    recAlexa.onresult = (ev) => {
      const t = ev.results[ev.results.length - 1][0].transcript.trim();
      if (!t) return;
      if (aguardandoComando) { aguardandoComando = false; modo(null); comando(t); return; }
      const m = ACORDAR.exec(t);
      if (!m) return;
      const resto = t.slice(m.index + m[0].length).trim();
      if (resto.length > 2) comando(resto);
      else { aguardandoComando = true; bip(); estado('Pode falar…'); modo('ouvindo'); ultima('Ouvindo…'); setTimeout(() => { if (aguardandoComando) { aguardandoComando = false; modo(null); estado('Diga “Olá, GoBox” e a pergunta'); } }, 8000); }
    };
    recAlexa.onerror = (ev) => { if (ev.error === 'not-allowed') { desligarAlexa(); estado('Permita o microfone para este site.'); } };
    recAlexa.onend = () => { recAlexa = null; if (alexa && !falando && !ocupado) setTimeout(ouvirSempre, 400); };
    try { recAlexa.start(); estado('Diga “Olá, GoBox” e a pergunta'); } catch { recAlexa = null; setTimeout(ouvirSempre, 1500); }
  }
  function pararDeOuvir() { if (recAlexa) { const r = recAlexa; recAlexa = null; r.onend = null; try { r.abort(); } catch { /* já parou */ } } }
  async function comando(t) {
    pararDeOuvir();
    await perguntar(t);
    ouvirSempre();
  }
  function ligarAlexa() {
    if (!Reconhecer) { estado('Este navegador não reconhece voz. Use o Chrome.'); return; }
    alexa = true; document.body.classList.add('modo-alexa');
    $('#alexa').classList.add('ligado'); $('#alexa').textContent = 'Escuta contínua ligada · toque para desligar';
    $('#falar').checked = true; $('#continuo').checked = false;
    manterTelaLigada(); ouvirSempre();
  }
  function desligarAlexa() {
    alexa = false; aguardandoComando = false; pararDeOuvir(); document.body.classList.remove('modo-alexa');
    $('#alexa').classList.remove('ligado'); $('#alexa').textContent = 'Ligar escuta contínua (diga “Olá, GoBox”)';
    if (travaTela) { travaTela.release().catch(() => {}); travaTela = null; }
    estado('Toque no microfone e fale');
    try { localStorage.setItem('gobox-alexa', '0'); } catch { /* sem armazenamento */ }
  }

  async function perguntar(texto) {
    if (ocupado || !texto) return;
    if (navegar(texto)) return;
    ocupado = true; $('#pergunta').value = ''; $('#sugestoes').hidden = true;
    msg('voce', texto);
    const espera = msg('assistente pensando', 'Pensando…');
    estado('Pensando…'); modo('pensando'); ultima('…');
    try {
      const r = await api('/assistente/perguntar', { method: 'POST', body: { pergunta: texto, historico } });
      espera.remove();
      msg('assistente', r.resposta, r.lembrados && r.lembrados.length ? `Guardei na memória: ${r.lembrados.join(' · ')}` : null);
      ultima('');
      historico.push({ de: 'voce', texto }, { de: 'assistente', texto: r.resposta });
      estado('Respondendo…');
      await falar(r.resposta);
      estado(alexa ? 'Diga “Olá, GoBox” e a pergunta' : 'Toque no microfone e fale');
      if (!alexa && $('#continuo').checked && Reconhecer) setTimeout(ouvir, 300);
    } catch (e) { espera.remove(); modo(null); ultima('Não consegui responder agora.'); msg('assistente', /fetch|network/i.test(e.message) ? 'Sem internet ou o endereço do servidor mudou. Abra o link mais recente.' : e.message); estado('Toque no microfone e fale'); }
    finally { ocupado = false; if (!falando) modo(null); }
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
      if (APP) {
        const b = $('#alexa');
        const pintar = () => { const on = window.GoBoxApp.escutaLigada(); b.classList.toggle('ligado', on); b.textContent = on ? 'Escuta “GoBox” em segundo plano: LIGADA (toque para desligar)' : 'Escuta “GoBox” em segundo plano: DESLIGADA (toque para ligar)'; };
        pintar(); b.onclick = (ev) => { ev.stopImmediatePropagation(); window.GoBoxApp.ligarEscuta(!window.GoBoxApp.escutaLigada()); pintar(); };
        try { window.GoBoxApp.voz($('#voz').value); } catch { /* app antigo */ }
        // Mostra o que a escuta em segundo plano está fazendo (ouvindo, o que ouviu, erros).
        const ee = $('#escuta-estado');
        const ver = () => {
          try {
            const e = window.GoBoxApp.estadoEscuta(); const off = e === 'desligada';
            ee.textContent = 'Escuta contínua: ' + e; ee.hidden = off;
          } catch { ee.hidden = true; }
        };
        ee.addEventListener('click', () => { try { if (window.GoBoxApp.estadoEscuta() === 'desligada') { window.GoBoxApp.ligarEscuta(true); pintar(); ver(); } } catch { /* app antigo */ } });
        ver(); setInterval(ver, 2000);
      } else if (!Reconhecer) { $('#mic').hidden = true; $('#alexa').hidden = true; }
      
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
  try { const v = localStorage.getItem('gobox-voz'); if (v && $(`#voz option[value="${v}"]`)) $('#voz').value = v; } catch { /* sem armazenamento */ }
  $('#voz').addEventListener('change', () => { try { localStorage.setItem('gobox-voz', $('#voz').value); } catch { /* sem armazenamento */ } if (APP) try { window.GoBoxApp.voz($('#voz').value); } catch { /* app antigo */ } });
  $('#ouvir-voz').addEventListener('click', async () => {
    const b = $('#ouvir-voz'); b.disabled = true; b.textContent = '…';
    const antes = $('#falar').checked; $('#falar').checked = true;
    await falar('Oi, Geysson! Eu sou o GoBox, seu assistente. Essa é a minha voz.');
    $('#falar').checked = antes; b.disabled = false; b.textContent = 'Ouvir';
  });
  // Um toque: ouve. Tocar enquanto ele fala faz parar.
  $('#mic').addEventListener('click', () => {
    if (falando) { if (audioAtual) audioAtual.pause(); if ('speechSynthesis' in window) speechSynthesis.cancel(); falando = false; modo(null); return; }
    if (alexa) pararDeOuvir(); window.GoBoxFalar();
  });
  $('#abrir-pedir').addEventListener('click', () => window.GoBoxPedir && window.GoBoxPedir());
  $('#alexa').addEventListener('click', () => {
    if (APP) return;
    if (alexa) desligarAlexa();
    else { ligarAlexa(); try { localStorage.setItem('gobox-alexa', '1'); } catch { /* sem armazenamento */ } }
  });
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
