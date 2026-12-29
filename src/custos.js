'use strict';
// Custos da GoBox por mês, para ver no Faturamento o que sobra de verdade.
//
// O que o sistema já sabe entra sozinho: os entregadores (rotas do Mercado Livre e
// entregas marcadas no aplicativo) e a folha (salários e contracheques da Contabilidade).
// O dono completa com custos que se repetem todo mês (aluguel, internet...) ou de um mês só.
// A lista fica na tabela "financeiro", chave "custos:lista".
const crypto = require('node:crypto');
const { ler, gravar } = require('./financeiro');

const CHAVE = 'custos:lista';
const RE_MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const centavos = (v) => Math.round((Number(v) || 0) * 100) / 100;

function mesAnterior(mes) {
  const [a, m] = mes.split('-').map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
}
function validarMes(v) { if (!RE_MES.test(String(v || ''))) throw new Error('Mês inválido.'); return String(v); }
function validarNome(v) {
  const n = String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60);
  if (!n) throw new Error('Escreva o nome do custo.');
  return n;
}
function validarValor(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 1e6) throw new Error('Escreva um valor maior que zero.');
  return centavos(n);
}

// Custo de todo mês vale também para os meses que já passaram.
const INICIO = '2000-01';
function lista(db) {
  const l = ler(db, CHAVE, []);
  // Os primeiros foram cadastrados valendo só do mês em diante: passam a valer para trás também (uma vez só).
  if (l.length && !ler(db, 'custos:retroativo', false)) {
    for (const c of l) if (!c.ate) c.de = INICIO;
    gravar(db, CHAVE, l); gravar(db, 'custos:retroativo', true);
  }
  return l;
}
const valeNoMes = (c, mes) => c.de <= mes && (!c.ate || c.ate >= mes);
const grupoDe = (c) => c.grupo || c.id; // o mesmo custo com valores diferentes em épocas diferentes

// repete: todo mês, inclusive os anteriores; senão, só no mês escolhido.
function criar(db, mes, b = {}) {
  validarMes(mes);
  const l = lista(db);
  if (l.length >= 300) throw new Error('Limite de custos atingido.');
  const c = { id: crypto.randomUUID(), nome: validarNome(b.nome), valor: validarValor(b.valor), de: b.repete === false ? mes : INICIO, ate: b.repete === false ? mes : null };
  l.push(c); gravar(db, CHAVE, l); gravar(db, 'custos:retroativo', true);
  return c;
}
function achar(db, mes, id) {
  validarMes(mes);
  const l = lista(db); const c = l.find((x) => x.id === id);
  if (!c || !valeNoMes(c, mes)) throw new Error('Custo não encontrado.');
  return { l, c };
}
// Vale para todos os meses ou, com b.adiante, do mês escolhido em diante (os anteriores ficam como estavam).
function editar(db, mes, id, b = {}) {
  const { l, c } = achar(db, mes, id);
  const nome = b.nome === undefined ? c.nome : validarNome(b.nome);
  const valor = b.valor === undefined ? c.valor : validarValor(b.valor);
  if (b.adiante === true && valor !== c.valor && c.de < mes) {
    l.push({ ...c, id: crypto.randomUUID(), grupo: grupoDe(c), nome, valor, de: mes });
    c.ate = mesAnterior(mes);
    return gravar(db, CHAVE, l);
  }
  if (b.adiante === true) { c.nome = nome; c.valor = valor; return gravar(db, CHAVE, l); }
  const mesmos = l.filter((x) => grupoDe(x) === grupoDe(c));
  const novo = { id: c.id, grupo: grupoDe(c), nome, valor, de: mesmos.map((x) => x.de).sort()[0], ate: mesmos.some((x) => !x.ate) ? null : mesmos.map((x) => x.ate).sort().pop() };
  gravar(db, CHAVE, [...l.filter((x) => !mesmos.includes(x)), novo]);
}
function tirar(db, mes, id, adiante = false) {
  const { l, c } = achar(db, mes, id);
  const g = grupoDe(c);
  if (!adiante) return gravar(db, CHAVE, l.filter((x) => grupoDe(x) !== g));
  for (const x of l) if (grupoDe(x) === g && x.de < mes && (!x.ate || x.ate >= mes)) x.ate = mesAnterior(mes);
  gravar(db, CHAVE, l.filter((x) => grupoDe(x) !== g || x.de < mes));
}

