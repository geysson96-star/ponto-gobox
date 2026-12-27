'use strict';
const { test } = require('node:test'); const assert = require('node:assert/strict'); const path = require('node:path'); const crypto = require('node:crypto'); const bcrypt = require('bcryptjs');
const { openDb } = require('../src/db'); const { createApp } = require('../src/app');
test('pedido por mensagem: instala só no celular certo, uma vez só, e tirar vira apagar', () => {
  const db = openDb(':memory:'); const c = require('../src/celulares').criar({ db, publicDir: path.resolve(__dirname, '../public') }); c.adicionar({ nome: 'Azul' }); c.adicionar({ nome: 'Verde' }); const de = (n) => c.listar().celulares.find((x) => x.nome === n).regras;
  const p = [{ id: '1', celular: 'azul', instalar: [{ pacote: 'com.whatsapp', nome: 'WhatsApp' }], tirar: ['com.android.camera'] }]; c.atender(p);
  assert.ok(de('Azul').apps.includes('com.whatsapp') && !de('Azul').desligar.includes('com.whatsapp') && de('Azul').apagar.includes('com.android.camera')); assert.ok(!de('Verde').apps.includes('com.whatsapp'));
  const id = c.listar().celulares.find((x) => x.nome === 'Azul').id; c.salvar(id, { regras: { apps: ['com.android.camera'], apagar: [] } }); c.atender(p); assert.deepEqual(de('Azul').apps, ['com.android.camera']);
  const w = (id) => [{ id, celular: ['azul claro', 'azul'], instalar: [{ pacote: 'com.whatsapp' }] }]; c.atender(w('2')); assert.ok(de('Azul').apps.includes('com.whatsapp') && !de('Verde').apps.includes('com.whatsapp'));
  c.adicionar({ nome: 'Azul Claro' }); c.salvar(id, { regras: { apps: [] } }); c.atender(w('3')); assert.ok(de('Azul Claro').apps.includes('com.whatsapp') && !de('Azul').apps.includes('com.whatsapp'));
  const l = [{ id: 'e', celular: ['azul claro', 'azul'], mostrar: 'envo[yi]' }]; const linha = (n) => db.prepare('SELECT * FROM celulares WHERE nome = ?').get(n); const tem = [{ pacote: 'com.x.driver', nome: 'Envoy Entregas' }, { pacote: 'com.mercadoenvios.logistics', nome: 'Envios Logistics' }];
  c.mostrarPeloNome(linha('Verde'), tem, l); c.mostrarPeloNome(linha('Azul Claro'), [], l); assert.ok(!de('Verde').apps.includes('com.x.driver')); c.mostrarPeloNome(linha('Azul Claro'), tem, l); assert.ok(de('Azul Claro').apps.includes('com.x.driver')); db.close();
});
test('celulares: parear, regras, trava só com senha, ordem uma vez só, e nada sem login', async () => {
  const db = openDb(':memory:'); const config = { ROOT: path.resolve(__dirname, '..'), ADMIN_USER: 'adm', ADMIN_PASSWORD_HASH: bcrypt.hashSync('senha-teste-123', 4), SESSION_HOURS: 1, COOKIE_SECURE: false, TRUST_PROXY: false, PUBLIC_RATE_PER_MINUTE: 1000, MAX_UPLOAD_MB: 5 };
  const s = createApp({ config, db }).listen(0); await new Promise((r) => s.once('listening', r)); const base = `http://127.0.0.1:${s.address().port}`; let ck = '';
  const ir = async (m, p, b) => { const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', Origin: base, Cookie: ck }, body: b ? JSON.stringify(b) : undefined }); return { st: r.status, d: await r.json().catch(() => ({})), h: r.headers }; };
  assert.equal((await ir('GET', '/admin/api/celulares')).st, 401); assert.equal((await ir('POST', '/admin/api/celulares', { nome: 'x' })).st, 401);
  ck = (await ir('POST', '/admin/api/login', { usuario: 'adm', senha: 'senha-teste-123' })).h.get('set-cookie').split(';')[0];
  const n = (await ir('POST', '/admin/api/celulares', { nome: 'Balcão 1' })).d; assert.match(n.codigo, /^\d{6}$/);
  assert.equal((await ir('POST', '/celular/api/parear', { codigo: n.codigo === '111111' ? '222222' : '111111' })).st, 403);
  const { token } = (await ir('POST', '/celular/api/parear', { codigo: n.codigo, modelo: 'Redmi Note 8' })).d; assert.ok(token);
  assert.equal((await ir('POST', '/celular/api/parear', { codigo: n.codigo })).st, 403); // código vale uma vez
  const inst = Array.from({ length: 120 }, (_, i) => ({ pacote: `com.exemplo.app${i}`, nome: `App ${i}`, versao: '1' })); // passa do limite comum de 4 kB
  let r = await ir('POST', '/celular/api/sinal', { token, bateria: 80, dono: true, app: '1.6', instalados: inst }); assert.equal(r.st, 200); assert.equal(r.d.regras.travado, false); assert.equal(r.d.regras.enxuto, true); assert.ok(r.d.regras.apps.some((a) => a.pacote === 'com.shopee.servicepoint') && r.d.regras.apps.some((a) => a.hosts));
  assert.match(r.d.regras.instalar[0].sha256, /^[0-9a-f]{64}$/); const ent = r.d.regras.instalar.find((x) => x.pacote === 'com.gobox.entregador'); assert.ok(ent.codigo > 0 && /^https:/.test(ent.url)); assert.ok(r.d.regras.instalar.some((x) => x.pacote === 'com.rotainteligente.app' && x.codigo > 0)); assert.ok(!r.d.regras.apps.find((a) => a.pacote === 'com.gobox.entregador').loja);
  const velho = (await ir('POST', '/celular/api/sinal', { token, dono: true, app: '1.4' })).d.regras.instalar; assert.match(velho[0].versao, /^\d+\.\d+\+\d+$/); assert.ok(!velho.some((x) => x.pacote === 'com.rotainteligente.app')); // atrasado: tenta de novo, sem baixar os grandes
  assert.equal((await ir('PUT', `/admin/api/celulares/${n.id}`, { regras: { travado: true } })).st, 400); // sem senha criada
  assert.equal((await ir('POST', '/admin/api/celulares/senha', { pin: '123456' })).st, 400); assert.equal((await ir('POST', '/admin/api/celulares/senha', { pin: '730418' })).st, 200);
  assert.equal((await ir('PUT', `/admin/api/celulares/${n.id}`, { regras: { travado: true, desligar: ['com.netflix.mediaclient', 'com.android.camera', 'x; rm'] } })).st, 200);
  await ir('POST', `/admin/api/celulares/${n.id}/ordem`, { tipo: 'tocar' }); assert.equal((await ir('POST', `/admin/api/celulares/${n.id}/ordem`, { tipo: 'apagar' })).st, 400);
  r = await ir('POST', '/celular/api/sinal', { token }); const g = r.d.regras; assert.equal(g.travado, true); assert.ok(g.desligar.includes('com.netflix.mediaclient') && !g.desligar.includes('com.android.camera'));
  for (const p of ['com.google.android.gm', 'com.google.android.apps.photos', 'com.google.android.apps.docs', 'com.google.android.contacts', 'com.google.android.calendar']) assert.ok(g.desligar.includes(p), p); // Google do dono: sempre desligado
  assert.equal(g.pin, crypto.createHash('sha256').update(`${g.sal}730418`).digest('hex')); assert.equal(r.d.ordem.tipo, 'tocar');
  r = await ir('POST', '/celular/api/sinal', { token, feito: r.d.ordem.id }); assert.equal(r.d.ordem, null);
  // QR de ativação, código dos Correios aprendido e limpeza em todos
  assert.equal((await ir('POST', `/admin/api/celulares/${n.id}/qr`)).st, 404); // ativação por QR foi retirada
  assert.equal((await ir('POST', '/celular/api/sinal', { token, mcu: '00012345' })).d.regras.mcu, '00012345'); assert.equal((await ir('POST', '/celular/api/sinal', { token, mcu: 'x' })).d.regras.mcu, '00012345');
  assert.equal((await ir('POST', '/admin/api/celulares/apagar-sobras')).st, 200); r = await ir('POST', '/celular/api/sinal', { token }); assert.deepEqual(r.d.regras.apagar, ['com.netflix.mediaclient']); assert.ok(r.d.regras.desligar.includes('com.google.android.gm'));
  const esc = { id: 'abc123', apps: ['com.instagram.android', 'com.google.android.gm'], sites: ['equipe', 'inventado'] }; r = await ir('POST', '/celular/api/sinal', { token, guarda: true, escolha: esc }); assert.equal(r.d.escolhida, 'abc123');
  assert.deepEqual(r.d.regras.apps.map((a) => a.pacote || a.id), ['equipe', 'com.instagram.android']); assert.ok(r.d.regras.sites.length === 3 && r.d.regras.pessoais.includes('com.google.android.gm')); // escolhido no celular; o Google do dono não entra
  assert.ok(!JSON.stringify((await ir('GET', '/admin/api/celulares')).d).includes(token)); assert.equal((await ir('POST', '/celular/api/sinal', { token: 'x' })).st, 410); s.close(); db.close();
});
