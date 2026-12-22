'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { openDb } = require('../src/db');
const dv = require('../src/devolucoes');
const ml = require('../src/rotas-ml');
const entregas = require('../src/entregas');

const AGORA = Date.parse('2026-12-22T21:00:00Z'); const HOJE = '2026-12-22';
function cenario() {
  const db = openDb(':memory:');
  const rota = (id, nome, ok, falha, base) => ({ routeId: id, driverId: String(base), driverName: nome, status: 'close', unidades: Array.from({ length: ok + falha }, (_, i) => ({ id: String(base * 1000 + i), status: i < ok ? 'delivered' : 'failed' })) });
  ml.registrar(db, { dia: HOJE, rotas: [rota('1', 'Everton Santos', 20, 3, 700001), rota('2', 'Robson Silva', 15, 1, 700002)] }, AGORA);
  ml.salvarConfigMl(db, { ativo: true });
  const ins = db.prepare("INSERT INTO packages (source, code, first_seen_at, last_updated_at, tipo, active, situacao) VALUES ('ml', ?, ?, ?, 'delivery', 0, 'saiu')");
  for (const c of ['48820516431', '48820516432', '48820516433', '48820516434']) ins.run(c, '2026-12-21T12:00:00Z', '2026-12-22T12:00:00Z');
  return db;
}
test('entende o pacote no QR em JSON, em link, com texto em volta ou digitado', () => {
  for (const t of ['48820516431', ' 48820516431 ', '{"id":"48820516431","t":"lm"}', '{"id":48820516431,"sender_id":123456789,"hash_code":"x"}', 'https://ml.com/s?shipment_id=48820516431&x=1', '{"id":"48820516431"']) assert.equal(dv.codigoPacote(t), '48820516431', t);
  assert.equal(dv.codigoPacote('BR262830045604Z'), 'BR262830045604Z');
  assert.equal(dv.codigoPacote('??'), null);
});
test('QR do entregador: reconhece o número do ML, aprende o desconhecido e aceita o Meu QR', () => {
  const db = cenario();
  assert.equal(dv.identificar(db, '{"user_id":700001,"token":"abc"}', AGORA).motorista, 'Everton Santos');
  const novo = dv.identificar(db, '{"id":"99887766","ts":1}', AGORA);
  assert.equal(novo.motorista, null); assert.ok(novo.motoristas.includes('Robson Silva'));
  dv.vincular(db, novo.chave, 'Robson Silva', AGORA);
  assert.equal(dv.identificar(db, '{"id":"99887766","ts":2}', AGORA).motorista, 'Robson Silva', 'o carimbo de hora muda, a pessoa não');
  assert.equal(db.prepare('SELECT chave FROM qr_entregadores').get().chave.length, 32);
  const p = entregas.criarPessoa(db, { nome: 'Everton', ml: 'Everton Santos' });
  assert.equal(dv.identificar(db, dv.qrDaPessoa(p), AGORA).motorista, 'Everton Santos');
  assert.throws(() => dv.identificar(db, '48820516431', AGORA), /pacote/);
  assert.throws(() => dv.vincular(db, novo.chave, 'Fulano', AGORA), /lista/);
});
test('leitura na agência confirma e diz quantos faltam de cada um', () => {
  const db = cenario();
  assert.equal(dv.doMotorista(db, 'Everton Santos', AGORA).faltam, 3);
  assert.equal(dv.lerPacote(db, { motorista: 'Everton Santos', texto: '{"id":"48820516431"}' }, AGORA).situacao, 'ok');
  const r = dv.lerPacote(db, { motorista: 'Everton Santos', texto: '48820516432' }, AGORA);
  assert.equal(r.faltam, 1); assert.equal(r.semBaixaMl, 2, 'ainda falta receber no Mercado Livre');
  assert.equal(dv.lerPacote(db, { motorista: 'Everton Santos', texto: '48820516432' }, AGORA).situacao, 'repetido');
  const o = dv.lerPacote(db, { motorista: 'Robson Silva', texto: '48820516432' }, AGORA);
  assert.equal(o.situacao, 'com_outro'); assert.equal(o.com, 'Everton Santos');
  const dia = ml.retornoMotoristas(db, AGORA).find((d) => d.dia === HOJE);
  assert.equal(dia.motoristas.find((m) => m.motorista === 'Everton Santos').faltam, 1);
  assert.equal(dia.motoristas.find((m) => m.motorista === 'Robson Silva').faltam, null, 'sem leitura não dá para afirmar');
  assert.equal(dia.faltamDia, 2);
});
test('o que o entregador declara no link só vale quando a agência lê ou o ML mostra a volta', () => {
  const db = cenario();
  let r = dv.lerPacote(db, { motorista: 'Everton Santos', texto: '48820516433', origem: 'link' }, AGORA);
  assert.equal(r.declarados, 1); assert.equal(r.faltam, 3);
  r = dv.lerPacote(db, { motorista: 'Everton Santos', texto: '48820516433' }, AGORA);
  assert.equal(r.situacao, 'confirmado'); assert.equal(r.faltam, 2);
  dv.lerPacote(db, { motorista: 'Everton Santos', texto: '48820516434', origem: 'link' }, AGORA);
  db.prepare("UPDATE packages SET active = 1, voltou_em = '2026-12-22T20:00:00Z' WHERE code = '48820516434'").run();
  assert.equal(dv.doMotorista(db, 'Everton Santos', AGORA).faltam, 1);
});
test('desfazer: só no mesmo dia, e o link não apaga o que a agência leu', () => {
  const db = cenario();
  const a = dv.lerPacote(db, { motorista: 'Everton Santos', texto: '48820516431' }, AGORA).itens[0];
  assert.throws(() => dv.desfazer(db, a.id, { motorista: 'Everton Santos' }, AGORA), /não encontrada/);
  assert.throws(() => dv.desfazer(db, a.id, {}, AGORA + 864e5), /mesmo dia/);
  assert.equal(dv.desfazer(db, a.id, {}, AGORA).itens.length, 0);
});
