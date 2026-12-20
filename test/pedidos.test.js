'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const pedidos = require('../src/pedidos');

test('pedidos para o Claude: cria, lista e marca como feito', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ped-'));
  assert.throws(() => pedidos.criar(d, ' '), /pedido/);
  const p = pedidos.criar(d, '  muda a cor   da tecla  ', 'voz');
  assert.equal(p.texto, 'muda a cor da tecla');
  assert.equal(p.status, 'pendente');
  assert.equal(pedidos.listar(d).length, 1);
  const f = pedidos.atualizar(d, p.id, { status: 'feito', resposta: 'Feito.' });
  assert.equal(f.status, 'feito');
  assert.equal(pedidos.listar(d)[0].resposta, 'Feito.');
  assert.throws(() => pedidos.atualizar(d, 'nada', {}), /não encontrado/);
});
