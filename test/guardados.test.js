'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const clientes = require('../src/clientes');
const g = require('../src/guardados');
const T = '2026-12-20T12:00:00.000Z';
function base() {
  const db = openDb(':memory:');
  const p = db.prepare('INSERT INTO packages (source, code, external_id, active, first_seen_at, last_updated_at, tipo, situacao, recebido_em, saida_em) VALUES (?,?,?,1,?,?,?,?,?,?)');
  p.run('shopee', 'BR260000000001A', null, T, T, 'drop_off', 'na_agencia', T, null);
  p.run('shopee', 'BR260000000002B', null, T, T, 'drop_off', 'enviado', T, T);
  p.run('ml', '48800000001', null, T, T, 'delivery', 'saiu', T, T);
  p.run('ml', '48800000002', null, T, T, 'retirada', 'na_agencia', T, null);
  clientes.registrar(db, { fonte: 'shopee', itens: [{ c: 'BR260000000002B', n: 'Lar & Cia', r: T, s: T, t: 'enviado' }, { c: 'BR250000000009Z', n: 'LAR & CIA', r: T, t: 'na_agencia' }] });
  return db;
}

test('Para devolver: no sistema diz o que fazer; fora dele entra na lista, sem repetir', () => {
  const db = base();
  const a = g.ler(db, { texto: 'br260000000001a' });
  assert.equal(a.resultado, 'agencia'); assert.match(a.fazer, /coleta da Shopee/);
  assert.match(g.ler(db, { texto: '{"id":"48800000002"}' }).fazer, /retiradas/);
  assert.equal(g.ler(db, { texto: '48800000001' }).resultado, 'saiu');
  assert.equal(g.listar(db).total, 0);

  const dup = g.ler(db, { texto: 'BR260000000002B', por: 'Dani' });
  assert.equal(dup.resultado, 'lista'); assert.equal(dup.item.motivo, 'duplicado'); assert.equal(dup.item.cliente, 'Lar & Cia');
  assert.equal(g.ler(db, { texto: 'BR250000000009Z' }).item.motivo, 'insucesso');
  assert.equal(g.ler(db, { texto: 'BR260000000002B' }).resultado, 'ja');
  const novo = g.ler(db, { texto: 'BR269999999999X' }).item;
  assert.equal(novo.motivo, 'sem_cadastro'); assert.equal(novo.cliente, null);
  g.editar(db, novo.id, { cliente: 'lar e  cia', telefone: '(79) 9****-1234' });

  let l = g.listar(db);
  assert.equal(l.total, 3); assert.deepEqual(l.grupos.map((x) => x.itens.length), [2, 1]);
  // Mudar o nome junta os pacotes e mantém o telefone que já havia.
  g.salvarCliente(db, 'lar e cia', { nome: 'Lar & Cia' });
  l = g.listar(db);
  assert.equal(l.grupos.length, 1); assert.equal(l.grupos[0].telefone, '(79) 9****-1234');
  g.salvarCliente(db, 'lar cia', { telefone: '79999991234', documento: '00.000.000/0001-00' });
  assert.equal(g.listar(db).grupos[0].telefone, '(79) 99999-1234');

  g.devolver(db, { ids: l.grupos[0].itens.map((i) => i.id), por: 'Dani' });
  l = g.listar(db); assert.equal(l.total, 0); assert.equal(l.devolvidos[0].itens.length, 3);
  g.devolver(db, { ids: [l.devolvidos[0].itens[0].id], desfazer: true });
  assert.equal(g.listar(db).total, 1);
  assert.equal(g.ler(db, { texto: 'BR260000000001A', forcar: true, motivo: 'erro' }).item.motivo, 'erro');
  assert.throws(() => g.ler(db, { texto: 'abc' }), /código/);
});

test('Para devolver: tira da etiqueta o nome e o telefone da loja, nunca os do comprador', () => {
  const db = base();
  const e = g.nomeNoTexto(db, 'DESTINATÁRIO\nMaria de Souza\nRua A, 10\n(11) 98888-7777\nREMETENTE\n| LAR & CIA -\nRua B, 20\nTel: (79) 9****-4321');
  assert.equal(e.nome.toLowerCase(), 'lar & cia'); assert.equal(e.conhecida, true); assert.equal(e.telefone, '(79) 9****-4321');
  assert.equal(g.nomeNoTexto(db, 'Remetente: Bordados da Ana\nRua C').nome, 'Bordados da Ana');
  assert.deepEqual(g.nomeNoTexto(db, 'REMETENTE\nLoja Nova\nDESTINATÁRIO\nJosé\n(11) 98888-7777'), { nome: 'Loja Nova', conhecida: false, telefone: null });
  assert.equal(g.nomeNoTexto(db, 'Maria de Souza\n(11) 98888-7777').nome, null);
});
