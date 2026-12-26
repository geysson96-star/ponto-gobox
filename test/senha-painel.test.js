'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const bcrypt = require('bcryptjs');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');

async function subir(dir, hash) {
  const db = openDb(':memory:');
  const config = { ROOT: path.resolve(__dirname, '..'), DATA_DIR: dir, ADMIN_USER: 'adm', ADMIN_PASSWORD_HASH: hash, SESSION_HOURS: 1, COOKIE_SECURE: false, TRUST_PROXY: false, PUBLIC_RATE_PER_MINUTE: 1000, MAX_UPLOAD_MB: 5 };
  const s = createApp({ config, db }).listen(0); await new Promise((r) => s.once('listening', r)); const base = `http://127.0.0.1:${s.address().port}`;
  const post = (p, body, cookie) => fetch(`${base}/admin/api${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
  const entrar = async (senha) => { const r = await post('/login', { usuario: 'adm', senha }); return { status: r.status, cookie: (r.headers.get('set-cookie') || '').split(';')[0] }; };
  const me = async (cookie) => (await (await fetch(`${base}/admin/api/me`, { headers: { Cookie: cookie } })).json()).autenticado;
  return { post, entrar, me, fim: () => { s.close(); db.close(); } };
}
test('senha do administrador: troca pelo painel, vale após reiniciar, e a do .env manda se for trocada à mão', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbx-')); const velho = bcrypt.hashSync('senha-velha-1', 4);
  let a = await subir(dir, velho);
  const c1 = (await a.entrar('senha-velha-1')).cookie; const c2 = (await a.entrar('senha-velha-1')).cookie;
  assert.equal((await a.post('/minha-senha', { atual: 'senha-velha-1', nova: 'senha-nova-22', repetida: 'senha-nova-22' })).status, 401);
  assert.equal((await a.post('/minha-senha', { atual: 'errada', nova: 'senha-nova-22', repetida: 'senha-nova-22' }, c1)).status, 403);
  assert.equal((await a.post('/minha-senha', { atual: 'senha-velha-1', nova: 'curta', repetida: 'curta' }, c1)).status, 400);
  assert.equal((await a.post('/minha-senha', { atual: 'senha-velha-1', nova: 'senha-nova-22', repetida: 'outra-coisa' }, c1)).status, 400);
  const ok = await a.post('/minha-senha', { atual: 'senha-velha-1', nova: 'senha-nova-22', repetida: 'senha-nova-22' }, c1);
  assert.equal(ok.status, 200);
  assert.equal(await a.me(ok.headers.get('set-cookie').split(';')[0]), true);
  assert.equal(await a.me(c2), false);
  assert.equal((await a.entrar('senha-velha-1')).status, 401); assert.equal((await a.entrar('senha-nova-22')).status, 200);
  a.fim();
  a = await subir(dir, velho); assert.equal((await a.entrar('senha-nova-22')).status, 200); assert.equal((await a.entrar('senha-velha-1')).status, 401); a.fim();
  a = await subir(dir, bcrypt.hashSync('senha-do-env-3', 4)); assert.equal((await a.entrar('senha-do-env-3')).status, 200); assert.equal((await a.entrar('senha-nova-22')).status, 401); a.fim();
});
