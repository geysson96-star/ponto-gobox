'use strict';
// Controle das entregas Delivery (rota dos entregadores).
//
// Cada entregador recebe um link pessoal (/rota/<token>). Nele ele bipa ou digita os
// pacotes que pegou nas sacas Delivery (ficam "em rota") e, ao voltar, marca cada um
// como entregue ou como voltou. O painel confere esses códigos com o que deu entrada
// no sistema e fecha a semana (domingo a sábado) de cada entregador para o pagamento:
// só os entregues contam, ao valor por pacote configurado (padrão R$ 1,50).
//
// Tudo fica na tabela "financeiro" (chaves "entregas:*"), salva no Firebase pela persistência.

const crypto = require('node:crypto');
const eventos = require('./eventos');

const FUSO_MS = -3 * 3600 * 1000; // America/Bahia
const CHAVE_CONFIG = 'entregas:config';
const CHAVE_PESSOAS = 'entregas:pessoas';
const CHAVE_PAGOS = 'entregas:pagos';
const PREFIXO_DIA = 'entregas:dia:';
const STATUS = ['rota', 'entregue', 'voltou'];
const MAX_POR_DIA = 400;

function garantir(db) { db.exec('CREATE TABLE IF NOT EXISTS financeiro (chave TEXT PRIMARY KEY, json TEXT NOT NULL)'); }
function ler(db, chave, padrao) {
  garantir(db);
  const r = db.prepare('SELECT json FROM financeiro WHERE chave = ?').get(chave);
  if (!r) return padrao;
  try { return JSON.parse(r.json); } catch { return padrao; }
}
function gravar(db, chave, valor) {
  garantir(db);
  db.prepare(`INSERT INTO financeiro (chave, json) VALUES (?, ?)
              ON CONFLICT(chave) DO UPDATE SET json = excluded.json`).run(chave, JSON.stringify(valor));
  eventos.emit('estado');
}
const erro = (msg, status = 400) => Object.assign(new Error(msg), { status });
const texto = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const centavos = (v) => Math.round(v * 100) / 100;

// ---------- datas (AAAA-MM-DD no fuso da agência) ----------
const RE_DIA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const pad = (n) => String(n).padStart(2, '0');
const deData = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const paraData = (s) => { const [a, m, d] = s.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d)); };
const somarDias = (s, n) => { const d = paraData(s); d.setUTCDate(d.getUTCDate() + n); return deData(d); };
function hoje(agora = Date.now()) { return deData(new Date(agora + FUSO_MS)); }
// Semana de pagamento: domingo a sábado (o pagamento sai no sábado).
function inicioSemana(dia) { return somarDias(dia, -paraData(dia).getUTCDay()); }
function diasDaSemana(ini) { return Array.from({ length: 7 }, (_, i) => somarDias(ini, i)); }
// Início e fim (ISO, UTC) de um dia local.
function limitesDia(dia) {
  const ini = paraData(dia).getTime() - FUSO_MS;
  return { ini: new Date(ini).toISOString(), fim: new Date(ini + 864e5).toISOString() };
}

// ---------- configuração ----------
function config(db) {
  const c = ler(db, CHAVE_CONFIG, {});
  const v = Number(c.valorPacote); const dom = Number(c.valorDomingo);
  return { valorPacote: Number.isFinite(v) && v >= 0 ? v : 1.5, valorDomingo: Number.isFinite(dom) && dom >= 0 ? dom : 2 };
}
// Valor do pacote entregue no dia: domingo tem valor próprio.
function valorDoDia(cfg, dia) { return paraData(dia).getUTCDay() === 0 ? cfg.valorDomingo : cfg.valorPacote; }
function salvarConfig(db, b) {
  const c = { ...ler(db, CHAVE_CONFIG, {}) };
  for (const k of ['valorPacote', 'valorDomingo']) {
    if (!(k in b)) continue;
    const v = Number(String(b[k] ?? '').replace(',', '.'));
    if (!Number.isFinite(v) || v < 0 || v > 100) throw erro('Valor por pacote inválido.');
    c[k] = centavos(v);
  }
  gravar(db, CHAVE_CONFIG, c);
  return config(db);
}

