'use strict';
const { test } = require('node:test'); const assert = require('node:assert/strict');
const { openDb } = require('../src/db'); const c = require('../src/clientes'); const AGORA = Date.parse('2026-12-23T15:00:00Z');
function base() {
  const db = openDb(':memory:'); const seg = (s) => Date.parse(s) / 1000;
  c.registrar(db, { fonte: 'shopee', itens: [
    { c: 'BR260000000001A', n: 'Lar & Cia  Enxovais', r: seg('2026-12-22T14:00:00Z'), t: 'na_agencia' }, { c: 'br260000000002b', n: 'LAR & CIA ENXOVAIS', r: seg('2026-12-20T14:00:00Z'), s: seg('2026-12-21T12:00:00Z'), t: 'enviado' },
    { c: 'BR260000000003C', n: 'Lar & Cia Enxovais', r: seg('2026-11-28T14:00:00Z'), t: 'perdido' }, { c: 'BR260000000009Z', n: 'Outra Loja', r: seg('2026-12-22T14:00:00Z'), t: 'na_agencia' }, { c: '', n: 'x' }, { c: 'BR260000000010Z', n: '' }] }, AGORA);
  c.registrar(db, { fonte: 'correios', itens: [{ c: 'AN123456789BR', n: 'Lar & Cia Enxovais', r: '2026-12-22T18:00:00Z', t: 'na_agencia' }] }, AGORA);
  return db;
}
test('relatório do cliente: acha a loja por partes do nome e sem acento, junta as empresas e respeita o período', () => {
  const db = base(); const l = c.lojas(db, 'enxóvais lar', AGORA); assert.equal(l.length, 1); assert.equal(l[0].pacotes, 4); assert.deepEqual(l[0].fontes.sort(), ['correios', 'shopee']); assert.deepEqual(c.lojas(db, '%', AGORA), []);
  const r = c.relatorio(db, { loja: 'lar & cia enxovais', de: '2026-12-20', ate: '2026-12-22' }, AGORA); assert.deepEqual(r.totais, { recebidos: 3, coletados: 1, naAgencia: 2, naoLocalizados: 0 }); assert.ok(r.itens.every((i) => i.loja !== 'Outra Loja'));
  assert.equal(c.relatorio(db, { loja: 'lar & cia enxovais', de: '2026-11-01', ate: '2026-12-22' }, AGORA).totais.naoLocalizados, 1); assert.throws(() => c.relatorio(db, { loja: 'x' }), /período/); assert.throws(() => c.relatorio(db, {}), /nome da loja/);
});
test('relatório do cliente: a situação de agora vem da lista de pacotes, e a busca por código mostra o que não achou', () => {
  const db = base(); db.prepare("INSERT INTO packages (source, code, external_id, active, first_seen_at, last_updated_at, situacao, tipo, recebido_em, saida_em) VALUES ('shopee','BR260000000001A',NULL,1,'x','x','enviado','drop_off','2026-12-22T14:00:00Z','2026-12-23T11:00:00.000Z'), ('ml','48800000001',NULL,1,'x','x','na_agencia','delivery','2026-12-22T14:00:00Z',NULL)").run();
  const r = c.relatorio(db, { codigos: 'BR260000000001A, 48800000001\nBR999999999999Z oi' }, AGORA); assert.equal(r.itens[0].situacaoNome, 'Coletado'); assert.equal(r.itens[0].saidaEm, '2026-12-23T11:00:00.000Z'); assert.equal(r.itens[1].fonte, 'Mercado Livre'); assert.deepEqual(r.faltam, ['BR999999999999Z']); assert.equal(r.loja, 'Lar & Cia Enxovais');
});
test('relatório do cliente: gera o PDF, com várias páginas quando precisa, e um nome de arquivo limpo', async () => {
  const db = openDb(':memory:'); c.registrar(db, { fonte: 'shopee', itens: Array.from({ length: 130 }, (_, i) => ({ c: `BR26${String(i).padStart(11, '0')}`, n: 'Confecções São João', r: AGORA / 1000 - i * 600, t: i % 3 ? 'enviado' : 'na_agencia', s: AGORA / 1000 })) }, AGORA);
  const r = c.relatorio(db, { loja: 'confeccoes sao joao', de: '2026-12-20', ate: '2026-12-23' }, AGORA); assert.equal(r.itens.length, 130); const b = await c.pdfEmOutraLinha(r); assert.equal(b.toString('latin1', 0, 5), '%PDF-'); assert.ok((b.toString('latin1').match(/\/Type \/Page\b/g) || []).length >= 3); assert.equal(c.arquivo(r), 'GoBox - Confeccoes Sao Joao 2026-12-20 a 2026-12-23.pdf');
});
