'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const imp = require('../src/importer');
const fin = require('../src/financeiro');

let server; let base; let db; let cookie = '';
before(async () => {
  db = openDb(':memory:');
  const config = {
    ROOT: path.resolve(__dirname, '..'), ADMIN_USER: 'adm', ADMIN_PASSWORD_HASH: bcrypt.hashSync('senha-teste-123', 4),
    SESSION_HOURS: 1, COOKIE_SECURE: false, TRUST_PROXY: false, INBOX_DIR: '/tmp/nada', INBOX_INTERVAL_MINUTES: 0,
    PUBLIC_RATE_PER_MINUTE: 1000, MAX_UPLOAD_MB: 5
  };
  await new Promise((r) => { server = createApp({ config, db }).listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${base}/admin/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ usuario: 'adm', senha: 'senha-teste-123' })
  });
  cookie = login.headers.get('set-cookie').split(';')[0];
  const r = imp.prepareFromCodes(db, { sourceId: 'shopee', origin: 't', label: 't', modo: 'eventos', codes: new Map([
    ['BR261234567890A', { situacao: 'na_agencia', tipo: 'drop_off', recebidoEm: new Date().toISOString() }],
    ['BR261234567890B', { situacao: 'enviado', tipo: 'drop_off', recebidoEm: new Date().toISOString(), saidaEm: new Date().toISOString() }]
  ]) });
  imp.applyImport(db, r.importId);
});
after(() => { server.close(); db.close(); });

const H = { 'Content-Type': 'application/json' };
const adm = (p, o = {}) => fetch(`${base}/admin/api${p}`, { ...o, headers: { Cookie: cookie, Origin: base, ...H, ...(o.headers || {}) } });
const eq = (p, c, o = {}) => fetch(`${base}/equipe/api${p}`, { ...o, headers: { ...(c ? { Cookie: c } : {}), Origin: base, ...H, ...(o.headers || {}) } });
const entrar = (senha) => eq('/login', null, { method: 'POST', body: JSON.stringify({ usuario: 'agencia', senha }) });

test('equipe: sem acesso criado, ninguém entra', async () => {
  assert.equal((await entrar('qualquer-coisa')).status, 503);
  assert.equal((await eq('/pacotes', null)).status, 401);
});

test('equipe: dono cria o login; senha curta é recusada; hash não volta', async () => {
  assert.equal((await adm('/equipe-acesso', { method: 'PUT', body: JSON.stringify({ usuario: 'agencia', senha: 'curta' }) })).status, 400);
  const r = await (await adm('/equipe-acesso', { method: 'PUT', body: JSON.stringify({ usuario: 'Agencia', senha: 'senha-da-equipe-1' }) })).json();
  assert.equal(r.usuario, 'agencia');
  assert.equal(r.ativo, true);
  assert.ok(!('hash' in r));
  assert.equal((await fetch(`${base}/admin/api/equipe-acesso`, { headers: { Origin: base } })).status, 401);
});

test('equipe: login separado do dono — cookie da equipe não abre o painel administrativo', async () => {
  assert.equal((await entrar('errada-123456')).status, 401);
  const ok = await entrar('senha-da-equipe-1');
  assert.equal(ok.status, 200);
  const c = ok.headers.get('set-cookie').split(';')[0];
  assert.match(c, /^gobox_equipe=/);
  const token = c.split('=')[1];
  assert.equal((await fetch(`${base}/admin/api/financeiro`, { headers: { Cookie: `gobox_admin=${token}` } })).status, 401);
  assert.equal((await fetch(`${base}/admin/api/financeiro`, { headers: { Cookie: c } })).status, 401);

  const busca = await (await eq('/buscar?codigo=BR261234567890A', c)).json();
  assert.equal(busca.itens.length, 1);
  assert.equal(busca.itens[0].naAgencia, true);
  assert.ok(!('valor' in busca.itens[0]));
  const lista = await (await eq('/pacotes', c)).json();
  assert.equal(lista.total, 1);
  assert.equal(lista.porFonte.shopee, 1);
  assert.equal((await eq('/sacas', c)).status, 200);

  // Trocar a senha tira a equipe de todos os aparelhos.
  await adm('/equipe-acesso', { method: 'PUT', body: JSON.stringify({ senha: 'outra-senha-equipe' }) });
  assert.equal((await eq('/pacotes', c)).status, 401);
  // Desligado: ninguém entra.
  await adm('/equipe-acesso', { method: 'PUT', body: JSON.stringify({ ativo: false }) });
  assert.equal((await entrar('outra-senha-equipe')).status, 503);
});

test('faturamento dia a dia: soma dos dias bate com o total do mês', async () => {
  const d = fin.diaADia(db, fin.mesAtual());
  const soma = Math.round(d.dias.reduce((s, l) => s + l.total, 0) * 100) / 100;
  assert.equal(soma, d.resumo.totalMes);
  assert.ok(d.resumo.entraram >= 2);
  const r = await adm(`/financeiro/dias?mes=${fin.mesAtual()}`);
  assert.equal(r.status, 200);
  assert.equal((await adm('/financeiro/dias?mes=2026-13')).status, 400);
});
