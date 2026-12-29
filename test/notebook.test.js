'use strict';
const { test } = require('node:test'); const assert = require('node:assert/strict'); const crypto = require('node:crypto'); const { openDb } = require('../src/db'); const n = require('../src/notebook');
test('notebook: a senha do dono viaja fechada, só ele abre, e o envelope some depois', () => {
  const db = openDb(':memory:'); require('../src/equipe').preparar(db); const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }); const pub = publicKey.export({ type: 'spki', format: 'pem' });
  assert.throws(() => n.sinal(db, { pub: 'x' })); assert.equal(n.sinal(db, { pub, nome: 'positivo<b>' }, 'Iago').ordem, null); const [x] = n.listar(db).notebooks; assert.equal(x.nome, 'positivob'); assert.equal(x.quem, 'Iago'); assert.ok(!('pub' in x));
  assert.throws(() => n.trocar(db, x.id, { nova: 'curta', repetida: 'curta' })); assert.throws(() => n.trocar(db, x.id, { nova: 'Senha-Nova-1', repetida: 'outra' })); assert.throws(() => n.trocar(db, 'nada', { nova: 'Senha-Nova-1', repetida: 'Senha-Nova-1' }));
  n.trocar(db, x.id, { nova: 'Senha-Nova-1', repetida: 'Senha-Nova-1' }); assert.ok(!db.prepare('SELECT json FROM financeiro WHERE chave = ?').get('notebooks').json.includes('Senha-Nova'));
  const o = n.sinal(db, { pub, nome: 'positivo' }).ordem; const d = JSON.parse(crypto.privateDecrypt({ key: privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(o.caixa, 'base64'))); assert.deepEqual(d, { id: o.id, s: 'Senha-Nova-1' });
  assert.equal(n.sinal(db, { pub, nome: 'positivo', feito: o.id, ok: true }).ordem, null); assert.ok(n.listar(db).notebooks[0].trocadaEm); assert.ok(!db.prepare('SELECT json FROM financeiro WHERE chave = ?').get('notebooks').json.includes('caixa')); db.close();
});
test('notebook usa a mesma senha do painel: iguala no login e na troca, sem repetir', () => {
  const db = openDb(':memory:'); require('../src/equipe').preparar(db); const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }); const pub = publicKey.export({ type: 'spki', format: 'pem' }); const c = { ADMIN_PASSWORD_HASH: 'h1' }; n.sinal(db, { pub, nome: 'positivo' });
  const abre = (o) => JSON.parse(crypto.privateDecrypt({ key: privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(o.caixa, 'base64'))).s;
  assert.ok(!n.listar(db, c).notebooks[0].igual); assert.equal(n.igualar(db, c, 'Senha-Do-Painel'), 1); assert.equal(n.igualar(db, c, 'Senha-Do-Painel'), 0); const o = n.sinal(db, { pub }).ordem; assert.equal(abre(o), 'Senha-Do-Painel'); n.sinal(db, { pub, feito: o.id, ok: true });
  assert.ok(n.listar(db, c).notebooks[0].igual); assert.equal(n.igualar(db, c, 'Senha-Do-Painel'), 0); c.ADMIN_PASSWORD_HASH = 'h2'; assert.ok(!n.listar(db, c).notebooks[0].igual); assert.equal(n.igualar(db, c, 'Outra-Senha-9'), 1); n.igualar(db, { ADMIN_PASSWORD_HASH: 'h3' }, 'çã'); assert.ok(n.listar(db, c).notebooks[0].falhou); db.close();
});
test('notebook: assinado, sem autorização não recebe nada; autorizado, recebe a sessão da equipe', async () => {
  const db = openDb(':memory:'); const eq = require('../src/equipe'); eq.preparar(db); await eq.criarConta(db, {}, { nome: 'Agência', usuario: 'agencia', senha: 'teste123' }); const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }); const pub = publicKey.export({ type: 'spki', format: 'pem' });
  const fala = (x = {}, t = Date.now() / 1000) => { const dados = JSON.stringify({ nome: 'positivo', versao: '1.7', papel: 'equipe', t, ...x }); return n.sinalAssinado(db, {}, { pub, dados, ass: crypto.sign('sha256', Buffer.from(dados), privateKey).toString('base64') }); };
  assert.throws(() => n.sinalAssinado(db, {}, { pub, dados: '{}', ass: 'eA==' }), /Assinatura/); assert.throws(() => fala({}, 1), /Relógio/); const p = fala(); assert.ok(p.aguardando && !p.sessao); const id = n.listar(db).notebooks[0].id; assert.throws(() => n.trocar(db, id, { nova: 'Senha-Nova-1', repetida: 'Senha-Nova-1' }), /Autorize/);
  n.autorizar(db, id); const s = fala().sessao; assert.ok(eq.logado(db, { headers: { cookie: `${s.cookie}=${s.valor}` } })); assert.ok(!fala({ atual: s.valor }).sessao); assert.ok(!fala({ papel: 'dono' }).sessao);
  n.excluir(db, id); assert.ok(!eq.logado(db, { headers: { cookie: `${s.cookie}=${s.valor}` } })); assert.ok(fala().aguardando); db.close();
});
test('notebook: etiqueta de teste pedida no painel imprime uma vez só, e o pedido velho não vale', () => {
  const db = openDb(':memory:'); require('../src/equipe').preparar(db); const { publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }); const pub = publicKey.export({ type: 'spki', format: 'pem' });
  n.sinal(db, { pub, versao: '2.3' }, 'x'); const id = n.listar(db).notebooks[0].id; assert.throws(() => n.imprimir(db, id), /2\.4/); assert.throws(() => n.imprimir(db, 'nada'), /encontrado/);
  const fila = { fila: 'Etiquetas', uri: 'usb://Tomate/MDK-006', driver: 'GoBox', padrao: true, parada: false, motivo: '<b>', espera: 'x', extra: 1 };
  assert.ok(!n.sinal(db, { pub, versao: '2.4', impressora: [fila, null, 'x'] }).imprimir); let x = n.listar(db).notebooks[0]; assert.deepEqual(x.impressora, [{ fila: 'Etiquetas', uri: 'usb://Tomate/MDK-006', driver: 'GoBox', padrao: true, parada: false, motivo: ' b ', espera: 0 }]);
  assert.ok(n.imprimir(db, id).notebooks[0].imprimindo); const o = n.sinal(db, { pub, versao: '2.4' }).imprimir; n.imprimir(db, id); assert.equal(n.sinal(db, { pub, versao: '2.4' }).imprimir.id, o.id);
  n.sinal(db, { pub, versao: '2.4', impresso: { id: 'outro', ok: true } }); assert.ok(n.listar(db).notebooks[0].imprimindo);
  assert.ok(!n.sinal(db, { pub, versao: '2.4', impresso: { id: o.id, ok: true, texto: '2 etiquetas' } }).imprimir); x = n.listar(db).notebooks[0]; assert.ok(!x.imprimindo && x.impressao.ok); assert.equal(x.impressao.texto, '2 etiquetas');
  n.imprimir(db, id); const l = JSON.parse(db.prepare("SELECT json FROM financeiro WHERE chave = 'notebooks'").get().json); l[0].imprimir.em = new Date(Date.now() - 3600_000).toISOString(); db.prepare("UPDATE financeiro SET json = ? WHERE chave = 'notebooks'").run(JSON.stringify(l));
  assert.ok(!n.sinal(db, { pub, versao: '2.4' }).imprimir); x = n.listar(db).notebooks[0]; assert.ok(!x.imprimindo && x.semResposta); db.close();
});
