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
  ach.salvarConfig(db, { ativo: true, intervaloMin: 30, intervaloMax: 30, cupomCada: 2 });
  db.prepare("INSERT OR REPLACE INTO ach_estado (k, v) VALUES ('desdeCupom', '0')").run();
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
  // depois de duas ofertas: cupom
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

test('cupons: Amazon com preço final e Mercado Livre só conferido', () => {
  const c = require('../src/achadinhos-cupons'); const ach = require('../src/achadinhos');
  const x = { asin: 'B0A', title: 'Jarra de vidro', price: { priceToPay: { price: '40.0' }, basisPrice: { price: '100.0' } }, image: { hiRes: { baseUrl: 'https://m.media-amazon.com/images/I/a', extension: 'jpg' } }, coupon: { label: { fragments: [{ text: 'Você paga ' }, { money: { amount: '30' } }] } }, customerReviews: { count: { value: 567 }, rating: { shortDisplayString: '4,5' } } };
  const o = c.doProdutoCupom(x); assert.deepEqual([o.preco, o.preco_de, o.so_cupom, o.desconto, o.nota, o.img], [30, 40, 25, 70, 4.5, 'https://m.media-amazon.com/images/I/a.jpg']); assert.equal(c.amazonVale(o), true);
  assert.equal(c.doProdutoCupom({ ...x, coupon: null }), null); assert.equal(c.amazonVale({ ...o, so_cupom: 5 }), false); assert.equal(c.amazonVale({ ...o, titulo: 'Vinho Tinto 750ml' }), false);
  const agora = Date.parse('2026-12-28T16:00:00Z');
  const n = c.doCupomMl({ campaignId: '1', title: { text: '15% OFF em NIVEA' }, initialSubtitle: { text: 'Em produtos selecionados' }, amount: { minAmount: 'Compra mínima R$ 9,9', capAmount: 'Limite de R$ 100' }, futureCouponInfo: { expiration_date: '2027-01-01T02:59Z' }, items: [{ altText: 'Nivea Milk' }] }, agora);
  assert.deepEqual([n.pct, n.minimo, n.teto, n.lista], [15, 9.9, 100, '']);
  assert.equal(c.confere(n, 17.95, 'por\nR$ 15 com Cupom'), true); assert.equal(c.confere(n, 17.95, 'R$ 12 com Cupom'), false); assert.equal(c.confere(n, 17.95, 'sem nada'), false); assert.equal(c.confere(n, 5, '15% OFF com Cupom'), false);
  const s = c.doCupomMl({ campaignId: 2, title: '20% OFF', subtitle: 'Em produtos de Natura_oficial', amount: { min_amount: 'Compra mínima R$ 49', cap_amount: 'Limite de R$ 70' }, action: { value: 'https://lista.mercadolivre.com.br/_Container_x?coupon_campaign_id=2' }, items: [] }, agora);
  assert.equal(s.titulo, '20% OFF na loja Natura oficial'); assert.equal(c.confere({ ...s, teto: 10 }, 100, 'R$ 90 com cupom'), true);
  const m = c.montarMl(n, { titulo: 'Nivea Milk 400ml', preco: 17.95, conferido: true }, 'https://meli.la/abc', agora); assert.equal(m.validade, '31/12/2026');
  const semPreco = ach.texto(c.montarMl(s, { titulo: 'Perfume', preco: 100 }, 'https://meli.la/def', agora)); assert.ok(!semPreco.includes('De R$')); assert.ok(semPreco.includes('entra sozinho'));
  const t = ach.texto(m); assert.ok(t.includes('*CUPOM MERCADO LIVRE*') && t.includes('De R$ 17,95 por *R$ 15,26* com o cupom') && t.includes('Válido até 31/12/2026') && t.includes('https://meli.la/abc'));
  assert.equal(c.brl(1100.01), 'R$ 1.100,01'); assert.equal(c.brl(2500000), 'R$ 2.500.000,00'); assert.equal(c.brl(889.9), 'R$ 889,90');
});

test('cupons: um a cada N ofertas, sem repetir no mesmo dia, e o manual exige link de afiliado', () => {
  const ach = require('../src/achadinhos'); const db = new (require('node:sqlite').DatabaseSync)(':memory:'); ach.garantir(db);
  const agora = Date.parse('2026-12-28T16:00:00Z'); ach.salvarConfig(db, { ativo: true, intervaloMin: 10, intervaloMax: 10, cupomCada: 2 });
  ach.adicionar(db, Array.from({ length: 12 }, (_, i) => ({ chave: `o${i}`, titulo: `Oferta ${i}`, preco: 10, img: 'https://x/y.jpg', loja: i % 2 ? 'Amazon' : 'Mercado Livre', link: `https://meli.la/o${i}` })));
  ach.adicionar(db, [{ chave: 'cupom:a', tipo: 'cupom', titulo: '10% OFF', loja: 'Amazon', link: 'https://amzn.to/x', vence_em: new Date(agora + 3 * 3600_000).toISOString() }, { chave: 'cupom:velho', tipo: 'cupom', titulo: 'velho', loja: 'Amazon', link: 'https://amzn.to/y', vence_em: new Date(agora - 1000).toISOString() }]);
  const seq = []; for (let i = 0, t = agora; i < 7; i += 1, t += 11 * 60_000) { const p = ach.proximo(db, t); seq.push(p.chave.startsWith('cupom') ? p.chave : 'o'); ach.resultado(db, p.chave, { ok: true }, t); }
  assert.deepEqual(seq, ['cupom:a', 'o', 'o', 'o', 'o', 'o', 'o']);
  assert.throws(() => ach.adicionarCupom(db, { titulo: 'R$ 20 OFF', link: 'https://shopee.com.br/m/cupom' }), /afiliado/); assert.throws(() => ach.adicionarCupom(db, { link: 'https://s.shopee.com.br/abc' }), /Escreva/);
  assert.equal(ach.adicionarCupom(db, { titulo: 'R$ 20 OFF', link: 'https://s.shopee.com.br/abc', codigo: 'NATAL', validade: '2099-01-31' }).novas, 1);
  const c = ach.resumo(db, agora).cupons.find((x) => x.codigo === 'NATAL'); assert.equal(c.validade, '31/01/2099'); assert.equal(c.loja, 'Shopee');
  ach.salvarConfig(db, { cupomCada: 0 }); assert.ok(!ach.proximo(db, agora + 9 * 3600_000 - 3600_000 * 4).chave.startsWith('cupom'));
});
