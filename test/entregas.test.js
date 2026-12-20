'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb } = require('../src/db');
const e = require('../src/entregas');
const financeiro = require('../src/financeiro');

function novoDb() { return openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'etg-')), 'g.sqlite')); }
// 19/12/2026 15h em Aracaju
const AGORA = Date.parse('2026-12-19T18:00:00Z');

test('entregador pega, marca e a semana fecha só com os entregues', () => {
  const db = novoDb();
  const ts = new Date(AGORA).toISOString();
  const ins = db.prepare("INSERT INTO packages (source, code, active, first_seen_at, last_updated_at, tipo, recebido_em, volume) VALUES ('ml', ?, 1, ?, ?, ?, ?, 'shipment')");
  for (const [c, t] of [['45000000001', 'delivery'], ['45000000002', 'delivery'], ['45000000003', 'delivery'], ['45000000009', 'retirada']]) ins.run(c, ts, ts, t, ts);
  const a = e.criarPessoa(db, { nome: 'Ana' });
  const b = e.criarPessoa(db, { nome: 'Beto' });
  const r = e.pegar(db, a.token, { codigos: ['45000000001', '4500 0000 002', 'naoexiste9', '45000000001'] }, AGORA);
  assert.deepEqual(r.resultado.map((x) => x.situacao), ['ok', 'ok', 'nao_encontrado', 'repetido']);
  assert.equal(e.pegar(db, b.token, { codigo: '45000000001' }, AGORA).resultado[0].situacao, 'com_outro');
  e.marcar(db, a.token, { codigo: '45000000001', status: 'entregue' }, AGORA);
  e.marcar(db, a.token, { codigo: '45000000002', status: 'voltou' }, AGORA);
  const p = e.painelEntregador(db, a.token, AGORA);
  assert.equal(p.semana.entregues, 1);
  assert.equal(p.semana.aReceber, 1.5);

  const conf = e.conferencia(db, '2026-12-19');
  assert.equal(conf.entraram, 3); // retirada não conta
  assert.deepEqual(conf.semEntregador.map((x) => x.codigo), ['45000000003']);
  assert.deepEqual(conf.naoEncontrados.map((x) => x.codigo), ['NAOEXISTE9']);
  assert.equal(conf.voltaram[0].naAgencia, true);
  assert.equal(conf.automatico.entraram, 3);

  e.salvarConfig(db, { valorPacote: '2,00', valorDomingo: '3' });
  const s = e.resumo(db, '2026-12-15', AGORA);
  assert.equal(s.semana.inicio, '2026-12-13'); // domingo
  assert.equal(s.linhas.find((l) => l.nome === 'Ana').aPagar, 2);
  e.marcarPago(db, '2026-12-13', a.id, true);
  assert.ok(e.resumo(db, '2026-12-13', AGORA).linhas.find((l) => l.nome === 'Ana').pagoEm);

  // Financeiro: desconto só quando ligado.
  assert.equal(e.totalMes(db, '2026-12').valor, 2);
  let f = financeiro.resumo(db, '2026-12');
  assert.equal(f.liquido, f.total);
  financeiro.salvarDescontoEntregas(db, true);
  f = financeiro.resumo(db, '2026-12');
  assert.equal(f.liquido, Math.round((f.total - 2) * 100) / 100);

  // Link novo invalida o antigo; excluir desativa.
  const n = e.novoLink(db, a.id);
  assert.throws(() => e.painelEntregador(db, a.token, AGORA), /Link/);
  e.excluirPessoa(db, n.id);
  assert.throws(() => e.painelEntregador(db, n.token || 'x'.repeat(24), AGORA), /Link/);
});
