'use strict';
// Saída automática no Ponto GoBox: quando o funcionário bateu a entrada e esqueceu a saída,
// lança a saída no horário normal dele: o fim do turno cadastrado. Quem ainda não tem turno com
// horário recebe entrada + horas previstas do dia + pausas.
// Esqueceu também a pausa ou a volta: entra o intervalo do turno. O total nunca passa do previsto do dia
// (marcação esquecida não vira hora extra).
// Lança quando virou o dia ou quando já passou PONTO_SAIDA_FOLGA_MIN (padrão 240) do horário previsto.
// Também corrige os dias dos últimos 15 dias que ficaram como "Sem saída".
// A marcação automática fica com "auto: true" e o dia como "editado" (aparece "Ajustado" no Ponto).
// Regras de horas iguais às do app do Ponto (web/common.js: semanaDe, turnoRodizio, previsto).

const FUSO = -3 * 3600_000;
const pad = (n) => String(n).padStart(2, '0');
const diaDe = (ms) => { const d = new Date(ms + FUSO); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
const dowDe = (dia) => new Date(`${dia}T12:00:00Z`).getUTCDay();
const PADRAO_SEMANA = { 0: 0, 1: 480, 2: 480, 3: 480, 4: 480, 5: 480, 6: 240 };

function semanaDe(e) {
  if (e && e.jornadaSemana) { const o = {}; for (let i = 0; i < 7; i++) o[i] = Number(e.jornadaSemana[i]) || 0; return o; }
  if (e && (Array.isArray(e.diasTrab) || e.jornadaMin)) {
    const dias = Array.isArray(e.diasTrab) ? e.diasTrab : [1, 2, 3, 4, 5]; const jm = e.jornadaMin || 480; const o = {};
    for (let i = 0; i < 7; i++) o[i] = dias.includes(i) ? jm : 0;
    return o;
  }
  return { ...PADRAO_SEMANA };
}
function turnoRodizio(fid, dia, rod) {
  if (!rod || !rod.ativo || !Array.isArray(rod.ordem) || !rod.ordem.length || !rod.inicio) return null;
  if (dowDe(dia) !== 6 || dia < rod.inicio) return null;
  const i = rod.ordem.indexOf(fid); if (i < 0) return null;
  const n = rod.ordem.length;
  const semanas = Math.round((Date.parse(`${dia}T12:00:00Z`) - Date.parse(`${rod.inicio}T12:00:00Z`)) / 6048e5);
  const pos = (((i - semanas) % n) + n) % n;
  if (pos === 0) return Number(rod.manhaMin) || 240;
  if (pos === 1) return Number(rod.tardeMin) || 240;
  return 0;
}
// Turnos com horário (mesma regra do app: e.turnos.A / e.turnos.B e config/geral.semanaA).
const hmMin = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };
const minTurno = (t) => { if (!t || !t.i || !t.f) return 0; let d = hmMin(t.f) - hmMin(t.i); if (d <= 0) d += 1440; return Math.max(0, d - (Number(t.p) || 0)); };
const segunda = (dia) => { const d = new Date(`${dia}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.getTime(); };
function turnoDe(e, dia, semanaA) {
  const t = e && e.turnos; if (!t || !t.A || (t.desde && dia < t.desde)) return null;
  const n = semanaA ? Math.round((segunda(dia) - segunda(semanaA)) / 6048e5) : 0;
  const sem = t.B && ((n % 2) + 2) % 2 ? t.B : t.A;
  return (sem && sem[dowDe(dia)]) || {};
}
// Previsto do dia: { min, ini, fim, pausaMin } (ini/fim só quando há horário cadastrado).
function previsto(e, dia, escalas, rod, semanaA) {
  const ov = escalas && escalas[dia.slice(0, 7)] && escalas[dia.slice(0, 7)][e.id] && escalas[dia.slice(0, 7)][e.id][dia.slice(8)];
  const comHora = (t) => ({ min: minTurno(t), ini: t.i, fim: t.f, pausaMin: Number(t.p) || 0, pausaIni: t.pi || '' });
  if (ov && ov.tipo) return ov.tipo !== 'trabalho' ? { min: 0 } : ov.i && ov.f ? comHora(ov) : { min: Number(ov.min) || 0 };
  const t = turnoDe(e, dia, semanaA);
  if (t) return t.i && t.f ? comHora(t) : { min: 0 };
  const r = turnoRodizio(e.id, dia, rod);
  return { min: r !== null ? r : semanaDe(e)[dowDe(dia)] || 0 };
}
const previstoMin = (e, dia, escalas, rod, semanaA) => previsto(e, dia, escalas, rod, semanaA).min;

/* Marcação esquecida: completa o dia sem nunca dar hora extra (o total não passa do previsto).
   - não voltou da pausa: a volta entra depois do intervalo dele, ou mais tarde, até o dia caber no previsto;
   - não marcou a pausa: o intervalo do turno é descontado;
   - não marcou a saída: entra no horário normal de saída.
   Dia com todas as marcações feitas pela pessoa não muda: hora extra de verdade continua valendo.
   p = { min, ini, fim, pausaMin, pausaIni }; naHora("HH:MM") = instante desse horário no dia.
   Devolve null (nada a completar) ou { add: [marcações], volta, pausa, saida, motivo }. Cópia igual em public/admin/ponto/common.js e no app do Ponto. */
function completarEsquecido(marc, p, naHora) {
  const MIN = 60000, m = [...(marc || [])].sort((a, b) => a.ts - b.ts); if (!m.length) return null;
  const lim = p.min > 0 ? p.min * MIN : null, pz = (p.ini ? Number(p.pausaMin) || 0 : p.min > 360 ? 60 : p.min > 240 ? 15 : 0) * MIN;
  const ent = (m.find(x => x.t === "entrada") || m[0]).ts, ult = m[m.length - 1], add = [], r = { motivo: "" };
  let fechado = 0, aberto = null, pausas = 0, pausaEm = null;
  for (const x of m) {
    if (x.t === "entrada" || x.t === "retorno") { if (aberto === null) aberto = x.ts; if (x.t === "retorno" && pausaEm !== null) { pausas += x.ts - pausaEm; pausaEm = null; } }
    else { if (aberto !== null) { fechado += x.ts - aberto; aberto = null; } if (x.t === "pausa") pausaEm = x.ts; }
  }
  const por = (t, ts) => { add.push({ t, ts, auto: true }); return ts; };
  const semPausa = !m.some(x => x.t === "pausa");
  // Intervalo que faltou entre a entrada e "ate": começa no horário do turno e nunca deixa o dia passar do previsto.
  const intervalo = ate => {
    let pi = p.pausaIni ? naHora(p.pausaIni) : ent + 240 * MIN;
    if (!pz || pi <= ent || pi + pz >= ate || (!p.ini && ate - ent <= 360 * MIN)) return null;
    const dur = Math.max(pz, lim ? ate - ent - lim : 0); if (pi + dur >= ate) pi = ent + (ate - ent - dur) / 2;
    return { pi: Math.round(pi), dur };
  };
  if (ult.t === "saida") {
    const ant = m[m.length - 2];
    if (ant && ant.t === "pausa" && ult.ts - ant.ts > 20 * MIN) {
      const volta = Math.max(ant.ts + (pz || 60 * MIN), lim ? ult.ts - Math.max(0, lim - fechado) : 0);
      if (volta >= ult.ts) return null;
      r.volta = por("retorno", volta); r.motivo = "faltou a volta da pausa";
    } else if (semPausa) {
      const i = intervalo(ult.ts); if (!i) return null;
      r.pausa = por("pausa", i.pi); r.volta = por("retorno", i.pi + i.dur); r.motivo = "faltou marcar a pausa";
    } else return null;
    return { ...r, add };
  }
  let fim = p.fim ? naHora(p.fim) : null; if (fim && p.ini && fim <= naHora(p.ini)) fim += 1440 * MIN;
  if (ult.t === "pausa") {
    const volta = ult.ts + (pz || 60 * MIN);
    if (!fim || volta >= fim) { r.saida = por("saida", ult.ts + MIN); return { ...r, add, motivo: "pausa sem retorno" }; }
    aberto = r.volta = por("retorno", volta); r.motivo = "horário normal; também faltou a volta da pausa";
  } else if (fim && fim > ult.ts && semPausa) {
    const i = intervalo(fim); if (i) { r.pausa = por("pausa", i.pi); r.volta = por("retorno", i.pi + i.dur); fechado += i.pi - aberto; aberto = r.volta; r.motivo = "horário normal; também faltou a pausa"; }
  }
  let sai = fim && fim > ult.ts ? fim : ent + (lim || 240 * MIN) + pausas;
  if (!r.motivo) r.motivo = fim && fim > ult.ts ? "horário normal de saída" : lim ? `${Math.round(p.min / 6) / 10}h previstas` : "dia sem jornada (4h)";
  if (lim) sai = Math.min(sai, aberto + lim - fechado);
  r.saida = por("saida", Math.max(sai, aberto + MIN, ult.ts + MIN));
  return { ...r, add };
}
const horaNoDia = (dia) => (t) => Date.parse(`${dia}T00:00:00Z`) - FUSO + hmMin(t) * 60_000; // horário da Bahia

// Só para dia sem saída. prev = minutos previstos ou { min, ini, fim, pausaMin, pausaIni }. Devolve null se já tem saída.
function calcularSaida(marcacoes, prev, dia) {
  const p = typeof prev === 'number' ? { min: prev } : prev || { min: 0 };
  const m = [...(marcacoes || [])].sort((a, b) => a.ts - b.ts);
  if (!m.length || m[m.length - 1].t === 'saida') return null;
  const r = completarEsquecido(m, p, horaNoDia(dia || diaDe((m.find((x) => x.t === 'entrada') || m[0]).ts)));
  return { ts: r.saida, ...(r.volta ? { retorno: r.volta } : {}), add: r.add, motivo: r.motivo };
}
// Marcações do dia com o que faltava, já em ordem.
function completar(marcacoes, s) {
  return [...marcacoes.map((x) => ({ t: x.t, ts: x.ts, ...(x.auto ? { auto: true } : {}) })), ...s.add].sort((a, b) => a.ts - b.ts);
}
function minutosFechados(marc) {
  let fechado = 0; let aberto = null;
  for (const x of [...marc].sort((a, b) => a.ts - b.ts)) {
    if (x.t === 'entrada' || x.t === 'retorno') { if (aberto === null) aberto = x.ts; }
    else if (aberto !== null) { fechado += x.ts - aberto; aberto = null; }
  }
  return Math.round(fechado / 60000);
}

// ---------- Firestore (REST) ----------
function deFs(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(deFs);
  if ('mapValue' in v) { const o = {}; for (const [k, x] of Object.entries(v.mapValue.fields || {})) o[k] = deFs(x); return o; }
  return null;
}
function paraFs(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(paraFs) } };
  const fields = {}; for (const [k, x] of Object.entries(v)) fields[k] = paraFs(x);
  return { mapValue: { fields } };
}
const docObj = (d) => { const o = {}; for (const [k, v] of Object.entries(d.fields || {})) o[k] = deFs(v); return o; };

function criar({ config, dataDir, fetchFn = fetch, log = console }) {
  const apiKey = config.FIREBASE_API_KEY; const projeto = config.FIREBASE_PROJETO;
  const ativo = Boolean(config.PONTO_EMAIL && config.PONTO_SENHA && apiKey && projeto) ;
  const folgaMin = Number(process.env.PONTO_SAIDA_FOLGA_MIN || 240);
  const raiz = `https://firestore.googleapis.com/v1/projects/${projeto}/databases/(default)/documents`;
  let token = null; let tokenAte = 0;
  async function idToken() {
    if (token && Date.now() < tokenAte) return token;
    const r = await fetchFn(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: config.PONTO_EMAIL, password: config.PONTO_SENHA, returnSecureToken: true })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.idToken) throw new Error('login no Firebase recusado');
    token = d.idToken; tokenAte = Date.now() + 50 * 60_000;
    return token;
  }
  async function req(url, opcoes = {}) {
    const r = await fetchFn(url, { ...opcoes, headers: { 'Content-Type': 'application/json', ...(opcoes.headers || {}), Authorization: `Bearer ${await idToken()}` } });
    if (r.status === 404) return null;
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Firebase ${r.status}${d.error && d.error.message ? `: ${d.error.message}` : ''}`);
    return d;
  }
  async function lerDoc(caminho) { const d = await req(`${raiz}/${caminho}`); return d ? docObj(d) : null; }
  async function patch(caminho, campos) {
    const mask = Object.keys(campos).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
    const fields = {}; for (const [k, v] of Object.entries(campos)) fields[k] = paraFs(v);
    return req(`${raiz}/${caminho}?${mask}`, { method: 'PATCH', body: JSON.stringify({ fields }) });
  }
  async function listar(colecao) {
    const out = []; let pt = '';
    do {
      const d = await req(`${raiz}/${colecao}?pageSize=300${pt ? `&pageToken=${encodeURIComponent(pt)}` : ''}`);
      for (const x of (d && d.documents) || []) out.push({ id: x.name.split('/').pop(), ...docObj(x) });
      pt = d && d.nextPageToken;
    } while (pt);
    return out;
  }
  async function diasSemSaida(fid) {
    const d = await req(`${raiz}/funcionarios/${fid}:runQuery`, { method: 'POST', body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: 'dias' }], where: { fieldFilter: { field: { fieldPath: 'incompleto' }, op: 'EQUAL', value: { booleanValue: true } } }, limit: 40 } }) });
    return (d || []).filter((x) => x.document).map((x) => ({ id: x.document.name.split('/').pop(), ...docObj(x.document) }));
  }

  function avisar(texto, titulo = 'Ponto: saída automática') {
    try {
      const fs = require('node:fs'); const path = require('node:path');
      const topico = JSON.parse(fs.readFileSync(path.join(dataDir, 'monitor.json'), 'utf8')).topico;
      if (!topico) return;
      fetchFn(`https://ntfy.sh/${encodeURIComponent(topico)}`, { method: 'POST', headers: { Title: `=?UTF-8?B?${Buffer.from(titulo).toString('base64')}?=`, Tags: 'clock' }, body: texto }).catch(() => {});
    } catch { /* sem monitor */ }
  }

  const hora = (ts) => { const d = new Date(ts + FUSO); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
  const dm = (dia) => dia.split('-').reverse().slice(0, 2).join('/');

  // O celular do ponto completa sozinho a pausa esquecida (sem dar hora extra). Aqui o dono fica sabendo,
  // uma vez por dia e pessoa, com o tempo que ela ficou na loja: se foi hora extra de verdade, ele ajusta.
  function avisarCompletados(funcionarios, hoje) {
    try {
      const fs = require('node:fs'); const path = require('node:path'); const arq = path.join(dataDir, 'ponto-completados.json');
      let ja = {}; try { ja = JSON.parse(fs.readFileSync(arq, 'utf8')); } catch { /* primeira vez */ }
      const linhas = []; const hm2 = (min) => `${Math.floor(min / 60)}h${pad(Math.round(min % 60))}`;
      for (const e of funcionarios) {
        const m = [...(Array.isArray(e.hoje) ? e.hoje : [])].sort((a, b) => a.ts - b.ts);
        if (e.dia !== hoje || e.status !== 'fora' || m.length < 2 || m[m.length - 1].t !== 'saida' || m[m.length - 1].auto || !m.some((x) => x.auto)) continue;
        if (ja[e.id] === hoje) continue; ja[e.id] = hoje;
        const v = m.find((x) => x.auto && x.t === 'retorno'); const pz = m.find((x) => x.auto && x.t === 'pausa');
        linhas.push(`${e.nome || e.id}: ${pz ? `pausa das ${hora(pz.ts)} às ${hora(v ? v.ts : pz.ts)}` : v ? `volta da pausa às ${hora(v.ts)}` : 'dia completado'}. Da entrada à saída foram ${hm2((m[m.length - 1].ts - m[0].ts) / 60000)}; o dia fechou em ${hm2(minutosFechados(m))}.`);
      }
      if (!linhas.length) return; fs.writeFileSync(arq, JSON.stringify(ja));
      avisar(`${linhas.join('\n')}\nSe foi hora extra de verdade, ajuste no Relatório.`, 'Ponto: marcação esquecida');
    } catch (e) { log.warn('[ponto] aviso de marcação esquecida:', e.message); }
  }

  // simular=true: só diz o que faria.
  async function passada({ simular = false, agora = Date.now() } = {}) {
    if (!ativo) return { ativo: false, feitos: [] };
    const hoje = diaDe(agora);
    const funcionarios = await listar('funcionarios');
    const geral = await lerDoc('config/geral').catch(() => null);
    const rod = geral && geral.rodizio; const semanaA = geral && geral.semanaA;
    // Liga/desliga e tempo de espera vêm das Configurações do Ponto; sem nada lá, valem os do servidor.
    const sa = (geral && geral.saidaAuto) || {};
    if (sa.ativo === false && !simular) return { ativo: false, feitos: [] };
    const espera = Number.isFinite(Number(sa.esperaMin)) && sa.esperaMin !== undefined ? Number(sa.esperaMin) : folgaMin;
    const escalas = {};
    const escala = async (mes) => { if (!(mes in escalas)) escalas[mes] = await lerDoc(`escala/${mes}`).catch(() => null) || {}; return escalas; };
    const feitos = [];
    if (!simular) avisarCompletados(funcionarios, hoje);
    for (const e of funcionarios) {
      if (e.ativo === false) continue;
      // 1) Dia em aberto no resumo do funcionário.
      if (e.dia && e.status && e.status !== 'fora' && !e.incompleto && Array.isArray(e.hoje) && e.hoje.length) {
        await escala(e.dia.slice(0, 7));
        const s = calcularSaida(e.hoje, previsto(e, e.dia, escalas, rod, semanaA), e.dia);
        if (s && (e.dia < hoje || agora > s.ts + espera * 60_000)) {
          const marc = completar(e.hoje, s);
          feitos.push({ nome: e.nome || e.id, dia: e.dia, saida: hora(s.ts), motivo: s.motivo });
          if (!simular) {
            await patch(`funcionarios/${e.id}/dias/${e.dia}`, { data: e.dia, marcacoes: marc, minutos: minutosFechados(marc), incompleto: false, editado: true, saidaAuto: true, atualizado: agora });
            await patch(`funcionarios/${e.id}`, { dia: e.dia, hoje: marc, status: 'fora', desde: s.ts, incompleto: false, editado: true, atualizado: agora });
          }
        }
      }
      // 2) Dias que já ficaram "Sem saída" (até 15 dias atrás).
      const limite = diaDe(agora - 15 * 86400_000);
      for (const d of await diasSemSaida(e.id).catch(() => [])) {
        if (!d.data || d.data < limite || !Array.isArray(d.marcacoes) || !d.marcacoes.length) continue;
        await escala(d.data.slice(0, 7));
        const s = calcularSaida(d.marcacoes, previsto(e, d.data, escalas, rod, semanaA), d.data);
        if (!s) continue;
        const marc = completar(d.marcacoes, s);
        feitos.push({ nome: e.nome || e.id, dia: d.data, saida: hora(s.ts), motivo: s.motivo, semSaida: true });
        if (!simular) {
          await patch(`funcionarios/${e.id}/dias/${d.data}`, { marcacoes: marc, minutos: minutosFechados(marc), incompleto: false, editado: true, saidaAuto: true, atualizado: agora });
          if (e.dia === d.data) await patch(`funcionarios/${e.id}`, { hoje: marc, status: 'fora', desde: s.ts, incompleto: false, editado: true, atualizado: agora });
        }
      }
    }
    if (!simular && feitos.length) {
      avisar(feitos.map((f) => `${f.nome}: saída lançada ${dm(f.dia)} às ${f.saida} (${f.motivo})`).join('\n'));
      log.log(`[ponto] saída automática: ${feitos.map((f) => `${f.nome} ${f.dia} ${f.saida}`).join(', ')}`);
    }
    return { ativo: true, feitos };
  }

  function ligar() {
    if (!ativo) return;
    const roda = () => passada().catch((e) => log.error('[ponto] saída automática', e.message));
    setTimeout(roda, 2 * 60_000).unref();
    setInterval(roda, 30 * 60_000).unref();
  }
  return { ativo, passada, ligar };
}

module.exports = { completarEsquecido, horaNoDia, criar, calcularSaida, completar, previsto, previstoMin, minutosFechados, semanaDe };
