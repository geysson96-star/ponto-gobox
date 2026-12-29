'use strict';
// "Entrou uma vez, vale para todos": quando o dono entra num portal pela tela ao vivo, o servidor guarda esse login
// (cifrado, em portais-senhas) para os aparelhos da agência usarem quando o login deles cair.
// Só olha as telas de login dos portais abaixo, só no momento de entrar, e só guarda depois que o portal aceitou.
// Conta Google, Mercado Livre, afiliados e a Central da Shopee ficam de fora.
const PORTAIS = {
  correios: { login: /^https:\/\/((auth|cas|login|sso)\.correios\.com\.br\/|correiosatende\.correios\.com\.br\/(?!app\/(?!.*login)))/i, dentro: /^https:\/\/correiosatende\.correios\.com\.br\/app\//i },
  shopee: { login: /^https:\/\/(sp\.spx\.shopee\.com\.br\/.*login|accounts?\.[a-z.]*shopee\.com\.br\/(?!seller\/))/i, dentro: /^https:\/\/sp\.spx\.shopee\.com\.br\/(?!.*login)/i }
};
const qual = (url) => Object.keys(PORTAIS).find((id) => PORTAIS[id].login.test(String(url || ''))) || null;
// Roda na página. Com `pegar`, devolve também o que está digitado e deixa uma marca para saber se a página mudou.
const LER = (pegar) => `(() => {
  const vis = (i) => i.offsetParent !== null && !i.disabled; const l = [...document.querySelectorAll('input')].filter(vis); const s = l.filter((i) => i.type === 'password' || i.__gbS);
  const erro = /inv[aá]lid|incorret|n[aã]o confere|credenciais|wrong password|n[aã]o autorizad|bloquead/i.test((document.body ? document.body.innerText : '').slice(0, 4000));
  const r = { url: location.href, n: s.length, erro, marca: Boolean(window.__gbL) };
  if (${pegar} && s.length === 1) {
    const antes = l.filter((i) => i !== s[0] && /^(text|email|tel|number|)$/.test(i.getAttribute('type') || '') && !/mcu|busca|search|captcha|c[oó]d/i.test((i.placeholder || '') + i.name + i.id) && (i.compareDocumentPosition(s[0]) & 4));
    s[0].__gbS = 1; window.__gbL = 1; r.u = antes.length ? antes[antes.length - 1].value : ''; r.s = s[0].value;
  }
  return r;
})()`;

/** `avaliar(expressão)` roda na aba de agora; `guardar(id, logins)` recebe os logins aceitos, na ordem em que foram usados. */
function criar({ avaliar, guardar, avisar = () => {}, passo = 1000, validade = 180_000 }) {
  let id = null; let lista = []; let relogio = null; let ate = 0; let bons = 0;
  const parar = () => { clearInterval(relogio); relogio = null; lista = []; id = null; bons = 0; };
  async function olhar() {
    if (Date.now() > ate) return parar();
    const r = await avaliar(LER(false)); if (!r || !id) return undefined;
    const ult = lista[lista.length - 1];
    if (ult && r.erro && r.n && PORTAIS[id].login.test(r.url) && (!r.marca || !ult.erroAntes)) { lista.pop(); return undefined; } // o portal recusou
    if (!PORTAIS[id].dentro.test(r.url) || r.n) { bons = 0; return undefined; }
    if ((bons += 1) < 2) return undefined;
    const pronto = lista.map(({ u, s }) => ({ usuario: u, senha: s })); const qualFoi = id; parar();
    if (pronto.length && guardar(qualFoi, pronto)) avisar(qualFoi);
    return undefined;
  }
  let ocupado = false; const vez = async () => { if (ocupado) return; ocupado = true; try { await olhar(); } catch { /* a aba trocou no meio */ } ocupado = false; };
  return {
    parar,
    /** Chamado logo antes de cada toque ou Enter que a pessoa dá. */
    async antes(url) {
      const p = qual(url); if (!p) return; const r = await avaliar(LER(true)); if (!r || !r.s || !r.u || qual(r.url) !== p) return;
      if (id && id !== p) parar(); id = p; const u = r.u.trim(); const novo = { u, s: r.s, erroAntes: r.erro };
      const i = lista.findIndex((x) => x.u.toLowerCase() === u.toLowerCase()); if (i >= 0) lista[i] = novo; else lista = [...lista, novo].slice(-2);
      bons = 0; ate = Date.now() + validade; if (!relogio) { relogio = setInterval(vez, passo); if (relogio.unref) relogio.unref(); }
    }
  };
}
module.exports = { criar, qual };
