'use strict';
// Em que dias a GoBox não abre: feriados nacionais (ligados por padrão) e os dias escritos no painel
// (Integrações e ajustes › Site público › Dias fechados). O robô dos clientes e a página pública leem daqui.

const DIA = 86400_000;
const AVISAR_ANTES = 7; // a faixa do site aparece uma semana antes
const SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const CURTOS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];

const doIso = (iso) => Date.parse(`${iso}T12:00:00Z`);
const paraIso = (ms) => new Date(ms).toISOString().slice(0, 10);
const mais = (iso, n) => paraIso(doIso(iso) + n * DIA);
const diaDaSemana = (iso) => new Date(doIso(iso)).getUTCDay();
const hoje = (agora = Date.now()) => new Date(agora - 3 * 3600_000).toISOString().slice(0, 10); // Sergipe: UTC-3
const curta = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const porExtenso = (iso) => `${SEMANA[diaDaSemana(iso)]}, ${curta(iso)}`;

function pascoa(a) {
  const c = Math.floor(a / 100); const g = a % 19; const k = Math.floor((c - 17) / 25);
  let i = (c - Math.floor(c / 4) - Math.floor((c - k) / 3) + 19 * g + 15) % 30;
  i -= Math.floor(i / 28) * (1 - Math.floor(i / 28) * Math.floor(29 / (i + 1)) * Math.floor((21 - g) / 11));
  const j = (a + Math.floor(a / 4) + i + 2 - c + Math.floor(c / 4)) % 7; const l = i - j;
  const mes = 3 + Math.floor((l + 40) / 44); const dia = l + 28 - 31 * Math.floor(mes / 4);
  return `${a}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}
function nacionais(ano) {
  return { [`${ano}-01-01`]: 'Ano-Novo', [mais(pascoa(ano), -2)]: 'Sexta-feira Santa', [`${ano}-04-21`]: 'Tiradentes', [`${ano}-05-01`]: 'Dia do Trabalho',
    [`${ano}-09-07`]: 'Independência', [`${ano}-10-12`]: 'Nossa Senhora Aparecida', [`${ano}-11-02`]: 'Finados', [`${ano}-11-15`]: 'Proclamação da República',
    [`${ano}-11-20`]: 'Consciência Negra', [`${ano}-12-25`]: 'Natal' };
}

// "31/12/2026 a 03/01/2027 Recesso", "08/07 Emancipação de Sergipe". Sem o ano, vale a próxima vez.
function lerLinha(linha, agora = Date.now()) {
  const m = /^\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?:\s*(?:a|até|ate|-|–)\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?)?\s*[·:,–-]?\s*(.*)$/i.exec(String(linha || ''));
  if (!m) return null;
  const h = hoje(agora); const anoAtual = Number(h.slice(0, 4));
  const montar = (d, mes, a) => { const iso = `${a}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`; const t = doIso(iso); return Number.isFinite(t) && paraIso(t) === iso ? iso : null; };
  const proximo = (d, mes, desde) => { const a = Number(desde.slice(0, 4)); const x = montar(d, mes, a); return x && x >= desde ? x : montar(d, mes, a + 1); };
  let de; let ate;
  if (m[4]) {
    ate = m[6] ? montar(m[4 + 0], m[5], Number(m[6])) : null;
    de = m[3] ? montar(m[1], m[2], Number(m[3])) : null;
    if (!ate && de) ate = proximo(m[4], m[5], de);
    if (!de && !ate) { ate = proximo(m[4], m[5], h); }
    if (!de && ate) { const a = Number(ate.slice(0, 4)); de = montar(m[1], m[2], a); if (de && de > ate) de = montar(m[1], m[2], a - 1); }
  } else { de = m[3] ? montar(m[1], m[2], Number(m[3])) : proximo(m[1], m[2], `${anoAtual}${h.slice(4)}`); ate = de; }
  if (!de || !ate || ate < de || doIso(ate) - doIso(de) > 60 * DIA) return null;
  return { de, ate, motivo: String(m[7] || '').trim().slice(0, 60) };
}
function escrever(d) {
  const f = (iso) => `${curta(iso)}/${iso.slice(0, 4)}`;
  return `${f(d.de)}${d.ate !== d.de ? ` a ${f(d.ate)}` : ''}${d.motivo ? ` ${d.motivo}` : ''}`;
}
// O que vem do painel: linhas de texto. Guarda só o que entendeu e devolve o que não entendeu.
function lerLista(linhas, agora = Date.now()) {
  const dias = []; const ruins = [];
  for (const l of (Array.isArray(linhas) ? linhas : []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 40)) { const d = lerLinha(l, agora); if (d) dias.push(d); else ruins.push(l.slice(0, 60)); }
  return { dias: dias.filter((d) => d.ate >= mais(hoje(agora), -30)).sort((a, b) => a.de.localeCompare(b.de)), ruins };
}

// Horário de um dia da semana, tirado das linhas do site ("Seg a sex · 8h às 19h"). null = não abre.
function horasDoDia(linhas, semana) {
  let achou = false;
  for (const l of linhas || []) {
    const t = String(l).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); const [quais, ...resto] = t.split(/·|:(?!\d)/);
    const ds = [...quais.matchAll(/\b(dom|seg|ter|qua|qui|sex|sab)[a-z-]*/g)].map((x) => CURTOS.indexOf(x[1])); if (!ds.length) continue; achou = true;
    const intervalo = ds.length === 2 && /\b(a|ate)\b/.test(quais.replace(/^\W+/, ''));
    const serve = intervalo ? (ds[0] <= ds[1] ? semana >= ds[0] && semana <= ds[1] : semana >= ds[0] || semana <= ds[1]) : ds.includes(semana);
    if (serve) return String(l).split(/·|:(?!\d)/).slice(1).join('·').trim() || resto.join(' ').trim() || 'horário normal';
  }
  return achou ? null : 'horário normal';
}

// Motivo de não abrir no dia (feriado ou escrito no painel); null = dia comum.
function motivoDe(cfg, iso) {
  const d = (cfg.dias || []).find((x) => iso >= x.de && iso <= x.ate); if (d) return d.motivo || 'recesso';
  return (cfg.feriados !== false && nacionais(Number(iso.slice(0, 4)))[iso]) || null;
}
const abre = (cfg, linhas, iso) => !motivoDe(cfg, iso) && horasDoDia(linhas, diaDaSemana(iso)) !== null;

// Próximos períodos fechados fora do normal, já juntando com o domingo do meio e dizendo quando volta.
function proximos(cfg, linhas, { agora = Date.now(), dias = 45 } = {}) {
  const h = hoje(agora); const r = []; let i = 0;
  while (i <= dias) {
    const iso = mais(h, i);
    if (!motivoDe(cfg, iso)) { i += 1; continue; }
    let fim = i; const motivos = [];
    for (let j = i; j < i + 90 && !abre(cfg, linhas, mais(h, j)); j += 1) { fim = j; const m = motivoDe(cfg, mais(h, j)); if (m && !motivos.includes(m)) motivos.push(m); }
    // O domingo no fim de um feriado de um dia só não entra no período, só na volta.
    let ultimo = fim; while (ultimo > i && !motivoDe(cfg, mais(h, ultimo))) ultimo -= 1;
    r.push({ de: iso, ate: mais(h, ultimo), motivo: motivos[0], volta: mais(h, fim + 1) }); i = fim + 1;
  }
  return r;
}
function frase(p, agora = Date.now()) {
  const volta = `Voltamos ${SEMANA[diaDaSemana(p.volta)]}, ${curta(p.volta)}.`;
  if (p.de <= hoje(agora)) return p.ate === hoje(agora) ? `Hoje a GoBox está fechada. ${volta}` : `A GoBox está fechada até ${porExtenso(p.ate)}. ${volta}`;
  return p.de === p.ate ? `A GoBox não abre ${porExtenso(p.de)}. ${volta}` : `A GoBox fecha de ${porExtenso(p.de)}, a ${porExtenso(p.ate)}. ${volta}`;
}
function aviso(cfg, linhas, agora = Date.now()) {
  const p = proximos(cfg, linhas, { agora, dias: AVISAR_ANTES })[0]; return p ? frase(p, agora) : null;
}
// Duas semanas dia a dia, para o robô nunca precisar adivinhar se abre.
function calendario(cfg, linhas, { agora = Date.now(), dias = 14 } = {}) {
  return Array.from({ length: dias }, (_, i) => { const iso = mais(hoje(agora), i); const m = motivoDe(cfg, iso); const h = horasDoDia(linhas, diaDaSemana(iso)); return `${porExtenso(iso)}: ${m ? `FECHADO (${m})` : h === null ? 'FECHADO' : `aberto, ${h}`}`; });
}

module.exports = { nacionais, pascoa, lerLinha, lerLista, escrever, horasDoDia, motivoDe, abre, proximos, frase, aviso, calendario, hoje };
