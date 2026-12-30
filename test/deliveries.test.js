'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const site = require('../src/site');
const sacas = require('../src/sacas');

test('Deliveries desligados: para o grupo Delivery e o cadastro, a Next continua; religar volta ao que era', () => {
  const db = openDb(':memory:');
  sacas.salvarConfig(db, { ativo: true });
  assert.equal(site.publico(db).abas.entregador, true);
  site.salvar(db, { deliveries: false });
  assert.equal(site.publico(db).abas.entregador, false);
  assert.equal(site.ajustes(db).abas.entregador, true); // a escolha do dono continua guardada
  const agora = Date.now(); const envio = (numero, extra) => ({ numero, status: 'recebido', sacas: 2 + extra, entregar: 2, extra, pacotes: 30, recebidoEm: new Date(agora).toISOString() });
  assert.equal(sacas.registrar(db, [envio('111', 0)], { agora }).novosAvisos, 0);
  // A Next continua: a mensagem dela sai, a do grupo Delivery não.
  assert.equal(sacas.registrar(db, [envio('222', 3)], { agora }).novosAvisos, 1);
  const a = sacas.reservarProximo(db, { agora });
  assert.equal(a.grupo, 'nex');
  sacas.confirmar(db, a.id, { ok: true });
  assert.equal(sacas.reservarProximo(db, { agora }), null);
  const chave = sacas.resumo(db).envios.find((e) => e.numero === '222').chave;
  assert.throws(() => sacas.enviarAgora(db, chave, 'delivery'), /desligados/);
  assert.equal(sacas.enviarAgora(db, chave, 'nex').grupo, 'nex');
  sacas.confirmar(db, sacas.reservarProximo(db, { agora }).id, { ok: true });
  site.salvar(db, { deliveries: true });
  assert.equal(sacas.reservarProximo(db, { agora }), null); // o que chegou desligado não sai depois
  assert.equal(sacas.registrar(db, [envio('333', 1)], { agora }).novosAvisos, 2);
  // Desligou com mensagem na fila: a do Delivery é descartada, a da Next sai.
  site.salvar(db, { deliveries: false });
  assert.equal(sacas.reservarProximo(db, { agora }).grupo, 'nex');
  assert.equal(sacas.reservarProximo(db, { agora }), null);
  site.salvar(db, { deliveries: true });
  assert.equal(sacas.reservarProximo(db, { agora }), null);
});
