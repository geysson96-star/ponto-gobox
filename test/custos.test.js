'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const f = require('../src/financeiro');
const custos = require('../src/custos');

test('Custos: folha e custos fixos entram no mês; mudar ou tirar não mexe no passado', () => {
  const db = openDb(':memory:');
  f.gravar(db, 'contab:salarios', { a: { salario: 1400, carga: 200 }, b: { salario: 700, carga: null } });
  f.gravar(db, 'contab:cc:2026-11-Q1', { a: { base: null, he50: 2, he100: 0, m50: 1.5, m100: 2, faltas: 10, linhas: [{ tipo: 'p', valor: 50 }, { tipo: 'd', valor: 100 }] } });
  assert.deepEqual(custos.doMes(db, '2026-11').funcionarios, { valor: 2161, pessoas: 2 }); // 2100 + 2h a R$ 10,50 + 50 - 10
  assert.equal(custos.doMes(db, '2026-12').funcionarios.valor, 2100);

  const aluguel = custos.criar(db, '2026-12', { nome: ' Aluguel ', valor: 800 });
  custos.criar(db, '2026-11', { nome: 'Conserto', valor: 120.5, repete: false });
  assert.equal(custos.doMes(db, '2026-09').outros, 800); // retroativo
  assert.equal(custos.doMes(db, '2026-11').outros, 920.5);

  custos.editar(db, '2026-12', aluguel.id, { valor: 900, adiante: true });
  assert.equal(custos.doMes(db, '2026-11').itens[0].valor, 800);
  let dez = custos.doMes(db, '2026-12').itens;
  assert.deepEqual(dez.map((i) => [i.nome, i.valor, i.repete]), [['Aluguel', 900, true]]);
  custos.editar(db, '2026-12', dez[0].id, { valor: 950 }); // todos os meses: junta de novo
  assert.equal(custos.doMes(db, '2026-10').outros, 950); assert.equal(custos.doMes(db, '2026-12').outros, 950);
  dez = custos.doMes(db, '2026-12').itens;
  custos.tirar(db, '2026-12', dez[0].id, true);
  assert.equal(custos.doMes(db, '2026-12').outros, 0); assert.equal(custos.doMes(db, '2026-10').outros, 950);
  custos.tirar(db, '2026-10', custos.doMes(db, '2026-10').itens[0].id);
  assert.equal(custos.doMes(db, '2026-10').outros, 0); assert.equal(custos.doMes(db, '2026-11').outros, 120.5);

  // Os cadastrados antes desta regra passam a valer para trás.
  const db2 = openDb(':memory:'); f.gravar(db2, 'custos:lista', [{ id: 'x', nome: 'Carro', valor: 10, de: '2026-12', ate: null }]);
  assert.equal(custos.doMes(db2, '2026-11').outros, 10);

  assert.throws(() => custos.criar(db, '2026-12', { nome: '', valor: 10 }), /nome/);
  assert.throws(() => custos.criar(db, '2026-12', { nome: 'x', valor: -1 }), /valor/);
  assert.throws(() => custos.tirar(db, '2026-12', 'nada'), /não encontrado/);
});

test('Custos: imposto sobre o faturamento, com estimativa até o dono informar a porcentagem', () => {
  const db = openDb(':memory:');
  assert.deepEqual(custos.doMes(db, '2026-11', 1000).imposto, { pct: 6, estimado: true, valor: 60 });
  custos.salvarImposto(db, '2026-12', 7.5);
  assert.deepEqual(custos.doMes(db, '2026-11', 1000).imposto, { pct: 7.5, estimado: false, valor: 75 });
  custos.salvarImposto(db, '2027-01', 8);
  assert.equal(custos.doMes(db, '2026-12', 1000).total, 75);
  assert.equal(custos.doMes(db, '2027-02', 1000).imposto.valor, 80);
  assert.throws(() => custos.salvarImposto(db, '2027-01', 'x'), /porcentagem/);
});

test('Custos do ano: soma os meses completos e deixa fora o que as notas mostram incompleto', () => {
  const db = openDb(':memory:'); const mes = f.mesAtual(); const ano = Number(mes.slice(0, 4)) - 1;
  for (const [m, total] of [['10', 500], ['11', 2000], ['12', 3000]]) f.gravar(db, `fechamento:${ano}-${m}`, { mes: `${ano}-${m}`, total, pacotes: 9, shopee: { valor: total }, ml: { valor: 0 }, correios: { valor: 0 } });
  f.gravar(db, 'contab:notas', [{ ref: `${ano}-10`, valor: 20000 }]);
  custos.criar(db, mes, { nome: 'Aluguel', valor: 100 });
  const a = custos.doAno(db, ano);
  assert.deepEqual([a.meses.length, a.faturamento, a.imposto.valor, a.total], [2, 5000, 300, 500]);
  assert.deepEqual(f.relatorioAno(db, ano).meses.slice(9).map((m) => m.custos), [null, 220, 280]);
});

test('Dia a dia: a soma dos dias fecha com o total do mês, sem o excesso de contagens antigas', () => {
  const db = openDb(':memory:'); const mes = f.mesAtual();
  const p = db.prepare("INSERT INTO packages (source, code, active, first_seen_at, last_updated_at, tipo, situacao, recebido_em) VALUES ('correios', ?, 1, ?, ?, 'envio', 'enviado', ?)");
  const t = `${mes}-01T12:00:00.000Z`; for (let i = 0; i < 7; i += 1) p.run(`AA${100000000 + i}BR`, t, t, t);
  f.gravar(db, `diario:${mes}`, { 1: { entraram: 10, entraramPor: { correios: 10 }, sairam: 0, ganho: { shopee: 0, ml: 0, correios: 12 }, total: 12 } });
  const total = f.resumo(db, mes).total; assert.equal(total, 8.4);
  const d = f.diaADia(db, mes);
  assert.equal(d.dias[0].entraram, 7);
  assert.equal(Math.round(d.dias.reduce((s, l) => s + l.total, 0) * 100) / 100, total);
});
