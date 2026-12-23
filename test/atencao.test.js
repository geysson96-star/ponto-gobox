'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const at = require('../src/atencao');

test('atenção: guarda a última lista de cada empresa e calcula os dias parados', () => {
  const db = new DatabaseSync(':memory:');
  const agora = Date.parse('2026-12-21T12:00:00Z');
  at.registrar(db, { fonte: 'shopee', itens: [{ codigo: 'BR123456', status: 'Packed', recebidoEm: '2026-12-15T12:00:00Z' }, { codigo: 'x' }] }, agora);
  at.registrar(db, { fonte: 'ml', itens: [{ codigo: '48667761823', status: 'Falha na entrega (voltou)', problema: true, recebidoEm: '2026-12-20T12:00:00Z' }] }, agora);
  let l = at.listar(db, agora);
  assert.equal(l.shopee.length, 1);
  assert.equal(l.shopee[0].dias, 6);
  assert.equal(l.ml[0].problema, true);
  at.registrar(db, { fonte: 'shopee', itens: [] }, agora);
  l = at.listar(db, agora);
  assert.equal(l.shopee.length, 0);
  assert.equal(l.ml.length, 1);
  assert.throws(() => at.registrar(db, { fonte: 'x', itens: [] }));
});

test('atenção: marcar como perdido continua aparecendo mesmo fora do portal', () => {
  const db = new DatabaseSync(':memory:');
  const agora = Date.parse('2026-12-21T12:00:00Z');
  at.registrar(db, { fonte: 'ml', itens: [{ codigo: '48758484050', status: 'Para reportar', recebidoEm: '2026-12-10T12:00:00Z' }], resumo: { perdasPeriodo: 1 } }, agora);
  at.marcarPerdido(db, { fonte: 'ml', codigo: '48758484050' }, agora);
  let l = at.listar(db, agora);
  assert.ok(l.ml[0].perdidoEm);
  assert.equal(l.resumo.ml.perdasPeriodo, '1');
  at.registrar(db, { fonte: 'ml', itens: [] }, agora);
  l = at.listar(db, agora);
  assert.equal(l.ml.length, 1);
  assert.equal(l.ml[0].status, 'Marcado como perdido');
  at.marcarPerdido(db, { fonte: 'ml', codigo: '48758484050', perdido: false }, agora);
  assert.equal(at.listar(db, agora).ml.length, 0);
});

test('atenção: histórico abre e fecha sozinho, "já resolvido" esconde até mudar o status, e entra no relatório', () => {
  const db = new DatabaseSync(':memory:');
  const t0 = Date.parse('2026-12-21T12:00:00Z');
  at.registrar(db, { fonte: 'shopee', itens: [{ codigo: 'BR111111', tipo: 'retirada', status: 'Falha na retirada (prazo vencido)', recebidoEm: '2026-12-10T12:00:00Z' }, { codigo: 'BR222222', tipo: 'retirada', status: '4º lembrete enviado', recebidoEm: '2026-12-12T12:00:00Z' }] }, t0);
  assert.equal(at.listar(db, t0).shopee[0].categoria, 'retirada');
  at.resolver(db, { fonte: 'shopee', codigo: 'BR222222' }, t0);
  assert.equal(at.listar(db, t0).shopee.length, 1);
  // devolvido: sumiu do portal → fecha sozinho
  at.registrar(db, { fonte: 'shopee', itens: [{ codigo: 'BR222222', tipo: 'retirada', status: 'Falha na retirada (prazo vencido)' }] }, t0 + 3600_000);
  const l = at.listar(db, t0 + 3600_000);
  assert.equal(l.shopee.length, 1); // status mudou: volta a aparecer
  const r = at.relatorio(db, '2026-12-01', '2026-12-31');
  // 2 entradas + a volta do BR222222 com status novo; 1 saiu do portal, 1 resolvido à mão, 1 em aberto
  assert.equal(r.empresas.shopee.atencao.retirada.entraram, 3);
  assert.equal(r.empresas.shopee.atencao.retirada.resolvidos, 2);
  assert.equal(r.empresas.shopee.atencao.retirada.noPainel, 1);
  assert.equal(r.empresas.shopee.atencao.retirada.abertos, 1);
});

test('atenção ML: insucesso de NEx vai para coleta; só Delivery Cell entra em nova tentativa', () => {
  assert.equal(at.categoria('ml', { tipo: 'nex', status: 'Falha na entrega (voltou)' }), 'coleta');
  assert.equal(at.categoria('ml', { tipo: 'delivery', status: 'Voltou da rota (nova tentativa)' }), 'nova');
  assert.equal(at.categoria('ml', { tipo: 'nex', status: 'Para reportar · Falha na entrega (voltou)' }), 'reportar');
  assert.equal(at.categoria('ml', { tipo: 'delivery', status: 'Para distribuir (ainda não saiu em rota)' }), 'distribuir');
  assert.equal(at.categoria('ml', { tipo: 'delivery', status: 'Falha na entrega (voltou) · Prazo vencido', detalhe: 'delivery_cell / expired' }), 'coleta');
});

