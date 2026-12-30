'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const site = require('../src/site');
const sacas = require('../src/sacas');

test('Deliveries desligados: sem mensagem de saca e sem cadastro; religar volta ao que era', () => {
  const db = openDb(':memory:');
  sacas.salvarConfig(db, { ativo: true });
  assert.equal(site.publico(db).abas.entregador, true);
  site.salvar(db, { deliveries: false });
  assert.equal(site.publico(db).abas.entregador, false);
  assert.equal(site.ajustes(db).abas.entregador, true); // a escolha do dono continua guardada
  const agora = Date.now(); const envio = (numero) => ({ numero, status: 'recebido', sacas: 2, entregar: 2, extra: 0, pacotes: 30, recebidoEm: new Date(agora).toISOString() });
  assert.equal(sacas.registrar(db, [envio('111')], { agora }).novosAvisos, 0);
  assert.equal(sacas.resumo(db).envios.length, 1);
  site.salvar(db, { deliveries: true });
  assert.equal(sacas.reservarProximo(db, { agora }), null); // o que chegou desligado não sai depois
  assert.equal(sacas.registrar(db, [envio('222')], { agora }).novosAvisos, 1);
  assert.ok(sacas.reservarProximo(db, { agora }));
});
