'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const ach = require('../src/achadinhos');

const CSV = `\uFEFFID do Item,Nome do Item,Preço,Vendas,Nome da Loja,Taxa de Comissão,Comissão,Link do produto,Link de Oferta,Desconto,Imagem,Marketplace,Tipo,Cupom,Validade
ml:MLB1,Jogo De Lençol Queen,32.90,+1000,Mercado Livre,12%,,https://meli.la/a,https://meli.la/a,34%,https://http2.mlstatic.com/a.webp,Mercado Livre,oferta,,
shein:2,Sachê Perfumado,9.86,400+ vendidos,SHEIN,,,https://onelink.shein.com/x?ismg_ol=A_01_KOC-C,https://onelink.shein.com/x?ismg_ol=A_01_KOC-C,10%,https://img.ltwebstatic.com/b.webp,Shein,oferta,,
cupom:shein:46P,Cupom de 50%,,,SHEIN,,,,https://onelink.shein.com/c?ismg_ol=B_01_KOC-C,50%,,Shein,cupom,46P9854,`;

test('achadinhos: lê planilha, escolhe as melhores alternando lojas e respeita intervalo e horário', () => {
  const db = new DatabaseSync(':memory:');
  const lidas = ach.lerPlanilha(CSV);
  assert.equal(lidas.length, 3);
  assert.equal(ach.adicionar(db, lidas).novas, 3);
  assert.equal(ach.adicionar(db, ach.lerPlanilha('https://amzn.to/abc\nhttps://meli.la/zzz')).novas, 2);
  const dez = Date.parse('2026-12-21T13:00:00Z'); // 10h na Bahia
  assert.equal(ach.proximo(db, dez), null); // desligado
  ach.salvarConfig(db, { ativo: true, intervaloMin: 30, intervaloMax: 30, cupomHoras: [12] });
  const a = ach.proximo(db, dez);
  assert.ok(a && a.texto.includes('🔥'));
  assert.equal(a.grupo, '120363431704608762@g.us');
  assert.equal(ach.proximo(db, dez), null); // já tem um em envio
  ach.resultado(db, a.chave, { ok: true }, dez);
  assert.equal(ach.proximo(db, dez + 10 * 60_000), null); // antes de 30 min
  const b = ach.proximo(db, dez + 31 * 60_000);
  assert.ok(b);
  assert.notEqual(b.loja, a.loja); // alterna a loja
  ach.resultado(db, b.chave, { ok: true }, dez + 31 * 60_000);
  // meio-dia: cupom
  const meioDia = Date.parse('2026-12-21T15:05:00Z');
  const c = ach.proximo(db, meioDia);
  assert.ok(c.texto.includes('CUPOM'));
  ach.resultado(db, c.chave, { ok: true }, meioDia);
  // à noite, fora do horário
  assert.equal(ach.proximo(db, Date.parse('2026-12-22T02:00:00Z')), null);
  const r = ach.resumo(db, meioDia);
  assert.equal(r.postadosHoje, 3);
});

test('achadinhos: só entra e só sai link de afiliado que paga', () => {
  const a = require('../src/achadinhos');
  assert.equal(a.linkDeAfiliado('https://meli.la/139kwcH'), true);
  assert.equal(a.linkDeAfiliado('https://s.shopee.com.br/7pvliuivEI'), true);
  assert.equal(a.linkDeAfiliado('https://www.amazon.com.br/dp/B0X?tag=achadinh07e7d-20'), true);
  assert.equal(a.linkDeAfiliado('https://www.amazon.com.br/dp/B0X?tag=outra-20'), false);
  assert.equal(a.linkDeAfiliado('https://www.amazon.com.br/dp/B0X'), false);
  assert.equal(a.linkDeAfiliado('https://onelink.shein.com/63/abc?ismg_ol=XYZ_01_KOC-C'), true);
  assert.equal(a.linkDeAfiliado('https://shopee.com.br/produto-i.1.2'), false);
  assert.equal(a.linkDeAfiliado('https://www.mercadolivre.com.br/p/MLB123'), false);
});

test('Shopee pediu verificação de tráfego: o robô para por 1 dia em vez de insistir', async () => {
  const db = require('../src/db').openDb(':memory:'); let vezes = 0; const pagina = { url: () => 'https://shopee.com.br/verify/traffic', goto: async () => {}, waitForTimeout: async () => {}, evaluate: async () => ({ erro: 'x' }), close: async () => {} };
  const abrirNavegador = async () => { vezes += 1; return { contexts: () => [{ pages: () => [], newPage: async () => pagina }], close: async () => {} }; };
  await assert.rejects(ach.buscarShopeePeloPortal(db, { abrirNavegador }, 1e12), /barrou o robô/); assert.deepEqual(await ach.buscarShopeePeloPortal(db, { abrirNavegador }, 1e12 + 23 * 3600e3), { novas: 0, pausada: true }); assert.equal(vezes, 1);
  await assert.rejects(ach.buscarShopeePeloPortal(db, { abrirNavegador }, 1e12 + 25 * 3600e3)); assert.equal((await ach.buscarShopeePeloPortal(db, { abrirNavegador }, 1e12 + 90 * 3600e3)).pausada, true);
});
