'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { calcularSaida, completar, previsto, previstoMin, minutosFechados } = require('../src/ponto-saida');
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

const DANI = { id: 'd', jornadaSemana: { 1: 480 }, turnos: { desde: '2026-12-28',
  A: { 1: { i: '10:00', f: '19:00', pi: '14:00', p: 60 }, 2: { i: '08:00', f: '17:00', pi: '12:00', p: 60 }, 6: { i: '08:00', f: '17:00', pi: '11:00', p: 60 } },
  B: { 1: { i: '10:00', f: '19:00', pi: '14:00', p: 60 }, 2: { i: '10:00', f: '19:00', pi: '14:00', p: 60 } } } };
test('ponto: turnos com horário, semanas A e B, começo em data marcada e ajuste do dia', () => {
  const A = '2026-12-28';
  assert.equal(previstoMin(DANI, '2026-12-21', {}, null, A), 480, 'antes da data vale a jornada antiga');
  assert.deepEqual(previsto(DANI, '2026-12-29', {}, null, A), { min: 480, ini: '08:00', fim: '17:00', pausaMin: 60 });
  assert.equal(previsto(DANI, '2027-01-05', {}, null, A).ini, '10:00', 'semana B');
  assert.equal(previstoMin(DANI, '2027-01-02', {}, null, A), 480, 'sábado da semana A');
  assert.equal(previstoMin(DANI, '2027-01-09', {}, null, A), 0, 'sábado da semana B é folga');
  assert.equal(previstoMin(DANI, '2026-12-30', {}, null, A), 0, 'quarta sem turno é folga');
  const esc = { '2026-12': { d: { 29: { tipo: 'trabalho', i: '13:00', f: '19:00', p: 15 } } } };
  assert.deepEqual(previsto(DANI, '2026-12-29', esc, null, A), { min: 345, ini: '13:00', fim: '19:00', pausaMin: 15 });
});
test('ponto: esqueceu a saída, entra no horário normal; esqueceu a volta da pausa também', () => {
  const p = { min: 480, ini: '10:00', fim: '19:00', pausaMin: 60 };
  assert.equal(calcularSaida([{ t: 'entrada', ts: T(10, 20) }, { t: 'pausa', ts: T(14) }, { t: 'retorno', ts: T(15) }], p, '2026-12-21').ts, T(19), 'chegou atrasado e mesmo assim sai às 19h');
  const m = [{ t: 'entrada', ts: T(10) }, { t: 'pausa', ts: T(13, 7) }]; const s = calcularSaida(m, p, '2026-12-21');
  assert.equal(s.ts, T(19)); assert.equal(s.retorno, T(14, 7)); assert.equal(minutosFechados(completar(m, s)), 480);
  // Ainda trabalhando depois do fim do turno: nunca lança saída antes da última marcação.
  assert.ok(calcularSaida([{ t: 'entrada', ts: T(18, 30) }, { t: 'pausa', ts: T(19, 10) }, { t: 'retorno', ts: T(19, 20) }], p, '2026-12-21').ts > T(19, 20));
});
