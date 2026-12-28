'use strict';
// Proteção do site exposto na internet:
// - robôs que procuram falhas conhecidas (/.env, /wp-login, /phpmyadmin…) são bloqueados por 6 h no primeiro pedido;
// - quem dispara pedidos demais num minuto leva uma pausa;
// - tentativas de senha: aviso no celular a partir de 5 erros; com muitos erros seguidos, só entra
//   aparelho que já entrou antes (um ataque não tranca o dono para fora);
// - entrada no painel por aparelho novo: aviso na hora, com hora, aparelho e endereço.
const crypto = require('node:crypto');
const { avisar } = require('./avisar');

const ISCAS = /(^|\/)(\.env|\.git|\.aws|\.ssh|\.vscode|\.htaccess|wp-(login|admin|content|includes|config)|xmlrpc\.php|phpmyadmin|pma|adminer|cgi-bin|vendor\/phpunit|boaform|hnap1|solr|actuator|jenkins|owa|autodiscover|telescope|_ignition|server-status|etc\/passwd)([/.?]|$)|\.(php\d?|asp|aspx|jsp|cgi)([/?]|$)|\.\.(%2f|\/)|%00/i;
const BLOQUEIO_MS = 6 * 3600_000; const LIMITE_MIN = 600; const JANELA_SENHA = 15 * 60_000;
const COOKIE_APARELHO = 'gobox_aparelho';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const lerCookie = (req, n) => { const m = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${n}=([^;]+)`)); return m ? decodeURIComponent(m[1]) : ''; };
function aparelho(ua = '') {
  const so = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'aparelho desconhecido';
  const nav = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox/.test(ua) ? 'Firefox' : /CriOS|Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'app';
  return `${so} (${nav})`;
}

function criar({ db, config, avisarFn = avisar, onde = 'painel' }) {
  db.exec('CREATE TABLE IF NOT EXISTS aparelhos (hash TEXT PRIMARY KEY, nome TEXT, criado TEXT NOT NULL, ultimo TEXT NOT NULL)');
  const presos = new Map(); const conta = new Map(); let erros = []; let avisadoEm = 0; let bloqueiosHoje = 0;
  const ip = (req) => req.ip || (req.socket && req.socket.remoteAddress) || '?';
  const local = (i) => /^(::1|127\.|::ffff:127\.)/.test(i);
  function prender(i, motivo) { if (local(i)) return; if (!presos.has(i)) { bloqueiosHoje += 1; console.warn(`[escudo] bloqueado por 6 h: ${i} (${motivo})`); } presos.set(i, Date.now() + BLOQUEIO_MS); if (presos.size > 5000) presos.delete(presos.keys().next().value); }

  function filtro(req, res, next) {
    const i = ip(req); const ate = presos.get(i);
    if (ate) { if (ate > Date.now()) { res.status(403).end(); return; } presos.delete(i); }
    let alvo = req.originalUrl || req.url || ''; try { alvo = decodeURIComponent(alvo); } catch { /* endereço malformado */ }
    if (!alvo.startsWith('/filmes') && ISCAS.test(alvo.split('?')[0])) { prender(i, 'procurando falhas'); res.status(404).end(); return; }
    if (!local(i)) {
      const m = Math.floor(Date.now() / 60_000); const c = conta.get(i);
      if (!c || c.m !== m) { conta.set(i, { m, n: 1 }); if (conta.size > 5000) conta.clear(); }
      else if ((c.n += 1) > LIMITE_MIN && !alvo.startsWith('/filmes')) { res.set('Retry-After', '60').status(429).end(); return; }
    }
    next();
  }
  const conhecido = (req) => { const t = lerCookie(req, COOKIE_APARELHO); return Boolean(t && db.prepare('SELECT 1 FROM aparelhos WHERE hash = ?').get(sha(t))); };
  // Antes de conferir a senha: em ataque, só aparelho conhecido continua.
  function podeTentar(req) { erros = erros.filter((t) => Date.now() - t < JANELA_SENHA); return erros.length < 25 || conhecido(req); }
  function errou(req) {
    erros.push(Date.now()); erros = erros.filter((t) => Date.now() - t < JANELA_SENHA);
    if (erros.length >= 5 && Date.now() - avisadoEm > 3600_000) { avisadoEm = Date.now(); avisarFn(config.DATA_DIR, `Tentativas de senha no ${onde}`, `${erros.length} senhas erradas em 15 minutos, a última de ${aparelho(req.headers['user-agent'])}, endereço ${ip(req)}. Se não foi você, a senha segurou. Troque-a se ela for simples ou usada em outro lugar.`); }
  }
  function entrou(req, res) {
    const agora = new Date().toISOString(); const t = lerCookie(req, COOKIE_APARELHO); const nome = aparelho(req.headers['user-agent']);
    if (t && conhecido(req)) { db.prepare('UPDATE aparelhos SET ultimo = ?, nome = ? WHERE hash = ?').run(agora, nome, sha(t)); return false; }
    const novo = crypto.randomBytes(24).toString('base64url');
    db.prepare('INSERT INTO aparelhos (hash, nome, criado, ultimo) VALUES (?,?,?,?)').run(sha(novo), nome, agora, agora);
    res.append('Set-Cookie', [`${COOKIE_APARELHO}=${novo}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=31536000', ...(config.COOKIE_SECURE ? ['Secure'] : [])].join('; '));
    avisarFn(config.DATA_DIR, `Entrada no ${onde} por um aparelho novo`, `${nome}, endereço ${ip(req)}. Se não foi você: SERVIDOR_GEYSSON › Servidor › Segurança › Sair de todos os aparelhos, e troque a senha.`, { abrir: '#seguranca' });
    return true;
  }
  const situacao = () => ({ aparelhos: db.prepare('SELECT nome, criado, ultimo FROM aparelhos ORDER BY ultimo DESC LIMIT 20').all(), bloqueados: [...presos.values()].filter((v) => v > Date.now()).length, bloqueios: bloqueiosHoje, errosSenha: erros.filter((t) => Date.now() - t < JANELA_SENHA).length });
  function sairDeTodos() { db.exec('DELETE FROM aparelhos'); for (const t of ['sessions', 'sessoes', 'sessoes_equipe']) try { db.exec(`DELETE FROM ${t}`); } catch { /* este site não tem essa tabela */ } require('./eventos').emit('estado'); return { ok: true }; }
  return { filtro, podeTentar, errou, entrou, situacao, sairDeTodos };
}
module.exports = { criar, ISCAS, aparelho };
