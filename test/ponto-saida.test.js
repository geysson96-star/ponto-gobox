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
  assert.deepEqual(previsto(DANI, '2026-12-29', {}, null, A), { min: 480, ini: '08:00', fim: '17:00', pausaMin: 60, pausaIni: DANI.turnos.A[2].pi || '' });
  assert.equal(previsto(DANI, '2027-01-05', {}, null, A).ini, '10:00', 'semana B');
  assert.equal(previstoMin(DANI, '2027-01-02', {}, null, A), 480, 'sábado da semana A');
  assert.equal(previstoMin(DANI, '2027-01-09', {}, null, A), 0, 'sábado da semana B é folga');
  assert.equal(previstoMin(DANI, '2026-12-30', {}, null, A), 0, 'quarta sem turno é folga');
  const esc = { '2026-12': { d: { 29: { tipo: 'trabalho', i: '13:00', f: '19:00', p: 15 } } } };
  assert.deepEqual(previsto(DANI, '2026-12-29', esc, null, A), { min: 345, ini: '13:00', fim: '19:00', pausaMin: 15, pausaIni: '' });
});
test('ponto: esqueceu a saída, entra no horário normal; esqueceu a volta da pausa também', () => {
  const p = { min: 480, ini: '10:00', fim: '19:00', pausaMin: 60 };
  assert.equal(calcularSaida([{ t: 'entrada', ts: T(10, 20) }, { t: 'pausa', ts: T(14) }, { t: 'retorno', ts: T(15) }], p, '2026-12-21').ts, T(19), 'chegou atrasado e mesmo assim sai às 19h');
  const m = [{ t: 'entrada', ts: T(10) }, { t: 'pausa', ts: T(13, 7) }]; const s = calcularSaida(m, p, '2026-12-21');
  assert.equal(s.ts, T(19)); assert.equal(s.retorno, T(14, 7)); assert.equal(minutosFechados(completar(m, s)), 480);
  // Ainda trabalhando depois do fim do turno: nunca lança saída antes da última marcação.
  assert.ok(calcularSaida([{ t: 'entrada', ts: T(18, 30) }, { t: 'pausa', ts: T(19, 10) }, { t: 'retorno', ts: T(19, 20) }], p, '2026-12-21').ts > T(19, 20));
});

// ---------- marcação esquecida nunca vira hora extra ----------
const fsr = require('node:fs'); const { completarEsquecido, horaNoDia } = require('../src/ponto-saida');
const na = horaNoDia('2026-12-22'); const M = (s) => s.split(' ').map((x) => ({ t: { e: 'entrada', p: 'pausa', r: 'retorno', s: 'saida' }[x[0]], ts: na(x.slice(1)) }));
const hmDe = (ts) => new Date(ts - 3 * 3600e3).toISOString().slice(11, 16); const tot = (m, c) => minutosFechados([...m, ...c.add]);
const FE = { min: 480, ini: '10:00', fim: '19:00', pausaMin: 60, pausaIni: '13:00' };
test('ponto: pausa sem volta entra depois do intervalo e o dia não passa do previsto (Dani, 22/12)', () => {
  const m = M('e09:59 p13:07 s19:14'); const c = completarEsquecido(m, { min: 480 }, na); assert.equal(hmDe(c.volta), '14:22'); assert.equal(tot(m, c), 480);
  const t = M('e11:13 p13:12 s19:14'); const d = completarEsquecido(t, FE, na); assert.equal(hmDe(d.volta), '14:12', 'chegou tarde: só o intervalo'); assert.equal(tot(t, d), 421);
});
test('ponto: pausa não marcada é descontada; dia todo marcado e meio período sem intervalo não mudam', () => {
  const m = M('e10:00 s19:00'); const c = completarEsquecido(m, FE, na); assert.equal(`${hmDe(c.pausa)} ${hmDe(c.volta)}`, '13:00 14:00'); assert.equal(tot(m, c), 480);
  const l = M('e08:04 s19:04'); assert.equal(tot(l, completarEsquecido(l, { min: 480 }, na)), 480);
  assert.equal(completarEsquecido(M('e08:00 p12:00 r13:00 s19:30'), FE, na), null, 'hora extra de verdade continua'); assert.equal(completarEsquecido(M('e15:02 s19:02'), { min: 240 }, na), null); assert.equal(completarEsquecido(M('e10:00 s12:30'), FE, na), null, 'saiu antes da pausa');
});
test('ponto: sem saída, entra no horário normal e nunca passa do previsto', () => {
  const r = (s) => { const m = M(s); const c = completarEsquecido(m, FE, na); return [hmDe(c.saida), tot(m, c)]; };
  assert.deepEqual(r('e10:00 p13:00 r14:00'), ['19:00', 480]); assert.deepEqual(r('e09:20 p13:00 r14:00'), ['18:20', 480], 'chegou antes: não ganha'); assert.deepEqual(r('e10:20 p14:00 r15:00'), ['19:00', 460]);
  assert.deepEqual(r('e10:00'), ['19:00', 480], 'sem pausa também: desconta o intervalo'); assert.deepEqual(r('e10:00 p13:07'), ['19:00', 480 - 0]);
});
test('ponto: a regra do painel é igual à do servidor, e em nenhum caso sorteado dá mais que o previsto', () => {
  const txt = fsr.readFileSync(require('node:path').join(__dirname, '..', 'public/admin/ponto/common.js'), 'utf8'); const i = txt.indexOf('export function completarEsquecido'); const f = txt.indexOf('/* naHora para um dia');
  const painel = new Function(`${txt.slice(i, f).replace('export function', 'function')}; return completarEsquecido;`)();
  let x = 7; const rnd = (n) => { x = (x * 1103515245 + 12345) % 2147483648; return x % n; }; const h = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`; let casos = 0;
  for (let k = 0; k < 4000; k += 1) {
    const e = 420 + rnd(300); const p = e + 30 + rnd(300); const r = p + 5 + rnd(120); const s = r + 10 + rnd(400); if (s >= 1439) continue;
    const m = M([`e${h(e)} s${h(s)}`, `e${h(e)} p${h(p)} s${h(s)}`, `e${h(e)} p${h(p)}`, `e${h(e)} p${h(p)} r${h(r)}`, `e${h(e)}`][rnd(5)]); const pv = [FE, { min: 480 }, { min: 240 }, { min: 345, ini: '13:00', fim: '19:00', pausaMin: 15, pausaIni: '16:00' }][rnd(4)];
    const a = completarEsquecido(m, pv, na); assert.deepEqual(painel(m, pv, na), a); if (!a) continue; casos += 1;
    const t = tot(m, a); const ja = minutosFechados(m); assert.ok(t <= Math.max(pv.min, ja + 1), `${JSON.stringify(m.map((y) => y.t[0] + hmDe(y.ts)))} deu ${t} de ${pv.min}`);
    const o = [...m, ...a.add].sort((y, z) => y.ts - z.ts).map((y) => y.t[0]).join(''); assert.match(o, /^e(pr)?s$|^eps$/);
  }
  assert.ok(casos > 1000);
});
