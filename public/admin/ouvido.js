'use strict';
// Ouvido da GoBox no app do S23: grava a fala, para sozinho no silêncio e manda ao servidor, que devolve o texto.
// Mede o volume de verdade, então sabe dizer se não chegou som ou se só não deu para entender.
(function () {
  const TAXA = 16000; const PASSO = 2048;
  let atual = null; // gravação em andamento
  const db = (v) => Math.round(20 * Math.log10(Math.max(v, 1e-5)));
  // Junta os pedaços, passa para 16 mil amostras por segundo e sobe o volume de quem falou baixo.
  function paraWav(pedacos, taxa, pico) {
    let n = 0; for (const p of pedacos) n += p.length; const tudo = new Float32Array(n); let i = 0; for (const p of pedacos) { tudo.set(p, i); i += p.length; }
    const r = taxa / TAXA; const m = Math.floor(n / r); const ganho = Math.min(12, 0.85 / Math.max(pico, 0.02));
    const v = new DataView(new ArrayBuffer(44 + m * 2)); const t = (o, s) => { for (let k = 0; k < s.length; k += 1) v.setUint8(o + k, s.charCodeAt(k)); };
    t(0, 'RIFF'); v.setUint32(4, 36 + m * 2, true); t(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, TAXA, true); v.setUint32(28, TAXA * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); t(36, 'data'); v.setUint32(40, m * 2, true);
    for (let k = 0; k < m; k += 1) { const a = Math.floor(k * r); const b = Math.max(a + 1, Math.floor((k + 1) * r)); let s = 0; for (let j = a; j < b; j += 1) s += tudo[j]; v.setInt16(44 + k * 2, Math.max(-1, Math.min(1, (s / (b - a)) * ganho)) * 32767, true); }
    return v.buffer;
  }
  const pode = () => Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && (window.AudioContext || window.webkitAudioContext));
  // aoOuvir(analisador): começou a gravar. aoParar(): parou, está entendendo. Devolve o texto.
  async function ouvir({ aoOuvir = () => {}, aoParar = () => {} } = {}) {
    if (atual) { atual.parar(); return ''; }
    let fluxo;
    try { fluxo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: false, channelCount: 1 } }); }
    catch (e) { throw Object.assign(new Error(e.name === 'NotAllowedError' ? 'o microfone está sem permissão' : 'não consegui abrir o microfone'), { semMicrofone: true }); }
    const ctx = new (window.AudioContext || window.webkitAudioContext)(); const pedacos = []; let pico = 0; let piso = 1; let falou = 0; let calado = 0; let total = 0; let alto = 0;
    const gravado = await new Promise((fim) => {
      const fonte = ctx.createMediaStreamSource(fluxo); const an = ctx.createAnalyser(); an.fftSize = 128; an.smoothingTimeConstant = 0.75; const no = ctx.createScriptProcessor(PASSO, 1, 1); let acabou = false;
      const parar = () => { if (acabou) return; acabou = true; no.onaudioprocess = null; try { fonte.disconnect(); no.disconnect(); an.disconnect(); } catch { /* já solto */ } for (const f of fluxo.getTracks()) f.stop(); fim(true); };
      no.onaudioprocess = (ev) => {
        const x = new Float32Array(ev.inputBuffer.getChannelData(0)); pedacos.push(x); let s = 0; for (const a of x) { s += a * a; const b = Math.abs(a); if (b > pico) pico = b; }
        const rms = Math.sqrt(s / x.length); const seg = x.length / ctx.sampleRate; total += seg;
        if (rms > 1e-5) piso = rms < piso ? rms : piso * 1.01; // barulho de fundo: cai na hora, sobe devagar
        // Fala = bem acima do fundo e perto do volume de quem está falando. Em loja barulhenta, o fundo não conta como fala.
        alto = Math.max(alto * 0.985, rms); const fala = rms > Math.max(0.004, piso * 2.2) && (falou < 0.25 || rms > alto * 0.22);
        if (fala) { falou += seg; calado = 0; } else calado += seg;
        if ((falou > 0.25 && calado > 1.1) || (falou <= 0.25 && total > 7) || total > 12) parar();
      };
      fonte.connect(an); an.connect(no); no.connect(ctx.destination); atual = { parar }; if (ctx.state === 'suspended') ctx.resume(); aoOuvir(an);
    });
    atual = null; const taxa = ctx.sampleRate; ctx.close().catch(() => {}); if (!gravado) return ''; aoParar();
    if (pico < 0.004) throw new Error('não chegou som. Confira se a parte de baixo do celular, ao lado do carregador, está livre');
    if (total < 0.5) return '';
    const r = await fetch('/admin/api/assistente/ouvir', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'audio/wav', 'X-Volume': String(db(pico)) }, body: paraWav(pedacos, taxa, pico) });
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'o servidor não respondeu'); if (!d.texto) throw new Error('não entendi, fale mais perto'); return d.texto;
  }
  window.GoBoxOuvido = { pode, ouvir, parar: () => { if (atual) atual.parar(); }, ouvindo: () => Boolean(atual) };
}());
