'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const a = require('../src/assistente');

test('assistente: diário, memória e pergunta com os dados do site', async () => {
  const db = openDb(':memory:');
  assert.match(a.descrever('/entregas/config', { valorDomingo: '2' }), /domingo R\$ 2/);
  assert.equal(a.descrever('/assistente/perguntar', {}), null);
  a.registrar(db, 'Mudou algo', 1000); a.registrar(db, 'Mudou algo', 2000);
  assert.equal(a.diario(db).length, 1);
  assert.equal(a.diario(db)[0].vezes, 2);

  process.env.GEMINI_API_KEY = 'teste';
  let pedido = null;
  const tentados = [];
  const fetchFalso = async (url, o) => {
    tentados.push(url);
    if (/gemini-3\.5-flash-lite/.test(url)) return { ok: false, status: 404, json: async () => ({ error: { message: 'no longer available' } }) };
    pedido = { url, corpo: JSON.parse(o.body) }; return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'Certo. [[LEMBRAR: paga os entregadores no sábado]]' }] } }] }) }; };
  const r = await a.perguntar(db, { pergunta: 'lembra que pago no sábado', historico: [{ de: 'voce', texto: 'oi' }, { de: 'assistente', texto: 'olá' }] }, { fetch: fetchFalso });
  assert.equal(r.resposta, 'Certo.');
  assert.deepEqual(a.memoria(db).map((m) => m.texto), ['paga os entregadores no sábado']);
  assert.match(pedido.url, /gemini-3\.5-flash:generateContent$/); // pulou o modelo desligado
  assert.equal(tentados.length, 2);
  assert.equal(pedido.corpo.contents.length, 3);
  assert.match(pedido.corpo.systemInstruction.parts[0].text, /faturamentoMesAtual/);
  delete process.env.GEMINI_API_KEY;
  await assert.rejects(a.perguntar(db, { pergunta: 'oi' }), /chave do Gemini/);
});

test('voz: gera WAV com a voz pedida e pula modelo desligado', async () => {
  process.env.GEMINI_API_KEY = 'teste';
  const urls = [];
  const pcm = Buffer.alloc(4800).toString('base64');
  const f = async (url, o) => {
    urls.push(url);
    if (/3\.8-flash-lite-tts/.test(url)) return { ok: false, status: 404, json: async () => ({}) };
    const corpo = JSON.parse(o.body);
    assert.equal(corpo.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Puck');
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm } }] } }] }) };
  };
  const r = await a.falar({ texto: 'Olá', voz: 'Puck' }, { fetch: f });
  const b = a.audio(r.id);
  assert.equal(b.slice(0, 4).toString(), 'RIFF');
  assert.equal(b.length, 44 + 4800);
  assert.equal(urls.length, 2);
  delete process.env.GEMINI_API_KEY;
});
