'use strict';
const test = require('node:test'); const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path');
const ap = require('../src/aplicativos'); const publicDir = path.join(__dirname, '..', 'public');
test('lê a versão de dentro do APK e aguenta arquivo quebrado', () => {
  const b = fs.readFileSync(path.join(publicDir, 'app/GoBox-Entregador.apk'));
  assert.match(ap.versaoDoApk(b), /^\d+\.\d+/); assert.equal(ap.versaoDoApk(b.subarray(0, 900)), null); assert.equal(ap.versaoDoApk(Buffer.alloc(0)), null);
});
test('lista os apps com link público e QR, mesmo sem internet para ver a versão do Ponto', async () => {
  const l = await ap.lista({ base: 'https://exemplo.com.br', publicDir, casa: '/nao-existe', buscar: async () => { throw new Error('sem rede'); } });
  assert.deepEqual(l.map((a) => a.id), ['ponto', 'entregador', 'rota', 'celular', 'deck']);
  assert.equal(l[0].versao, null); assert.match(l[0].qr, /<svg/); assert.equal(l[1].link, 'https://exemplo.com.br/app'); assert.ok(l[1].versao);
  assert.match(l[2].baixar, /^https:.*\.apk$/); assert.equal(l[4].versao, null); assert.equal(l[4].baixar, undefined, 'o Deck só funciona no S23');
  for (const a of l) assert.ok(fs.existsSync(path.join(publicDir, a.icone)), a.icone);
});