// ---------- entregadores e links ----------
function pessoas(db) { return ler(db, CHAVE_PESSOAS, []); }
const novoToken = () => crypto.randomBytes(18).toString('base64url');
function criarPessoa(db, b) {
  const nome = texto(b.nome, 60);
  if (nome.length < 2) throw erro('Digite o nome do entregador.');
  const lista = pessoas(db);
  if (lista.length >= 60) throw erro('Limite de entregadores atingido.');
  const p = { id: crypto.randomUUID(), nome, token: novoToken(), ativo: true, cadastroId: texto(b.cadastroId, 64) || null, ml: texto(b.ml, 80) || null, criadoEm: new Date().toISOString() };
  lista.push(p);
  gravar(db, CHAVE_PESSOAS, lista);
  return p;
}
function editarPessoa(db, id, b) {
  const lista = pessoas(db);
  const p = lista.find((x) => x.id === id);
  if (!p) throw erro('Entregador não encontrado.', 404);
  if ('nome' in b) { const n = texto(b.nome, 60); if (n.length < 2) throw erro('Digite o nome do entregador.'); p.nome = n; }
  if ('ativo' in b) p.ativo = Boolean(b.ativo);
  gravar(db, CHAVE_PESSOAS, lista);
  return p;
}
function novoLink(db, id) {
  const lista = pessoas(db);
  const p = lista.find((x) => x.id === id);
  if (!p) throw erro('Entregador não encontrado.', 404);
  p.token = novoToken();
  gravar(db, CHAVE_PESSOAS, lista);
  return p;
}
// Excluir só tira o link; o que ele já registrou continua nas semanas passadas.
function excluirPessoa(db, id) {
  const lista = pessoas(db);
  const p = lista.find((x) => x.id === id);
  if (!p) throw erro('Entregador não encontrado.', 404);
  p.excluido = true; p.ativo = false; p.token = null;
  gravar(db, CHAVE_PESSOAS, lista);
  return { ok: true };
}
function pessoaDoToken(db, token) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(String(token || ''))) throw erro('Link inválido.', 404);
  const p = pessoas(db).find((x) => x.token && x.token.length === token.length
    && crypto.timingSafeEqual(Buffer.from(x.token), Buffer.from(token)));
  if (!p || !p.ativo) throw erro('Link desativado. Peça um novo para a GoBox.', 404);
  return p;
}

// ---------- registros do dia ----------
function registrosDia(db, dia) { return ler(db, PREFIXO_DIA + dia, {}); }
function normalizar(c) {
  const s = String(c || '').toUpperCase().replace(/[\s.\-/]/g, '');
  return /^[A-Z0-9]{5,40}$/.test(s) ? s : null;
}
// Pacote no sistema pelo código (ou id da fonte).
function noSistema(db, codigo) {
  const r = db.prepare(`SELECT source, code, active, situacao, tipo, recebido_em, first_seen_at FROM packages
    WHERE code = ? OR external_id = ? ORDER BY (source = 'ml') DESC LIMIT 1`).get(codigo, codigo);
  if (!r) return null;
  return { fonte: r.source, codigo: r.code, naAgencia: r.active === 1, situacao: r.situacao, tipo: r.tipo, chegou: r.recebido_em || r.first_seen_at };
}

