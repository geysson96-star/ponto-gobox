'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const m = require('../src/robo-mensagens');

test('robô: entende texto, legenda, botão, áudio e foto; ignora figurinha e reação', () => {
  assert.deepEqual(m.ler({ conversation: ' oi ' }), { tipo: 'texto', texto: 'oi' });
  assert.equal(m.ler({ extendedTextMessage: { text: 'BR123' } }).texto, 'BR123');
  assert.equal(m.ler({ imageMessage: { caption: 'chegou?' } }).tipo, 'texto');
  assert.equal(m.ler({ templateButtonReplyMessage: { selectedDisplayText: 'Sim' } }).texto, 'Sim');
  assert.deepEqual(m.ler({ audioMessage: { seconds: 7 } }), { tipo: 'audio', texto: '', segundos: 7 });
  assert.equal(m.ler({ imageMessage: {} }).tipo, 'foto');
  assert.equal(m.ler({ documentMessage: {} }).tipo, 'arquivo');
  for (const x of [null, undefined, {}, { stickerMessage: {} }, { reactionMessage: { text: '👍' } }, { protocolMessage: {} }]) assert.equal(m.ler(x).tipo, null);
});

test('robô: a saudação automática do WhatsApp Business não conta como gente respondendo', () => {
  const textos = []; const t = 1_800_000_000_000; const oi = 'Olá! Agradecemos o contato com a GoBox.';
  assert.equal(m.automatica(textos, { texto: oi, entrouEm: t, em: t + 1000 }), true);
  assert.deepEqual(textos, [oi]);
  assert.equal(m.automatica(textos, { texto: oi, entrouEm: t, em: t + 60_000 }), true, 'o texto já conhecido vale mesmo atrasado');
  assert.equal(m.automatica(textos, { texto: 'Chegou sim, pode vir buscar', entrouEm: t, em: t + 40_000 }), false);
  assert.equal(m.automatica(textos, { texto: 'Oi, tudo bem?', entrouEm: undefined, em: t }), false, 'a GoBox puxou a conversa');
  assert.equal(m.automatica(textos, { texto: 'ok', entrouEm: t, em: t + 2000 }), true);
  assert.equal(textos.length, 1, 'texto curto não vira regra');
  assert.equal(m.automatica(textos, { texto: 'ok', entrouEm: t, em: t + 90_000 }), false);
});

test('robô: para depois de muitas respostas seguidas na mesma conversa e volta depois', () => {
  const agora = 1_800_000_000_000; const r = [];
  for (let i = 0; i < m.LIMITE.respostas; i += 1) { assert.equal(m.passouDoLimite(r, agora + i), false); r.push(agora + i); }
  assert.equal(m.passouDoLimite(r, agora + 60_000), true);
  assert.equal(m.passouDoLimite(r, agora + m.LIMITE.em + 60_000), false);
});

test('robô: hora da mensagem em segundos, em número grande ou ausente', () => {
  assert.equal(m.horaDa({ messageTimestamp: 1_800_000_000 }), 1_800_000_000_000);
  assert.equal(m.horaDa({ messageTimestamp: { low: 1_800_000_000, high: 0 } }), 1_800_000_000_000);
  assert.equal(m.horaDa({}, 5), 5);
});

test('robô: áudio de cliente vira texto com o tipo certo; o da página de voz continua só em WAV', async () => {
  const as = require('../src/assistente'); process.env.GEMINI_API_KEY = 'teste'; let corpo;
  const fetchFalso = async (url, o) => { corpo = JSON.parse(o.body); return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'meu pacote chegou?' }] } }] }) }; };
  assert.equal((await as.transcrever(Buffer.alloc(900, 1), { cliente: true, tipo: 'audio/ogg', fetch: fetchFalso })).texto, 'meu pacote chegou?');
  assert.equal(corpo.contents[0].parts[1].inlineData.mimeType, 'audio/ogg');
  assert.match(corpo.contents[0].parts[0].text, /É um cliente/);
  await as.transcrever(Buffer.alloc(900, 1), { cliente: true, tipo: 'text/html', fetch: fetchFalso });
  assert.equal(corpo.contents[0].parts[1].inlineData.mimeType, 'audio/ogg');
  await assert.rejects(as.transcrever(Buffer.alloc(5000, 1), { fetch: fetchFalso }), /Não chegou som/);
  delete process.env.GEMINI_API_KEY;
});
