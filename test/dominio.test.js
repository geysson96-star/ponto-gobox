'use strict';
const test = require('node:test'); const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'dom-')); const env = path.join(casa, '.env'); const log = path.join(casa, 'pm2.log');
process.env.DOMINIO_CASA = casa; process.env.DOMINIO_ENV = env; process.env.DOMINIO_ESPERA = '1';
fs.writeFileSync(path.join(casa, 'pm2'), `#!/bin/sh\necho "$@" >> ${log}\n`, { mode: 0o755 }); process.env.PATH = `${casa}:${process.env.PATH}`;
const dominio = require('../src/dominio');
const TOKEN = Buffer.from(JSON.stringify({ a: 'conta0123456789', t: '11111111-2222-3333-4444-555555555555', s: 'c2VncmVkby1kZS10ZXN0ZQ==' })).toString('base64');
const NGROK = 'https://exemplo.ngrok-free.dev';
test('domínio: aceita só domínio de verdade e o código inteiro da Cloudflare', () => {
  assert.equal(dominio.normalizar(' https://GoBoxTobias.com.br/admin '), 'goboxtobias.com.br');
  for (const r of ['', 'gobox', 'a b.com', 'x.ngrok-free.dev', 'x.com;rm -rf', 'x.com\nPORT=1']) assert.throws(() => dominio.normalizar(r), undefined, r);
  assert.equal(dominio.acharToken(`cloudflared service install ${TOKEN}`), TOKEN); assert.throws(() => dominio.acharToken(TOKEN.slice(0, 70)), /cortado/); assert.throws(() => dominio.acharToken('oi'), /Não achei/);
});
test('domínio: só vira o endereço do site depois de responder, guarda o antigo e sabe voltar', async () => {
  fs.writeFileSync(env, `PORT=3000\nSITE_FIXO=${NGROK}\nCHAVE=abc$1&\n`, { mode: 0o600 }); const real = globalThis.fetch; let modo = 'dns';
  globalThis.fetch = async (u) => { assert.equal(u, 'https://goboxteste.com.br/saude'); if (modo === 'dns') throw Object.assign(new Error('x'), { cause: { code: 'ENOTFOUND' } }); if (modo === '404') return new Response('', { status: 404 }); return Response.json({ ok: true }); };
  try {
    await assert.rejects(dominio.ligar({ dominio: 'goboxteste.com.br' }), /Cole o código/);
    let r = await dominio.ligar({ dominio: 'goboxteste.com.br', codigo: `cloudflared tunnel run --token ${TOKEN}` }); assert.equal(r.ok, false); assert.match(r.motivo, /algumas horas/); assert.match(fs.readFileSync(env, 'utf8'), new RegExp(`SITE_FIXO=${NGROK}`), 'continua no endereço antigo');
    assert.equal(fs.statSync(path.join(casa, '.gobox-tunel-token')).mode & 0o777, 0o600); assert.ok(!fs.readFileSync(log, 'utf8').includes(TOKEN), 'o código não vai para a linha de comando'); assert.ok(!JSON.stringify(r).includes(TOKEN)); assert.match(fs.readFileSync(log, 'utf8'), /start cloudflared --name dominio -- tunnel --no-autoupdate run --token-file/);
    modo = '404'; assert.match((await dominio.conferir()).motivo, /rota/);
    modo = 'ok'; r = await dominio.conferir(); assert.deepEqual([r.ok, r.emUso, r.atual], [true, true, 'https://goboxteste.com.br']);
    const t = fs.readFileSync(env, 'utf8'); assert.match(t, new RegExp(`SITE_RESERVA=${NGROK}`)); assert.ok(t.includes('CHAVE=abc$1&'), 'não estraga as outras linhas'); assert.equal(fs.statSync(env).mode & 0o777, 0o600);
    r = dominio.voltar(); assert.deepEqual([r.atual, r.dominio], [NGROK, null]);
  } finally { globalThis.fetch = real; }
});
