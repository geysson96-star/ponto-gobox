'use strict';
const { test } = require('node:test'); const assert = require('node:assert/strict'); const { openDb } = require('../src/db'); const e = require('../src/equipe');
test('celular da agência abre o GoBox Equipe já conectado, e perde o acesso quando sai do painel', async () => {
  const db = openDb(':memory:'); e.preparar(db); const cfg = {}; assert.throws(() => e.sessaoDoCelular(db, cfg, 'c1'), /Nenhum acesso/);
  const s = await e.criarConta(db, cfg, { nome: 'Agência', usuario: 'agencia', senha: 'teste123' }); const r = e.sessaoDoCelular(db, cfg, 'c1'); const v = r.cookie.split(';')[0].split('=')[1]; const req = { headers: { cookie: `gobox_equipe=${v}` } };
  assert.ok(e.logado(db, req)); assert.deepEqual(e.sessaoDoCelular(db, cfg, 'c1', v), { ok: true }); assert.ok(e.sessaoDoCelular(db, cfg, 'c2', 'velho').cookie); assert.ok(e.logado(db, req));
  await e.editarConta(db, cfg, s.contas[0].id, { senha: 'outra123' }); assert.ok(!e.logado(db, req)); const n = e.sessaoDoCelular(db, cfg, 'c1', v).cookie.split(';')[0]; assert.ok(e.logado(db, { headers: { cookie: n } }));
  e.sairCelular(db, 'c1'); assert.ok(!e.logado(db, { headers: { cookie: n } })); await e.editarConta(db, cfg, s.contas[0].id, { ativo: false }); assert.throws(() => e.sessaoDoCelular(db, cfg, 'c1')); db.close();
});
