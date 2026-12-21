'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const ml = require('../src/rotas-ml');

const T = (dia, h = 15) => Date.parse(`${dia}T${String(h).padStart(2, '0')}:00:00-03:00`);
const rota = (id, nome, status, unidades) => ({ routeId: id, driverId: nome === 'Ana' ? 1 : 2, driverName: nome, status, unidades: unidades.map(([u, s]) => ({ id: u, status: s })) });

test('rotas ML: paga só entregue, uma vez, domingo vale mais; falha que volta é paga a quem entregou', () => {
  const db = new DatabaseSync(':memory:');
  // Sábado 19/12: Ana leva 3 (2 entregues, 1 falha). Bruno leva 2 (1 entregue, 1 sem baixa).
  ml.registrar(db, { dia: '2026-12-19', rotas: [rota('100', 'Ana', 'close', [['1', 'delivered'], ['2', 'delivered'], ['3', 'failed']]), rota('200', 'Bruno', 'close', [['4', 'delivered'], ['5', 'pending']])] }, T('2026-12-19', 21));
  // Domingo 20/12: Bruno leva de novo o pacote 3 (falhou com a Ana) e entrega. Reenvio repetido do 1 não paga de novo.
  ml.registrar(db, { dia: '2026-12-20', rotas: [rota('300', 'Bruno', 'close', [['3', 'delivered'], ['1', 'delivered']])] }, T('2026-12-20', 21));
  const r = ml.resumo(db, '2026-12-14', T('2026-12-20', 22)); // semana 13 a 19/12
  const ana = r.motoristas.find((m) => m.motorista === 'Ana'); const bruno = r.motoristas.find((m) => m.motorista === 'Bruno');
  assert.equal(ana.entregues, 2); assert.equal(ana.falhas, 1); assert.equal(ana.valor, 3);
  assert.equal(bruno.entregues, 1); assert.equal(bruno.semBaixa, 1);
  const r2 = ml.resumo(db, '2026-12-20', T('2026-12-20', 22)); // semana que começa domingo 20/12
  const b2 = r2.motoristas.find((m) => m.motorista === 'Bruno');
  assert.equal(b2.entregues, 1, 'o pacote 1 já foi pago para a Ana; só o 3 conta'); assert.equal(b2.valor, 2, 'domingo vale R$ 2');
  const c = ml.conferencia(db, '2026-12-19', T('2026-12-20', 10));
  assert.equal(c.semBaixa.length, 1);
  assert.match(c.falhas[0].destino, /entregue em 20\/12 por Bruno/);
  // Relatório ligado por padrão; ajuste manual soma no "a pagar".
  assert.equal(r.ml.relatorio, true);
  ml.ajustar(db, { semana: '2026-12-13', motorista: 'Ana', valor: 5, nota: 'gasolina' });
  const r3 = ml.resumo(db, '2026-12-14', T('2026-12-20', 22));
  assert.equal(r3.motoristas.find((m) => m.motorista === 'Ana').aPagar, 8);
  assert.match(ml.textoRelatorio(r3, null), /Ana: 2 entregues \(2 seg-sáb\) = R\$ 8,00/);
  // Sábado 21:50 manda o relatório da semana uma vez só.
  const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rml-')); fs.writeFileSync(path.join(dir, 'monitor.json'), '{"topico":"t"}');
  const env = []; const f = async (u, o) => { env.push(o.body); return {}; };
  assert.equal(ml.relatorioSemanal(db, dir, Date.parse('2026-12-19T21:50:00-03:00'), f), true);
  assert.equal(ml.relatorioSemanal(db, dir, Date.parse('2026-12-19T22:10:00-03:00'), f), false);
  assert.match(env[0], /Semana 13\/12 a 19\/12/);
  assert.equal(ml.relatorioSemanal(db, dir, Date.parse('2026-12-20T09:05:00-03:00'), f), true);
  assert.match(env[1], /sem baixa/);
});

test('rotas ML: edição à mão do dia, insucessos informados pelo motorista e custo no mês', () => {
  const db = new DatabaseSync(':memory:');
  ml.registrar(db, { dia: '2026-12-21', rotas: [rota('500', 'Ana', 'close', [['10', 'delivered'], ['11', 'delivered'], ['12', 'failed']])] }, T('2026-12-21', 21));
  // Motorista informa 1 insucesso: confere com o ML.
  ml.informarInsucessos(db, '2026-12-21', 'Ana', 1);
  let c = ml.conferencia(db, '2026-12-21', T('2026-12-22', 9));
  assert.equal(c.rotas[0].confere, true);
  ml.informarInsucessos(db, '2026-12-21', 'Ana', 2);
  c = ml.conferencia(db, '2026-12-21', T('2026-12-22', 9));
  assert.equal(c.rotas[0].confere, false);
  // Edição: na verdade foram 3 entregues naquele dia.
  ml.editarDia(db, { dia: '2026-12-21', motorista: 'Ana', entregues: 3, falhas: 0, nota: 'baixa manual' });
  let r = ml.resumo(db, '2026-12-21', T('2026-12-22', 9));
  const a = r.motoristas[0];
  assert.equal(a.entregues, 3); assert.equal(a.valor, 4.5); assert.equal(a.dias['2026-12-21'].editado, 'baixa manual');
  const tm = ml.totalMes(db, '2026-12');
  assert.equal(tm.entregues, 3); assert.equal(tm.valor, 4.5); assert.equal(tm.segSab.qtd, 3); assert.equal(tm.domingo.qtd, 0);
  ml.editarDia(db, { dia: '2026-12-21', motorista: 'Ana', limpar: true });
  r = ml.resumo(db, '2026-12-21', T('2026-12-22', 9));
  assert.equal(r.motoristas[0].entregues, 2);
  // Retorno à agência: 1 insucesso no ML (sem edição), nenhum pacote voltou ainda.
  assert.equal(c.retorno.esperado, 1); assert.equal(c.retorno.faltam, 1);
  // Nome do link liga ao motorista do ML pelo primeiro nome.
  assert.equal(ml.motoristaDoNome(db, 'ana'), 'Ana');
  // Desligar a função tira o motorista do link.
  ml.salvarConfigMl(db, { ativo: false });
  assert.equal(ml.paraMotorista(db, 'Ana', T('2026-12-21', 20)), null);
});

