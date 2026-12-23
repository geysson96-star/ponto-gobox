// Ponto GoBox — código compartilhado entre o painel (computador) e o terminal (celular).
import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, initializeAuth, inMemoryPersistence, onAuthStateChanged, signInWithEmailAndPassword, signInWithCustomToken,
  signOut, createUserWithEmailAndPassword, sendPasswordResetEmail, deleteUser
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache,
  doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot, query, where, writeBatch, deleteField
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./config.js?v=turnos4";

export const configured = !!(firebaseConfig && firebaseConfig.apiKey && !String(firebaseConfig.apiKey).startsWith("COLE"));
export const app = configured ? initializeApp(firebaseConfig) : null;
export const auth = app ? getAuth(app) : null;
let _db = null;
if (app) {
  try { _db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
  catch { _db = initializeFirestore(app, { localCache: memoryLocalCache() }); }
}
export const db = _db;
export {
  onAuthStateChanged, signInWithEmailAndPassword, signInWithCustomToken, signOut, sendPasswordResetEmail,
  doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot, query, where, writeBatch, deleteField
};

/* Cria um login novo sem desconectar o administrador */
export async function createLogin(email, senha) {
  const sec = initializeApp(firebaseConfig, "sec-" + Date.now());
  try {
    const a = initializeAuth(sec, { persistence: inMemoryPersistence });
    const cred = await createUserWithEmailAndPassword(a, email, senha);
    await signOut(a);
    return cred.user.uid;
  } finally { deleteApp(sec).catch(() => {}); }
}

/* Confere e-mail e senha de um login já existente (sem desconectar o administrador) e devolve o uid */
export async function uidDoLogin(email, senha) {
  const sec = initializeApp(firebaseConfig, "chk-" + Date.now());
  try {
    const a = initializeAuth(sec, { persistence: inMemoryPersistence });
    const cred = await signInWithEmailAndPassword(a, email, senha);
    const uid = cred.user.uid; await signOut(a); return uid;
  } finally { deleteApp(sec).catch(() => {}); }
}
/* Apaga de vez um login (libera o e-mail para ser usado de novo). Precisa da senha desse login. */
export async function apagarLogin(email, senha) {
  const sec = initializeApp(firebaseConfig, "del-" + Date.now());
  try {
    const a = initializeAuth(sec, { persistence: inMemoryPersistence });
    const cred = await signInWithEmailAndPassword(a, email, senha);
    const uid = cred.user.uid; await deleteUser(cred.user); return uid;
  } finally { deleteApp(sec).catch(() => {}); }
}

/* ---------- helpers ---------- */
export const $ = (s, el = document) => el.querySelector(s);
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const pad = n => String(n).padStart(2, "0");
export const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/* ---------- Relógio pela internet ----------
   O horário vem do servidor (cabeçalho Date da resposta HTTP), não do relógio do aparelho.
   Guardamos a diferença entre o servidor e o aparelho e corrigimos todo horário com ela. */
export const relogio = { offset: 0, ok: false, ultimo: 0, erro: false };
export const agoraMs = () => Date.now() + relogio.offset;
export const agora = () => new Date(agoraMs());
async function amostra() {
  const t0 = Date.now();
  const r = await fetch(`config.js?relogio=${t0}`, { method: "HEAD", cache: "no-store" });
  const t1 = Date.now();
  const h = r.headers.get("date"); if (!h) throw new Error("sem data");
  const srv = new Date(h).getTime() + 500; // o cabeçalho vem em segundos inteiros
  return { offset: srv - (t0 + t1) / 2, rtt: t1 - t0 };
}
export async function sincronizarRelogio() {
  try {
    const amostras = [];
    for (let i = 0; i < 3; i++) { try { amostras.push(await amostra()); } catch {} }
    if (!amostras.length) throw new Error("offline");
    amostras.sort((a, b) => a.rtt - b.rtt);
    relogio.offset = Math.round(amostras[0].offset); relogio.ok = true; relogio.ultimo = Date.now(); relogio.erro = false;
  } catch { relogio.erro = true; }
  return relogio.ok;
}
export const today = () => dayKey(agora());
export const keyToDate = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
export const hm = ts => { const d = new Date(ts); return pad(d.getHours()) + ":" + pad(d.getMinutes()); };
export const dur = min => { min = Math.max(0, Math.round(min)); return Math.floor(min / 60) + "h" + pad(min % 60); };
export const hmm = min => { const neg = min < 0; min = Math.abs(Math.round(min)); return (neg ? "-" : "") + Math.floor(min / 60) + ":" + pad(min % 60); };
export const saldoTxt = min => { const r = Math.round(min); return (r < 0 ? "−" : "+") + dur(Math.abs(r)); };
export const DOW = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
export const DOWC = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
export const DOWL = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
export const MES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const fmtDay = k => { const d = keyToDate(k); return `${DOW[d.getDay()]}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`; };
export const longDate = d => `${DOWL[d.getDay()]}, ${d.getDate()} de ${MES[d.getMonth()]}`;
export const LABEL = { entrada: "Entrada", pausa: "Início da pausa", retorno: "Fim da pausa", saida: "Saída" };
export const SHORT = { entrada: "Entrada", pausa: "Pausa", retorno: "Retorno", saida: "Saída" };
export const STATUS = { trabalhando: "Trabalhando", pausa: "Em pausa", fora: "Fora" };
export const DIAS_PADRAO = [1, 2, 3, 4, 5];

/* Situação e minutos trabalhados a partir das marcações de um dia */
export function derive(marc, opts = {}) {
  const m = [...(marc || [])].sort((a, b) => a.ts - b.ts);
  let closed = 0, open = null, status = "fora", desde = null;
  for (const x of m) {
    if (x.t === "entrada" || x.t === "retorno") { if (open === null) open = x.ts; status = "trabalhando"; }
    else { if (open !== null) { closed += x.ts - open; open = null; } status = x.t === "pausa" ? "pausa" : "fora"; }
    desde = x.ts;
  }
  let live = closed;
  if (opts.incompleto) status = "fora";
  else if (open !== null && opts.now) live += Math.max(0, opts.now - open);
  return { status, desde, closedMin: closed / 60000, liveMin: live / 60000, open };
}
export const isOpen = e => !!(e && e.status && e.status !== "fora" && !e.incompleto);
export const isStale = e => isOpen(e) && e.dia && e.dia !== today();
export const minHoje = e => (e && e.dia === today()) ? derive(e.hoje, { now: agoraMs(), incompleto: e.incompleto }).liveMin : 0;
export const empStatus = e => isOpen(e) ? e.status : "fora";

/* ---------- Jornada e escala ----------
   Cada funcionário tem uma jornada padrão por dia da semana (minutos; 0 = folga).
   A escala do mês (documento escala/AAAA-MM) guarda ajustes por dia: { [fid]: { "DD": {tipo, min} } }
   tipo: "trabalho" (min = horas previstas), "folga" ou "feriado". */
export const PADRAO_SEMANA = { 0: 0, 1: 480, 2: 480, 3: 480, 4: 480, 5: 480, 6: 240 };
export function semanaDe(e) {
  if (e && e.jornadaSemana) { const o = {}; for (let i = 0; i < 7; i++) o[i] = Number(e.jornadaSemana[i]) || 0; return o; }
  if (e && (Array.isArray(e.diasTrab) || e.jornadaMin)) {
    const dias = Array.isArray(e.diasTrab) ? e.diasTrab : DIAS_PADRAO, jm = e.jornadaMin || 480, o = {};
    for (let i = 0; i < 7; i++) o[i] = dias.includes(i) ? jm : 0;
    return o;
  }
  return { ...PADRAO_SEMANA };
}
export const mesDe = dia => dia.slice(0, 7);
/* Rodízio de sábado: config/geral.rodizio = { ativo, ordem: [fid...], inicio: "AAAA-MM-DD" (um sábado), manhaMin, tardeMin }
   No sábado N (contado a partir de "inicio"), a pessoa na posição i da ordem pega o turno (i + N) mod n:
   posição 0 = manhã, 1 = tarde, as demais folgam. Assim todos giram e trabalham as mesmas horas. */
let ROD = null;
export const setRodizio = r => { ROD = r && r.ativo && Array.isArray(r.ordem) && r.ordem.length && r.inicio ? r : null; };
export function turnoRodizio(fid, dia, rod = ROD) {
  if (!rod || keyToDate(dia).getDay() !== 6 || dia < rod.inicio) return null;
  const i = rod.ordem.indexOf(fid); if (i < 0) return null;
  const n = rod.ordem.length;
  const semanas = Math.round((keyToDate(dia) - keyToDate(rod.inicio)) / 6048e5);
  const pos = (((i - semanas) % n) + n) % n;
  if (pos === 0) return { turno: "manha", min: Number(rod.manhaMin) || 240 };
  if (pos === 1) return { turno: "tarde", min: Number(rod.tardeMin) || 240 };
  return { turno: "folga", min: 0 };
}
export const TURNO = { manha: "Manhã", tarde: "Tarde", folga: "Folga" };
/* ---------- Turnos com horário ----------
   e.turnos = { desde: "AAAA-MM-DD", A: { "1": { i: "10:00", f: "19:00", pi: "14:00", p: 60 }, ... }, B: {...} ou null }
   Chave = dia da semana (0 dom … 6 sáb); dia que não aparece = folga. Com B preenchido, as semanas se alternam.
   config/geral.semanaA = uma segunda-feira de semana A (vale para a equipe toda). */
let SEM_A = null;
export const setSemanaA = v => { SEM_A = /^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : null; };
export const hmMin = t => { const [h, m] = String(t || "").split(":").map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };
export const minHm = n => { n = ((Math.round(n) % 1440) + 1440) % 1440; return `${pad(Math.floor(n / 60))}:${pad(n % 60)}`; };
export const horaCurta = t => { const n = hmMin(t); return n === null ? "" : `${Math.floor(n / 60)}h${n % 60 ? pad(n % 60) : ""}`; };
export const segundaDe = dia => { const d = keyToDate(dia), w = (d.getDay() + 6) % 7; return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - w)); };
export function semanaAB(dia, ancora = SEM_A) {
  if (!ancora) return "A";
  const n = Math.round((keyToDate(segundaDe(dia)) - keyToDate(segundaDe(ancora))) / 6048e5);
  return ((n % 2) + 2) % 2 ? "B" : "A";
}
export function minTurno(t) { if (!t || !t.i || !t.f) return 0; let d = hmMin(t.f) - hmMin(t.i); if (d <= 0) d += 1440; return Math.max(0, d - (Number(t.p) || 0)); }
export const temTurnos = (e, dia) => !!(e && e.turnos && e.turnos.A && (!dia || !e.turnos.desde || dia >= e.turnos.desde));
export function turnoDia(e, dia) {
  if (!temTurnos(e, dia)) return null;
  const sem = e.turnos.B ? semanaAB(dia) : "A", t = (e.turnos[sem] || {})[keyToDate(dia).getDay()];
  return { semana: e.turnos.B ? sem : "", ...(t || {}), min: minTurno(t) };
}
export const turnoTxt = p => p && p.ini ? `${horaCurta(p.ini)}–${horaCurta(p.fim)}` : "";
/* Confere um turno/semana e devolve avisos simples (intervalo, jornada do dia, descanso entre dias) */
export function avisosTurnos(sem) {
  const av = [], dias = [1, 2, 3, 4, 5, 6, 0]; let tot = 0;
  dias.forEach((d, k) => {
    const t = (sem || {})[d]; if (!t) return;
    const m = minTurno(t), pz = Number(t.p) || 0; tot += m;
    if (m > 600) av.push(`${DOWC[d]}: mais de 10 horas no dia`);
    if (m > 360 && pz < 60) av.push(`${DOWC[d]}: acima de 6 horas, o intervalo costuma ser de 1 hora no mínimo`);
    else if (m > 240 && m <= 360 && pz < 15) av.push(`${DOWC[d]}: entre 4 e 6 horas, o intervalo costuma ser de 15 minutos`);
    const prox = (sem || {})[dias[k + 1]];
    if (prox && 1440 - hmMin(t.f) + hmMin(prox.i) < 660) av.push(`${DOWC[d]} para ${DOWC[dias[k + 1]]}: menos de 11 horas de descanso`);
  });
  if (tot > 2640) av.push(`A semana passa de 44 horas (${dur(tot)})`);
  return av;
}
/* Pausa marcada e nunca encerrada antes da saída: as horas depois dela se perdem */
export function pausaSemVolta(marc) {
  const m = [...(marc || [])].sort((a, b) => a.ts - b.ts);
  for (let i = 0; i < m.length - 1; i++) if (m[i].t === "pausa" && m[i + 1].t === "saida" && m[i + 1].ts - m[i].ts > 20 * 60000) return { pausa: m[i].ts, saida: m[i + 1].ts };
  return null;
}

