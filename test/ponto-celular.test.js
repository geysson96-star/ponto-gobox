'use strict';
const { test } = require('node:test'); const assert = require('node:assert/strict'); const crypto = require('node:crypto'); const { criar } = require('../src/ponto-acesso');
test('ponto: cada celular entra com acesso só de bater ponto, e perde quando sai do painel', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }); const ped = [];
  const fetchFn = async (u, o) => { ped.push([o.method, String(u), o.body || '']); return { ok: true, status: 200, json: async () => ({ localId: 'adm', idToken: 'idt' }) }; };
  const p = criar({ config: { FIREBASE_CONTA_SERVICO: JSON.stringify({ project_id: 'proj', client_email: 'a@b', private_key: privateKey }), FIREBASE_API_KEY: 'k', PONTO_EMAIL: 'e', PONTO_SENHA: 's' }, fetchFn });
  const t = (await p.acessoCelular('c1', 'Azul')).token; const [h, c, a] = t.split('.'); assert.ok(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${c}`), publicKey, Buffer.from(a, 'base64url'))); assert.equal(JSON.parse(Buffer.from(c, 'base64url')).uid, 'gobox-celular-c1');
  const g = ped.find((x) => x[0] === 'PATCH'); assert.match(g[1], /projects\/proj\/.*usuarios\/gobox-celular-c1$/); assert.match(g[2], /"terminal"/); assert.ok(!/admin/.test(g[2])); await p.sairCelular('c1'); assert.ok(ped.some((x) => x[0] === 'DELETE'));
  await assert.rejects(criar({ config: {} }).acessoCelular('c1'), /não está configurado/);
});
