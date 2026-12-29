'use strict';
const { test } = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { criar, qual } = require('../src/aprender-login'); const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const L = 'https://cas.correios.com.br/login'; const D = 'https://correiosatende.correios.com.br/app/';
function cena() { const pag = { url: L, n: 1, erro: false, marca: false, u: '', s: '' }; const veio = []; const a = criar({ passo: 5, avaliar: async (x) => { if (/if \(true/.test(x)) { pag.marca = true; return { ...pag }; } return { ...pag, u: undefined, s: undefined }; }, guardar: (id, l) => { veio.push([id, l.map((k) => [k.usuario, k.senha])]); return l.length; } }); return { pag, veio, a, muda: (o) => Object.assign(pag, { marca: false, erro: false }, o) }; }
test('só as telas de login certas são olhadas', () => {
  assert.equal(qual(L), 'correios'); assert.equal(qual('https://correiosatende.correios.com.br/'), 'correios'); assert.equal(qual(D), null); assert.equal(qual('https://sp.spx.shopee.com.br/login'), 'shopee');
  for (const u of ['https://accounts.google.com/', 'https://accounts.shopee.com.br/seller/login', 'https://shopee.com.br/buyer/login', 'https://www.mercadolivre.com/jms/mlb/lgz/login', 'https://www.amazon.com.br/ap/signin', 'https://sp.spx.shopee.com.br/inicio', 'https://cas.correios.com.br.golpe.com/login', '']) assert.equal(qual(u), null, u);
});
test('guarda os dois logins dos Correios só depois de aceitos', async () => {
  const c = cena(); await c.a.antes(L); await espera(30); assert.deepEqual(c.veio, []); // campos vazios
  c.muda({ u: 'errado', s: 'x' }); await c.a.antes(L); c.muda({ erro: true, u: '', s: '' }); await espera(30); // recusado
  c.pag.erro = true; Object.assign(c.pag, { u: 'um', s: 'a' }); await c.a.antes(L); await espera(30); c.muda({ u: '', s: '' }); await espera(20); // o aviso de antes não derruba o certo
  c.muda({ u: 'dois', s: 'b' }); await c.a.antes(L); await espera(20); assert.deepEqual(c.veio, []); c.muda({ url: D, n: 0 }); await espera(60); assert.deepEqual(c.veio, [['correios', [['um', 'a'], ['dois', 'b']]]]);
  await espera(30); assert.equal(c.veio.length, 1); c.a.parar();
});
test('o login novo vai para o lugar certo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'al-')); const p = require('../src/portais-senhas').criar({ config: { DATA_DIR: dir, CHAVE_PORTAIS: path.join(dir, 'k'), ADMIN_USER: 'adm' } }); const l = () => (p.entregar('correios', 'Azul').logins || []).map((x) => `${x.k}:${x.u}:${x.s}`);
  assert.equal(p.resumo('correios').tem, false); assert.equal(p.aprender('correios', [{ usuario: 'adm', senha: 'z' }]), 0); assert.equal(p.aprender('correios', [{ usuario: 'um', senha: 'a' }, { usuario: 'dois', senha: 'b' }]), 2); assert.deepEqual(l(), ['correios:um:a', 'correios2:dois:b']);
  p.aprender('correios', [{ usuario: 'DOIS', senha: 'b2' }]); assert.deepEqual(l(), ['correios:um:a', 'correios2:DOIS:b2']); assert.match(p.resumo('correios').texto, /1º e 2º login salvos/);
  p.trocar('correios'); p.trocar('ml'); p.trocar('loja'); p.aprender('correios', [{ usuario: 'novo', senha: 'c' }]); assert.deepEqual(l(), ['correios:novo:c', 'correios2:DOIS:b2']); p.esquecer('correios'); assert.deepEqual(l(), []);
});
