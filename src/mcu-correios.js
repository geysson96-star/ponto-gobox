'use strict';
// Código da agência nos Correios (MCU): lê da aba dos Correios que já fica aberta no navegador do servidor
// e guarda para os celulares preencherem sozinhos. Só o código de 8 números: nem usuário, nem senha, nem cookie.
const PORTA = () => Number(process.env.NAVEGADOR_PORTA || 9222);
const LER = `(() => { for (let i = 0; i < localStorage.length; i++) { const m = String(localStorage.getItem(localStorage.key(i)) || '').match(/"mcuGeo"\\s*:\\s*"?(\\d{8})/); if (m) return m[1]; }
  const c = [...document.querySelectorAll('input')].find((i) => /mcu/i.test(i.placeholder || '')); if (c && /^\\d{8}$/.test(c.value)) return c.value; const t = document.body && document.body.innerText.match(/\\b(\\d{8})\\s*-\\s*[A-ZÀ-Ú]/); return t ? t[1] : ''; })()`;
async function lerDoServidor({ porta = PORTA(), host = 'correiosatende.correios.com.br' } = {}) {
  const r = await fetch(`http://127.0.0.1:${porta}/json/list`, { signal: AbortSignal.timeout(8000) }); if (!r.ok) return '';
  for (const t of (await r.json()).filter((x) => { try { return x.type === 'page' && x.webSocketDebuggerUrl && new URL(x.url).host === host; } catch { return false; } })) {
    const v = await new Promise((ok) => {
      const ws = new WebSocket(t.webSocketDebuggerUrl); const fim = (x) => { clearTimeout(k); try { ws.close(); } catch { /* já fechou */ } ok(x); }; const k = setTimeout(() => fim(''), 8000);
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: LER, returnByValue: true } })); ws.onerror = () => fim('');
      ws.onmessage = (m) => { try { const d = JSON.parse(m.data); if (d.id === 1) fim((d.result && d.result.result && d.result.result.value) || ''); } catch { fim(''); } };
    });
    if (/^\d{8}$/.test(v)) return v;
  }
  return '';
}
module.exports = { lerDoServidor };