test('relatório: série por dia e por mês no horário da Bahia', () => {
  const os = require('node:os'); const path = require('node:path'); const fs = require('node:fs');
  const db = require('../src/db').openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rel')), 'x.sqlite'));
  const ins = db.prepare('INSERT INTO packages (source, code, first_seen_at, last_updated_at, tipo, recebido_em, saida_em) VALUES (?, ?, ?, ?, ?, ?, ?)');
  ins.run('ml', 'A1', '2026-12-02T02:00:00Z', '2026-12-02T02:00:00Z', 'delivery', '2026-12-02T02:00:00Z', '2026-12-03T15:00:00Z'); // 01/12 23h na Bahia
  ins.run('shopee', 'B1', '2026-11-20T12:00:00Z', '2026-11-20T12:00:00Z', 'drop_off', '2026-11-20T12:00:00Z', null);
  const d = at.relatorio(db, '2026-12-01', '2026-12-05');
  assert.deepEqual(d.serie.map((x) => x.k), ['2026-12-01', '2026-12-03']);
  assert.equal(d.serie[0].ml.entraram, 1);
  assert.equal(d.serie[1].ml.sairam, 1);
  const ano = at.relatorio(db, '2026-01-01', '2026-12-21');
  assert.equal(ano.porMes, true);
  assert.deepEqual(ano.serie.map((x) => x.k), ['2026-11', '2026-12']);
  assert.equal(ano.empresas.ml.entraram.delivery, 1);
});

test('relatório: horários de pico por hora (Bahia) e por dia da semana', () => {
  const os = require('node:os'); const path = require('node:path'); const fs = require('node:fs');
  const db = require('../src/db').openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pico')), 'x.sqlite'));
  const ins = db.prepare('INSERT INTO packages (source, code, first_seen_at, last_updated_at, tipo, recebido_em, saida_em, situacao) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (let i = 0; i < 5; i += 1) ins.run('shopee', `S${i}`, 'x', 'x', 'drop_off', '2026-12-14T13:30:00Z', null, 'na_agencia'); // seg 10h30 na Bahia
  ins.run('ml', 'M1', 'x', 'x', 'delivery', '2026-12-14T19:10:00Z', null, 'na_agencia'); // 16h
  ins.run('ml', 'M2', 'x', 'x', 'delivery', '2026-12-14T19:40:00Z', null, 'na_agencia');
  ins.run('ml', 'R1', 'x', 'x', 'retirada', '2026-12-10T12:00:00Z', '2026-12-15T20:00:00Z', 'retirado'); // retirou ter 17h
  const r = at.relatorio(db, '2026-12-01', '2026-12-21');
  assert.equal(r.picos.top[0], 10);
  assert.equal(r.picos.horas[10].shopee, 5);
  assert.equal(r.picos.porEmpresa.ml, 16);
  assert.equal(r.picos.retiradas, 17);
  assert.equal(r.picos.diaMaisForte, 'Segunda');
});

test('ML: Delivery "found" é da coleta, "on_time" vai para rota, e retirada cancelada vai para a coleta (como no Places)', () => {
  const db = require('../src/db').openDb(':memory:'); const at = require('../src/atencao'); const agora = Date.parse('2026-12-23T12:00:00Z'); const em = '2026-12-21T14:45:00Z'; const d = 'Para distribuir (ainda não saiu em rota)';
  at.registrar(db, { fonte: 'ml', resumo: {}, itens: [{ codigo: '48820516431', tipo: 'delivery', status: d, detalhe: 'delivery_cell / found', recebidoEm: em }, { codigo: '48805223432', tipo: 'delivery', status: d, detalhe: 'delivery_cell / on_time', recebidoEm: em }, { codigo: '48651543000', tipo: 'retirada', status: 'canceled', detalhe: 'pick_up / canceled', recebidoEm: em, problema: true }] }, agora);
  const l = Object.fromEntries(at.listar(db, agora).ml.map((i) => [i.codigo, i])); assert.equal(l['48820516431'].categoria, 'coleta'); assert.equal(l['48820516431'].status, 'Aguardando a coleta do ML'); assert.equal(l['48805223432'].categoria, 'distribuir'); assert.equal(l['48651543000'].categoria, 'coleta');
  const [ml] = require('../src/aviso-equipe').montar(db, agora); assert.match(ml, /Para distribuir \(1\)[\s\S]*48805223432/); assert.match(ml, /Para coleta do ML \(2\)[\s\S]*48820516431/);
});