// Folha do mês: salário cheio de cada funcionário, mais o que foi lançado nos contracheques.
function folha(db, mes) {
  const salarios = ler(db, 'contab:salarios', {});
  const quinzenas = ['Q1', 'Q2'].map((q) => ler(db, `contab:cc:${mes}-${q}`, {}));
  let valor = 0; let pessoas = 0;
  for (const [fid, s] of Object.entries(salarios)) {
    const sal = Number(s && s.salario) || 0;
    if (!sal) continue;
    pessoas += 1;
    const hora = sal / (Number(s.carga) || 220);
    for (const q of quinzenas) {
      const c = q[fid] || {};
      valor += c.base ?? sal / 2;
      valor += (c.he50 || 0) * hora * (c.m50 || 1.5) + (c.he100 || 0) * hora * (c.m100 || 2);
      // Desconto (vale, adiantamento) já saiu do caixa: não diminui o custo. Falta diminui.
      valor -= c.faltas || 0;
      for (const l of c.linhas || []) if (l.tipo !== 'd') valor += Number(l.valor) || 0;
    }
  }
  return { valor: centavos(Math.max(0, valor)), pessoas };
}

// Imposto sobre o faturamento. Enquanto o dono não informa a porcentagem, vale 6%, a menor do
// Simples para serviços, sempre mostrada como estimativa. Uma porcentagem nova vale do mês em diante;
// a primeira informada vale também para os meses anteriores.
const IMPOSTO = 'custos:imposto';
const IMPOSTO_ESTIMADO = 6;
function porcentagem(db, mes) {
  const l = ler(db, IMPOSTO, []).sort((a, b) => a.de.localeCompare(b.de));
  const x = l.filter((i) => i.de <= mes).pop() || l[0];
  return x ? { pct: x.pct, estimado: false } : { pct: IMPOSTO_ESTIMADO, estimado: true };
}
function salvarImposto(db, mes, pct) {
  validarMes(mes);
  const n = Number(pct);
  if (pct === '' || pct === null || !Number.isFinite(n) || n < 0 || n > 60) throw new Error('Escreva a porcentagem do imposto, de 0 a 60.');
  gravar(db, IMPOSTO, [...ler(db, IMPOSTO, []).filter((i) => i.de !== mes), { de: mes, pct: Math.round(n * 100) / 100 }]);
}

function doMes(db, mes, faturamento = 0) {
  validarMes(mes);
  let app = { entregues: 0, valor: 0 }; let ml = { entregues: 0, valor: 0 };
  try { app = require('./entregas').totalMes(db, mes); } catch { /* sem registros */ }
  try { ml = require('./rotas-ml').totalMes(db, mes); } catch { /* sem rotas */ }
  const entregadores = { valor: centavos(app.valor + ml.valor), entregas: app.entregues + ml.entregues };
  const funcionarios = folha(db, mes);
  const itens = lista(db).filter((c) => valeNoMes(c, mes))
    .map((c) => ({ id: c.id, nome: c.nome, valor: c.valor, repete: c.ate !== c.de }))
    .sort((a, b) => b.valor - a.valor);
  const outros = centavos(itens.reduce((s, c) => s + c.valor, 0));
  const p = porcentagem(db, mes);
  const imposto = { ...p, valor: centavos(faturamento * p.pct / 100) };
  return { mes, entregadores, funcionarios, imposto, itens, outros, total: centavos(entregadores.valor + funcionarios.valor + imposto.valor + outros) };
}

// Custos do ano: soma dos meses que têm faturamento completo no sistema.
function doAno(db, ano) {
  const r = require('./financeiro').relatorioAno(db, ano);
  const meses = r.meses.filter((m) => !m.semDados && !m.incompleto);
  const s = { ano: r.ano, meses: meses.map((m) => m.mes), faturamento: 0, total: 0, entregadores: { valor: 0, entregas: 0 }, funcionarios: { valor: 0, pessoas: 0 }, imposto: { valor: 0, estimado: false }, itens: [] };
  const itens = new Map();
  for (const m of meses) {
    const c = doMes(db, m.mes, m.total);
    s.faturamento += m.total; s.total += c.total;
    s.entregadores.valor += c.entregadores.valor; s.entregadores.entregas += c.entregadores.entregas;
    s.funcionarios.valor += c.funcionarios.valor; s.funcionarios.pessoas = Math.max(s.funcionarios.pessoas, c.funcionarios.pessoas);
    s.imposto.valor += c.imposto.valor; s.imposto.estimado = s.imposto.estimado || c.imposto.estimado;
    for (const i of c.itens) itens.set(i.nome, (itens.get(i.nome) || 0) + i.valor);
  }
  s.itens = [...itens].map(([nome, valor]) => ({ nome, valor: centavos(valor) })).sort((a, b) => b.valor - a.valor);
  for (const o of [s.entregadores, s.funcionarios, s.imposto]) o.valor = centavos(o.valor);
  s.faturamento = centavos(s.faturamento); s.total = centavos(s.total);
  return s;
}

module.exports = { doAno, salvarImposto, criar, editar, tirar, doMes, folha };
