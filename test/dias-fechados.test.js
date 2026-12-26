'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const d = require('../src/dias-fechados');
const site = require('../src/site');

const L = ['Seg a sex · 8h às 19h', 'Sáb · 8h às 16h'];
const em = (iso) => Date.parse(`${iso}T15:00:00Z`);

test('dias fechados: lê do jeito que o dono escreve e acerta o ano na virada', () => {
  const ag = em('2026-12-26');
  assert.deepEqual(d.lerLinha('31/12 a 03/01 Recesso', ag), { de: '2026-12-31', ate: '2027-01-03', motivo: 'Recesso' });
  assert.deepEqual(d.lerLinha('31/12/2026 até 3/1/2027 - Recesso', ag), { de: '2026-12-31', ate: '2027-01-03', motivo: 'Recesso' });
  assert.deepEqual(d.lerLinha('31/12 a 03/01', em('2027-01-02')), { de: '2026-12-31', ate: '2027-01-03', motivo: '' });
  assert.deepEqual(d.lerLinha('08/07 Emancipação de Sergipe', ag), { de: '2027-07-08', ate: '2027-07-08', motivo: 'Emancipação de Sergipe' });
  for (const x of ['banana', '31/02 x', '40/10', '01/01 a 30/06 férias']) assert.equal(d.lerLinha(x, ag), null, x);
  const l = d.lerLinha('31/12 a 03/01 Recesso', ag); assert.deepEqual(d.lerLinha(d.escrever(l), ag), l);
});

test('dias fechados: horário por dia da semana sai das linhas do site', () => {
  assert.equal(d.horasDoDia(L, 1), '8h às 19h'); assert.equal(d.horasDoDia(L, 6), '8h às 16h'); assert.equal(d.horasDoDia(L, 0), null);
  assert.equal(d.horasDoDia(['Segunda a sexta: 8h às 18h', 'Sábado e domingo: 9h às 12h'], 0), '9h às 12h');
  assert.equal(d.horasDoDia(['Aberto todo dia'], 0), 'horário normal');
});

test('dias fechados: faixa uma semana antes, junta o feriado e o domingo e diz quando volta', () => {
  const cfg = { feriados: true, dias: [{ de: '2026-12-31', ate: '2027-01-02', motivo: 'Recesso' }] };
  assert.equal(d.aviso(cfg, L, em('2026-12-23')), 'A GoBox não abre sexta, 25/12. Voltamos sábado, 26/12.');
  assert.equal(d.aviso({ ...cfg, feriados: false }, L, em('2026-12-23')), null);
  assert.equal(d.aviso(cfg, L, em('2026-12-26')), 'A GoBox fecha de quinta, 31/12, a sábado, 02/01. Voltamos segunda, 04/01.');
  assert.equal(d.aviso(cfg, L, em('2027-01-02')), 'Hoje a GoBox está fechada. Voltamos segunda, 04/01.');
  assert.equal(d.aviso(cfg, L, em('2027-01-04')), null);
  assert.equal(d.aviso({ feriados: false, dias: [] }, L, em('2026-12-28')), null);
  assert.equal(d.pascoa(2027), '2027-03-28'); assert.equal(d.nacionais(2027)['2027-03-26'], 'Sexta-feira Santa');
  const c = d.calendario(cfg, L, { agora: em('2026-12-30') });
  assert.equal(c[0], 'quarta, 30/12: aberto, 8h às 19h'); assert.equal(c[1], 'quinta, 31/12: FECHADO (Recesso)'); assert.equal(c[4], 'domingo, 03/01: FECHADO');
});

test('dias fechados: painel salva, o site mostra e linha errada é recusada sem perder nada', () => {
  const db = openDb(':memory:');
  assert.throws(() => site.salvar(db, { fechados: { feriados: true, linhas: ['sem data'] } }), /Não entendi/);
  site.salvar(db, { fechados: { feriados: true, linhas: ['31/12/2026 a 03/01/2027 Recesso', ''] }, aviso: { ativo: true, texto: 'Oi' } }, em('2026-12-28'));
  site.salvar(db, { selos: true }); // salvar outra parte não apaga
  assert.equal(site.publico(db, em('2026-12-28')).aviso, 'Oi · A GoBox fecha de quinta, 31/12, a domingo, 03/01. Voltamos segunda, 04/01.');
  assert.deepEqual(site.paraPainel(db, em('2026-12-28')).fechados.linhas, ['31/12/2026 a 03/01/2027 Recesso']);
});
