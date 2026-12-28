'use strict';
// Uma tela com erro de escrita abre vazia e nenhum outro teste percebe: aqui todo script do site é conferido.
const test = require('node:test'); const assert = require('node:assert'); const fs = require('node:fs'); const path = require('node:path'); const vm = require('node:vm');
test('todos os scripts das telas abrem sem erro de escrita', () => {
  const raiz = path.join(__dirname, '..', 'public'); const ruins = []; let n = 0;
  for (const f of fs.readdirSync(raiz, { recursive: true })) {
    if (!f.endsWith('.js') || /\.min\.js$|leaflet|vendor/.test(f)) continue; const t = fs.readFileSync(path.join(raiz, f), 'utf8'); if (/^\s*(import|export)\s/m.test(t)) continue; n += 1;
    try { new vm.Script(t, { filename: f }); } catch (e) { ruins.push(`${f}: ${e.message}`); }
  }
  assert.ok(n > 20); assert.deepEqual(ruins, []);
});
