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

test('lojas Shopee: venda nova manda aviso no celular uma vez só (pedidos antigos não avisam)', async () => {
  process.env.SHOPEE_PARTNER_ID = '123'; process.env.SHOPEE_PARTNER_KEY = 'segredo'; delete process.env.SHOPEE_HOST;
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lj-'));
  fs.writeFileSync(path.join(d, 'monitor.json'), JSON.stringify({ topico: 'gobox-teste' }));
  let pedidos = ['ANTIGO1'];
  const avisos = [];
  const fetchFn = async (url, op = {}) => {
    const u = new URL(url);
    const resp = (r) => ({ ok: true, status: 200, json: async () => r });
    if (u.hostname === 'ntfy.sh') { avisos.push({ titulo: Buffer.from(op.headers.Title.slice(10, -2), 'base64').toString(), corpo: op.body }); return resp({}); }
    switch (u.pathname) {
      case '/api/v2/auth/token/get': return resp({ access_token: 'AT', refresh_token: 'RT', expire_in: 14400 });
      case '/api/v2/shop/get_shop_info': return resp({ shop_name: 'GoBox Decor' });
      case '/api/v2/order/get_order_list': return resp({ response: { order_list: pedidos.map((order_sn) => ({ order_sn })), more: false } });
      case '/api/v2/order/get_order_detail': return resp({ response: { order_list: u.searchParams.get('order_sn_list').split(',').map((sn) => ({ order_sn: sn, total_amount: 59.9, item_list: [{ item_name: 'Jogo de cama', model_quantity_purchased: 2 }] })) } });
      default: return resp({ error: 'x', message: u.pathname });
    }
  };
  let t = Date.now();
  const lj = criar({ dataDir: d, fetchFn, agora: () => t });
  await lj.concluirConexao('CODE', '999');
  assert.equal(await lj.vendas(), 0, 'primeira olhada só marca o que já existia');
  assert.equal(avisos.length, 0);
  pedidos = ['ANTIGO1', 'NOVO1']; t += 180_000;
  assert.equal(await lj.vendas(), 1);
  assert.equal(avisos.length, 1);
  assert.match(avisos[0].titulo, /Venda na Shopee — GoBox Decor/);
  assert.match(avisos[0].corpo, /2× Jogo de cama/);
  t += 180_000;
  assert.equal(await lj.vendas(), 0, 'não repete o mesmo pedido');
  assert.equal(lj.lojas()[0].vendasHoje.qtd, 1);
});

test('loja pela Central do Vendedor: entra sozinha com todos os anúncios e reveza 5 vagas', async () => {
  const { criar } = require('../src/lojas-shopee');
  let t = 1_000_000;
  const feitos = [];
  const central = {
    identificar: async () => ({ shopId: '777', nome: 'GoBox' }),
    produtos: async () => [1, 2, 3, 4, 5, 6, 7].map((id) => ({ id, nome: `P${id}`, imagem: '', preco: 10, estoque: 1 })),
    impulsionados: async () => new Map(),
    impulsionar: async (sessao, ids) => { feitos.push([sessao, ...ids]); return { ok: ids, falhas: [] }; },
    adicionandoAgora: () => false
  };
  const lj = criar({ dataDir: null, agora: () => t, central });
  const loja = await lj.verificarCentral();
  assert.equal(loja.id, '777');
  assert.equal(loja.via, 'central');
  assert.equal(await lj.ciclo(), 5);
  assert.deepEqual(feitos[0], ['principal', 1, 2, 3, 4, 5]);
  // dentro das 4 h as vagas seguem ocupadas (registro local)
  t += 3600_000; assert.equal(await lj.ciclo(), 0);
  // passou 4 h: os próximos da fila (6, 7) entram primeiro
  t += 3 * 3600_000 + 1000; await lj.ciclo();
  assert.deepEqual(feitos[1].slice(1, 3), [6, 7]);
  const an = await lj.anuncios('777');
  assert.equal(an.length, 7);
});

test('loja da Central: avisa quando desconecta, lembra a cada 6 h e avisa quando volta', async () => {
  const fs2 = require('fs'); const os2 = require('os'); const path2 = require('path');
  const { criar } = require('../src/lojas-shopee');
  const dir = fs2.mkdtempSync(path2.join(os2.tmpdir(), 'lj-'));
  fs2.writeFileSync(path2.join(dir, 'monitor.json'), JSON.stringify({ topico: 'teste' }));
  let t = 1_000_000; let fora = false; const avisos = [];
  const fetchFn = async (url, op) => { avisos.push(Buffer.from(op.headers.Title.slice(10, -2), 'base64').toString()); return { json: async () => ({}) }; };
  const central = {
    identificar: async () => ({ shopId: '9', nome: 'Loja X' }),
    produtos: async () => { if (fora) throw Object.assign(new Error('saiu'), { desconectada: true }); return [{ id: 1 }]; },
    impulsionados: async () => new Map([[1, { restaSeg: 100 }]]),
    impulsionar: async () => ({ ok: [], falhas: [] }), status: async () => ({}), adicionandoAgora: () => false
  };
  const lj = criar({ dataDir: dir, agora: () => t, central, fetchFn });
  await lj.ciclo(); assert.equal(avisos.length, 0);
  fora = true; await lj.ciclo(); assert.match(avisos[0], /desconectou/);
  t += 3600_000; await lj.ciclo(); assert.equal(avisos.length, 1);
  t += 6 * 3600_000; await lj.ciclo(); assert.equal(avisos.length, 2);
  fora = false; await lj.ciclo(); assert.match(avisos[2], /voltou/);
});
