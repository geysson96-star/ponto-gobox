'use strict';
// Acesso automático do Controle de ponto (e da Folha e notas fiscais) dentro do painel.
//
// Com a chave de serviço do Firebase (FIREBASE_CONTA_SERVICO), o servidor cria um
// "token personalizado" de curta duração para a conta de administrador do Ponto: o
// navegador entra sozinho e a senha nunca sai do servidor. Sem a chave, cai no modo
// antigo (e-mail e senha), para não quebrar nada até a chave ser configurada.

const crypto = require('node:crypto');

const AUD = 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';

function criar({ config, fetchFn = fetch }) {
  let conta = null;
  if (config.FIREBASE_CONTA_SERVICO) {
    try {
      const c = JSON.parse(config.FIREBASE_CONTA_SERVICO);
      if (c.client_email && c.private_key) conta = { projeto: c.project_id, email: c.client_email, chave: c.private_key.replace(/\\n/g, '\n') };
    } catch { conta = null; }
  }
  let uid = null;

  async function uidDoAdmin() {
    if (uid) return uid;
    const r = await fetchFn(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${config.FIREBASE_API_KEY}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: config.PONTO_EMAIL, password: config.PONTO_SENHA, returnSecureToken: true })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.localId) throw new Error('login do Ponto recusado');
    uid = d.localId;
    return uid;
  }

  function tokenPersonalizado(id) {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const agora = Math.floor(Date.now() / 1000);
    const corpo = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: conta.email, sub: conta.email, aud: AUD, iat: agora, exp: agora + 3600, uid: id })}`;
    const assinatura = crypto.createSign('RSA-SHA256').update(corpo).sign(conta.chave).toString('base64url');
    return `${corpo}.${assinatura}`;
  }

  // Celular da agência ligado ao painel: entra no Ponto com um acesso só dele (só bate ponto), sem e-mail nem senha.
  const seguro = () => Boolean(conta && conta.projeto && config.FIREBASE_API_KEY && config.PONTO_EMAIL && config.PONTO_SENHA);
  const uidCelular = (id) => `gobox-celular-${String(id).replace(/[^\w-]/g, '')}`.slice(0, 100);
  async function comoAdmin(metodo, uidDoc, corpo) {
    const r = await fetchFn(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${config.FIREBASE_API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: tokenPersonalizado(await uidDoAdmin()), returnSecureToken: true }) });
    const d = await r.json().catch(() => ({})); if (!r.ok || !d.idToken) throw new Error('login do Ponto recusado');
    const w = await fetchFn(`https://firestore.googleapis.com/v1/projects/${conta.projeto}/databases/(default)/documents/usuarios/${uidDoc}`, { method: metodo, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${d.idToken}` }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) });
    if (!w.ok) throw new Error(`Ponto não liberou o celular (${w.status})`);
  }
  const falta = (m) => Object.assign(new Error(m), { status: 503 });
  async function acessoCelular(id, nome) {
    if (!seguro()) throw falta('O acesso automático do Ponto não está configurado no servidor.'); const u = uidCelular(id);
    try { await comoAdmin('PATCH', u, { fields: { role: { stringValue: 'terminal' }, nome: { stringValue: `Celular ${String(nome || '').slice(0, 40)}` }, email: { stringValue: 'entra sozinho pelo GoBox Celular' }, criado: { integerValue: String(Date.now()) } } }); }
    catch (e) { console.error('[ponto]', e.message); throw falta('O Ponto não respondeu agora.'); }
    return { token: tokenPersonalizado(u) };
  }
  async function sairCelular(id) { if (seguro()) await comoAdmin('DELETE', uidCelular(id)); }

  return {
    acessoCelular, sairCelular, esquecer() { uid = null; },
    get configurado() { return Boolean(config.PONTO_EMAIL && config.PONTO_SENHA); },
    seguro: Boolean(conta && config.FIREBASE_API_KEY),
    async acesso() {
      if (conta && config.FIREBASE_API_KEY) return { token: tokenPersonalizado(await uidDoAdmin()) };
      return { email: config.PONTO_EMAIL, senha: config.PONTO_SENHA };
    }
  };
}

module.exports = { criar };
