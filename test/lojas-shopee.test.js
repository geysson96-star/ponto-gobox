'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { criar } = require('../src/lojas-shopee');

function shopeeFalsa() {
  const boosted = new Map(); // item_id -> segundos
  const chamadas = [];
  const fetchFn = async (url, op = {}) => {
    const u = new URL(url); chamadas.push(u.pathname);
    const corpo = op.body ? JSON.parse(op.body) : {};
    const resp = (r) => ({ ok: true, status: 200, json: async () => r });
    switch (u.pathname) {
      case '/api/v2/auth/token/get': return resp({ access_token: 'AT', refresh_token: 'RT', expire_in: 14400 });
      case '/api/v2/auth/access_token/get': return resp({ access_token: 'AT2', refresh_token: 'RT2', expire_in: 14400 });
      case '/api/v2/shop/get_shop_info': return resp({ shop_name: 'GoBox Decor' });
      case '/api/v2/product/get_item_list': return resp({ response: { item: [1, 2, 3, 4, 5, 6, 7].map((item_id) => ({ item_id })), has_next_page: false } });
      case '/api/v2/product/get_item_base_info': return resp({ response: { item_list: u.searchParams.get('item_id_list').split(',').map((id) => ({ item_id: Number(id), item_name: `Produto ${id}`, image: { image_url_list: [] } })) } });
      case '/api/v2/product/get_boosted_list': return resp({ response: { item_list: [...boosted].map(([item_id, cool_down_second]) => ({ item_id, cool_down_second })) } });
      case '/api/v2/product/boost_item': { const ok = corpo.item_id_list.filter(() => boosted.size < 5); ok.forEach((id) => boosted.set(id, 14400)); return resp({ response: { success_list: ok } }); }
      default: return resp({ error: 'error_not_found', message: u.pathname });
    }
  };
  return { fetchFn, boosted, chamadas };
}

test('lojas Shopee: assinatura do link de conexão segue a regra da API v2', () => {
  process.env.SHOPEE_PARTNER_ID = '123'; process.env.SHOPEE_PARTNER_KEY = 'segredo';
  const lj = criar({ dataDir: null, fetchFn: async () => ({}), agora: () => 1_700_000_000_000 });
  const url = new URL(lj.linkConectar('https://x.dev/shopee/callback'));
  const esperado = crypto.createHmac('sha256', 'segredo').update('123/api/v2/shop/auth_partner1700000000').digest('hex');
  assert.equal(url.searchParams.get('sign'), esperado);
  assert.equal(url.searchParams.get('redirect'), 'https://x.dev/shopee/callback');
});

test('lojas Shopee: conecta, lista anúncios e reimpulsiona a fila em rodízio (5 vagas)', async () => {
  process.env.SHOPEE_PARTNER_ID = '123'; process.env.SHOPEE_PARTNER_KEY = 'segredo';
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lj-'));
  const sh = shopeeFalsa();
  let t = Date.now();
  const lj = criar({ dataDir: d, fetchFn: sh.fetchFn, agora: () => t });
  const loja = await lj.concluirConexao('CODE', '999');
  assert.equal(loja.nome, 'GoBox Decor');
  const an = await lj.anuncios('999');
  assert.equal(an.length, 7);
  lj.salvarFila('999', { itens: [1, 2, 3, 4, 5, 6, 7], auto: true });
  assert.equal(await lj.ciclo(), 5);
  assert.equal(sh.boosted.size, 5);
  assert.deepEqual(lj._estado().lojas['999'].fila, [6, 7, 1, 2, 3, 4, 5]);
  // sem vaga livre, não impulsiona
  assert.equal(await lj.ciclo(), 0);
  // 4 h depois as vagas liberam: entram 6 e 7 primeiro
  sh.boosted.clear(); t += 4 * 3600_000 + 1;
  assert.equal(await lj.ciclo(), 5);
  assert.ok(sh.boosted.has(6) && sh.boosted.has(7));
  assert.ok(sh.chamadas.includes('/api/v2/auth/access_token/get'), 'renovou o token vencendo');
  // nada de token na lista pública
  assert.ok(!JSON.stringify(lj.lojas()).includes('RT'));
});

test('lojas Shopee: Partner ID/Key digitados na tela ficam só no S23 e a Key não volta', () => {
  delete process.env.SHOPEE_PARTNER_ID; delete process.env.SHOPEE_PARTNER_KEY; delete process.env.SHOPEE_HOST;
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lj-'));
  const lj = criar({ dataDir: d, fetchFn: async () => ({}) });
  assert.equal(lj.configurado(), false);
  assert.throws(() => lj.configurarApp({ partnerId: 'abc', partnerKey: 'x'.repeat(30) }), /só números/);
  assert.throws(() => lj.configurarApp({ partnerId: '123456', partnerKey: 'curta' }), /incompleta/);
  const info = lj.configurarApp({ partnerId: '123456', partnerKey: 'k'.repeat(40), ambiente: 'teste' });
  assert.equal(info.configurado, true); assert.equal(info.ambiente, 'teste');
  assert.ok(!JSON.stringify(info).includes('kkkk'));
  assert.equal(fs.statSync(path.join(d, 'shopee-app.json')).mode & 0o777, 0o600);
  const de_novo = criar({ dataDir: d, fetchFn: async () => ({}) });
  assert.equal(de_novo.configurado(), true);
  assert.ok(de_novo.linkConectar('https://x.dev/shopee/callback').startsWith('https://partner.test-stable.shopeemobile.com/'));
});
