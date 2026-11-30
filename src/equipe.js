'use strict';
// Painel dos funcionários (/equipe/): um login só da agência, criado pelo dono no painel
// administrativo (Sistema › Acesso dos funcionários). Dá acesso apenas ao trabalho da agência:
// procurar pacote, pacotes na agência, sacas de hoje e bipar etiquetas de clientes.
// Nada de faturamento, folha, notas fiscais, entregadores ou integrações.
//
// Segurança:
// - a senha nunca é gravada: fica só o hash (bcrypt), no mesmo lugar dos dados do painel;
// - a sessão da equipe usa outro cookie e outra tabela: um cookie da equipe nunca abre o painel do dono;
// - trocar a senha ou desligar o acesso derruba todas as sessões da equipe na hora.

const crypto = require('node:crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const { rateLimit } = require('express-rate-limit');
const { SOURCES, isSource } = require('./sources');
const { normalizeCode } = require('./normalize');
const sacas = require('./sacas');
const portal = require('./portal');

const COOKIE = 'gobox_equipe';
const HORAS_SESSAO = 15 * 24; // 15 dias no computador da agência
const CHAVE = 'equipe:acesso';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const agoraIso = () => new Date().toISOString();

function preparar(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS sessoes_equipe (token_hash TEXT PRIMARY KEY, created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS financeiro (chave TEXT PRIMARY KEY, json TEXT NOT NULL);`);
}
function lerAcesso(db) {
  const r = db.prepare('SELECT json FROM financeiro WHERE chave = ?').get(CHAVE);
  try { return r ? JSON.parse(r.json) : null; } catch { return null; }
}
function gravarAcesso(db, v) {
  db.prepare('INSERT INTO financeiro (chave, json) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET json = excluded.json').run(CHAVE, JSON.stringify(v));
  require('./eventos').emit('estado');
}
function derrubarSessoes(db) {
  db.prepare('DELETE FROM sessoes_equipe').run();
  require('./eventos').emit('estado');
}

// ---------- para o painel do dono ----------
function situacao(db) {
  const a = lerAcesso(db);
  const agora = agoraIso();
  const sessoes = db.prepare('SELECT COUNT(*) AS n FROM sessoes_equipe WHERE expires_at > ?').get(agora).n;
  return { configurado: Boolean(a && a.hash), ativo: Boolean(a && a.hash && a.ativo), usuario: a ? a.usuario : '', atualizadoEm: a ? a.atualizadoEm : null, aparelhos: sessoes };
}
function erro(msg, status = 400) { const e = new Error(msg); e.status = status; return e; }
async function salvarAcesso(db, { usuario, senha, ativo }) {
  const atual = lerAcesso(db) || {};
  const u = String(usuario ?? atual.usuario ?? '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(u)) throw erro('Usuário: de 3 a 30 letras ou números, sem espaços.');
  const novo = { ...atual, usuario: u, ativo: ativo === undefined ? (atual.ativo ?? true) : Boolean(ativo), atualizadoEm: agoraIso() };
  if (senha !== undefined && senha !== null && senha !== '') {
    const s = String(senha);
    if (s.length < 8 || s.length > 100) throw erro('A senha precisa ter pelo menos 8 caracteres.');
    novo.hash = await bcrypt.hash(s, 12);
  }
  if (!novo.hash) throw erro('Crie uma senha para a equipe.');
  const derrubar = novo.hash !== atual.hash || novo.usuario !== atual.usuario || !novo.ativo;
  gravarAcesso(db, novo);
  if (derrubar) derrubarSessoes(db);
  return situacao(db);
}

// ---------- sessão da equipe ----------
function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function attrs(config, maxAge) {
  return ['Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`, ...(config.COOKIE_SECURE ? ['Secure'] : [])].join('; ');
}
function logado(db, req) {
  const a = lerAcesso(db);
  if (!a || !a.ativo || !a.hash) return false;
  const t = cookies(req)[COOKIE];
  if (!t) return false;
  const r = db.prepare('SELECT expires_at FROM sessoes_equipe WHERE token_hash = ?').get(sha256(t));
  return Boolean(r && Date.parse(r.expires_at) > Date.now());
}

let hashFalso = null;
function criarRotas({ db, config }) {
  preparar(db);
  const r = express.Router();
  r.use(require('./auth').sameOrigin);
  r.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  const limiteLogin = rateLimit({
    windowMs: 15 * 60_000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ erro: 'Muitas tentativas. Aguarde 15 minutos.' })
  });

  r.post('/login', limiteLogin, async (req, res) => {
    const a = lerAcesso(db);
    if (!a || !a.hash || !a.ativo) return res.status(503).json({ erro: 'O acesso da equipe ainda não foi liberado pelo administrador.' });
    const { usuario, senha } = req.body || {};
    const userOk = String(usuario || '').trim().toLowerCase() === a.usuario;
    if (!hashFalso) hashFalso = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12);
    let ok = false;
    try { ok = await bcrypt.compare(String(senha || ''), userOk ? a.hash : hashFalso); } catch { ok = false; }
    if (!userOk || !ok) return res.status(401).json({ erro: 'Usuário ou senha incorretos.' });
    const token = crypto.randomBytes(32).toString('base64url');
    const agora = agoraIso();
    db.prepare('DELETE FROM sessoes_equipe WHERE expires_at < ?').run(agora);
    db.prepare('INSERT INTO sessoes_equipe (token_hash, created_at, expires_at) VALUES (?, ?, ?)')
      .run(sha256(token), agora, new Date(Date.now() + HORAS_SESSAO * 3600_000).toISOString());
    require('./eventos').emit('estado');
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; ${attrs(config, HORAS_SESSAO * 3600)}`);
    return res.json({ ok: true });
  });
  r.post('/logout', (req, res) => {
    const t = cookies(req)[COOKIE];
    if (t) { db.prepare('DELETE FROM sessoes_equipe WHERE token_hash = ?').run(sha256(t)); require('./eventos').emit('estado'); }
    res.setHeader('Set-Cookie', `${COOKIE}=; ${attrs(config, 0)}`);
    res.json({ ok: true });
  });
  r.get('/me', (req, res) => res.json({ autenticado: logado(db, req) }));

  const exigir = (req, res, next) => (logado(db, req) ? next() : res.status(401).json({ erro: 'Sessão expirada. Entre novamente.' }));
  const pacote = (p) => ({
    fonte: p.source, fonteNome: SOURCES[p.source] ? SOURCES[p.source].name : p.source, codigo: p.code,
    naAgencia: (p.situacao || (p.active ? 'na_agencia' : 'saiu')) === 'na_agencia',
    situacao: p.situacao || (p.active ? 'na_agencia' : 'saiu'), status: p.rotulo, tipo: p.tipo,
    chegouEm: p.recebido_em || p.first_seen_at, saiuEm: p.saida_em, atualizadoEm: p.last_updated_at
  });
  const CAMPOS = 'source, code, active, situacao, rotulo, tipo, recebido_em, first_seen_at, saida_em, last_updated_at';

  // Procurar um pacote pelo código (ou parte dele).
  r.get('/buscar', exigir, (req, res) => {
    const q = normalizeCode(String(req.query.codigo || '')).slice(0, 64);
    if (q.length < 4) return res.status(400).json({ erro: 'Digite ao menos 4 caracteres do código.' });
    const exatos = db.prepare(`SELECT ${CAMPOS} FROM packages WHERE code = ? OR external_id = ? ORDER BY active DESC LIMIT 5`).all(q, q);
    const itens = exatos.length ? exatos : db.prepare(`SELECT ${CAMPOS} FROM packages WHERE code LIKE ? ESCAPE '\\' ORDER BY active DESC, last_updated_at DESC LIMIT 20`)
      .all(`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    res.json({ itens: itens.map(pacote) });
  });

  // Pacotes na agência agora, por empresa.
  r.get('/pacotes', exigir, (req, res) => {
    const tam = 50;
    const pagina = Math.max(1, parseInt(req.query.pagina, 10) || 1);
    const where = ["COALESCE(situacao, CASE WHEN active = 1 THEN 'na_agencia' ELSE 'saiu' END) = 'na_agencia'"];
    const args = [];
    const fonte = String(req.query.fonte || '');
    if (fonte && isSource(fonte)) { where.push('source = ?'); args.push(fonte); }
    const w = `WHERE ${where.join(' AND ')}`;
    const total = db.prepare(`SELECT COUNT(*) AS n FROM packages ${w}`).get(...args).n;
    const porFonte = Object.fromEntries(db.prepare(`SELECT source, COUNT(*) AS n FROM packages WHERE ${where[0]} GROUP BY source`).all().map((x) => [x.source, x.n]));
    const itens = db.prepare(`SELECT ${CAMPOS} FROM packages ${w} ORDER BY COALESCE(recebido_em, first_seen_at) DESC LIMIT ? OFFSET ?`)
      .all(...args, tam, (pagina - 1) * tam).map(pacote);
    res.json({ itens, total, porFonte, pagina, paginas: Math.max(1, Math.ceil(total / tam)) });
  });

  // Sacas do Mercado Livre de hoje (só leitura).
  r.get('/sacas', exigir, (req, res) => {
    const s = sacas.resumo(db);
    res.json({
      hoje: s.hoje, ultimaLeitura: s.ultimaLeitura,
      envios: s.envios.filter((e) => e.hoje).map((e) => ({
        numero: e.numero, status: e.status, sacas: e.sacas, delivery: e.entregar, next: e.extra,
        pacotes: e.pacotes, caminhoEm: e.caminhoEm, chegouEm: e.recebidoEm
      }))
    });
  });

  // Bipar etiqueta de cliente (dar baixa quando o cliente entrega o pacote na agência).
  const rota = (fn) => (req, res) => { try { res.json(fn(req)); } catch (e) { res.status(e.status || 400).json({ erro: e.message }); } };
  r.post('/etiquetas/bipar', exigir, rota((req) => {
    const x = portal.bipar(db, req.body && req.body.codigo);
    return { situacao: x.situacao, codigo: x.codigo, cliente: x.cliente, loja: x.loja, faltam: x.faltam, faltamLoja: x.faltamLoja, entregueEm: x.entregueEm };
  }));
  r.post('/etiquetas/desfazer', exigir, rota((req) => portal.desfazerBaixa(db, req.body && req.body.codigo)));

  return r;
}

module.exports = { criarRotas, situacao, salvarAcesso, preparar, logado, COOKIE };
