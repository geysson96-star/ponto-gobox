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
