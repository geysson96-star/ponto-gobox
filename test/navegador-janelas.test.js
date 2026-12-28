'use strict';
// "Entrar com o Google": o site abre uma janela separada. A tela ao vivo tem de ir para ela e voltar quando ela fecha.
const test = require('node:test'); const assert = require('node:assert'); const http = require('node:http'); const { EventEmitter } = require('node:events'); const { WebSocketServer } = require('ws');

test('a tela ao vivo segue a janela de login e volta para a página que a abriu', async (t) => {
  const abas = [{ id: 'LOJA', type: 'page', title: 'Loja', url: 'https://shopee.com.br/buyer/login' }]; const donas = {}; const conexoes = {}; let geral = null; const pedidos = []; const frente = [];
  const porta = () => servidor.address().port; const lista = () => abas.map((a) => ({ ...a, webSocketDebuggerUrl: `ws://127.0.0.1:${porta()}/pagina/${a.id}` }));
  const servidor = http.createServer((q, r) => {
    r.setHeader('content-type', 'application/json'); if (q.url.startsWith('/json/new')) pedidos.push(decodeURIComponent(q.url.split('?')[1]));
    r.end(JSON.stringify(q.url === '/json/version' ? { webSocketDebuggerUrl: `ws://127.0.0.1:${porta()}/geral` } : lista()));
  });
  const wss = new WebSocketServer({ server: servidor }); const info = (a) => ({ targetId: a.id, type: 'page', url: a.url, openerId: donas[a.id] });
  const fecharAba = (id) => { abas.splice(abas.findIndex((a) => a.id === id), 1); if (conexoes[id]) conexoes[id].close(); if (geral) geral.send(JSON.stringify({ method: 'Target.targetDestroyed', params: { targetId: id } })); };
  wss.on('connection', (c, q) => {
    const id = q.url.split('/')[2]; if (id) conexoes[id] = c; else geral = c;
    c.on('message', (m) => {
      const d = JSON.parse(m); if (id && d.method === 'Page.bringToFront') frente.push(id); if (!id) { for (const a of abas) c.send(JSON.stringify({ method: 'Target.targetCreated', params: { targetInfo: info(a) } })); }
      if (d.method === 'Page.close') { fecharAba(id); return; } // aba fechada não responde: ninguém pode ficar esperando
      c.send(JSON.stringify({ id: d.id, result: d.method === 'Page.getNavigationHistory' ? { currentIndex: 0, entries: [{ id: 1 }] } : {} }));
    });
  });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok)); process.env.NAVEGADOR_PORTA = String(porta());
  const { sessao } = require('../src/navegador-ao-vivo');
  const cliente = new EventEmitter(); const veio = []; Object.assign(cliente, { readyState: 1, bufferedAmount: 0, close() {}, send(x, o, f) { if (typeof x === 'string') veio.push(JSON.parse(x)); if (typeof f === 'function') f(); } });
  t.after(() => { cliente.emit('close'); for (const c of wss.clients) c.terminate(); servidor.close(); });
  const manda = (o) => cliente.emit('message', Buffer.from(JSON.stringify(o)), false);
  const abriu = async (id) => { for (let i = 0; i < 100; i += 1) { const u = veio.filter((x) => x.t === 'aberta').at(-1); if (u && u.id === id) return u; await new Promise((r) => setTimeout(r, 40)); } throw new Error(`não abriu ${id}: ${JSON.stringify(veio)}`); };
  const nasce = (id, dona) => { donas[id] = dona; const a = { id, type: 'page', title: 'Google', url: 'https://accounts.google.com/v3/signin/accountchooser' }; abas.unshift(a); geral.send(JSON.stringify({ method: 'Target.targetCreated', params: { targetInfo: info(a) } })); };
  sessao(cliente);

  // O portal deslogado é reaproveitado: não abre mais uma aba a cada visita.
  manda({ t: 'lugar', id: 'afiliado-shopee', area: { w: 1280, h: 800 } }); assert.equal((await abriu('LOJA')).mae, null); assert.deepEqual(pedidos, []);
  nasce('OUTRA', 'NINGUEM'); nasce('GOOGLE', 'LOJA'); const j = await abriu('GOOGLE'); assert.equal(j.mae, 'Loja'); assert.equal(j.nome, 'Conta Google');
  // Quem sai e volta ao mesmo lugar cai na janela que ficou esperando.
  manda({ t: 'aba', id: 'LOJA' }); await abriu('LOJA'); manda({ t: 'lugar', id: 'afiliado-shopee' }); await abriu('GOOGLE');
  // O robô das ofertas pôs outra aba na frente: a do login volta, senão a imagem congela.
  const antes = frente.length; conexoes.GOOGLE.send(JSON.stringify({ method: 'Page.screencastVisibilityChanged', params: { visible: false } })); await new Promise((r) => setTimeout(r, 600)); assert.deepEqual(frente.slice(antes), ['GOOGLE']);
  // Entrou: o site fecha a janela sozinho.
  fecharAba('GOOGLE'); assert.equal((await abriu('LOJA')).mae, null);
  // "Voltar" no começo da janela e o botão "Fechar janela" também levam de volta.
  nasce('G2', 'LOJA'); await abriu('G2'); manda({ t: 'voltar' }); await abriu('LOJA');
  nasce('G3', 'LOJA'); await abriu('G3'); manda({ t: 'fecharJanela' }); await abriu('LOJA');
  assert.ok(!veio.some((x) => x.t === 'erro'), JSON.stringify(veio.filter((x) => x.t === 'erro'))); assert.ok(!veio.some((x) => x.id === 'OUTRA'), 'janela de outra página não toma a tela');
});
