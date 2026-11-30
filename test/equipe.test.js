'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const imp = require('../src/importer');
const fin = require('../src/financeiro');
const sacas = require('../src/sacas');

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

let idBalcao;
test('equipe: dono cria acessos; recusa senha curta, usuário repetido e os dados do administrador', async () => {
  const criar = (b) => adm('/equipe-acesso', { method: 'POST', body: JSON.stringify(b) });
  assert.equal((await criar({ nome: 'Balcão', usuario: 'balcao', senha: '123' })).status, 400);
  assert.equal((await criar({ nome: 'X', usuario: 'adm', senha: 'outra-senha-1' })).status, 400);
  const mesmaSenha = await criar({ nome: 'X', usuario: 'xyz', senha: 'senha-teste-123' });
  assert.equal(mesmaSenha.status, 400);
  assert.match((await mesmaSenha.json()).erro, /administrador/);
  const r = await (await criar({ nome: 'Balcão', usuario: 'Balcao', senha: 'senha-da-equipe-1' })).json();
  assert.equal(r.total, 1);
  assert.equal(r.contas[0].usuario, 'balcao');
  assert.ok(!('hash' in r.contas[0]));
  idBalcao = r.contas[0].id;
  assert.equal((await criar({ nome: 'Outro', usuario: 'balcao', senha: 'qualquer-1' })).status, 400);
  const r2 = await (await criar({ nome: 'Agência', usuario: 'agencia', senha: 'senha-da-agencia' })).json();
  assert.equal(r2.total, 2);
  assert.equal((await fetch(`${base}/admin/api/equipe-acesso`, { headers: { Origin: base } })).status, 401);
});

test('equipe: login separado do dono, contagem de entradas, desligar e excluir', async () => {
  const entrar2 = (usuario, senha) => eq('/login', null, { method: 'POST', body: JSON.stringify({ usuario, senha }) });
  assert.equal((await entrar2('balcao', 'errada-123456')).status, 401);
  const ok = await entrar2(' BALCAO ', 'senha-da-equipe-1');
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).nome, 'Balcão');
  const c = ok.headers.get('set-cookie').split(';')[0];
  assert.match(c, /^gobox_equipe=/);
  const token = c.split('=')[1];
  assert.equal((await fetch(`${base}/admin/api/financeiro`, { headers: { Cookie: `gobox_admin=${token}` } })).status, 401);
  assert.equal((await fetch(`${base}/admin/api/financeiro`, { headers: { Cookie: c } })).status, 401);

  const busca = await (await eq('/buscar?codigo=BR261234567890A', c)).json();
  assert.equal(busca.itens.length, 1);
  assert.equal(busca.itens[0].naAgencia, true);
  const lista = await (await eq('/pacotes', c)).json();
  assert.equal(lista.total, 1);
  assert.equal((await eq('/sacas', c)).status, 200);

  const sit = await (await adm('/equipe-acesso')).json();
  const b = sit.contas.find((x) => x.id === idBalcao);
  assert.equal(b.entradas, 1);
  assert.equal(b.aparelhos, 1);
  assert.ok(b.ultimoAcesso);

  // Desligar tira da sessão; ligar de novo exige entrar outra vez.
  await adm(`/equipe-acesso/${idBalcao}`, { method: 'PUT', body: JSON.stringify({ ativo: false }) });
  assert.equal((await eq('/pacotes', c)).status, 401);
  assert.equal((await entrar2('balcao', 'senha-da-equipe-1')).status, 401);
  await adm(`/equipe-acesso/${idBalcao}`, { method: 'PUT', body: JSON.stringify({ ativo: true }) });
  const c2 = (await entrar2('balcao', 'senha-da-equipe-1')).headers.get('set-cookie').split(';')[0];
  assert.equal((await eq('/pacotes', c2)).status, 200);
  // Excluir: some da lista e a sessão cai na hora. O outro acesso continua.
  const depois = await (await adm(`/equipe-acesso/${idBalcao}`, { method: 'DELETE' })).json();
  assert.equal(depois.total, 1);
  assert.equal((await eq('/pacotes', c2)).status, 401);
  assert.equal((await entrar2('agencia', 'senha-da-agencia')).status, 200);
});

test('equipe: sacas de hoje com Delivery em destaque e botão de mensagem', async () => {
  const c = (await eq('/login', null, { method: 'POST', body: JSON.stringify({ usuario: 'agencia', senha: 'senha-da-agencia' }) })).headers.get('set-cookie').split(';')[0];
  const agora = new Date().toISOString();
  sacas.registrar(db, [{ numero: '078', status: 'recebido', entregar: 2, extra: 3, sacas: 5, recebidoEm: agora, caminhoEm: agora,
    pacotes: 69, paradas: 49, zonas: [{ nome: 'zona 01', paradas: 20, pacotes: 30 }, { nome: 'zona 02', paradas: 29, pacotes: 39 }] }]);
  const d = await (await eq('/sacas', c)).json();
  assert.equal(d.envios.length, 1);
  const e = d.envios[0];
  assert.equal(e.numero, '078');
  assert.equal(e.delivery.sacas, 2);
  assert.equal(e.delivery.zonas.length, 2);
  assert.equal(e.next.sacas, 3);
  assert.match(e.delivery.texto, /DELIVERY/);
  // Envio para o grupo desligado: o botão avisa.
  assert.equal((await eq('/sacas/enviar', c, { method: 'POST', body: JSON.stringify({ envio: e.chave, grupo: 'delivery' }) })).status, 409);
  sacas.salvarConfig(db, { ativo: true });
  const ok = await eq('/sacas/enviar', c, { method: 'POST', body: JSON.stringify({ envio: e.chave, grupo: 'delivery' }) });
  assert.equal(ok.status, 200);
  // Já está na fila: não duplica.
  assert.equal((await eq('/sacas/enviar', c, { method: 'POST', body: JSON.stringify({ envio: e.chave, grupo: 'delivery' }) })).status, 409);
  const d2 = await (await eq('/sacas', c)).json();
  assert.equal(d2.envios[0].delivery.mensagem.situacao, 'na_fila');
  assert.equal(d2.envioLigado, true);
  // Sem login: nada.
  assert.equal((await eq('/sacas/enviar', null, { method: 'POST', body: JSON.stringify({ envio: e.chave, grupo: 'nex' }) })).status, 401);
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