function pegar(db, token, corpo, agora = Date.now()) {
  const p = pessoaDoToken(db, token);
  const dia = hoje(agora);
  const lidos = (Array.isArray(corpo.codigos) ? corpo.codigos : [corpo.codigo]).slice(0, 100).map(normalizar);
  if (!lidos.some(Boolean)) throw erro('Código inválido.');
  const reg = registrosDia(db, dia);
  const meus = reg[p.id] || (reg[p.id] = []);
  const resultado = [];
  for (const codigo of lidos) {
    if (!codigo) continue;
    if (meus.some((x) => x.codigo === codigo)) { resultado.push({ codigo, situacao: 'repetido' }); continue; }
    const dono = Object.entries(reg).find(([id, l]) => id !== p.id && l.some((x) => x.codigo === codigo));
    if (dono) {
      const outro = pessoas(db).find((x) => x.id === dono[0]);
      resultado.push({ codigo, situacao: 'com_outro', com: outro ? outro.nome : 'outro entregador' });
      continue;
    }
    if (meus.length >= MAX_POR_DIA) throw erro('Limite de pacotes do dia atingido.');
    const sis = noSistema(db, codigo);
    meus.push({ codigo, status: 'rota', saiu: new Date(agora).toISOString(), em: null });
    resultado.push({ codigo, situacao: sis ? 'ok' : 'nao_encontrado' });
  }
  gravar(db, PREFIXO_DIA + dia, reg);
  return { resultado, painel: painelEntregador(db, token, agora) };
}
// Marca entregue / voltou (ou volta para "em rota"). Vale para hoje e para os dias
// ainda abertos da semana (quem esqueceu de marcar ontem).
function marcar(db, token, corpo, agora = Date.now()) {
  const p = pessoaDoToken(db, token);
  const codigo = normalizar(corpo.codigo);
  const status = String(corpo.status || '');
  if (!codigo || !STATUS.includes(status)) throw erro('Dados inválidos.');
  const h = hoje(agora);
  const dia = RE_DIA.test(String(corpo.dia || '')) ? String(corpo.dia) : h;
  if (dia > h || dia < somarDias(h, -7)) throw erro('Esse dia não pode mais ser alterado.');
  const reg = registrosDia(db, dia);
  const item = (reg[p.id] || []).find((x) => x.codigo === codigo);
  if (!item) throw erro('Pacote não está na sua rota.', 404);
  item.status = status;
  item.em = status === 'rota' ? null : new Date(agora).toISOString();
  gravar(db, PREFIXO_DIA + dia, reg);
  return painelEntregador(db, token, agora);
}
function remover(db, token, codigo, agora = Date.now()) {
  const p = pessoaDoToken(db, token);
  const c = normalizar(codigo);
  const dia = hoje(agora);
  const reg = registrosDia(db, dia);
  const antes = (reg[p.id] || []).length;
  reg[p.id] = (reg[p.id] || []).filter((x) => x.codigo !== c);
  if (reg[p.id].length === antes) throw erro('Pacote não está na rota de hoje.', 404);
  gravar(db, PREFIXO_DIA + dia, reg);
  return painelEntregador(db, token, agora);
}

function contar(lista) {
  const c = { levou: 0, entregues: 0, voltaram: 0, emRota: 0 };
  for (const x of lista || []) {
    c.levou += 1;
    if (x.status === 'entregue') c.entregues += 1;
    else if (x.status === 'voltou') c.voltaram += 1;
    else c.emRota += 1;
  }
  return c;
}
function painelEntregador(db, token, agora = Date.now()) {
  const p = pessoaDoToken(db, token);
  const h = hoje(agora);
  const cfg = config(db);
  const ini = inicioSemana(h);
  const dias = diasDaSemana(ini).filter((d) => d <= h).map((d) => {
    const lista = registrosDia(db, d)[p.id] || [];
    const c = contar(lista);
    return { dia: d, ...c, valor: centavos(c.entregues * valorDoDia(cfg, d)), itens: lista.map((x) => ({ ...x })) };
  });
  const semana = dias.reduce((a, d) => ({ levou: a.levou + d.levou, entregues: a.entregues + d.entregues, voltaram: a.voltaram + d.voltaram, emRota: a.emRota + d.emRota }), contar([]));
  return {
    nome: p.nome, hoje: h, valorPacote: valorDoDia(cfg, h), valores: cfg,
    dias: dias.filter((d) => d.dia === h || d.emRota),
    semana: { inicio: ini, fim: somarDias(ini, 6), ...semana, aReceber: centavos(dias.reduce((a, d) => a + d.valor, 0)) }
  };
}

