'use strict';
// Saída automática no Ponto GoBox: quando o funcionário bateu a entrada e esqueceu a saída,
// lança a saída no horário em que ele deveria sair (entrada + horas previstas do dia + pausas).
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
function previstoMin(e, dia, escalas, rod) {
  const ov = escalas && escalas[dia.slice(0, 7)] && escalas[dia.slice(0, 7)][e.id] && escalas[dia.slice(0, 7)][e.id][dia.slice(8)];
  if (ov && ov.tipo) return ov.tipo === 'trabalho' ? (Number(ov.min) || 0) : 0;
  const r = turnoRodizio(e.id, dia, rod);
  if (r !== null) return r;
  return semanaDe(e)[dowDe(dia)] || 0;
}

// Calcula a saída que falta. Devolve null se o dia já está fechado.
// Dia sem jornada prevista (folga trabalhada): usa 4 horas.
function calcularSaida(marcacoes, prevMin) {
  const m = [...(marcacoes || [])].sort((a, b) => a.ts - b.ts);
  if (!m.length) return null;
  const ultima = m[m.length - 1];
  if (ultima.t === 'saida') return null;
  if (ultima.t === 'pausa') return { ts: ultima.ts + 60_000, motivo: 'pausa sem retorno' }; // fecha logo depois da pausa
  const entrada = m.find((x) => x.t === 'entrada') || m[0];
  let pausas = 0; let abertaPausa = null;
  for (const x of m) {
    if (x.t === 'pausa') abertaPausa = x.ts;
    else if (x.t === 'retorno' && abertaPausa !== null) { pausas += x.ts - abertaPausa; abertaPausa = null; }
  }
  const min = prevMin > 0 ? prevMin : 240;
  const ts = Math.max(entrada.ts + min * 60_000 + pausas, ultima.ts + 60_000);
  return { ts, motivo: prevMin > 0 ? `${Math.round(min / 60 * 10) / 10}h previstas` : 'dia sem jornada (4h)' };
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

  function avisar(texto) {
    try {
      const fs = require('node:fs'); const path = require('node:path');
      const topico = JSON.parse(fs.readFileSync(path.join(dataDir, 'monitor.json'), 'utf8')).topico;
      if (!topico) return;
      const titulo = 'Ponto: saída automática';
      fetchFn(`https://ntfy.sh/${encodeURIComponent(topico)}`, { method: 'POST', headers: { Title: `=?UTF-8?B?${Buffer.from(titulo).toString('base64')}?=`, Tags: 'clock' }, body: texto }).catch(() => {});
    } catch { /* sem monitor */ }
  }

  const hora = (ts) => { const d = new Date(ts + FUSO); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
  const dm = (dia) => dia.split('-').reverse().slice(0, 2).join('/');

  // simular=true: só diz o que faria.
  async function passada({ simular = false, agora = Date.now() } = {}) {
    if (!ativo) return { ativo: false, feitos: [] };
    const hoje = diaDe(agora);
    const funcionarios = await listar('funcionarios');
    const geral = await lerDoc('config/geral').catch(() => null);
    const rod = geral && geral.rodizio;
    const escalas = {};
    const escala = async (mes) => { if (!(mes in escalas)) escalas[mes] = await lerDoc(`escala/${mes}`).catch(() => null) || {}; return escalas; };
    const feitos = [];
    for (const e of funcionarios) {
      if (e.ativo === false) continue;
      // 1) Dia em aberto no resumo do funcionário.
      if (e.dia && e.status && e.status !== 'fora' && !e.incompleto && Array.isArray(e.hoje) && e.hoje.length) {
        await escala(e.dia.slice(0, 7));
        const s = calcularSaida(e.hoje, previstoMin(e, e.dia, escalas, rod));
        if (s && (e.dia < hoje || agora > s.ts + folgaMin * 60_000)) {
          const marc = [...e.hoje.map((x) => ({ t: x.t, ts: x.ts })), { t: 'saida', ts: s.ts, auto: true }].sort((a, b) => a.ts - b.ts);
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
        const s = calcularSaida(d.marcacoes, previstoMin(e, d.data, escalas, rod));
        if (!s) continue;
        const marc = [...d.marcacoes.map((x) => ({ t: x.t, ts: x.ts })), { t: 'saida', ts: s.ts, auto: true }].sort((a, b) => a.ts - b.ts);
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

module.exports = { criar, calcularSaida, previstoMin, minutosFechados, semanaDe };
