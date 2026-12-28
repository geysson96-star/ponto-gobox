'use strict';
const { test } = require('node:test'); const assert = require('node:assert/strict'); const bcrypt = require('bcryptjs'); const auth = require('../src/auth');
test('"adm" é o usuário padrão do painel; o antigo continua valendo, com maiúscula ou espaço', async () => {
  const c = { ADMIN_USER: 'Chefe', ADMIN_PASSWORD_HASH: bcrypt.hashSync('Senha-Certa-1', 4) };
  for (const u of ['adm', 'ADM ', 'chefe', ' CHEFE']) assert.equal(await auth.checkCredentials(c, u, 'Senha-Certa-1'), true, u);
  assert.equal(await auth.checkCredentials(c, 'adm', 'errada'), false); assert.equal(await auth.checkCredentials(c, 'dono', 'Senha-Certa-1'), false); assert.equal(await auth.checkCredentials(c, 'outro', 'Senha-Certa-1'), false); assert.equal(await auth.checkCredentials({ ADMIN_USER: '', ADMIN_PASSWORD_HASH: c.ADMIN_PASSWORD_HASH }, 'dono', 'Senha-Certa-1'), false);
});
test('falha técnica do navegador vira frase simples', () => { const { claro } = require('../src/achadinhos'); assert.match(claro(new Error('browserType.connectOverCDP: connect ECONNREFUSED 127.0.0.1:9222\nCall log')), /não respondeu/); assert.equal(claro(new Error('Entre de novo na conta.')), 'Entre de novo na conta.'); });
test('página desligada no painel some do topo do site e o endereço errado mostra a página de aviso', async () => {
  const path = require('node:path'); const db = require('../src/db').openDb(':memory:'); const app = require('../src/app').createApp({ config: { ROOT: path.resolve(__dirname, '..'), ADMIN_USER: 'a', ADMIN_PASSWORD_HASH: 'x', SESSION_HOURS: 1, PUBLIC_RATE_PER_MINUTE: 1000, MAX_UPLOAD_MB: 5 }, db });
  const s = await new Promise((r) => { const x = app.listen(0, () => r(x)); }); const b = `http://127.0.0.1:${s.address().port}`; const ler = async (u) => { const r = await fetch(b + u, { headers: { Accept: 'text/html' } }); return [r.status, await r.text()]; };
  assert.match((await ler('/'))[1], /href="\/entregador"/); require('../src/site').salvar(db, { abas: { frete: true, entregador: false } });
  for (const u of ['/', '/frete', '/entregador']) { const [c, t] = await ler(u); assert.equal(c, 200, u); assert.ok(!t.includes('href="/entregador"') && t.includes('href="/frete"') && t.includes('</html>'), u); }
  const [c, t] = await ler('/qualquer-coisa'); assert.equal(c, 404); assert.match(t, /Essa página não existe/); s.close(); db.close();
});
