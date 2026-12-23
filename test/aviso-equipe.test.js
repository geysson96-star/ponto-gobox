'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const at = require('../src/atencao');
const eq = require('../src/aviso-equipe');

test('resumo dos colaboradores: monta ML e Shopee e manda uma vez por dia na hora marcada', () => {
  const db = new DatabaseSync(':memory:');
  const t = (h) => Date.parse(`2026-12-21T${String(h + 3).padStart(2, '0')}:00:00Z`); // hora da Bahia
  at.registrar(db, { fonte: 'ml', itens: [
    { codigo: '48805223432', tipo: 'delivery', status: 'Para distribuir (ainda não saiu em rota)', recebidoEm: '2026-12-20T14:00:00Z' },
    { codigo: '48655973690', tipo: 'delivery', status: 'Voltou da rota (nova tentativa)', recebidoEm: '2026-12-17T14:00:00Z' },
    { codigo: '48758484050', tipo: 'delivery', status: 'Para reportar (vencido)' }
  ] }, t(8));
  at.registrar(db, { fonte: 'shopee', itens: [{ codigo: 'BR2600000001', tipo: 'retirada', status: '4º lembrete enviado' }] }, t(8));
  const [ml, sp] = eq.montar(db, t(8));
  assert.match(ml, /Para distribuir \(1\)[\s\S]*48805223432 · chegou 20\/12/);
  assert.match(ml, /Nova tentativa \(1\)[\s\S]*48655973690/);
  assert.match(ml, /Reportar \(vencidos\) \(1\)/);
  assert.match(sp, /Retirada vencida \(1\)[\s\S]*BR2600000001/);

  assert.equal(eq.proximo(db, t(9)), null, 'desligado não manda');
  eq.salvarConfig(db, { ativo: true, hora: 9 });
  assert.equal(eq.proximo(db, t(8)), null, 'antes da hora não manda');
  assert.equal(eq.proximo(db, t(13)), null, 'fora da janela (ligado à tarde) não manda');
  const a = eq.proximo(db, t(9));
  assert.equal(a.grupo, 'GoBox_Colaboradores');
  assert.equal(a.mensagens.length, 2);
  assert.equal(eq.proximo(db, t(9) + 60_000), null, 'enviando: não repete');
  eq.resultado(db, a.id, { ok: true }, t(9));
  assert.equal(eq.proximo(db, t(10)), null, 'já foi hoje');
  eq.enviarAgora(db);
  const m = eq.proximo(db, t(10));
  assert.ok(m && m.id.startsWith('manual-'));
  eq.resultado(db, m.id, { ok: true }, t(10));
  assert.equal(eq.proximo(db, t(11)), null);
  assert.ok(eq.proximo(db, t(9) + 86400_000), 'no dia seguinte manda de novo');
});
test('segundo envio no dia avisa que substitui o anterior e pode mandar só uma lista', () => {
  const db = require('../src/db').openDb(':memory:'); const a = require('../src/aviso-equipe'); const t = Date.parse('2026-12-23T14:05:00Z');
  a.enviarAgora(db); const p = a.proximo(db, t); assert.equal(p.mensagens.length, 2); assert.doesNotMatch(p.mensagens[0], /ATUALIZADA/); a.resultado(db, '2026-12-23', { ok: true }, t);
  a.enviarAgora(db, { so: 'ml' }); const q = a.proximo(db, t + 60_000); assert.equal(q.mensagens.length, 1); assert.match(q.mensagens[0], /^\*LISTA ATUALIZADA às 11:06\*\n.*\n\n\*Mercado Livre/); a.resultado(db, q.id, { ok: true }, t + 60_000);
  assert.equal(a.proximo(db, t + 120_000), null, 'manda uma vez só');
});
