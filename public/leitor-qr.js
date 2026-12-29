'use strict';
// Leitor de QR Code e código de barras pela câmera, usado na devolução e no link do entregador.
// Android (Chrome): usa o leitor do próprio navegador (QR e código de barras).
// iPhone: usa o ZXing (QR e código de barras), hospedado aqui; se ele não rodar, cai no jsQR (só QR).
// Também lê de uma foto e de leitor USB/Bluetooth (campo de texto).
(function () {
  // A etiqueta do Mercado Livre tem o QR, o código de barras do envio e o da nota fiscal (44 números).
  // Vale o número do envio (11 números, começa com 4); o da nota nunca é pacote.
  const envio = (t) => { const m = String(t).match(/(?:^|\D)(4\d{10})(?:\D|$)/); return m ? m[1] : null; };
  const melhor = (l) => { const v = l.map((x) => String(x || '').trim()).filter((x) => x && !/^\d{44}$/.test(x)); return v.find((x) => /driver_id|GOBOX:E:/i.test(x)) || v.find((x) => envio(x)) || v[0] || null; };
  let zxp = null;
  const zxing = () => zxp || (zxp = new Promise((ok, falha) => {
    const s = document.createElement('script'); s.src = '/vendor/zxing.js?v=3';
    s.onload = async () => { try { const Z = window.ZXingWASM; await Z.prepareZXingModule({ overrides: { locateFile: () => '/vendor/zxing.wasm?v=3' }, fireImmediately: true }); ok(Z); } catch (e) { zxp = null; falha(e); } };
    s.onerror = () => { zxp = null; falha(new Error('sem leitor')); }; document.head.append(s);
  }));
  const OPC = { formats: ['QRCode', 'Code128', 'DataMatrix', 'ITF', 'Code39'], tryHarder: true, maxNumberOfSymbols: 4 };
  let carregando = null;
  const jsqr = () => (window.jsQR ? Promise.resolve(window.jsQR) : (carregando = carregando || new Promise((ok, falha) => {
    const s = document.createElement('script'); s.src = '/vendor/jsqr.js'; s.onload = () => ok(window.jsQR); s.onerror = () => { carregando = null; falha(new Error('Não consegui carregar o leitor.')); }; document.head.append(s);
  })));
  async function detector() {
    if (!('BarcodeDetector' in window)) return null;
    try {
      const f = await window.BarcodeDetector.getSupportedFormats(); if (!f.includes('qr_code')) return null;
      return new window.BarcodeDetector({ formats: ['qr_code', 'code_128', 'code_39', 'itf', 'ean_13', 'data_matrix'].filter((x) => f.includes(x)) });
    } catch { return null; }
  }
  const tela = document.createElement('canvas'); const ctx = tela.getContext('2d', { willReadFrequently: true });
  function porJs(q, fonte, w, h, max) {
    const e = Math.min(1, max / Math.max(w, h)); tela.width = Math.max(1, Math.round(w * e)); tela.height = Math.max(1, Math.round(h * e));
    ctx.drawImage(fonte, 0, 0, tela.width, tela.height); const d = ctx.getImageData(0, 0, tela.width, tela.height);
    const r = q(d.data, d.width, d.height, { inversionAttempts: max > 900 ? 'attemptBoth' : 'dontInvert' }); return r && r.data ? r.data : null;
  }

  async function porZx(Z, fonte, w, h, max) {
    const e = Math.min(1, max / Math.max(w, h)); tela.width = Math.max(1, Math.round(w * e)); tela.height = Math.max(1, Math.round(h * e));
    ctx.drawImage(fonte, 0, 0, tela.width, tela.height);
    return melhor((await Z.readBarcodes(ctx.getImageData(0, 0, tela.width, tela.height), OPC)).filter((r) => r.isValid).map((r) => r.text));
  }

  let audio = null;
  function prepararSom() { try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch { /* sem som */ } }
  function som(tipo) {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume();
      const notas = { ok: [[880, 0, 0.09]], pessoa: [[660, 0, 0.09], [990, 0.1, 0.12]], alerta: [[440, 0, 0.12], [440, 0.18, 0.12]], erro: [[220, 0, 0.3]] }[tipo] || [];
      for (const [f, t, d] of notas) { const o = audio.createOscillator(); const g = audio.createGain(); o.frequency.value = f; o.connect(g); g.connect(audio.destination); g.gain.setValueAtTime(0.18, audio.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + t + d); o.start(audio.currentTime + t); o.stop(audio.currentTime + t + d); }
    } catch { /* sem som */ }
    if (navigator.vibrate) navigator.vibrate(tipo === 'erro' ? [80, 60, 80] : 60);
  }

  // criar({ video, aoLer }) → { abrir, fechar, luz, aberta }
  function criar({ video, aoLer, nitida = false }) {
    let stream = null; let vivo = false; let q = null; let det = null; let zx = null; const vistos = new Map();
    // O mesmo pacote lido de novo (pelo QR e depois pelo código de barras) não conta duas vezes.
    const emitir = (v) => { const t = String(v || '').trim(); if (!t) return; const k = envio(t) || t; const ant = vistos.get(k); vistos.set(k, Date.now()); if (vistos.size > 200) vistos.clear(); if (ant && Date.now() - ant < 4000) return; aoLer(t); };
    async function abrir() {
      prepararSom(); // o iPhone só libera o som dentro do toque
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Este navegador não abre a câmera. Digite o número do pacote.');
      det = await detector(); if (!det) { try { zx = await zxing(); } catch { q = await jsqr(); } }
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: nitida ? 1920 : 1280 }, height: { ideal: nitida ? 1080 : 720 } } }); }
      catch (e) { throw new Error(e && e.name === 'NotAllowedError' ? 'A câmera está bloqueada para este site. Libere nas configurações do navegador e tente de novo.' : 'Não consegui abrir a câmera. Feche outro app que esteja usando a câmera ou digite o número.'); }
      video.setAttribute('playsinline', ''); video.muted = true; video.srcObject = stream; await video.play(); vivo = true;
      (async function passo() {
        if (!vivo) return;
        try {
          if (video.videoWidth && !document.hidden) {
            if (det) { const r = melhor((await det.detect(video)).map((c) => c.rawValue)); if (r) emitir(r); }
            else if (zx) { const r = await porZx(zx, video, video.videoWidth, video.videoHeight, 1280); if (r) emitir(r); }
            else { const r = porJs(q, video, video.videoWidth, video.videoHeight, 720); if (r) emitir(r); }
          }
        } catch { /* quadro sem código */ }
        setTimeout(passo, det ? 180 : 140);
      }());
    }
    function fechar() { vivo = false; if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; video.srcObject = null; }
    async function luz(ligar) { const t = stream && stream.getVideoTracks()[0]; const c = t && t.getCapabilities ? t.getCapabilities() : {}; if (!c.torch) return false; await t.applyConstraints({ advanced: [{ torch: ligar }] }); return true; }
    return { abrir, fechar, luz, aberta: () => vivo, temLuz: () => { const t = stream && stream.getVideoTracks()[0]; return Boolean(t && t.getCapabilities && t.getCapabilities().torch); }, repetir: () => vistos.clear() };
  }
  async function deFoto(arquivo) {
    const img = await createImageBitmap(arquivo); const det = await detector();
    if (det) { const r = await det.detect(img).catch(() => []); const m = melhor(r.map((x) => x.rawValue)); if (m) return m; }
    try { const Z = await zxing(); for (const m of [2000, 1200]) { const r = await porZx(Z, img, img.width, img.height, m); if (r) return r; } } catch { /* tenta o outro leitor */ }
    const q = await jsqr(); for (const m of [1600, 1000, 600]) { const r = porJs(q, img, img.width, img.height, m); if (r) return r; }
    return null;
  }
  window.LeitorQr = { criar, deFoto, som };
}());
