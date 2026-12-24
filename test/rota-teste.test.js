'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const ml = require('../src/rotas-ml');
const entregas = require('../src/entregas');

// OpenStreetMap falso: acha a Rua Arlindo Costa só sem o número; não acha a "Rua Inexistente".
const fakeFetch = async (u) => {
  const rua = u.searchParams.get('street') || u.searchParams.get('q') || '';
  const lista = /Arlindo Costa$/i.test(rua) ? [{ lat: '-11.1850', lon: '-37.9990' }]
    : /Basilisco Raposo, 410/i.test(rua) ? [{ lat: '-11.1830', lon: '-37.9980' }] : [];
  return { ok: true, json: async () => lista };
};

test('rota de teste: endereços viram rota do ML com paradas; apagar limpa tudo', async () => {
  const db = new DatabaseSync(':memory:');
  const agora = Date.parse('2026-12-24T08:00:00-03:00');
  const r = await ml.criarRotaTeste(db, { texto: 'Rua Mons Basilisco Raposo, 410 - Centro\nRua Arlindo Costa, 138 - Centro\nRua Inexistente, 1 - Centro\n-11.19, -37.995 Centenário' },
    { fetchFn: fakeFetch, agora, pausaMs: 0 });
  assert.equal(r.paradas, 3); assert.deepEqual(r.naoAchados, ['Rua Inexistente, 1 - Centro']);
  assert.ok(ml.motoristas(db).includes(ml.MOTORISTA_TESTE));
  const p = ml.paradas(db, '2026-12-24', ml.MOTORISTA_TESTE);
  assert.equal(p.paradas.length, 3); assert.equal(p.pendentes, 3);
  assert.deepEqual(p.paradas.map((x) => x.bairro), ['Centro', 'Centro', 'Centenário']);
  assert.ok(entregas.pessoas(db).some((x) => x.ml === ml.MOTORISTA_TESTE), 'cria o entregador TESTE AZUL para escolher no app');
  const a = ml.apagarRotaTeste(db);
  assert.equal(a.rotas, 1); assert.equal(a.entregadores, 1);
  assert.equal(ml.motoristas(db).includes(ml.MOTORISTA_TESTE), false);
  assert.equal(ml.paradas(db, '2026-12-24', ml.MOTORISTA_TESTE).paradas.length, 0);
  assert.equal(entregas.pessoas(db).some((x) => x.ml === ml.MOTORISTA_TESTE), false);
});

test('rota de teste: sem nenhum endereço achado dá erro claro', async () => {
  const db = new DatabaseSync(':memory:');
  await assert.rejects(ml.criarRotaTeste(db, { texto: 'Rua Inexistente, 1' }, { fetchFn: fakeFetch, pausaMs: 0 }), /Nenhum endereço/);
  await assert.rejects(ml.criarRotaTeste(db, { texto: '  ' }, { fetchFn: fakeFetch, pausaMs: 0 }), /Cole pelo menos/);
});

test('rota de teste: nome de quem recebe em vários formatos, sem confundir com o endereço', () => {
  for (const [l, nome, rua, bairro] of [
    ['Maria da Silva; Rua X, 12 - Centro', 'Maria da Silva', 'Rua X, 12', 'Centro'], ['Rua X, 12 - Centro | João Souza', 'João Souza', 'Rua X, 12', 'Centro'], ['Ana Lima\tAv. Sete, 5\tCentro', 'Ana Lima', 'Avenida Sete, 5', 'Centro'],
    ['José Dias - R. X, 12 - Centro', 'José Dias', 'Rua X, 12', 'Centro'], ['Rita: Travessa B, 3 - Centro', 'Rita', 'Travessa B, 3', 'Centro'], ['Rua X, 12 - Centro', '', 'Rua X, 12', 'Centro'], ['Rua Pedro - Centro', '', 'Rua Pedro', 'Centro'],
    ['Rafael Reis; Vila Nova, 8 - Centro', 'Rafael Reis', 'Vila Nova, 8', 'Centro']]) {
    const e = ml.linhaTeste(l); assert.deepEqual([e.nome, e.rua, e.bairro], [nome, rua, bairro], l); assert.equal(e.linha.includes('undefined'), false);
  }
  const c = ml.linhaTeste('Bia; -11.19, -37.995 Centro'); assert.deepEqual([c.nome, c.lat, c.lng], ['Bia', -11.19, -37.995]); assert.equal(ml.linhaTeste('-11.19; -37.995').nome, '');
});

test('nome de quem recebe: chega na parada e some no dia seguinte', () => {
  const db = new DatabaseSync(':memory:');
  // Banco que já existia, sem a coluna do nome.
  db.exec('CREATE TABLE ml_paradas (route_id TEXT NOT NULL, parada TEXT NOT NULL, dia TEXT NOT NULL, seq INTEGER, lat REAL NOT NULL, lng REAL NOT NULL, bairro TEXT, unidades TEXT NOT NULL, PRIMARY KEY (route_id, parada))');
  ml.registrar(db, { dia: '2026-12-24', rotas: [{ routeId: '5', driverId: '1', driverName: 'Ana', status: 'active', unidades: [{ id: '1', status: 'pending' }], paradas: [{ id: 'a', seq: 1, lat: -11.1, lng: -38, bairro: 'Centro', nome: 'Maria da Silva', unidades: ['1'] }] }] }, Date.parse('2026-12-24T10:00:00-03:00'));
  const n = () => ml.paradas(db, '2026-12-24', 'Ana').paradas[0].nome;
  assert.equal(n(), 'Maria da Silva'); ml.limparNomes(db, '2026-12-24'); assert.equal(n(), 'Maria da Silva'); ml.limparNomes(db, '2026-12-25'); assert.equal(n(), '');
});
