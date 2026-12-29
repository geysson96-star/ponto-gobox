'use strict';
// Autenticação do administrador. Usuário e hash da senha ficam em variáveis
// de ambiente do servidor; a senha em texto nunca é gravada. A sessão é um
// token aleatório em cookie HttpOnly; no banco fica só o hash do token.

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { nowIso } = require('./db');

const COOKIE = 'gobox_admin';

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) {
    crypto.timingSafeEqual(ba, ba);
    return false;
  }
  return crypto.timingSafeEqual(ba, bb);
}

// Hash fixo usado quando o usuário não confere, para o tempo de resposta não revelar isso.
let dummyHash = null;
function getDummyHash() {
  if (!dummyHash) dummyHash = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12);
  return dummyHash;
}

// "adm" é o usuário padrão do administrador, igual ao do notebook da agência. O usuário antigo continua valendo.
const PADRAO = 'adm';
const nomeLimpo = (u) => String(u || '').trim().toLowerCase();
const ehAdministrador = (config, u) => { const n = nomeLimpo(u); const a = safeEqual(n, nomeLimpo(config.ADMIN_USER)); const b = safeEqual(n, PADRAO); return a || b; };

async function checkCredentials(config, user, password) {
  if (!config.ADMIN_USER || !config.ADMIN_PASSWORD_HASH) return false;
  const userOk = ehAdministrador(config, user);
  const hash = userOk ? config.ADMIN_PASSWORD_HASH : getDummyHash();
  let passOk = false;
  try {
    passOk = await bcrypt.compare(String(password || ''), hash);
  } catch {
    passOk = false;
  }
  return userOk && passOk;
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function cookieAttrs(config, maxAgeSeconds) {
  const attrs = [`Path=/`, 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSeconds}`];
  if (config.COOKIE_SECURE) attrs.push('Secure');
  return attrs.join('; ');
}

const DIAS_APP = 60; // no aplicativo do administrador o login fica: renova a cada uso e só cai com 60 dias parado, ao sair ou ao trocar a senha
function createSession(db, config, res, noApp = false) {
  const horas = noApp ? DIAS_APP * 24 : config.SESSION_HOURS;
  const token = crypto.randomBytes(32).toString('base64url');
  const created = nowIso();
  const expires = new Date(Date.now() + horas * 3600 * 1000).toISOString();
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(created);
  db.prepare('INSERT INTO sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)').run(sha256(token), created, expires);
  require('./eventos').emit('estado');
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; ${cookieAttrs(config, horas * 3600)}`);
}

// Só renova a sessão que já nasceu longa (a do aplicativo); a do navegador continua vencendo na hora dela.
function renovar(db, config, req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE]; if (!token) return;
  const r = db.prepare('SELECT expires_at FROM sessions WHERE token_hash = ?').get(sha256(token)); const falta = r ? Date.parse(r.expires_at) - Date.now() : 0;
  if (falta <= config.SESSION_HOURS * 3600_000 || falta > (DIAS_APP - 1) * 86_400_000) return;
  db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(new Date(Date.now() + DIAS_APP * 86_400_000).toISOString(), sha256(token));
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; ${cookieAttrs(config, DIAS_APP * 86_400)}`);
}

function destroySession(db, config, req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) { db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token)); require('./eventos').emit('estado'); }
  res.setHeader('Set-Cookie', `${COOKIE}=; ${cookieAttrs(config, 0)}`);
}

function isAuthenticated(db, req) {
  if (require('./lados').doServidor(req)) return true; // pedido do site do servidor, de dentro do celular (já conferiu o login de lá)
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return false;
  const row = db.prepare('SELECT expires_at FROM sessions WHERE token_hash = ?').get(sha256(token));
  return Boolean(row && Date.parse(row.expires_at) > Date.now());
}

function requireAdmin(db) {
  return (req, res, next) => {
    if (isAuthenticated(db, req)) return next();
    res.status(401).json({ erro: 'Sessão expirada. Entre novamente.' });
  };
}

// Proteção extra contra CSRF: requisições que alteram dados precisam vir do próprio site.
function sameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin) {
    try {
      if (new URL(origin).host === host) return next();
    } catch { /* origem inválida */ }
    return res.status(403).json({ erro: 'Origem não permitida.' });
  }
  if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') {
    return res.status(403).json({ erro: 'Origem não permitida.' });
  }
  return next();
}

module.exports = {
  checkCredentials, ehAdministrador, PADRAO, createSession, renovar, destroySession, isAuthenticated, requireAdmin, sameOrigin, COOKIE
};
