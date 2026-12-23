'use strict';
const test = require('node:test'); const assert = require('node:assert'); const { openDb } = require('../src/db'); const { conciliar, situacao } = require('../src/conferencia');
const AG = Date.parse('2026-12-22T23:00:00Z');
test('conferência: fecha fantasma, mantém o que o portal tem, não conta dois códigos do mesmo pacote e respeita o recém-chegado', () => {
  const db = openDb(':memory:');
  const ins = db.prepare("INSERT INTO packages (source, code, external_id, first_seen_at, last_updated_at, recebido_em, tipo, active, situacao) VALUES (?,?,?,?,?,?,?,1,'na_agencia')");
  const p = (f, c, e, d, t) => ins.run(f, c, e, d, d, d, t);
  p('shopee', 'BR1A', 'BR1A', '2026-12-20T12:00:00Z', 'drop_off'); p('shopee', 'ETQ1', 'BR1A', '2026-12-20T12:00:00Z', 'drop_off'); // mesmo pacote, dois códigos
  p('shopee', 'BR2F', 'BR2F', '2026-10-31T15:30:00Z', 'drop_off'); p('shopee', 'BR3P', 'BR3P', '2026-11-28T12:00:00Z', 'drop_off');
  p('shopee', 'BR4N', 'BR4N', '2026-12-22T22:57:00Z', 'drop_off'); p('shopee', 'RET1', 'RET1', '2026-12-15T12:00:00Z', 'retirada'); p('ml', '48820516431', null, '2026-12-20T12:00:00Z', 'delivery');
  const r = conciliar(db, 'shopee', [{ tipos: ['drop_off', 'devolucao'], presentes: ['BR1A'], total: 1, perdidos: ['BR3P'] }, { tipos: ['retirada'], presentes: ['RET1'], total: 1 }], AG);
  assert.equal(r.fechados, 2); const v = (c) => db.prepare('SELECT situacao, saida_em FROM packages WHERE code = ?').get(c);
  assert.equal(v('BR1A').situacao, 'na_agencia'); assert.equal(v('ETQ1').situacao, 'na_agencia');
  assert.equal(v('BR2F').situacao, 'enviado'); assert.equal(v('BR2F').saida_em.slice(0, 7), '2026-10', 'não conta como saída de hoje');
  assert.equal(v('BR3P').situacao, 'outro'); assert.equal(v('BR4N').situacao, 'na_agencia'); assert.equal(v('RET1').situacao, 'na_agencia'); assert.equal(v('48820516431').situacao, 'na_agencia');
  assert.ok(situacao(db).find((x) => x.grupo === 'retirada').ok); assert.equal(conciliar(db, 'ml', [{ tipos: ['delivery'], presentes: [] }], AG).fechados, 0, 'o ML tem o próprio caminho');
});
