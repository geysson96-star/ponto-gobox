'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const at = require('../src/atencao');

test('atenção: guarda a última lista de cada empresa e calcula os dias parados', () => {
  const db = new DatabaseSync(':memory:');
  const agora = Date.parse('2026-12-21T12:00:00Z');
  at.registrar(db, { fonte: 'shopee', itens: [{ codigo: 'BR123456', status: 'Packed', recebidoEm: '2026-12-15T12:00:00Z' }, { codigo: 'x' }] }, agora);
  at.registrar(db, { fonte: 'ml', itens: [{ codigo: '48667761823', status: 'Falha na entrega (voltou)', problema: true, recebidoEm: '2026-12-20T12:00:00Z' }] }, agora);
  let l = at.listar(db, agora);
  assert.equal(l.shopee.length, 1);
  assert.equal(l.shopee[0].dias, 6);
  assert.equal(l.ml[0].problema, true);
  at.registrar(db, { fonte: 'shopee', itens: [] }, agora);
  l = at.listar(db, agora);
  assert.equal(l.shopee.length, 0);
  assert.equal(l.ml.length, 1);
  assert.throws(() => at.registrar(db, { fonte: 'x', itens: [] }));
});