// ---------- painel do administrador ----------
// Pacotes Delivery do Mercado Livre que entraram no dia (os que deveriam sair em rota).
function entradasDelivery(db, dia) {
  const { ini, fim } = limitesDia(dia);
  const chegada = 'COALESCE(recebido_em, first_seen_at)';
  return db.prepare(`SELECT code, external_id, active, situacao, tipo FROM packages
    WHERE source = 'ml' AND ${chegada} >= ? AND ${chegada} < ? AND (volume IS NULL OR volume = 'shipment')
      AND COALESCE(tipo, '') NOT IN ('retirada', 'nex', 'devolucao')`).all(ini, fim);
}
function conferencia(db, dia) {
  if (!RE_DIA.test(String(dia || ''))) throw erro('Dia inválido.');
  const reg = registrosDia(db, dia);
  const nomes = Object.fromEntries(pessoas(db).map((p) => [p.id, p.nome]));
  const pegos = new Map();
  for (const [id, lista] of Object.entries(reg)) for (const x of lista) pegos.set(x.codigo, { ...x, entregador: nomes[id] || 'Entregador excluído' });
  // Códigos também por external_id, para casar com o que o entregador bipou.
  const entradas = entradasDelivery(db, dia);
  const conhecidos = new Set();
  const semEntregador = [];
  for (const e of entradas) {
    const c1 = normalizar(e.code); const c2 = normalizar(e.external_id);
    if (c1) conhecidos.add(c1);
    if (c2) conhecidos.add(c2);
    if (!(c1 && pegos.has(c1)) && !(c2 && pegos.has(c2))) semEntregador.push({ codigo: e.code, naAgencia: e.active === 1, situacao: e.situacao });
  }
  const naoEncontrados = [];
  const voltaram = [];
  for (const x of pegos.values()) {
    const sis = conhecidos.has(x.codigo) && x.status !== 'voltou' ? { naAgencia: null } : noSistema(db, x.codigo);
    if (!sis) naoEncontrados.push(x);
    if (x.status === 'voltou') voltaram.push({ ...x, naAgencia: sis ? sis.naAgencia : null });
  }
  // Pelo Mercado Livre (automático): Delivery que saiu da agência (posto em rota) e que voltou.
  const { ini, fim } = limitesDia(dia);
  const ml = db.prepare(`SELECT
      SUM(CASE WHEN saida_em >= @ini AND saida_em < @fim THEN 1 ELSE 0 END) AS sairam,
      SUM(CASE WHEN voltou_em >= @ini AND voltou_em < @fim THEN 1 ELSE 0 END) AS voltaram
    FROM packages WHERE source = 'ml' AND (volume IS NULL OR volume = 'shipment') AND COALESCE(tipo, '') NOT IN ('retirada', 'nex', 'devolucao')`).get({ ini, fim });
  const voltaramMl = db.prepare(`SELECT code FROM packages WHERE source = 'ml' AND voltou_em >= ? AND voltou_em < ?
    AND COALESCE(tipo, '') NOT IN ('retirada', 'nex', 'devolucao') LIMIT 200`).all(ini, fim).map((r) => r.code);
  return {
    dia,
    automatico: { entraram: entradas.length, sairamParaRota: ml.sairam || 0, voltaram: ml.voltaram || 0, voltaramCodigos: voltaramMl,
      aindaNaAgencia: entradas.filter((e) => e.active === 1).length },
    entraram: entradas.length,
    pegos: pegos.size,
    entregues: [...pegos.values()].filter((x) => x.status === 'entregue').length,
    emRota: [...pegos.values()].filter((x) => x.status === 'rota').length,
    semEntregador, naoEncontrados, voltaram
  };
}
function resumo(db, semanaIni, agora = Date.now()) {
  const h = hoje(agora);
  const ini = RE_DIA.test(String(semanaIni || '')) ? inicioSemana(String(semanaIni)) : inicioSemana(h);
  const dias = diasDaSemana(ini);
  const cfg = config(db);
  const regs = dias.map((d) => registrosDia(db, d));
  const pagos = ler(db, CHAVE_PAGOS, {});
  const todas = pessoas(db);
  const ids = new Set(todas.filter((p) => !p.excluido).map((p) => p.id));
  for (const r of regs) for (const id of Object.keys(r)) ids.add(id);
  const linhas = [...ids].map((id) => {
    const p = todas.find((x) => x.id === id) || { id, nome: 'Entregador excluído' };
    const porDia = regs.map((r) => contar(r[id]));
    const tot = porDia.reduce((a, d) => ({ levou: a.levou + d.levou, entregues: a.entregues + d.entregues, voltaram: a.voltaram + d.voltaram, emRota: a.emRota + d.emRota }), contar([]));
    const aPagar = centavos(porDia.reduce((a, x, i) => a + x.entregues * valorDoDia(cfg, dias[i]), 0));
    return { id, nome: p.nome, ativo: p.ativo !== false && !p.excluido, porDia, ...tot, aPagar, pagoEm: (pagos[ini] || {})[id] || null };
  }).sort((a, b) => b.entregues - a.entregues || a.nome.localeCompare(b.nome, 'pt-BR'));
  return {
    hoje: h, semana: { inicio: ini, fim: dias[6], dias }, config: cfg,
    pessoas: todas.filter((p) => !p.excluido).map(({ id, nome, token, ativo, criadoEm }) => ({ id, nome, token, ativo, criadoEm })),
    linhas,
    total: { entregues: linhas.reduce((a, l) => a + l.entregues, 0), aPagar: centavos(linhas.reduce((a, l) => a + l.aPagar, 0)) },
    conferencia: conferencia(db, h <= dias[6] && h >= ini ? h : dias[6])
  };
}
function marcarPago(db, semanaIni, id, pago) {
  if (!RE_DIA.test(String(semanaIni || ''))) throw erro('Semana inválida.');
  const ini = inicioSemana(String(semanaIni));
  const pagos = ler(db, CHAVE_PAGOS, {});
  pagos[ini] = pagos[ini] || {};
  if (pago) pagos[ini][id] = hoje(); else delete pagos[ini][id];
  gravar(db, CHAVE_PAGOS, pagos);
  return { pagoEm: pagos[ini][id] || null };
}

// Entregues e valor devido aos entregadores no mês (para descontar no Financeiro).
function totalMes(db, mes) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(mes || ''))) throw erro('Mês inválido.');
  garantir(db);
  const cfg = config(db);
  let entregues = 0; let valor = 0;
  for (const r of db.prepare('SELECT chave, json FROM financeiro WHERE chave LIKE ?').all(`${PREFIXO_DIA}${mes}-%`)) {
    let reg; try { reg = JSON.parse(r.json); } catch { continue; }
    const v = valorDoDia(cfg, r.chave.slice(PREFIXO_DIA.length));
    for (const l of Object.values(reg)) { const n = contar(l).entregues; entregues += n; valor += n * v; }
  }
  return { entregues, valorPacote: cfg.valorPacote, valorDomingo: cfg.valorDomingo, valor: centavos(valor) };
}

module.exports = {
  config, salvarConfig, pessoas, criarPessoa, editarPessoa, novoLink, excluirPessoa,
  pegar, marcar, remover, painelEntregador, conferencia, resumo, marcarPago, totalMes,
  hoje, inicioSemana, diasDaSemana, somarDias, valorDoDia, normalizar, pessoaDoToken, pessoas
};
