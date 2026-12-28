'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { decidir, PORTAIS } = require('../src/abas-portais');

const aba = (id, extra = {}) => { const p = PORTAIS.find((x) => x.id === id); return { id: 'T' + id, url: p.url, href: p.url, respondeu: true, ...extra }; };
const todas = (troca = {}) => PORTAIS.map((p) => aba(p.id, troca[p.id]));

test('tudo aberto e respondendo: não mexe em nada', () => {
  const d = decidir(todas(), {});
  assert.deepEqual(d.acoes, []);
  assert.deepEqual(d.situacao, { shopee: 'ok', ml: 'ok', sacas: 'ok', correios: 'ok' });
});
test('aba presa na página "sem internet" volta para o portal', () => {
  const d = decidir(todas({ shopee: { href: 'chrome-error://chromewebdata/' }, ml: { href: 'chrome-error://chromewebdata/' } }), {});
  assert.deepEqual(d.acoes.map((a) => [a.tipo, a.portal]), [['recarregar', 'shopee'], ['recarregar', 'ml']]);
  assert.equal(d.situacao.shopee, 'sem_internet');
});
test('tela de login não é recarregada nem ganha outra aba', () => {
  const d = decidir([aba('shopee'), aba('ml'), aba('sacas'), { id: 'C', url: 'https://auth.correios.com.br/login?x=1', href: 'https://auth.correios.com.br/login?x=1', respondeu: true }], {});
  assert.deepEqual(d.acoes, []);
  assert.equal(d.situacao.correios, 'login');
});
test('aba fechada é reaberta uma vez, sem abrir várias', () => {
  const m = {}; const abas = todas().filter((a) => a.id !== 'Tml');
  assert.deepEqual(decidir(abas, m, 1e12).acoes, [], 'confirma na passada seguinte: o navegador pode estar só abrindo');
  assert.deepEqual(decidir(abas, m, 1e12 + 120_000).acoes.map((a) => a.tipo), ['abrir']);
  assert.deepEqual(decidir(abas, m, 1e12 + 240_000).acoes, []);
});
test('aba travada só é trocada depois de 3 vezes sem responder', () => {
  const m = {}; const abas = todas({ ml: { respondeu: false, href: '' } });
  assert.equal(decidir(abas, m).acoes.length, 0);
  assert.equal(decidir(abas, m).acoes.length, 0);
  assert.deepEqual(decidir(abas, m).acoes.map((a) => [a.tipo, a.portal]), [['trocar', 'ml']]);
  assert.equal(decidir(todas(), m).acoes.length, 0);
});

test('aba repetida fecha na segunda passada; a do login e a outra página do portal ficam', () => {
  const m = {}; const dupla = { ...aba('shopee'), id: 'D' }; const outra = { ...aba('shopee'), id: 'O', href: 'https://sp.spx.shopee.com.br/outra-tela' };
  assert.deepEqual(decidir([...todas(), dupla, outra], m, 1e12).acoes, []);
  assert.deepEqual(decidir([...todas(), dupla, outra], m, 1e12 + 120_000).acoes, [{ tipo: 'fechar', id: 'D', portal: 'shopee' }]);
});
test('aba leve vai para a frente depois de 10 min sem uso; com alguém usando, não mexe', () => {
  const passar = (extra) => { const m = {}; const l = () => todas({ shopee: { visivel: true, ...extra } }); decidir(l(), m, 1e12); return decidir(l(), m, 1e12 + 11 * 60_000).acoes.map((a) => a.tipo); };
  assert.deepEqual(passar({}), ['ativar']); assert.deepEqual(passar({ emUso: true }), []); assert.deepEqual(passar({ usoEm: 1e12 + 9 * 60_000 }), []);
  const m = {}; const am = { id: 'AM', url: 'https://www.amazon.com.br/deals', href: 'https://www.amazon.com.br/deals', respondeu: true }; decidir([...todas(), am], m, 1e12);
  assert.deepEqual(decidir([...todas(), am], m, 1e12 + 5 * 60_000).acoes, []); assert.deepEqual(decidir([...todas(), am], m, 1e12 + 11 * 60_000).acoes.map((a) => [a.tipo, a.id]), [['fechar', 'AM']]);
});
test('o login da Central do Vendedor não conta como login do SPX', () => {
  const { decidir } = require('../src/abas-portais'); const a = (id, url) => ({ id, url, href: url, respondeu: true });
  const d = decidir([a('1', 'https://sp.spx.shopee.com.br/order-management/drop-off'), a('2', 'https://accounts.shopee.com.br/seller/login?next=x')], {}, 1); assert.equal(d.situacao.shopee, 'ok');
  assert.equal(decidir([a('1', 'https://accounts.shopee.com.br/authenticate/login')], {}, 1).situacao.shopee, 'login');
});