test('rotas ML: motorista do ML ganha link sozinho e o link mostra a semana dele', () => {
  const db = new DatabaseSync(':memory:');
  const entregas = require('../src/entregas');
  ml.registrar(db, { dia: entregas.hoje(), rotas: [rota('900', 'Carlos Souza Lima', 'close', [['1', 'delivered'], ['2', 'delivered'], ['3', 'failed']])] });
  const p = entregas.pessoas(db).find((x) => x.ml === 'Carlos Souza Lima');
  assert.ok(p && p.token, 'link criado sozinho'); assert.equal(p.nome, 'Carlos Souza');
  ml.registrar(db, { dia: entregas.hoje(), rotas: [rota('900', 'Carlos Souza Lima', 'close', [['1', 'delivered'], ['2', 'delivered'], ['3', 'failed']])] });
  assert.equal(entregas.pessoas(db).filter((x) => x.ml === 'Carlos Souza Lima').length, 1, 'não duplica');
  const info = ml.paraMotorista(db, p);
  assert.equal(info.semana.entregues, 2); assert.ok(info.semana.aReceber > 0); assert.equal(info.semana.dias.length, 1);
});

test('rotas ML: "Paguei" zera o a pagar até o dia e dá para desfazer', () => {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  const rotaP = (id, nome, unis) => ({ routeId: id, driverId: 'd' + nome, driverName: nome, status: 'close', unidades: unis.map(([u, s]) => ({ id: u, status: s })) });
  ml.registrar(db, { dia: '2026-12-20', rotas: [rotaP('900', 'Rob', [['91', 'delivered'], ['92', 'delivered']])] }, T('2026-12-20', 21));
  let r = ml.resumo(db, '2026-12-20', T('2026-12-21', 12));
  const antes = r.motoristas[0].aPagar;
  assert.ok(antes > 0);
  ml.pagar(db, { todos: true, ate: '2026-12-21' }, T('2026-12-21', 12));
  r = ml.resumo(db, '2026-12-20', T('2026-12-21', 12));
  assert.equal(r.motoristas[0].aPagar, 0);
  assert.equal(r.motoristas[0].valorPago, antes);
  assert.equal(r.motoristas[0].entregues, 2, 'os entregues continuam aparecendo');
  ml.registrar(db, { dia: '2026-12-22', rotas: [rotaP('901', 'Rob', [['93', 'delivered']])] }, T('2026-12-22', 21));
  r = ml.resumo(db, '2026-12-20', T('2026-12-22', 22));
  assert.ok(r.motoristas[0].aPagar > 0 && r.motoristas[0].aPagar < antes, 'só o dia depois do pagamento');
  ml.desfazerPagamento(db, 'Rob');
  r = ml.resumo(db, '2026-12-20', T('2026-12-22', 22));
  assert.ok(r.motoristas[0].aPagar > antes);
});

test('rotas ML: retorno dos insucessos por motorista (ML x informado x voltou)', () => {
  const { openDb } = require('../src/db');
  const db = openDb(':memory:');
  const rotaP = (id, nome, unis) => ({ routeId: id, driverId: 'd' + nome, driverName: nome, status: 'close', unidades: unis.map(([u, s]) => ({ id: u, status: s })) });
  ml.registrar(db, { dia: '2026-12-19', rotas: [rotaP('700', 'Rob', [['71', 'delivered'], ['72', 'failed'], ['73', 'failed']])] }, T('2026-12-19', 21));
  ml.informarInsucessos(db, '2026-12-19', 'Rob', 2, T('2026-12-19', 22));
  db.prepare("INSERT INTO packages (source, code, first_seen_at, last_updated_at, tipo, voltou_em) VALUES ('ml', '48800000001', ?, ?, 'delivery', ?)").run('2026-12-18T10:00:00Z', '2026-12-19T23:30:00Z', '2026-12-19T23:30:00Z');
  const r = ml.retornoMotoristas(db, T('2026-12-20', 10), 3);
  const d = r.find((x) => x.dia === '2026-12-19');
  assert.equal(d.motoristas[0].falhas, 2);
  assert.equal(d.motoristas[0].informados, 2);
  assert.equal(d.motoristas[0].voltaram, 1);
  assert.deepEqual(d.motoristas[0].codigos, ['48800000001']);
  assert.equal(d.motoristas[0].faltam, 1);
  const eq = require('../src/aviso-equipe');
  assert.match(eq.montar(db, T('2026-12-20', 9))[0], /Retorno da rota de ontem[\s\S]*Rob: 2 insucessos no ML \(informou 2\) · voltaram 1 · \*falta devolver 1\*/);
  // Disse que voltaram 3 (mais que o ML): o esperado passa a ser 3.
  ml.informarInsucessos(db, '2026-12-19', 'Rob', 3, T('2026-12-19', 23));
  const d2 = ml.retornoMotoristas(db, T('2026-12-20', 10), 3).find((x) => x.dia === '2026-12-19');
  assert.equal(d2.motoristas[0].faltam, 2);
  const sem = ml.resumo(db, '2026-12-13', T('2026-12-20', 10));
  assert.equal(sem.motoristas[0].faltaDevolver, 2);
});
