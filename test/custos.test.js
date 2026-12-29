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

  const aluguel = custos.criar(db, '2026-10', { nome: ' Aluguel ', valor: 800 });
  custos.criar(db, '2026-11', { nome: 'Conserto', valor: 120.5, repete: false });
  assert.equal(custos.doMes(db, '2026-09').outros, 0);
  assert.equal(custos.doMes(db, '2026-11').outros, 920.5);
  assert.equal(custos.doMes(db, '2026-12').outros, 800);

  custos.editar(db, '2026-12', aluguel.id, { valor: 900 });
  assert.equal(custos.doMes(db, '2026-11').itens[0].valor, 800);
  const dez = custos.doMes(db, '2026-12').itens;
  assert.deepEqual(dez.map((i) => [i.nome, i.valor, i.repete]), [['Aluguel', 900, true]]);
  custos.tirar(db, '2026-12', dez[0].id);
  assert.equal(custos.doMes(db, '2026-12').outros, 0);
  assert.equal(custos.doMes(db, '2026-11').outros, 920.5);
  assert.equal(custos.doMes(db, '2026-11').itens.find((i) => i.nome === 'Aluguel').repete, true);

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
