'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { criar } = require('../src/instagram');

function montar({ humano = false, falhaEnvio = false } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-'));
  const enviados = [];
  let t = Date.now();
  const fetchFn = async (url, op = {}) => {
    if (url.includes('/messages')) {
      if (falhaEnvio) return { ok: false, status: 400, json: async () => ({ error: { message: 'x' } }) };
      enviados.push(JSON.parse(op.body)); return { ok: true, status: 200, json: async () => ({}) };
    }
    if (url.includes('refresh_access_token')) return { ok: true, status: 200, json: async () => ({ access_token: 'NOVO' }) };
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const atendimento = { responder: async (db, { mensagem }) => ({ resposta: `R: ${mensagem}`, humano }) };
  const ig = criar({ db: null, dataDir: d, atendimento, fetchFn, agora: () => t });
  return { ig, enviados, avancar: (ms) => { t += ms; }, d };
}
const evento = (texto, eco = false) => ({ object: 'instagram', entry: [{ id: 'CONTA', messaging: [eco ? { sender: { id: 'CONTA' }, recipient: { id: 'C1' }, message: { is_echo: true, text: texto } } : { sender: { id: 'C1' }, recipient: { id: 'CONTA' }, message: { text: texto } }] }] });

test('instagram: responde o cliente e pausa quando o dono responde pelo app', async () => {
  process.env.IG_TOKEN = 'TK';
  const { ig, enviados, avancar } = montar();
  assert.equal(await ig.receber(evento('tem pacote?')), 1);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].recipient.id, 'C1');
  assert.equal(enviados[0].message.text, 'R: tem pacote?');
  // eco do próprio robô (até 30 s) não pausa
  await ig.receber(evento('R: tem pacote?', true));
  await ig.receber(evento('e o horário?'));
  assert.equal(enviados.length, 2);
  // o dono respondeu pelo app: 2 h sem robô
  avancar(60_000);
  await ig.receber(evento('oi, é o Geysson', true));
  await ig.receber(evento('obrigado'));
  assert.equal(enviados.length, 2);
  avancar(2 * 3600_000 + 1);
  await ig.receber(evento('voltei'));
  assert.equal(enviados.length, 3);
});

test('instagram: pedido de atendente pausa e erro de envio fica registrado', async () => {
  process.env.IG_TOKEN = 'TK';
  const a = montar({ humano: true });
  await a.ig.receber(evento('quero falar com alguém'));
  await a.ig.receber(evento('alô?'));
  assert.equal(a.enviados.length, 1);
  assert.equal(a.ig.situacao().pausadas, 1);
  const b = montar({ falhaEnvio: true });
  await b.ig.receber(evento('oi'));
  assert.match(b.ig.situacao().erro, /recusou/);
});

test('instagram: verificação da Meta, assinatura e renovação do token', async () => {
  process.env.IG_TOKEN = 'IGTK'; process.env.IG_VERIFY_TOKEN = 'v1'; process.env.IG_APP_SECRET = 's';
  const { ig } = montar();
  assert.equal(ig.verificar({ 'hub.mode': 'subscribe', 'hub.verify_token': 'v1', 'hub.challenge': '42' }), '42');
  assert.equal(ig.verificar({ 'hub.mode': 'subscribe', 'hub.verify_token': 'x', 'hub.challenge': '42' }), null);
  const raw = Buffer.from('{"a":1}');
  const sig = 'sha256=' + require('crypto').createHmac('sha256', 's').update(raw).digest('hex');
  assert.equal(ig.assinaturaOk(raw, sig), true);
  assert.equal(ig.assinaturaOk(raw, 'sha256=00'), false);
  assert.equal(await ig.renovar(), true);
  assert.equal(ig._estado().token, 'NOVO');
  delete process.env.IG_APP_SECRET; delete process.env.IG_VERIFY_TOKEN;
});
