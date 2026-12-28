'use strict';
const test = require('node:test'); const assert = require('node:assert');
const { medidas } = require('../src/navegador-ao-vivo');
const perto = (a, b) => Math.abs(a - b) < 0.02;
test('a página do portal toma a forma da tela de quem está vendo', () => {
  const pc = medidas({ w: 1366, h: 579 }, false); assert.deepEqual(pc, { width: 1366, height: 579, escala: 1 }, 'computador: ponto por ponto');
  const grande = medidas({ w: 2500, h: 1300 }, false); assert.equal(grande.width, 1600); assert.ok(perto(grande.height / grande.width, 1300 / 2500));
  const cel = medidas({ w: 390, h: 674 }, true); assert.equal(cel.width, 480); assert.ok(perto(cel.height / cel.width, 674 / 390), 'sem faixa nem corte');
  const deitado = medidas({ w: 844, h: 288 }, true); assert.ok(perto(deitado.height / deitado.width, 288 / 844));
  const reduzida = medidas({ w: 390, h: 674 }, false); assert.equal(reduzida.width, 1366); assert.ok(reduzida.height <= 1700);
});
test('sem medida, ou com medida estranha, usa um tamanho seguro', () => {
  for (const a of [null, undefined, {}, { w: 'x', h: -5 }, { w: 10, h: 10 }]) { assert.deepEqual(medidas(a, true), { width: 480, height: 860, escala: 1.5 }); assert.deepEqual(medidas(a, false), { width: 1366, height: 800, escala: 1 }); }
  const m = medidas({ w: 1e9, h: 1e9 }, false); assert.ok(m.width <= 1600 && m.height <= 1700);
});
