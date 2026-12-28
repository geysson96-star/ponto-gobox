'use strict';
const test = require('node:test'); const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const robos = require('../src/robos'); const rn = require('../src/robo-numeros'); const pasta = () => fs.mkdtempSync(path.join(os.tmpdir(), 'robos-'));

test('robô novo começa pausado e só responde depois de treinado', () => {
  const d = pasta(); assert.throws(() => robos.criar(d, { nome: '  ' }), /nome/); const { id } = robos.criar(d, { nome: 'Loja' }); assert.equal(robos.um(d, id).ativo, false);
  assert.throws(() => robos.salvar(d, id, { ativo: true }), /Treine o robô/); robos.salvar(d, id, { treino: { sabe: 'Colcha casal R$ 89,90' } }); assert.equal(robos.salvar(d, id, { ativo: true }).ativo, true);
  assert.equal(robos.salvar(d, id, { treino: {} }).ativo, false, 'sem treino, volta a ficar pausado');
  for (let i = 1; i < robos.MAX_ROBOS; i += 1) robos.criar(d, { nome: `R${i}` }); assert.throws(() => robos.criar(d, { nome: 'mais um' }), /Cabem/);
  assert.equal(fs.statSync(path.join(d, 'robos.json')).mode & 0o777, 0o600);
});
test('apagar o robô leva junto a conexão dele, e só a dele', () => {
  const d = pasta(); const a = robos.criar(d, { nome: 'A' }).id; const b = robos.criar(d, { nome: 'B' }).id;
  for (const id of [a, b]) { fs.mkdirSync(path.join(d, robos.pastas(id).sessao)); fs.writeFileSync(path.join(d, robos.pastas(id).status), JSON.stringify({ conectado: true })); }
  assert.deepEqual(rn.extras(d).map((r) => [r.nome, r.conectado]), [['A', true], ['B', true]]); robos.apagar(d, a);
  assert.equal(robos.um(d, a), null); assert.equal(fs.existsSync(path.join(d, robos.pastas(a).sessao)), false); assert.equal(fs.existsSync(path.join(d, robos.pastas(b).sessao)), true);
  for (const ruim of ['../data', 'gobox', '', 'r12345', 'constructor']) assert.throws(() => robos.pastas(ruim), /desconhecido/);
});
test('cada robô responde com o próprio treino; o da empresa soma o treino ao que já sabe', async () => {
  const { openDb } = require('../src/db'); const { responder } = require('../src/atendimento'); const db = openDb(':memory:'); process.env.GEMINI_API_KEY = 'x'; let pedido = ''; let falhas = [];
  const fetchFn = async (url, op) => { const f = falhas.shift(); if (f === 'lento') throw Object.assign(new Error('x'), { name: 'TimeoutError' }); if (f) return { ok: false, status: f, json: async () => ({}) }; pedido = JSON.parse(op.body).systemInstruction.parts[0].text; return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'Vou chamar alguém. [[HUMANO]]' }] } }] }) }; };
  const treino = robos.treinoLimpo({ quem: 'Atendente da loja', sabe: 'Colcha R$ 89,90', perguntas: [{ p: 'tem desconto?', r: '5% no PIX' }, { p: 'vazia', r: '' }] });
  falhas = [429, 'lento']; const r = await responder(db, { mensagem: 'oi', robo: { nome: 'Loja X', treino } }, { fetch: fetchFn }); assert.deepEqual([r.resposta, r.humano], ['Vou chamar alguém.', true]);
  assert.match(pedido, /"Loja X"/); assert.match(pedido, /Colcha R\$ 89,90/); assert.match(pedido, /tem desconto\?\n {2}Resposta certa: 5% no PIX/); assert.doesNotMatch(pedido, /GoBox|vazia|consultarPacote/, 'não mistura com a agência');
  await responder(db, { mensagem: 'oi', robo: { nome: 'Loja X', treino: { ...treino, gobox: true } } }, { fetch: fetchFn }); assert.match(pedido, /agência de pacotes/); assert.match(pedido, /consultarPacote/);
  const d = pasta(); robos.salvar(d, 'gobox', { treino: { sabe: 'Embalagem custa R$ 3' } }); await responder(db, { mensagem: 'oi' }, { fetch: fetchFn, dataDir: d }); assert.match(pedido, /atendente virtual da GoBox/); assert.match(pedido, /Embalagem custa R\$ 3/);
  falhas = [429, 429, 429, 429, 429, 429]; await assert.rejects(responder(db, { mensagem: 'oi' }, { fetch: fetchFn }), /Gemini 429/);
});
