'use strict';
// Painel dos funcionários (/equipe/): um login só da agência, criado pelo dono no painel
// administrativo (Sistema › Acesso dos funcionários). Dá acesso apenas ao trabalho da agência:
// procurar pacote, pacotes na agência, sacas de hoje.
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

const COOKIE = 'gobox_equipe';
const HORAS_SESSAO = 180 * 24; // 6 meses, renovados a cada uso: aparelho da agência fica sempre conectado
const CHAVE = 'equipe:contas';
const CHAVE_ANTIGA = 'equipe:acesso';
const MAX_CONTAS = 30;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const agoraIso = () => new Date().toISOString();
function erro(msg, status = 400) { const e = new Error(msg); e.status = status; return e; }

function preparar(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS sessoes_equipe (token_hash TEXT PRIMARY KEY, created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS financeiro (chave TEXT PRIMARY KEY, json TEXT NOT NULL);`);
  const cols = db.prepare('PRAGMA table_info(sessoes_equipe)').all().map((c) => c.name);
  if (!cols.includes('conta_id')) db.exec('ALTER TABLE sessoes_equipe ADD COLUMN conta_id TEXT');
  if (!cols.includes('celular_id')) db.exec('ALTER TABLE sessoes_equipe ADD COLUMN celular_id TEXT');
}
function lerKV(db, chave) {
  const r = db.prepare('SELECT json FROM financeiro WHERE chave = ?').get(chave);
  try { return r ? JSON.parse(r.json) : null; } catch { return null; }
}
function lerContas(db) {
  const c = lerKV(db, CHAVE);
  if (Array.isArray(c)) return c;
  // Versão anterior: um login só. Vira o primeiro acesso da lista.
  const a = lerKV(db, CHAVE_ANTIGA);
  if (a && a.hash) {
    const contas = [{ id: crypto.randomBytes(6).toString('hex'), nome: 'Agência', usuario: a.usuario, hash: a.hash, ativo: a.ativo !== false,
      criadoEm: a.atualizadoEm || agoraIso(), ultimoAcesso: null, entradas: 0 }];
    gravarContas(db, contas); // grava já, para o id ficar fixo
    return contas;
  }
  return [];
}
function gravarContas(db, contas) {
  db.prepare('INSERT INTO financeiro (chave, json) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET json = excluded.json').run(CHAVE, JSON.stringify(contas));
  db.prepare('DELETE FROM financeiro WHERE chave = ?').run(CHAVE_ANTIGA);
  require('./eventos').emit('estado');
}
function derrubarSessoes(db, contaId) {
  if (contaId) db.prepare('DELETE FROM sessoes_equipe WHERE conta_id = ? OR conta_id IS NULL').run(contaId);
  else db.prepare('DELETE FROM sessoes_equipe').run();
  require('./eventos').emit('estado');
}

// ---------- para o painel do dono ----------
function situacao(db) {
  const agora = agoraIso();
  const abertas = new Map(db.prepare('SELECT conta_id, COUNT(*) AS n FROM sessoes_equipe WHERE expires_at > ? GROUP BY conta_id').all(agora).map((x) => [x.conta_id, x.n]));
  const contas = lerContas(db).map((c) => ({
    id: c.id, nome: c.nome, usuario: c.usuario, ativo: c.ativo, criadoEm: c.criadoEm,
    ultimoAcesso: c.ultimoAcesso || null, entradas: c.entradas || 0, aparelhos: abertas.get(c.id) || 0
  }));
  return { contas, total: contas.length, ativos: contas.filter((c) => c.ativo).length };
}
async function validarSenha(senha, config) {
  const s = String(senha || '');
  if (s.length < 6 || s.length > 100) throw erro('A senha precisa ter pelo menos 6 caracteres.');
  // O navegador costuma preencher sozinho com a senha do administrador: não deixa usar a mesma.
  if (config && config.ADMIN_PASSWORD_HASH) {
    let igual = false;
    try { igual = await bcrypt.compare(s, config.ADMIN_PASSWORD_HASH); } catch { igual = false; }
    if (igual) throw erro('Essa é a senha do administrador (o navegador pode ter preenchido sozinho). Digite outra senha para a equipe.');
  }
  return bcrypt.hash(s, 12);
}
// "Agência", " agencia " e "AGENCIA" são o mesmo usuário.
const semAcento = (u) => String(u || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
function validarUsuario(u, config, contas, ignorarId) {
  const usuario = semAcento(u);
  if (!/^[a-z0-9._-]{3,30}$/.test(usuario)) throw erro('Usuário: de 3 a 30 letras ou números, sem espaços nem acentos.');
  if (config && config.ADMIN_USER && (usuario === 'adm' || usuario === 'dono' || usuario === String(config.ADMIN_USER).trim().toLowerCase())) {
    throw erro('Esse é o usuário do administrador (o navegador pode ter preenchido sozinho). Escolha outro, como "balcao".');
  }
  if (contas.some((c) => c.usuario === usuario && c.id !== ignorarId)) throw erro('Já existe um acesso com esse usuário.');
  return usuario;
}
async function criarConta(db, config, { nome, usuario, senha }) {
  const contas = lerContas(db);
  if (contas.length >= MAX_CONTAS) throw erro(`Limite de ${MAX_CONTAS} acessos. Exclua algum antes de criar outro.`);
  const u = validarUsuario(usuario, config, contas);
  const n = String(nome || '').trim().slice(0, 40) || u;
  const hash = await validarSenha(senha, config);
  contas.push({ id: crypto.randomBytes(6).toString('hex'), nome: n, usuario: u, hash, ativo: true, criadoEm: agoraIso(), ultimoAcesso: null, entradas: 0 });
  gravarContas(db, contas);
  return situacao(db);
}
async function editarConta(db, config, id, { nome, usuario, senha, ativo }) {
  const contas = lerContas(db);
  const c = contas.find((x) => x.id === id);
  if (!c) throw erro('Acesso não encontrado.', 404);
  let derrubar = false;
  if (usuario !== undefined) { const u = validarUsuario(usuario, config, contas, id); if (u !== c.usuario) { c.usuario = u; derrubar = true; } }
  if (nome !== undefined) c.nome = String(nome).trim().slice(0, 40) || c.usuario;
  if (senha !== undefined && senha !== null && senha !== '') { c.hash = await validarSenha(senha, config); derrubar = true; }
  if (ativo !== undefined) { c.ativo = Boolean(ativo); if (!c.ativo) derrubar = true; }
  gravarContas(db, contas);
  if (derrubar) derrubarSessoes(db, id);
  return situacao(db);
}
function excluirConta(db, id) {
  const contas = lerContas(db);
  if (!contas.some((c) => c.id === id)) throw erro('Acesso não encontrado.', 404);
  gravarContas(db, contas.filter((c) => c.id !== id));
  derrubarSessoes(db, id);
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
function contaLogada(db, req) {
  const t = cookies(req)[COOKIE];
  if (!t) return null;
  const r = db.prepare('SELECT expires_at, conta_id FROM sessoes_equipe WHERE token_hash = ?').get(sha256(t));
  if (!r || Date.parse(r.expires_at) <= Date.now()) return null;
  const c = lerContas(db).find((x) => x.id === r.conta_id);
  return c && c.ativo ? c : null;
}
const logado = (db, req) => Boolean(contaLogada(db, req));
const validade = () => new Date(Date.now() + HORAS_SESSAO * 3600_000).toISOString();
/** Quem usa não é desconectado: renova a sessão (no máximo uma vez por dia). */
function renovar(db, config, req, res) {
  const t = cookies(req)[COOKIE]; const r = db.prepare('SELECT expires_at FROM sessoes_equipe WHERE token_hash = ?').get(sha256(t));
  if (!r || Date.parse(r.expires_at) - Date.now() > (HORAS_SESSAO - 24) * 3600_000) return;
  db.prepare('UPDATE sessoes_equipe SET expires_at = ? WHERE token_hash = ?').run(validade(), sha256(t)); res.setHeader('Set-Cookie', `${COOKIE}=${t}; ${attrs(config, HORAS_SESSAO * 3600)}`);
}
/** Celular da agência já ligado ao painel: o GoBox Equipe abre conectado, sem ninguém digitar senha.
 *  Some quando o celular é excluído, ou quando o dono troca a senha ou desliga o acesso (aí ele pega outra, se houver acesso ligado). */
function sessaoDoCelular(db, config, celularId, atual) {
  preparar(db); const contas = lerContas(db).filter((c) => c.ativo);
  if (atual) { const r = db.prepare('SELECT expires_at, conta_id FROM sessoes_equipe WHERE token_hash = ?').get(sha256(String(atual))); if (r && Date.parse(r.expires_at) > Date.now() && contas.some((c) => c.id === r.conta_id)) return { ok: true }; }
  if (!contas.length) throw erro('Nenhum acesso da equipe ligado.', 503); const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM sessoes_equipe WHERE celular_id = ?').run(celularId);
  db.prepare('INSERT INTO sessoes_equipe (token_hash, created_at, expires_at, conta_id, celular_id) VALUES (?, ?, ?, ?, ?)').run(sha256(token), agoraIso(), validade(), contas[0].id, celularId);
  return { ok: true, cookie: `${COOKIE}=${token}; ${attrs(config, HORAS_SESSAO * 3600)}` };
}
const sairCelular = (db, id) => { preparar(db); db.prepare('DELETE FROM sessoes_equipe WHERE celular_id = ?').run(id); };

let hashFalso = null;
function criarRotas({ db, config, rastreio }) {
  preparar(db);
  const r = express.Router();
  r.use(require('./auth').sameOrigin);
  r.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  const limiteLogin = rateLimit({
    windowMs: 15 * 60_000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ erro: 'Muitas tentativas. Aguarde 15 minutos.' })
  });

  r.post('/login', limiteLogin, async (req, res) => {
    const contas = lerContas(db).filter((c) => c.ativo && c.hash);
    if (!contas.length) return res.status(503).json({ erro: 'O acesso da equipe ainda não foi liberado pelo administrador.' });
    const { usuario, senha } = req.body || {};
    const conta = contas.find((c) => c.usuario === semAcento(usuario));
    if (!hashFalso) hashFalso = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12);
    let ok = false;
    try { ok = await bcrypt.compare(String(senha || ''), conta ? conta.hash : hashFalso); } catch { ok = false; }
    if (!conta || !ok) return res.status(401).json({ erro: 'Usuário ou senha incorretos.' });
    const token = crypto.randomBytes(32).toString('base64url');
    const agora = agoraIso();
    db.prepare('DELETE FROM sessoes_equipe WHERE expires_at < ?').run(agora);
    db.prepare('INSERT INTO sessoes_equipe (token_hash, created_at, expires_at, conta_id) VALUES (?, ?, ?, ?)')
      .run(sha256(token), agora, new Date(Date.now() + HORAS_SESSAO * 3600_000).toISOString(), conta.id);
    const todas = lerContas(db);
    const c = todas.find((x) => x.id === conta.id);
    if (c) { c.ultimoAcesso = agora; c.entradas = (c.entradas || 0) + 1; gravarContas(db, todas); }
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; ${attrs(config, HORAS_SESSAO * 3600)}`);
    return res.json({ ok: true, nome: conta.nome });
  });
  r.post('/logout', (req, res) => {
    const t = cookies(req)[COOKIE];
    if (t) { db.prepare('DELETE FROM sessoes_equipe WHERE token_hash = ?').run(sha256(t)); require('./eventos').emit('estado'); }
    res.setHeader('Set-Cookie', `${COOKIE}=; ${attrs(config, 0)}`);
    res.json({ ok: true });
  });
  r.get('/me', (req, res) => { const c = contaLogada(db, req); if (c) renovar(db, config, req, res); res.json({ autenticado: Boolean(c), nome: c ? c.nome : null }); });

  const exigir = (req, res, next) => (logado(db, req) ? next() : res.status(401).json({ erro: 'Sessão expirada. Entre novamente.' }));
  // Notebook com GoBox OS (src/notebook.js): o próprio sistema dá sinal com a sessão de quem entrou nele.
  r.post('/notebook', exigir, (req, res) => { try { res.json(require('./notebook').sinal(db, req.body || {}, contaLogada(db, req).nome)); } catch (e) { res.status(e.status || 500).json({ erro: e.status ? e.message : 'Erro no servidor.' }); } });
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

  // Localizar: pacotes que a equipe precisa achar na agência (mesmas regras da aba Pendências do dono).
  const localizar = require('./localizar');
  r.get('/localizar', exigir, (req, res) => res.json(localizar.listar(db)));
  r.post('/localizar/achei', exigir, (req, res) => {
    const b = req.body || {}; const c = contaLogada(db, req);
    try { return res.json(localizar.marcar(db, { texto: b.codigo, achei: b.achei !== false, por: c ? c.nome : '' })); } catch (e) { return res.status(e.status || 500).json({ erro: e.status ? e.message : 'Não consegui marcar agora. Tente de novo.' }); }
  });

  // Sacas do Mercado Livre de hoje: Delivery em destaque (zonas para os entregadores), Next,
  // e a situação da mensagem de cada grupo, com botão para mandar de novo.
  const SIT = { pendente: 'na_fila', enviando: 'na_fila', enviado: 'enviada', falhou: 'falhou', teste: 'teste' };
  r.get('/sacas', exigir, (req, res) => {
    const s = sacas.resumo(db);
    const comDelivery = require('./site').deliveriesLigados(db); // desligado: a equipe vê só as sacas da Next
    const msg = (chave, grupo) => {
      const doGrupo = s.avisos.filter((a) => a.envio === chave && a.grupo === grupo && !a.generico)
        .sort((x, y) => String(y.criadoEm).localeCompare(String(x.criadoEm)));
      const chegada = doGrupo.filter((a) => a.tipo === 'chegada');
      const ult = chegada[0] || doGrupo[0];
      const enviadas = doGrupo.filter((a) => a.situacao === 'enviado');
      return {
        situacao: ult ? SIT[ult.situacao] || ult.situacao : 'nenhuma',
        tipo: ult ? ult.tipo : null,
        em: ult ? (ult.enviadoEm || ult.criadoEm) : null,
        erro: ult && ult.situacao === 'falhou' ? ult.erro : null,
        enviadas: enviadas.length,
        ultimaEnviadaEm: enviadas.length ? enviadas.map((a) => a.enviadoEm).sort().pop() : null
      };
    };
    res.json({
      deliveries: comDelivery,
      hoje: s.hoje, ultimaLeitura: s.ultimaLeitura, envioLigado: Boolean(s.config.ativo),
      envios: s.envios.filter((e) => e.hoje && (comDelivery || (e.extra || 0) > 0)).map((e) => {
        const previa = (g) => (e.previas.find((p) => p.grupo === g) || {}).texto || '';
        return {
          chave: e.chave, numero: e.numero, status: e.status, onda: e.onda || null,
          caminhoEm: e.caminhoEm || null, chegouEm: e.recebidoEm || null, sacas: comDelivery ? e.sacas ?? null : e.extra,
          detalhe: e.entregar !== null && e.entregar !== undefined,
          delivery: comDelivery && (e.entregar || 0) > 0 ? {
            sacas: e.entregar, pacotes: e.pacotes ?? null, paradas: e.paradas ?? null,
            zonas: Array.isArray(e.zonas) ? e.zonas.map((z) => ({ nome: z.nome, pacotes: z.pacotes, paradas: z.paradas })) : [],
            mensagem: msg(e.chave, 'delivery'), texto: previa('delivery')
          } : null,
          next: (e.extra || 0) > 0 ? { sacas: e.extra, mensagem: msg(e.chave, 'nex'), texto: previa('nex') } : null
        };
      })
    });
  });

  // Mandar a mensagem do grupo agora (quando não saiu sozinha, ou para avisar de novo).
  const ultimoManual = new Map();
  r.post('/sacas/enviar', exigir, (req, res) => {
    const b = req.body || {};
    const chave = String(b.envio || '').slice(0, 40);
    const grupo = b.grupo === 'nex' ? 'nex' : b.grupo === 'delivery' ? 'delivery' : '';
    if (!chave || !grupo) return res.status(400).json({ erro: 'Escolha o envio e o grupo.' });
    const s = sacas.resumo(db);
    if (!s.config.ativo) return res.status(409).json({ erro: 'O envio para o grupo está desligado pelo administrador.' });
    const naFila = s.avisos.some((a) => a.envio === chave && a.grupo === grupo && !a.generico && ['pendente', 'enviando'].includes(a.situacao));
    if (naFila) return res.status(409).json({ erro: 'Essa mensagem já está na fila. Aguarde um instante.' });
    const k = `${chave}|${grupo}`;
    if (Date.now() - (ultimoManual.get(k) || 0) < 60_000) return res.status(429).json({ erro: 'Acabou de ser enviada. Aguarde um minuto para mandar de novo.' });
    try {
      const a = sacas.enviarAgora(db, chave, grupo);
      ultimoManual.set(k, Date.now());
      const conta = contaLogada(db, req);
      console.log(`[equipe] ${conta ? conta.usuario : '?'} pediu a mensagem ${grupo} do envio ${chave}`);
      return res.json({ ok: true, situacao: SIT[a.situacao] || a.situacao });
    } catch (e) { return res.status(409).json({ erro: e.message }); }
  });

  // Entregadores: mapa de hoje e lançamento de rotas. Pagamento, ajustes e aparelhos ficam só com o dono.
  if (rastreio) {
    const rr = (fn) => async (req, res) => { try { res.json(await fn(req)); } catch (e) { if (!e.status) console.error('[equipe rotas]', e.message); res.status(e.status || 500).json({ erro: e.status ? e.message : 'Não deu certo agora. Tente de novo.' }); } };
    const nome = (req) => (contaLogada(db, req) || {}).nome || '';
    r.get('/rastreio/resumo', exigir, rr(() => rastreio.resumoEquipe()));
    r.get('/rastreio/trajeto', exigir, rr((req) => rastreio.trajeto(require('./entregas').hoje(), String(req.query.pessoa || ''))));
    r.put('/rastreio/pessoas/:id/rota', exigir, rr((req) => { const x = rastreio.definirRota(String(req.params.id), (req.body || {}).rota); console.log(`[equipe] ${nome(req)} trocou a rota de um entregador`); return x; }));
    let lancando = false;
    r.post('/rastreio/rotas', exigir, rr(async (req) => { if (lancando) throw Object.assign(new Error('Outra rota está sendo lançada agora. Espere terminar.'), { status: 409 }); lancando = true; try { const x = await rastreio.lancarRota(req.body || {}, nome(req)); console.log(`[equipe] ${nome(req)} lançou uma rota com ${x.paradas} parada(s)`); return x; } finally { lancando = false; } }));
    r.delete('/rastreio/rotas/:id', exigir, rr((req) => rastreio.tirarParada(req.params.id)));
  }

  // Devolução por QR Code (tela /equipe/devolucao.html). O dono também entra com o login do painel.
  const dv = require('./devolucoes');
  const quem = (req) => { const c = contaLogada(db, req); return c ? c.nome : (require('./auth').isAuthenticated(db, req) ? 'Administrador' : null); };
  const exigirQuem = (req, res, next) => { req.quem = quem(req); return req.quem ? next() : res.status(401).json({ erro: 'Sessão expirada. Entre novamente.' }); };
  const dvRota = (fn) => (req, res) => { try { res.json(fn(req)); } catch (e) { if (!e.status) console.error('[devolução]', e.message); res.status(e.status || 500).json({ erro: e.status ? e.message : 'Não consegui registrar agora. Tente de novo.' }); } };
  r.get('/devolucao', exigirQuem, dvRota((req) => ({ quem: req.quem, ml: require('./ponte-ml').ligadaPara(db, 'equipe'), motoristas: dv.motoristas(db) })));
  r.get('/devolucao/motorista', exigirQuem, dvRota((req) => ({ ...dv.doMotorista(db, String(req.query.nome || '')), ml: require('./ponte-ml').ligadaPara(db, 'equipe') ? require('./ponte-ml').situacao(String(req.query.nome || '')) : null })));
  // Escanear pacote e lista para devolver aos clientes.
  require('./guardados').rotas(r, { db, exigir: exigirQuem, quem: (req) => req.quem });
  // Ponte com o leitor do Mercado Livre (src/ponte-ml.js), quando o dono ligou.
  const ponte = require('./ponte-ml'); const usaPonte = () => ponte.ligadaPara(db, 'equipe');
  const comMl = (d) => ({ ...d, ml: usaPonte() ? ponte.situacao(d.motorista) : null });
  r.post('/devolucao/entregador', exigirQuem, dvRota((req) => {
    const t = String((req.body || {}).texto || '').slice(0, 2000); const i = dv.identificar(db, t); if (!i.motorista) return i;
    if (usaPonte() && ponte.eQrDoMl(t)) ponte.iniciar(i.motorista, t);
    return comMl({ ...i, ...dv.doMotorista(db, i.motorista) });
  }));
  const dvAsync = (fn) => async (req, res) => { try { res.json(await fn(req)); } catch (e) { res.status(e.status || 500).json({ erro: e.status ? e.message : 'Não consegui falar com o Mercado Livre agora.' }); } };
  r.post('/devolucao/ml/botao', exigirQuem, dvAsync(async (req) => {
    const b = req.body || {}; const m = String(b.motorista || ''); await ponte.apertar(m, String(b.rotulo || ''));
    if (b.sempre && req.quem === 'Administrador') ponte.configurar(db, { botaoFinal: String(b.rotulo) });
    return comMl(dv.doMotorista(db, m));
  }));
  r.post('/devolucao/ml/fechar', exigirQuem, dvRota((req) => { const m = String((req.body || {}).motorista || ''); ponte.encerrar(m); return { ok: true }; }));
  r.post('/devolucao/vincular', exigirQuem, dvRota((req) => { const b = req.body || {}; const i = dv.vincular(db, b.chave, b.motorista); return dv.doMotorista(db, i.motorista); }));
  r.post('/devolucao/pacote', exigirQuem, dvRota((req) => { const b = req.body || {}; const x = dv.lerPacote(db, { motorista: b.motorista, texto: String(b.texto || '').slice(0, 2000), origem: 'agencia', por: req.quem }); if (usaPonte() && x.situacao !== 'com_outro') ponte.pacote(x.motorista, x.codigo); return comMl(x); }));
  r.delete('/devolucao/:id', exigirQuem, dvRota((req) => comMl(dv.desfazer(db, req.params.id))));

  return r;
}

module.exports = { criarRotas, situacao, criarConta, editarConta, excluirConta, preparar, logado, sessaoDoCelular, sairCelular, COOKIE };
