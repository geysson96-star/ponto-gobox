'use strict';
const test = require('node:test'); const assert = require('node:assert'); const { openDb } = require('../src/db');
const ponte = require('../src/ponte-ml'); const auto = require('../src/autodevolucao'); const rotas = require('../src/rotas-ml');
const qr = (t) => JSON.stringify({ carrier_id: 1, driver_id: 5551234, vehicle_id: 2, site_id: 'MLB', origin: 'APP_DRIVER', timestamp: t, hash_code: 'h'.repeat(88) });
function base() {
  const db = openDb(':memory:'); const agora = Date.now(); const hoje = new Date(agora - 3 * 3600e3).toISOString().slice(0, 10);
  rotas.registrar(db, { dia: hoje, rotas: [{ routeId: '1', driverId: '5551234', driverName: 'Robson Teste', status: 'close', unidades: [{ id: '48748410001', status: 'delivered' }, { id: '48748410002', status: 'failed' }] }] }, agora);
  return { db, agora };
}
test('ponte: vem desligada, e só aceita os modos conhecidos', () => {
  const { db } = base(); assert.equal(ponte.config(db).modo, 'desligada'); assert.equal(ponte.ligadaPara(db, 'equipe'), false); assert.equal(ponte.ligadaPara(db, 'todos'), false);
  ponte.configurar(db, { modo: 'equipe' }); assert.equal(ponte.ligadaPara(db, 'equipe'), true); assert.equal(ponte.ligadaPara(db, 'todos'), false);
  assert.throws(() => ponte.configurar(db, { modo: 'qualquer' }));
});
test('ponte: só o QR do aplicativo do ML abre a devolução, e a mensagem nova da tela é separada do texto fixo', () => {
  assert.equal(ponte.eQrDoMl(qr(Date.now())), true); assert.equal(ponte.eQrDoMl('GOBOX:E:abc'), false); assert.equal(ponte.eQrDoMl('48748410001'), false);
  assert.equal(ponte.iniciar('Robson', '48748410001'), null);
  const fixo = 'Escaneie um código QR Use o leitor para escanear Qual código QR devo escanear Usar um leitor externo, conectado por Bluetooth ou USB.';
  assert.equal(ponte._.novidade(fixo, `${fixo} O código QR expirou.`), 'O código QR expirou'); assert.equal(ponte._.novidade(fixo, fixo), '');
});
test('autoatendimento: precisa do link, do QR recente de um entregador conhecido, e só mexe no que é dele', () => {
  const { db, agora } = base(); const t = auto.config(db).token;
  auto.exigirToken(db, t); assert.throws(() => auto.exigirToken(db, 'x'.repeat(t.length)), /não vale/);
  assert.throws(() => auto.entrar(db, qr(agora - 5 * 3600e3)), /antigo/); assert.throws(() => auto.entrar(db, qr(agora).replace('5551234', '9999999')), /Não reconheci/);
  assert.throws(() => auto.pacote(db, 'sessao-inventada', '48748410002'), /de novo/);
  const d = auto.entrar(db, qr(agora)); assert.equal(d.motorista, 'Robson Teste'); assert.equal(d.ml, null, 'ponte desligada não aparece'); assert.equal(d.motoristas, undefined);
  const r = auto.pacote(db, d.sessao, '48748410002'); assert.equal(r.itens.length, 1); assert.equal(r.confirmados, 0, 'o entregador sozinho não confirma'); assert.equal(auto.desfazer(db, d.sessao, r.itens[0].id).itens.length, 0);
  auto.ligar(db, false); assert.throws(() => auto.exigirToken(db, t), /desligada/); auto.ligar(db, true); const novo = auto.trocarLink(db).token; assert.notEqual(novo, t); assert.throws(() => auto.exigirToken(db, t)); assert.throws(() => auto.estado(db, d.sessao), /de novo/);
});
