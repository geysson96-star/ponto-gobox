'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { criar, destino } = require('../src/site-antigo');

test('site antigo: leva para a mesma página no endereço novo e não aceita mais nada', async () => {
  assert.equal(destino('/entregador?x=1'), 'https://goboxtobias.com.br/entregador?x=1');
  for (const fora of ['//mal.com/a', 'https://mal.com/', '/\\\\mal.com', 'http://[']) assert.match(destino(fora), /^https:\/\/goboxtobias\.com\.br\//);
  const s = criar().listen(0); await new Promise((ok) => s.once('listening', ok)); const base = `http://127.0.0.1:${s.address().port}`;
  const g = await fetch(`${base}/admin/`, { redirect: 'manual' });
  assert.equal(g.status, 302); assert.equal(g.headers.get('location'), 'https://goboxtobias.com.br/admin/');
  assert.equal((await fetch(`${base}/api/entregadores`, { method: 'POST', body: '{}' })).status, 410);
  assert.equal((await fetch(`${base}/saude`)).status, 200);
  s.close();
});