/* Marcação esquecida: completa o dia sem nunca dar hora extra (o total não passa do previsto).
   - não voltou da pausa: a volta entra depois do intervalo dele, ou mais tarde, até o dia caber no previsto;
   - não marcou a pausa: o intervalo do turno é descontado;
   - não marcou a saída: entra no horário normal de saída.
   Dia com todas as marcações feitas pela pessoa não muda: hora extra de verdade continua valendo.
   p = { min, ini, fim, pausaMin, pausaIni }; naHora("HH:MM") = instante desse horário no dia.
   Devolve null (nada a completar) ou { add: [marcações], volta, pausa, saida, motivo }. Cópia igual em src/ponto-saida.js. */
export function completarEsquecido(marc, p, naHora) {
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
/* naHora para um dia, no relógio deste aparelho */
export const horaNoDia = dia => t => { const d = keyToDate(dia); d.setHours(0, hmMin(t), 0, 0); return d.getTime(); };

/* Horas previstas num dia, considerando o ajuste da escala quando existir */
export function previsto(e, dia, escalas) {
  const ov = escalas && escalas[mesDe(dia)] && escalas[mesDe(dia)][e.id] && escalas[mesDe(dia)][e.id][dia.slice(8)];
  if (ov && ov.tipo) {
    const t = ov.tipo === "trabalho" && ov.i && ov.f ? { ini: ov.i, fim: ov.f, pausaMin: Number(ov.p) || 0, pausaIni: ov.pi || "" } : {};
    return { min: ov.tipo === "trabalho" ? (ov.i && ov.f ? minTurno(ov) : Number(ov.min) || 0) : 0, tipo: ov.tipo, ajustado: true, ...t };
  }
  const tn = turnoDia(e, dia);
  if (tn) return { min: tn.min, tipo: tn.min ? "trabalho" : "folga", ajustado: false, semana: tn.semana, ...(tn.min ? { ini: tn.i, fim: tn.f, pausaMin: Number(tn.p) || 0, pausaIni: tn.pi || "" } : {}) };
  const r = turnoRodizio(e.id, dia);
  if (r) return { min: r.min, tipo: r.min ? "trabalho" : "folga", turno: r.turno, ajustado: false };
  const m = semanaDe(e)[keyToDate(dia).getDay()] || 0;
  return { min: m, tipo: m ? "trabalho" : "folga", ajustado: false };
}
/* Dias em que alguém da equipe bateu ponto. Dia com escala e sem ponto de NINGUÉM = folga geral (feriado, loja
   fechada): não é falta. Se pelo menos uma pessoa bateu, quem estava na escala e não veio tem falta. */
export const diasComPonto = listas => new Set(listas.flat().filter(d => (d.marcacoes || []).length).map(d => d.data));
/* Horas extras: o que passa do previsto (50%). Em dia sem jornada: domingo e feriado contam 100%, demais folgas 50%.
   Diferenças até a tolerância (padrão 10 min, CLT art. 58 §1º) não contam. */
export function extrasDia(e, dia, min, tol, escalas) {
  const p = previsto(e, dia, escalas);
  if (!p.min) {
    const cem = p.tipo === "feriado" || keyToDate(dia).getDay() === 0;
    return { util: false, prev: p, ex50: cem ? 0 : min, ex100: cem ? min : 0, deb: 0 };
  }
  const diff = min - p.min;
  return { util: true, prev: p, ex50: diff > tol ? diff : 0, ex100: 0, deb: diff < -tol ? -diff : 0 };
}
export const horasTxt = min => { min = Math.round(min || 0); const h = Math.floor(min / 60), m = min % 60; return m ? `${h}h${pad(m)}` : `${h}h`; };

/* Grava um dia (e atualiza o resumo do funcionário quando é o dia mais recente) numa única operação */
export function batchDay(b, e, dia, marc, { incompleto = false, editado = false } = {}) {
  marc = [...marc].sort((a, b2) => a.ts - b2.ts).map(x => ({ t: x.t, ts: x.ts, ...(x.auto ? { auto: true } : {}) }));
  const d = derive(marc, { incompleto });
  const now = agoraMs();
  b.set(doc(db, "funcionarios", e.id, "dias", dia), { data: dia, marcacoes: marc, minutos: Math.round(d.closedMin), incompleto, editado, atualizado: now });
  if (!e.dia || dia >= e.dia) {
    b.update(doc(db, "funcionarios", e.id), { dia, hoje: marc, status: d.status, desde: d.desde, incompleto, editado, atualizado: now });
  }
}

export function errMsg(e) {
  const c = e && e.code ? String(e.code) : "";
  if (c.includes("permission-denied")) return "Esta conta não tem permissão para isso.";
  if (c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found") || c.includes("invalid-email")) return "E-mail ou senha incorretos.";
  if (c.includes("email-already-in-use")) return "Já existe um acesso com esse e-mail.";
  if (c.includes("weak-password")) return "A senha precisa ter pelo menos 6 caracteres.";
  if (c.includes("too-many-requests")) return "Muitas tentativas. Aguarde alguns minutos.";
  if (c.includes("network") || c.includes("unavailable")) return "Sem conexão com a internet. Tente de novo.";
  return "Não foi possível concluir agora. Tente de novo.";
}

let toastT;
export function toast(msg, err = false) {
  const r = $("#toast-root"); if (!r) return;
  r.innerHTML = `<div class="toast ${err ? "err" : ""}" role="status">${esc(msg)}</div>`;
  clearTimeout(toastT); toastT = setTimeout(() => r.innerHTML = "", err ? 6000 : 3500);
}

export function notConfigured(root) {
  root.innerHTML = `<div class="gate"><img src="logo.png" alt="GoBox" style="width:200px;margin:0 auto"><h1>Falta conectar o Firebase</h1><p class="muted">Preencha o arquivo config.js com a configuração do seu projeto Firebase.</p></div>`;
}
