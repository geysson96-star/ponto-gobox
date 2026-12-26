'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const atencao = require('../src/atencao'); const loc = require('../src/localizar');
const dia = (n) => new Date(Date.now() - n * 86400_000).toISOString();

function base() {
  const db = openDb(':memory:');
  atencao.registrar(db, { fonte: 'shopee', itens: [
    { codigo: 'BR111111111111A', status: 'pickup_failed', tipo: 'drop_off', recebidoEm: dia(3) },
    { codigo: 'BR222222222222B', status: 'Retirada vencida', tipo: 'retirada', recebidoEm: dia(9), telefone: '79999991234', cliente: 'Maria' },
    { codigo: 'BR333333333333C', status: 'DOP_Received', tipo: 'drop_off', recebidoEm: dia(8) }] });
  atencao.registrar(db, { fonte: 'ml', itens: [{ codigo: '45678901234', status: 'Reportar (vencido)', tipo: 'delivery', recebidoEm: dia(5) }, { codigo: '45678900000', status: 'Para distribuir', tipo: 'delivery', recebidoEm: dia(1) }] });
  return db;
}
test('localizar: só falha na coleta, retirada vencida e reportar, sem telefone', () => {
  const d = loc.listar(base());
  assert.deepEqual(d.grupos.map((g) => [g.id, g.itens.map((i) => i.codigo)]), [['ml-reportar', ['45678901234']], ['shopee-falha', ['BR111111111111A']], ['shopee-retirada', ['BR222222222222B']], ['ml-retirada', []]]);
  assert.equal(d.faltam, 3); assert.ok(!JSON.stringify(d).includes('1234"}') && !/telefone/.test(JSON.stringify(d)));
});
test('localizar: bipar marca para todos, lê QR do ML, desfaz e recusa quem não está na lista', () => {
  const db = base();
  let d = loc.marcar(db, { texto: '{"id":"45678901234","t":"lm"}', por: 'Iago' });
  assert.equal(d.pacote.codigo, '45678901234'); assert.equal(d.faltam, 2);
  assert.equal(loc.listar(db).grupos[0].itens[0].achadoPor, 'Iago');
  d = loc.marcar(db, { texto: 'br111111111111a' }); assert.equal(d.faltam, 1);
  d = loc.marcar(db, { texto: 'BR111111111111A', achei: false }); assert.equal(d.faltam, 2);
  assert.throws(() => loc.marcar(db, { texto: 'BR333333333333C' }), /não está na lista/);
  assert.throws(() => loc.marcar(db, { texto: 'BR11111' }), /não está na lista/);
  assert.throws(() => loc.marcar(db, { texto: ' ' }), /Bipe/);
});
