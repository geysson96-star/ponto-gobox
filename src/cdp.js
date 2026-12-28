'use strict';
// Conversa direta com o Chromium do S23 (DevTools em 127.0.0.1), sem o Playwright: abre em milissegundos e pesa pouco.
async function conectar(base = process.env.CDP_URL || `http://127.0.0.1:${Number(process.env.NAVEGADOR_PORTA || 9222)}`) {
  const v = await (await fetch(`${base}/json/version`, { signal: AbortSignal.timeout(10_000) })).json();
  const s = new WebSocket(v.webSocketDebuggerUrl); const espera = new Map(); let n = 0;
  await new Promise((ok, falha) => { s.onopen = ok; s.onerror = () => falha(new Error('O navegador do servidor não respondeu.')); });
  s.onmessage = (m) => { let d; try { d = JSON.parse(m.data); } catch { return; } const f = espera.get(d.id); if (f) { espera.delete(d.id); f(d.error ? { erro: d.error.message } : { r: d.result }); } };
  s.onclose = () => { for (const f of espera.values()) f({ erro: 'O navegador do servidor fechou.' }); espera.clear(); };
  const cmd = (method, params = {}, sessionId) => new Promise((ok, falha) => {
    if (s.readyState !== 1) { falha(new Error('O navegador do servidor fechou.')); return; }
    const id = (n += 1); const t = setTimeout(() => { if (espera.delete(id)) falha(new Error('O navegador do servidor demorou demais.')); }, 20_000); t.unref();
    espera.set(id, (x) => { clearTimeout(t); if (x.erro) falha(new Error(x.erro)); else ok(x.r || {}); });
    s.send(JSON.stringify({ id, method, params, sessionId }));
  });
  // Roda uma função dentro da página (como o page.evaluate do Playwright).
  async function naPagina(targetId, fn, arg) {
    const { sessionId } = await cmd('Target.attachToTarget', { targetId, flatten: true });
    try {
      const r = await cmd('Runtime.evaluate', { expression: `(${fn})(${JSON.stringify(arg === undefined ? null : arg)})`, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error('A página não respondeu.'); return r.result && r.result.value;
    } finally { await cmd('Target.detachFromTarget', { sessionId }).catch(() => {}); }
  }
  const paginas = async () => (await cmd('Target.getTargets')).targetInfos.filter((t) => t.type === 'page');
  return { cmd, paginas, naPagina, fechar: () => { try { s.close(); } catch { /* já fechou */ } } };
}
module.exports = { conectar };
