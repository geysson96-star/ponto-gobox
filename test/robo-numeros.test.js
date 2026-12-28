'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const http = require('node:http');
const rn = require('../src/robo-numeros');
const pasta = () => fs.mkdtempSync(path.join(os.tmpdir(), 'numeros-'));
const st = (dir, n, o) => fs.writeFileSync(path.join(dir, rn.PASTAS[n].status), JSON.stringify({ em: '2026-12-24T01:00:00Z', ...o }));

test('compara números do Brasil com e sem o 9 e com o final do WhatsApp', () => {
  assert.ok(rn.mesmoNumero('557990001111:12@s.whatsapp.net', '79990001111'));
  assert.ok(rn.mesmoNumero('5579990001111', '(79) 99000-1111'));
  assert.ok(!rn.mesmoNumero('5579990001111', '5579990001112'));
  assert.ok(!rn.mesmoNumero('5511990001111', '5579990001111'), 'DDD diferente');
  assert.ok(!rn.mesmoNumero('', ''), 'vazio nunca é igual');
});
test('sem configurar nada, tudo continua no número pessoal', () => {
  const c = rn.ler(pasta());
  for (const f of Object.keys(rn.FUNCOES)) assert.equal(rn.ordem(c, f)[0], 'pessoal');
});
test('Achadinhos passa para o servidor, divide na primeira semana e depois fica só com ele', () => {
  const d = pasta(); const t = Date.parse('2026-12-23T22:00:00Z');
  const c = rn.salvar(d, { numeroServidor: '(79) 99000-1111', funcoes: { achadinhos: 'servidor' } }, t);
  assert.equal(c.numeroServidor, '5579990001111');
  assert.deepEqual([0, 1, 2, 3].map((vez) => rn.ordem(c, 'achadinhos', { vez, agora: t })[0]), ['servidor', 'pessoal', 'pessoal', 'servidor']);
  assert.deepEqual(rn.ordem(c, 'achadinhos', { vez: 1, agora: t + 8 * 86400_000 }), ['servidor', 'pessoal'], 'depois da semana');
  assert.deepEqual(rn.ordem(c, 'sacas', { agora: t }), ['pessoal', 'servidor'], 'as outras não mudam');
  assert.equal(rn.ordem(rn.salvar(d, { aquecer: false }, t), 'achadinhos', { vez: 1, agora: t })[0], 'servidor', 'dispensou a divisão');
});
test('o número pessoal só sai quando tudo passou, e depois não volta', () => {
  const d = pasta(); st(d, 'servidor', { conectado: true, final: '1111' }); st(d, 'pessoal', { conectado: true, final: '2222' });
  rn.salvar(d, { numeroServidor: '79990001111', funcoes: { achadinhos: 'servidor', sacas: 'servidor', equipe: 'servidor' } }); rn.salvar(d, { aquecer: false });
  assert.equal(rn.painel(d).podeTirarPessoal, false, 'falta o atendimento');
  rn.salvar(d, { funcoes: { atendimento: 'servidor' } }); assert.equal(rn.painel(d).podeTirarPessoal, true);
  const c = rn.salvar(d, { pessoalAtivo: false }); assert.deepEqual(rn.ordem(c, 'sacas'), ['servidor']);
  assert.throws(() => rn.salvar(d, { funcoes: { sacas: 'pessoal' } }), /já saiu/);
  st(d, 'pessoal', { conectado: false }); assert.equal(rn.situacao(d).conectado, true, 'não cobra mais o pessoal');
});
test('o painel avisa quando um número em uso está fora e número incompleto não é aceito', () => {
  const d = pasta(); assert.equal(rn.situacao(d), null); st(d, 'pessoal', { conectado: true });
  assert.equal(rn.situacao(d).conectado, true); rn.salvar(d, { funcoes: { sacas: 'servidor' } });
  assert.deepEqual([rn.situacao(d).conectado, rn.situacao(d).precisaQr], [false, true]);
  assert.throws(() => rn.salvar(d, { numeroServidor: '9900' }), /incompleto/);
  assert.equal(rn.recargaVencendo({ recargaEm: 1 }, 76 * 86400_000), true); assert.equal(rn.recargaVencendo({ recargaEm: 0 }, 1e13), false);
});
test('o QR do servidor só é pedido com a tela aberta', () => { const d = pasta(); assert.equal(rn.qrPedido(d), false); rn.pedirQr(d); assert.equal(rn.qrPedido(d), true); assert.equal(rn.qrPedido(d, Date.now() + 61_000), false); });
test('sem o pessoal como administrador, só o servidor posta e mais devagar na primeira semana', () => {
  const d = pasta(); const t = Date.parse('2026-12-23T22:00:00Z');
  const c = rn.salvar(d, { funcoes: { achadinhos: 'servidor' }, achadinhosSoServidor: true }, t);
  assert.deepEqual(rn.ordem(c, 'achadinhos', { vez: 1, agora: t }), ['servidor']);
  assert.equal(rn.aquecendo(c, t), false); assert.equal(rn.ritmo(d, t), 3); assert.equal(rn.ritmo(d, t + 8 * 86400_000), 1);
  assert.throws(() => rn.salvar(d, { funcoes: { achadinhos: 'pessoal' } }, t), /administrador/);
  rn.salvar(d, { aquecer: false }, t); assert.equal(rn.ritmo(d, t), 1);
  const ach = require('../src/achadinhos'); const db = new (require('node:sqlite').DatabaseSync)(':memory:'); ach.garantir(db);
  ach.salvarConfig(db, { ativo: true, intervaloMin: 10, intervaloMax: 10 });
  const falta = (ritmo) => { ach.adicionar(db, [{ chave: 'k' + ritmo, tipo: 'oferta', loja: 'Shopee', titulo: 'x', preco: 10, link: 'https://s.shopee.com.br/abc' }]); const o = ach.proximo(db, t, { forcar: true }); ach.resultado(db, o.chave, { ok: true, ritmo }, t); return JSON.parse(db.prepare("SELECT v FROM ach_estado WHERE k = 'proximoEm'").get().v) - t; };
  assert.equal(falta(1), 600_000); assert.equal(falta(3), 1800_000);
});
test('número sem sessão pede o QR, não só religar o robô (24/12)', () => {
  const d = pasta(); st(d, 'pessoal', { conectado: true }); rn.salvar(d, { funcoes: { achadinhos: 'servidor' } });
  st(d, 'servidor', { conectado: false, final: null }); // o código venceu sem ninguém ler
  assert.deepEqual([rn.situacao(d).precisaQr, rn.situacao(d).falta], [true, ['servidor']]);
  fs.mkdirSync(path.join(d, rn.PASTAS.servidor.sessao)); fs.writeFileSync(path.join(d, rn.PASTAS.servidor.sessao, 'creds.json'), '{"me":{"id":"1"}}');
  assert.equal(rn.situacao(d).precisaQr, false, 'com sessão, é só queda de conexão');
});
test('número da empresa: o pessoal responde os clientes até o QR da empresa ser lido; depois pode sair', () => {
  const d = pasta(); const sessao = (n) => { fs.mkdirSync(path.join(d, rn.PASTAS[n].sessao)); fs.writeFileSync(path.join(d, rn.PASTAS[n].sessao, 'creds.json'), '{"me":{"id":"1"}}'); };
  st(d, 'pessoal', { conectado: true }); st(d, 'servidor', { conectado: true }); sessao('servidor');
  rn.salvar(d, { numeroServidor: '79990001111', funcoes: { achadinhos: 'servidor', sacas: 'servidor', equipe: 'servidor', atendimento: 'empresa' }, aquecer: false });
  assert.equal(rn.quemAtende(d), 'pessoal'); assert.deepEqual(rn.situacao(d).falta, ['empresa']); assert.equal(rn.painel(d).podeTirarPessoal, false);
  sessao('empresa'); st(d, 'empresa', { conectado: true }); rn.salvar(d, { numeroEmpresa: '557999990000:4@s.whatsapp.net' });
  assert.equal(rn.quemAtende(d), 'empresa'); assert.equal(rn.painel(d).empresa.numero, '(79) 99999-0000'); assert.equal(rn.painel(d).podeTirarPessoal, true);
  st(d, 'empresa', { conectado: false }); assert.equal(rn.quemAtende(d), 'empresa', 'queda rápida não devolve os clientes ao pessoal');
  rn.salvar(d, { funcoes: { sacas: 'empresa' } }); assert.equal(rn.ler(d).funcoes.sacas, 'servidor', 'a empresa só responde clientes');
});
test('número completo com o 9 da frente', () => { assert.equal(rn.completo('557999990000@s.whatsapp.net'), '5579999990000'); assert.equal(rn.completo('(79) 99999-0000'), '5579999990000'); assert.equal(rn.completo('7934110000'), '557934110000'); assert.equal(rn.completo('123'), ''); });
test('número pessoal só de reserva, fora do ar, não vira "WhatsApp desligado"', () => {
  const d = pasta(); st(d, 'pessoal', { conectado: false, precisaQr: true }); st(d, 'servidor', { conectado: true }); st(d, 'empresa', { conectado: true }); fs.mkdirSync(path.join(d, rn.PASTAS.empresa.sessao), { recursive: true }); fs.writeFileSync(path.join(d, rn.PASTAS.empresa.sessao, 'creds.json'), '{"me":{"id":"1"}}');
  rn.salvar(d, { funcoes: { achadinhos: 'servidor', sacas: 'servidor', equipe: 'servidor', atendimento: 'empresa' } }); const s = rn.situacao(d); assert.deepEqual([s.conectado, s.falta], [true, []]);
  rn.salvar(d, { funcoes: { sacas: 'pessoal' } }); assert.deepEqual([rn.situacao(d).conectado, rn.situacao(d).falta], [false, ['pessoal']]);
  rn.salvar(d, { funcoes: { sacas: 'servidor' } }); st(d, 'servidor', { conectado: false, precisaQr: true }); assert.deepEqual(rn.situacao(d).falta, ['servidor']);
});
