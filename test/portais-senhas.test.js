'use strict';
const { test } = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const crypto = require('node:crypto');
const { criar } = require('../src/portais-senhas'); const pasta = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ps-'));
const novo = () => { const dir = pasta(); const config = { DATA_DIR: dir, CHAVE_PORTAIS: path.join(dir, 'fora', 'chave') }; return { dir, config, p: criar({ config }) }; };
test('senhas dos portais: cifradas no disco, nunca voltam para o painel, e apagar esquece', () => {
  const { dir, config, p } = novo(); assert.throws(() => p.guardar('banco', { usuario: 'a', senha: 'b' }), /desconhecido/); assert.throws(() => p.guardar('__proto__', { usuario: 'a', senha: 'b' }), /desconhecido/); assert.throws(() => p.guardar('correios', { usuario: 'a' }), /usuário e a senha/);
  assert.deepEqual(p.entregar('correios', 'Azul'), { nada: true }); p.guardar('correios', { usuario: 'agencia.teste', senha: 'Segredo#1 "é"' });
  const f = path.join(dir, 'portais-senhas.json'); const cru = fs.readFileSync(f, 'utf8'); assert.ok(!/Segredo|agencia\.teste/.test(cru)); assert.equal(fs.statSync(f).mode & 0o777, 0o600); assert.equal(fs.statSync(config.CHAVE_PORTAIS).mode & 0o777, 0o600);
  assert.ok(!/Segredo|agencia\.teste/.test(JSON.stringify(p.listar()))); const x = criar({ config }).entregar('correios', 'Azul').logins[0]; assert.equal(x.u, 'agencia.teste'); assert.equal(x.s, 'Segredo#1 "é"');
  // a caixa de um portal não abre no lugar de outra; sem a chave, pede para digitar de novo
  const d = JSON.parse(fs.readFileSync(f, 'utf8')); d.ml = d.correios; fs.writeFileSync(f, JSON.stringify(d)); assert.deepEqual(p.entregar('ml', 'x'), { nada: true });
  p.apagar('correios'); assert.deepEqual(p.entregar('correios', 'Azul'), { nada: true }); p.guardar('shopee', { usuario: 'u', senha: 's' }); fs.rmSync(config.CHAVE_PORTAIS); assert.equal(p.listar().find((l) => l.id === 'shopee').estado[1], 'Digite de novo');
});
test('senhas dos portais: o aparelho conta se entrou, e recado de senha antiga não vale', () => {
  const { p } = novo(); p.guardar('correios', { usuario: 'u', senha: 'errada' }); const a = p.entregar('correios', 'Azul').logins[0]; const est = () => p.listar()[0].estado[1]; p.contar('correios', 'Azul', { falhou: a.em }); assert.equal(est(), 'Confira a senha');
  p.guardar('correios', { usuario: 'u', senha: 'certa' }); assert.equal(est(), 'Guardada'); p.contar('correios', 'Azul', { falhou: a.em }); assert.equal(est(), 'Guardada'); const b = p.entregar('correios', 'Azul').logins[0]; assert.ok(b.em > a.em); p.contar('correios', 'Azul', { entrou: b.em }); assert.match(p.listar()[0].conta, /entrou em Azul/);
});
test('senhas dos portais: só celular cadastrado com o site liberado; notebook só com passe válido', () => {
  const db = require('../src/db').openDb(':memory:'); require('../src/equipe').preparar(db); const c = require('../src/celulares').criar({ db, publicDir: pasta() }); const { id, codigo } = c.adicionar({ nome: 'Azul' }); const { token } = c.parear({ codigo });
  assert.equal(c.doPortal(token, 'correios'), 'Azul'); assert.throws(() => c.doPortal('falso', 'correios'), /não reconhecido/); assert.throws(() => c.doPortal('', 'correios')); assert.throws(() => c.doPortal(token, 'shopee'), /não usa/); c.salvar(id, { regras: { sites: ['equipe'] } }); assert.throws(() => c.doPortal(token, 'correios'), /não usa/); c.excluir(id); assert.throws(() => c.doPortal(token, 'correios'), /não reconhecido/);
  const n = require('../src/notebook'); const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }); const pub = publicKey.export({ type: 'spki', format: 'pem' });
  const fala = (x = {}) => { const dados = JSON.stringify({ nome: 'positivo', papel: 'equipe', t: Date.now() / 1000, ...x }); return n.sinalAssinado(db, {}, { pub, dados, ass: crypto.sign('sha256', Buffer.from(dados), privateKey).toString('base64') }); };
  assert.ok(!fala().passe); const nb = n.listar(db).notebooks[0].id; n.autorizar(db, nb); const p = fala().passe; assert.ok(p); assert.equal(n.doPasse(db, p), 'positivo'); assert.ok(!fala({ passe: p }).passe); assert.equal(n.doPasse(db, p), 'positivo'); assert.ok(!db.prepare('SELECT json FROM financeiro WHERE chave = ?').get('notebooks').json.includes(p));
  for (const ruim of [undefined, '', 'x', null]) assert.throws(() => n.doPasse(db, ruim), /não foi reconhecido/); const p2 = fala().passe; assert.ok(p2 && p2 !== p); assert.throws(() => n.doPasse(db, p)); n.excluir(db, nb); assert.throws(() => n.doPasse(db, p2)); db.close();
});
test('senhas dos portais: os Correios têm dois logins, e cada um conta a sua história', () => {
  const { p } = novo(); p.guardar('correios', { usuario: 'primeiro', senha: 'a1' }); p.guardar('correios2', { usuario: 'segundo', senha: 'b2' }); const l = p.entregar('correios', 'Azul').logins; assert.deepEqual(l.map((x) => [x.k, x.nome, x.u, x.s]), [['correios', '1º login', 'primeiro', 'a1'], ['correios2', '2º login', 'segundo', 'b2']]);
  p.contar('correios', 'Azul', { k: 'correios2', falhou: l[1].em }); const est = (id) => p.listar().find((x) => x.id === id).estado[1]; assert.deepEqual([est('correios'), est('correios2')], ['Guardada', 'Confira a senha']); p.contar('correios', 'Azul', { k: 'shopee', entrou: l[0].em }); assert.match(p.listar()[0].conta, /entrou em Azul/);
  p.apagar('correios'); assert.deepEqual(p.entregar('correios', 'Azul').logins.map((x) => x.k), ['correios2']); assert.ok(!JSON.stringify(p.listar()).includes('segundo'));
});
test('login do painel da GoBox não vale como login de portal nem vai para os aparelhos', () => {
  const { config, p } = novo(); p.guardar('correios', { usuario: 'Chefe', senha: 'x1' }); const q = criar({ config: { ...config, ADMIN_USER: 'chefe' } }); assert.throws(() => p.guardar('correios2', { usuario: 'adm', senha: 'x' }), /painel da GoBox/);
  assert.deepEqual(q.entregar('correios', 'Azul'), { nada: true }); const l = q.listar()[0]; assert.equal(l.estado[1], 'Login errado'); assert.match(l.conta, /painel da GoBox/); assert.throws(() => q.guardar('correios2', { usuario: ' ADM ', senha: 'x' }), /dos Correios/);
  q.guardar('correios', { usuario: 'agencia', senha: 'y' }); assert.equal(q.listar()[0].estado[1], 'Guardada'); assert.equal(q.entregar('correios', 'Azul').logins.length, 1);
});
