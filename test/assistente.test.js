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

// WAV como o Gemini manda agora: um bloco de dados depois do som. Tocado como som, ele vira chiado no fim da fala.
function wavDoGemini(som, { taxa = 24000, canais = 1, antes = false } = {}) {
  const bloco = (n, b) => { const h = Buffer.alloc(8); h.write(n, 0, 'latin1'); h.writeUInt32LE(b.length, 4); return Buffer.concat([h, b, Buffer.alloc(b.length % 2)]); };
  const f = Buffer.alloc(16); f.writeUInt16LE(1, 0); f.writeUInt16LE(canais, 2); f.writeUInt32LE(taxa, 4); f.writeUInt32LE(taxa * 2 * canais, 8); f.writeUInt16LE(2 * canais, 12); f.writeUInt16LE(16, 14);
  const lixo = bloco('C2PA', Buffer.from(Array.from({ length: 7001 }, (_, i) => (i * 197 + 31) % 256))); const c = Buffer.concat([Buffer.from('WAVE'), bloco('fmt ', f), ...(antes ? [lixo] : []), bloco('data', som), lixo]); const h = Buffer.alloc(8); h.write('RIFF'); h.writeUInt32LE(c.length, 4); return Buffer.concat([h, c]);
}
test('voz: do WAV do Gemini só toca o som, sem o bloco de dados que virava chiado', async () => {
  process.env.GEMINI_API_KEY = 'teste'; const n = 24000; const som = Buffer.alloc(n * 2); for (let i = 0; i < n; i += 1) som.writeInt16LE(Math.round(9000 * Math.sin(i / 9)), i * 2);
  const est = Buffer.alloc(n * 4); for (let i = 0; i < n; i += 1) { som.copy(est, i * 4, i * 2, i * 2 + 2); est.writeInt16LE(77, i * 4 + 2); }
  for (const [dado, taxa] of [[wavDoGemini(som), 24000], [wavDoGemini(som, { antes: true, taxa: 16000 }), 16000], [wavDoGemini(est, { canais: 2 }), 24000], [som, 24000]]) {
    const r = await a.falar({ texto: 'Olá', voz: 'Kore' }, { fetch: async () => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: dado.toString('base64') } }] } }] }) }) });
    const w = a.audio(r.id); assert.equal(w.readUInt32LE(24), taxa); assert.equal(w.length - 44, som.length, 'nem um byte a mais'); assert.equal(w.toString('latin1').includes('C2PA'), false);
    for (let i = 2000; i < 20000; i += 1777) assert.equal(w.readInt16LE(44 + i * 2), som.readInt16LE(i * 2)); assert.ok(Math.abs(w.readInt16LE(w.length - 2)) < 40, 'termina em silêncio');
  }
});

test('ouvido: devolve o que foi dito, avisa quando não há fala e recusa o que não é áudio', async () => {
  process.env.GEMINI_API_KEY = 'teste'; const som = wavDoGemini(Buffer.alloc(6000)); let corpo; const f = (t) => async (u, o) => { corpo = JSON.parse(o.body); return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: t }] } }] }) }; };
  assert.equal((await a.transcrever(som, { fetch: f('Quantos pacotes tem na agência?\n') })).texto, 'Quantos pacotes tem na agência?'); assert.equal(corpo.contents[0].parts[1].inlineData.mimeType, 'audio/wav');
  assert.equal((await a.transcrever(som, { fetch: f('SEM FALA.') })).texto, ''); await assert.rejects(a.transcrever(Buffer.alloc(5000)), /Não chegou som/); await assert.rejects(a.transcrever({}), /Não chegou som/);
});
