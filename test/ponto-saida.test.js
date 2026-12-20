'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { calcularSaida, previstoMin, minutosFechados } = require('../src/ponto-saida');
const T = (h, m = 0) => Date.parse(`2026-12-21T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00-03:00`);

test('ponto: saída automática no horário previsto (entrada + horas do dia + pausas)', () => {
  // Segunda: 8h previstas. Entrou 8:00, pausa 12:00–13:00, esqueceu a saída -> 17:00.
  const marc = [{ t: 'entrada', ts: T(8) }, { t: 'pausa', ts: T(12) }, { t: 'retorno', ts: T(13) }];
  const s = calcularSaida(marc, 480);
  assert.equal(s.ts, T(17));
  assert.equal(minutosFechados([...marc, { t: 'saida', ts: s.ts }]), 480);
  // Já tem saída: nada a fazer.
  assert.equal(calcularSaida([...marc, { t: 'saida', ts: T(17) }], 480), null);
  // Ficou em pausa e não voltou: fecha logo depois da pausa.
  assert.equal(calcularSaida([{ t: 'entrada', ts: T(8) }, { t: 'pausa', ts: T(12) }], 480).ts, T(12, 1));
  // Dia sem jornada (folga trabalhada): 4 horas.
  assert.equal(calcularSaida([{ t: 'entrada', ts: T(9) }], 0).ts, T(13));
});

test('ponto: horas previstas pela jornada da semana, escala do mês e rodízio de sábado', () => {
  const e = { id: 'f1', jornadaSemana: { 0: 0, 1: 480, 2: 480, 3: 480, 4: 480, 5: 480, 6: 240 } };
  assert.equal(previstoMin(e, '2026-12-21', {}, null), 480); // segunda
  assert.equal(previstoMin(e, '2026-12-20', {}, null), 0); // domingo
  assert.equal(previstoMin(e, '2026-12-21', { '2026-12': { f1: { 21: { tipo: 'trabalho', min: 360 } } } }, null), 360);
  assert.equal(previstoMin(e, '2026-12-21', { '2026-12': { f1: { 21: { tipo: 'folga' } } } }, null), 0);
  const rod = { ativo: true, ordem: ['f1', 'f2', 'f3'], inicio: '2026-12-19', manhaMin: 240, tardeMin: 300 };
  assert.equal(previstoMin(e, '2026-12-19', {}, rod), 240); // f1 manhã
  assert.equal(previstoMin(e, '2026-12-26', {}, rod), 0); // gira: f1 folga
});
