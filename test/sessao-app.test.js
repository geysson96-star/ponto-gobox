'use strict';
// No aplicativo do administrador o login fica e renova com o uso; no navegador continua vencendo na hora dele.
const test = require('node:test'); const assert = require('node:assert/strict'); const auth = require('../src/auth'); const { openDb } = require('../src/db');
const DIA = 86_400_000; const config = { SESSION_HOURS: 12 };
function entrar(db, noApp) { let c = ''; auth.createSession(db, config, { setHeader: (_, v) => { c = v; } }, noApp); return { req: { headers: { cookie: c.split(';')[0] } }, cookie: c }; }
const vence = (db) => (Date.parse(db.prepare('SELECT expires_at FROM sessions').get().expires_at) - Date.now()) / DIA;
test('sessão do aplicativo dura e renova; a do navegador não', () => {
  const db = openDb(':memory:'); const r = () => { let v = null; return { setHeader: (_, x) => { v = x; }, get v() { return v; } }; };
  let s = entrar(db, false); assert.ok(vence(db) <= 0.5); let res = r(); auth.renovar(db, config, s.req, res); assert.equal(res.v, null); assert.ok(vence(db) <= 0.5); db.exec('DELETE FROM sessions');
  s = entrar(db, true); assert.ok(vence(db) > 59.9); assert.match(s.cookie, /HttpOnly; SameSite=Strict; Max-Age=5184000/); res = r(); auth.renovar(db, config, s.req, res); assert.equal(res.v, null, 'não grava a cada abertura');
  db.prepare('UPDATE sessions SET expires_at = ?').run(new Date(Date.now() + 20 * DIA).toISOString()); res = r(); auth.renovar(db, config, s.req, res); assert.ok(vence(db) > 59.9); assert.match(res.v, /gobox_admin=/);
  db.prepare('UPDATE sessions SET expires_at = ?').run(new Date(Date.now() - 1000).toISOString()); res = r(); auth.renovar(db, config, s.req, res); assert.equal(res.v, null); assert.equal(auth.isAuthenticated(db, s.req), false); auth.renovar(db, config, { headers: {} }, res); db.close();
});
