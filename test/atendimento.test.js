'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const at = require('../src/atendimento');

test('atendimento: acha o código, mostra só a situação pública e pede atendente', async () => {
  const db = openDb(':memory:');
  const ts = new Date().toISOString();
  db.prepare("INSERT INTO packages (source, code, active, first_seen_at, last_updated_at, situacao, tipo, recebido_em) VALUES ('shopee', 'BR2612345678901', 1, ?, ?, 'na_agencia', 'retirada', ?)").run(ts, ts, ts);
  assert.deepEqual(at.codigosDo('meu pacote é br 2612345678901, chegou?'), ['BR2612345678901']);
  assert.equal(at.situacaoPacote(db, 'BR2612345678901').naAgencia, true);
  assert.equal(at.situacaoPacote(db, 'BR0000000000000').encontrado, false);

  process.env.GEMINI_API_KEY = 'teste';
  let sistema = '';
  const fetchFalso = async (url, o) => { sistema = JSON.parse(o.body).systemInstruction.parts[0].text; return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'Vou chamar um atendente. [[HUMANO]]' }] } }] }) }; };
  const r = await at.responder(db, { mensagem: 'quero falar com uma pessoa sobre BR2612345678901' }, { fetch: fetchFalso });
  assert.equal(r.humano, true);
  assert.equal(r.resposta, 'Vou chamar um atendente.');
  assert.match(sistema, /BR2612345678901/);
  const info = JSON.parse(sistema.slice(sistema.indexOf('INFORMAÇÕES:\n') + 13));
  assert.deepEqual(Object.keys(info).sort(), ['agora', 'avisoDoSite', 'calendario', 'diasFechados', 'endereco', 'horario', 'links', 'mapa', 'nomeDoCliente', 'pacotes']); // só dados públicos
  delete process.env.GEMINI_API_KEY;
});
