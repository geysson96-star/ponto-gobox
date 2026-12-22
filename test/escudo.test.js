'use strict';
const test = require('node:test'); const assert = require('node:assert'); const bcrypt = require('bcryptjs'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { openDb } = require('../src/db'); const { createApp } = require('../src/app'); const { criar, ISCAS } = require('../src/escudo'); const copia = require('../src/backup-diario');
const ped = (url, ip = '9.9.9.9', cookie = '') => ({ originalUrl: url, ip, headers: { cookie, 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0) Safari/604' } });
const resp = () => { const r = { code: 200, h: [], status(c) { r.code = c; return r; }, end() { r.fim = true; }, set() { return r; }, append(k, v) { r.h.push(v); } }; return r; };
test('robô de ataque é barrado e o site normal passa', () => {
  for (const u of ['/.env', '/wp-login.php', '/phpmyadmin/', '/api/.git/config', '/x.php', '/admin/../../etc/passwd']) assert.ok(ISCAS.test(u), u);
  for (const u of ['/', '/admin/', '/admin/servidor.html', '/api/rota/abc', '/frete', '/equipe/devolucao.html', '/vendor/jsqr.js', '/admin/api/ponto/acesso', '/fonts/poppins-400.woff2']) assert.ok(!ISCAS.test(u), u);
  const e = criar({ db: openDb(':memory:'), config: {}, avisarFn() {} });
  let r = resp(); e.filtro(ped('/.env'), r, () => assert.fail()); assert.equal(r.code, 404);
  r = resp(); e.filtro(ped('/'), r, () => assert.fail('continua barrado')); assert.equal(r.code, 403);
  let passou = false; e.filtro(ped('/', '8.8.8.8'), resp(), () => { passou = true; }); assert.ok(passou, 'outro visitante não é afetado');
  passou = false; e.filtro(ped('/.env', '127.0.0.1'), resp(), () => {}); e.filtro(ped('/', '127.0.0.1'), resp(), () => { passou = true; }); assert.ok(passou, 'o próprio celular nunca é barrado');
});
test('senha: avisa a partir de 5 erros; em ataque, só aparelho conhecido entra', () => {
  const av = []; const e = criar({ db: openDb(':memory:'), config: {}, avisarFn: (d, t) => av.push(t) });
  const r = resp(); assert.equal(e.entrou(ped('/'), r), true); const ck = r.h[0].split(';')[0];
  assert.equal(e.entrou(ped('/', '1.1.1.1', ck), resp()), false, 'aparelho já conhecido não avisa'); assert.deepEqual(av, ['Entrada no painel por um aparelho novo']);
  for (let i = 0; i < 30; i++) e.errou(ped('/'));
  assert.equal(av.filter((t) => /Tentativas/.test(t)).length, 1, 'um aviso só por hora');
  assert.equal(e.podeTentar(ped('/')), false); assert.equal(e.podeTentar(ped('/', '1.1.1.1', ck)), true);
});
test('login pelo site grava os dois cookies, e sair de todos derruba a sessão', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-')); const db = openDb(path.join(dir, 'x.sqlite'));
  const config = { ROOT: path.join(__dirname, '..'), ADMIN_USER: 'adm', ADMIN_PASSWORD_HASH: bcrypt.hashSync('senha-teste-1', 4), SESSION_HOURS: 1, COOKIE_SECURE: false, TRUST_PROXY: false, INBOX_DIR: dir, INBOX_INTERVAL_MINUTES: 0, PUBLIC_RATE_PER_MINUTE: 1000, MAX_UPLOAD_MB: 5, DATA_DIR: dir };
  const s = createApp({ config, db }).listen(0); await new Promise((r) => s.once('listening', r)); const base = `http://127.0.0.1:${s.address().port}`;
  const l = await fetch(`${base}/admin/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ usuario: 'adm', senha: 'senha-teste-1' }) });
  const cks = l.headers.getSetCookie().map((c) => c.split(';')[0]); assert.equal(cks.length, 2);
  const h = { Cookie: cks.join('; '), Origin: base };
  const c = await (await fetch(`${base}/admin/api/seguranca/copiar`, { method: 'POST', headers: h })).json(); assert.ok(c.copia.nome);
  assert.equal((await fetch(`${base}/admin/api/seguranca/copia/${c.copia.nome}`, { headers: h })).status, 403, 'baixar pede a senha de novo');
  await fetch(`${base}/admin/api/navegador/liberar`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ senha: 'senha-teste-1' }) });
  const b = await fetch(`${base}/admin/api/seguranca/copia/${c.copia.nome}`, { headers: h }); assert.equal(b.status, 200); assert.equal(Buffer.from(await b.arrayBuffer()).subarray(0, 15).toString(), 'SQLite format 3');
  assert.equal((await fetch(`${base}/admin/api/seguranca/copia/..%2Fx.sqlite`, { headers: h })).status, 404);
  await fetch(`${base}/admin/api/seguranca/sair-de-todos`, { method: 'POST', headers: h });
  assert.equal((await fetch(`${base}/admin/api/seguranca`, { headers: h })).status, 401); s.close(); db.close();
});
test('cópias: guarda só as 14 últimas', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-')); const db = openDb(path.join(dir, 'x.sqlite')); const t = Date.parse('2026-12-01T12:00:00Z');
  for (let i = 0; i < 17; i++) copia.copiar(db, dir, t + i * 864e5);
  const l = copia.lista(dir); assert.equal(l.length, 14); assert.equal(l[0].dia, '2026-12-17'); db.close();
});
