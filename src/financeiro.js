'use strict';
const eventos = require('./eventos');
// Painel financeiro: quanto a GoBox ganhou no mês com cada empresa.
//
// Shopee: conta o total EXPEDIDO no mês (drop-offs coletados pela Shopee) e as
// retiradas feitas no mês, pela data de saída. Mercado Livre e Correios: pelo mês
// em que o pacote chegou na agência (recebido_em; ou a primeira vez que o site o viu). Itens que os portais não
// mostram (devoluções da Shopee, falhas e rotas NEx do Mercado Livre) entram como
// ajuste manual no painel. Os ajustes também corrigem as contagens automáticas.

const FUSO_MS = -3 * 3600 * 1000; // America/Bahia (UTC-03:00, sem horário de verão)

// Shopee: valor por pacote cai por faixa de quantidade no mês (planilha "COMISSÃO SHOPEE").
const FAIXAS_SHOPEE = [[500, 0.70], [500, 0.60], [4000, 0.50], [5000, 0.40], [5000, 0.30], [Infinity, 0.20]];
const DEVOLUCAO_SHOPEE = 0.80;
const MEDALHAS_PADRAO = {
  bronze: { nome: 'Bronze', percentual: 0, fixo: 0 },
  prata: { nome: 'Prata', percentual: 1, fixo: 150 },
  ouro: { nome: 'Ouro', percentual: 2, fixo: 250 },
  platina: { nome: 'Platina', percentual: 4, fixo: 350 }
};
// Mercado Livre (tela "Confira seu acumulado atual"), fecha por quinzena.
const VALORES_ML = { delivery: 2.60, pickup: 0.65, falhas: 0.65, nex: 10.00 };
const VALOR_CORREIOS = 1.20;

const ITENS = {
  shopee: ['expedidos', 'retiradas', 'devolucoes'],
  ml: ['delivery', 'pickup', 'falhas', 'nex'],
  correios: ['pacotes']
};

const centavos = (v) => Math.round(v * 100) / 100;

function porFaixas(n) {
  let resto = Math.max(0, Math.floor(n));
  let total = 0;
  for (const [qtd, valor] of FAIXAS_SHOPEE) {
    const u = Math.min(resto, qtd);
    total += u * valor;
    resto -= u;
    if (resto <= 0) break;
  }
  return total;
}
// Valor do n-ésimo pacote (1 = primeiro do mês) na tabela de faixas.
function valorDoPacote(n) {
  let limite = 0;
  for (const [qtd, valor] of FAIXAS_SHOPEE) { limite += qtd; if (n <= limite) return valor; }
  return FAIXAS_SHOPEE[FAIXAS_SHOPEE.length - 1][1];
}

function calcularShopee(q, medalha) {
  const exp = porFaixas(q.expedidos - q.devolucoes);
  const ret = porFaixas(q.retiradas);
  const dev = q.devolucoes * DEVOLUCAO_SHOPEE;
  const base = exp + ret + dev;
  const total = base * (1 + medalha.percentual / 100) + (base > 0 ? medalha.fixo : 0);
  return {
    itens: { expedidos: centavos(exp), retiradas: centavos(ret), devolucoes: centavos(dev) },
    base: centavos(base), bonusMedalha: centavos(total - base), total: centavos(total)
  };
}
function calcularMlQuinzena(q) {
  const itens = {};
  let total = 0;
  for (const k of ITENS.ml) { itens[k] = centavos(q[k] * VALORES_ML[k]); total += q[k] * VALORES_ML[k]; }
  return { itens, total: centavos(total) };
}

// ---------- datas no fuso da agência ----------
function mesAtual(agora = Date.now()) {
  const d = new Date(agora + FUSO_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
function limitesDoMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  const ini = Date.UTC(a, m - 1, 1) - FUSO_MS;
  const meio = Date.UTC(a, m - 1, 16) - FUSO_MS;
  const fim = Date.UTC(a, m, 1) - FUSO_MS;
  const iso = (t) => new Date(t).toISOString();
  const ultimoDia = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return { ini: iso(ini), meio: iso(meio), fim: iso(fim), ultimoDia };
}

// ---------- configuração e ajustes (guardados no banco) ----------
function garantirTabela(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS financeiro (chave TEXT PRIMARY KEY, json TEXT NOT NULL)`);
}
function ler(db, chave, padrao) {
  garantirTabela(db);
  const r = db.prepare('SELECT json FROM financeiro WHERE chave = ?').get(chave);
  if (!r) return padrao;
  try { return JSON.parse(r.json); } catch { return padrao; }
}
function gravar(db, chave, valor) {
  garantirTabela(db);
  db.prepare(`INSERT INTO financeiro (chave, json) VALUES (?, ?)
              ON CONFLICT(chave) DO UPDATE SET json = excluded.json`).run(chave, JSON.stringify(valor));
  eventos.emit('estado');
}
function configuracao(db) {
  const c = ler(db, 'config', {});
  const medalhas = {};
  for (const [id, p] of Object.entries(MEDALHAS_PADRAO)) medalhas[id] = { ...p, ...((c.medalhas || {})[id] || {}) };
  const medalhaPorMes = c.medalhaPorMes || {};
  const incluirEstimadoMl = c.incluirEstimadoMl !== false; // ligado por padrão
  const incluirEstimadoShopee = c.incluirEstimadoShopee !== false;
  const descontarEntregas = c.descontarEntregas === true; // desligado por padrão
  const descontarEntregasMl = c.descontarEntregasMl === true; // ML sem o custo dos motoristas (desligado por padrão)
  return { medalhas, medalhaPorMes, incluirEstimadoMl, incluirEstimadoShopee, descontarEntregas, descontarEntregasMl };
}
// Liga ou desliga o desconto do pagamento dos entregadores (lucro líquido).
function salvarDescontoEntregas(db, ligado, tipo = 'entregadores') {
  const c = ler(db, 'config', {});
  if (tipo === 'ml') c.descontarEntregasMl = Boolean(ligado); else c.descontarEntregas = Boolean(ligado);
  gravar(db, 'config', c);
  return Boolean(ligado);
}
// Liga ou desliga o recebimento estimado (Mercado Livre ou Shopee) na conta.
function salvarEstimado(db, fonte, ligado) {
  const c = ler(db, 'config', {});
  if (fonte === 'ml') c.incluirEstimadoMl = Boolean(ligado);
  else if (fonte === 'shopee') c.incluirEstimadoShopee = Boolean(ligado);
  else throw new Error('Empresa inválida.');
  gravar(db, 'config', c);
  return Boolean(ligado);
}
const salvarEstimadoMl = (db, ligado) => salvarEstimado(db, 'ml', ligado);
function ajustesVazios() {
  return { shopee: { expedidos: 0, retiradas: 0, devolucoes: 0 },
    ml: { q1: { delivery: 0, pickup: 0, falhas: 0, nex: 0 }, q2: { delivery: 0, pickup: 0, falhas: 0, nex: 0 } },
    correios: { pacotes: 0 } };
}
function ajustesDoMes(db, mes) {
  const a = ler(db, `ajustes:${mes}`, null);
  const v = ajustesVazios();
  if (!a) return v;
  for (const k of ITENS.shopee) v.shopee[k] = Number(a.shopee?.[k]) || 0;
  for (const q of ['q1', 'q2']) for (const k of ITENS.ml) v.ml[q][k] = Number(a.ml?.[q]?.[k]) || 0;
  v.correios.pacotes = Number(a.correios?.pacotes) || 0;
  return v;
}

const inteiro = (v, min, max) => {
  const n = Math.trunc(Number(v));
  if (!Number.isFinite(n)) return 0;
  return Math.min(max, Math.max(min, n));
};
function salvarAjustes(db, mes, entrada) {
  const v = ajustesVazios();
  for (const k of ITENS.shopee) v.shopee[k] = inteiro(entrada?.shopee?.[k], -100000, 100000);
  for (const q of ['q1', 'q2']) for (const k of ITENS.ml) v.ml[q][k] = inteiro(entrada?.ml?.[q]?.[k], -100000, 100000);
  v.correios.pacotes = inteiro(entrada?.correios?.pacotes, -100000, 100000);
  gravar(db, `ajustes:${mes}`, v);
  return v;
}
function salvarMedalha(db, mes, entrada) {
  const c = configuracao(db);
  if (entrada.medalha !== undefined) {
    if (!MEDALHAS_PADRAO[entrada.medalha]) throw new Error('Medalha inválida.');
    c.medalhaPorMes[mes] = entrada.medalha;
  }
  if (entrada.valores && typeof entrada.valores === 'object') {
    for (const [id, p] of Object.entries(entrada.valores)) {
      if (!MEDALHAS_PADRAO[id]) continue;
      const pct = Number(p.percentual); const fixo = Number(p.fixo);
      if (Number.isFinite(pct) && pct >= 0 && pct <= 100) c.medalhas[id].percentual = Math.round(pct * 100) / 100;
      if (Number.isFinite(fixo) && fixo >= 0 && fixo <= 100000) c.medalhas[id].fixo = Math.round(fixo * 100) / 100;
    }
  }
  gravar(db, 'config', c);
  return c;
}

// ---------- contagem automática ----------
// Um pacote pode estar guardado com dois códigos (ex.: Shopee guarda o ID do envio
// e o código de rastreio); external_id junta os dois para não contar em dobro.
// Cache da contagem por mês: refaz só quando algum pacote mudou e já passaram 3 minutos (o tempo entre as leituras dos portais).
// Num servidor fraco a contagem de ~50 mil pacotes trava tudo por alguns segundos.
const CACHE_MS = process.env.NODE_ENV === 'test' ? 60_000 : 3 * 60_000;
let versaoPacotes = 0;
require('./eventos').on('pacotes', () => { versaoPacotes += 1; });
const cacheContagem = new Map();
function contar(db, mes) {
  const c = cacheContagem.get(mes);
  if (c && c.db === db && (c.versao === versaoPacotes || Date.now() - c.em < CACHE_MS)) return c.res;
  const res = contarAgora(db, mes);
  cacheContagem.set(mes, { db, versao: versaoPacotes, em: Date.now(), res });
  if (cacheContagem.size > 24) cacheContagem.delete(cacheContagem.keys().next().value);
  return res;
}
function contarAgora(db, mes) {
  const { ini, meio, fim } = limitesDoMes(mes);
  // Desempenho: três buscas por faixa de data (com índice) em vez de varrer todos os pacotes.
  // Shopee conta pela SAÍDA; Mercado Livre e Correios pela CHEGADA.
  const campos = 'source, tipo, situacao, volume, COALESCE(recebido_em, first_seen_at) AS chegada, saida_em, COALESCE(external_id, code) AS chave, code';
  // Shopee (dezenas de milhares por mês): o banco conta direto; só os 12 mais recentes vêm para a lista.
  const saiuShopee = `source = 'shopee' AND saida_em >= ? AND saida_em < ? AND (
    (COALESCE(tipo, '') = 'retirada' AND situacao = 'retirado') OR (COALESCE(tipo, '') <> 'retirada' AND situacao IN ('enviado', 'saiu')))`;
  const totaisShopee = { ret: 0, exp: 0 };
  for (const t of db.prepare(`SELECT COALESCE(tipo, '') = 'retirada' AS ret, COUNT(DISTINCT COALESCE(external_id, code)) AS n
    FROM packages WHERE ${saiuShopee} GROUP BY 1`).all(ini, fim)) totaisShopee[t.ret ? 'ret' : 'exp'] = t.n;
  const recentesShopee = db.prepare(`SELECT ${campos} FROM packages WHERE ${saiuShopee} ORDER BY saida_em DESC LIMIT 12`).all(ini, fim);
  const falta = { ret: totaisShopee.ret, exp: totaisShopee.exp };
  for (const r of recentesShopee) { const k = r.tipo === 'retirada' ? 'ret' : 'exp'; r.ordem = falta[k]; falta[k] -= 1; }
  const rows = [
    ...recentesShopee,
    ...db.prepare(`SELECT ${campos} FROM packages WHERE source IN ('ml', 'correios') AND recebido_em >= ? AND recebido_em < ?`).all(ini, fim),
    ...db.prepare(`SELECT ${campos} FROM packages WHERE source IN ('ml', 'correios') AND recebido_em IS NULL AND first_seen_at >= ? AND first_seen_at < ?`).all(ini, fim)
  ];
  const vistos = new Set();
  const lista = [];
  for (const r of rows) {
    // Shopee: conta o que SAIU no mês (total expedido e retiradas feitas), pela data de saída.
    // Mercado Livre e Correios: contam pela data de chegada na agência.
    let em;
    if (r.source === 'shopee') {
      const saiu = r.tipo === 'retirada' ? r.situacao === 'retirado' : (r.situacao === 'enviado' || r.situacao === 'saiu');
      if (!saiu || !r.saida_em) continue;
      em = r.saida_em;
    } else {
      em = r.chegada;
    }
    if (!(em >= ini && em < fim)) continue;
    const k = `${r.source}|${r.chave}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    r.em = em;
    lista.push(r);
  }
  lista.sort((a, b) => (a.em < b.em ? -1 : a.em > b.em ? 1 : 0));

  const auto = ajustesVazios();
  auto.shopee.retiradas = totaisShopee.ret;
  auto.shopee.expedidos = totaisShopee.exp;
  for (const r of lista) {
    if (r.source === 'shopee') {
      // já contado pelo banco
    } else if (r.source === 'ml') {
      const q = r.em < meio ? 'q1' : 'q2';
      if (r.volume && r.volume !== 'shipment') continue; // saca: os pacotes dela contam
      if (r.tipo === 'retirada') auto.ml[q].pickup += 1;
      else if (r.tipo !== 'nex') auto.ml[q].delivery += 1; // NEx é pago por rota
    } else if (r.source === 'correios') {
      auto.correios.pacotes += 1;
    }
  }
  return { auto, lista };
}

// Últimos pacotes do mês com o valor que cada um somou (antes da medalha).
function ultimos(lista, limite = 12) {
  const n = { exp: 0, ret: 0 };
  const saida = [];
  for (const r of lista) {
    let item; let valor;
    if (r.source === 'shopee') {
      if (r.tipo === 'retirada') { n.ret += 1; item = 'Retirada'; valor = valorDoPacote(r.ordem ?? n.ret); }
      else { n.exp += 1; item = 'Expedido'; valor = valorDoPacote(r.ordem ?? n.exp); }
    } else if (r.source === 'ml') {
      if (r.volume && r.volume !== 'shipment') { item = 'Saca'; valor = 0; }
      else if (r.tipo === 'nex') { item = 'NEx (pago por rota)'; valor = 0; }
      else if (r.tipo === 'retirada') { item = 'Pick Up'; valor = VALORES_ML.pickup; }
      else { item = 'Delivery'; valor = VALORES_ML.delivery; }
    } else if (r.source === 'correios') { item = 'Pacote'; valor = VALOR_CORREIOS; } else continue;
    saida.push({ fonte: r.source, item, codigo: r.code, em: r.em, valor });
  }
  return saida.slice(-limite).reverse();
}

function somar(a, b) {
  const v = ajustesVazios();
  for (const k of ITENS.shopee) v.shopee[k] = Math.max(0, a.shopee[k] + b.shopee[k]);
  for (const q of ['q1', 'q2']) for (const k of ITENS.ml) v.ml[q][k] = Math.max(0, a.ml[q][k] + b.ml[q][k]);
  v.correios.pacotes = Math.max(0, a.correios.pacotes + b.correios.pacotes);
  return v;
}

// ---------- Shopee: totais do mês lidos do portal ----------
function salvarTotaisShopee(db, d) {
  const mes = d && typeof d.mes === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(d.mes) ? d.mes : null;
  const n = (v) => { const x = Math.trunc(Number(v)); return Number.isFinite(x) && x >= 0 && x <= 1e7 ? x : null; };
  const expedidos = n(d && d.expedidos);
  const retiradas = n(d && d.retiradas);
  if (!mes || expedidos === null || retiradas === null) throw new Error('Totais da Shopee em formato inesperado.');
  const reg = {
    mes, expedidos, retiradas, recebidos: n(d.recebidos), retiradasRecebidas: n(d.retiradasRecebidas),
    devolucoes: n(d.devolucoes), devolucoesRecebidas: n(d.devolucoesRecebidas), lidoEm: new Date().toISOString()
  };
  gravar(db, `shopee_portal:${mes}`, reg);
  return reg;
}

// ---------- Mercado Livre: acumulado oficial + estimado do dia ----------
// A extensão lê a tela "Recebimento estimado" do Places (valores já calculados pelo
// Mercado Livre). O que chegou depois da última atualização oficial é estimado aqui,
// pelos pacotes e sacas que entram no estoque da agência.
const TIPOS_OFICIAIS_ML = { dc: 'delivery', pickup: 'pickup', rtn: 'falhas', nex_car: 'nex' };

function salvarOficialMl(db, d) {
  const data = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
  const de = data(d && d.de);
  const ate = data(d && d.ate);
  if (!de || !ate || !Array.isArray(d.itens)) throw new Error('Acumulado do Mercado Livre em formato inesperado.');
  const itens = {};
  let total = 0;
  for (const i of d.itens.slice(0, 20)) {
    const k = TIPOS_OFICIAIS_ML[String(i.tipo)];
    const qtd = Math.max(0, Math.trunc(Number(i.quantidade) || 0));
    const valor = Math.max(0, Number(i.total) || 0);
    if (String(i.tipo) === 'total') { total = valor; continue; }
    if (k) itens[k] = { quantidade: qtd, total: centavos(valor) };
  }
  const reg = { de, ate, atualizadoEm: data(d.atualizadoEm) || de, itens, total: centavos(total), lidoEm: new Date().toISOString() };
  gravar(db, `ml_oficial:${de}`, reg);
  return reg;
}

// Pacotes e sacas do Mercado Livre que chegaram entre dois instantes.
function chegadasMl(db, desde, ate) {
  const rows = db.prepare(
    `SELECT tipo, volume, COALESCE(external_id, code) AS chave
     FROM packages WHERE source = 'ml' AND COALESCE(recebido_em, first_seen_at) >= ? AND COALESCE(recebido_em, first_seen_at) < ?`
  ).all(desde, ate);
  const vistos = new Set();
  const c = { delivery: 0, pickup: 0, nex: 0, sacas: 0 };
  for (const r of rows) {
    if (vistos.has(r.chave)) continue;
    vistos.add(r.chave);
    if (r.volume && r.volume !== 'shipment') { c.sacas += 1; continue; }
    if (r.tipo === 'retirada') c.pickup += 1;
    else if (r.tipo === 'nex') c.nex += 1;
    else c.delivery += 1;
  }
  return c;
}

function quinzenaMl(db, mes, qk, contagem, ajuste, incluirEstimado = true) {
  const { ini, meio, fim } = limitesDoMes(mes);
  const qIni = qk === 'q1' ? ini : meio;
  const qFim = qk === 'q1' ? meio : fim;
  const chave = `${mes}-${qk === 'q1' ? '01' : '16'}`;
  const oficial = ler(db, `ml_oficial:${chave}`, null);
  const somaAjuste = (q) => { const r = {}; for (const k of ITENS.ml) r[k] = Math.max(0, q[k] + ajuste[k]); return r; };

  if (!oficial) {
    const qtd = somaAjuste(contagem);
    return { ...calcularMlQuinzena(qtd), quantidades: qtd, fonte: 'contagem', oficial: null, estimadoDia: null };
  }
  // O oficial vale até o início do dia da última atualização; dali em diante, estimado.
  const [a, m, d] = oficial.atualizadoEm.split('-').map(Number);
  const corte = new Date(Math.min(Math.max(Date.UTC(a, m - 1, d) - FUSO_MS, Date.parse(qIni)), Date.parse(qFim))).toISOString();
  const chegou = chegadasMl(db, corte, qFim);
  const estimado = {
    desde: corte, delivery: chegou.delivery, pickup: chegou.pickup, sacas: chegou.sacas,
    valor: centavos(chegou.delivery * VALORES_ML.delivery + chegou.pickup * VALORES_ML.pickup),
    incluido: incluirEstimado
  };
  const qtd = {};
  const itens = {};
  let total = 0;
  for (const k of ITENS.ml) {
    const of = oficial.itens[k] || { quantidade: 0, total: 0 };
    const est = !incluirEstimado ? 0 : k === 'delivery' ? chegou.delivery : k === 'pickup' ? chegou.pickup : 0;
    qtd[k] = Math.max(0, of.quantidade + est + ajuste[k]);
    const v = of.total + (est + ajuste[k]) * VALORES_ML[k];
    itens[k] = centavos(Math.max(0, v));
    total += Math.max(0, v);
  }
  return {
    itens, total: centavos(total), quantidades: qtd, fonte: 'oficial',
    oficial: { atualizadoEm: oficial.atualizadoEm, lidoEm: oficial.lidoEm, total: oficial.total }, estimadoDia: estimado
  };
}

function resumo(db, mes = mesAtual()) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new Error('Mês inválido.');
  const cfg = configuracao(db);
  const medalhaId = cfg.medalhaPorMes[mes] || 'bronze';
  const { auto, lista } = contar(db, mes);
  // Shopee: quando a extensão mandou os totais do portal, eles valem (mais exatos).
  const portalShopee = ler(db, `shopee_portal:${mes}`, null);
  if (portalShopee) {
    auto.shopee.expedidos = portalShopee.expedidos;
    auto.shopee.retiradas = portalShopee.retiradas;
    if (portalShopee.devolucoes !== null && portalShopee.devolucoes !== undefined) auto.shopee.devolucoes = portalShopee.devolucoes;
  }
  const ajustes = ajustesDoMes(db, mes);
  const q = somar(auto, ajustes);

  const shopeePago = calcularShopee(q.shopee, cfg.medalhas[medalhaId]);
  // Recebimento estimado da Shopee: o total RECEBIDO no mês, como se tudo já tivesse saído.
  let estimadoShopee = null;
  if (portalShopee && portalShopee.recebidos !== null && portalShopee.recebidos !== undefined) {
    const qEst = {
      expedidos: Math.max(q.shopee.expedidos, portalShopee.recebidos + ajustes.shopee.expedidos),
      retiradas: Math.max(q.shopee.retiradas, (portalShopee.retiradasRecebidas ?? 0) + ajustes.shopee.retiradas),
      devolucoes: Math.max(q.shopee.devolucoes, (portalShopee.devolucoesRecebidas ?? 0) + ajustes.shopee.devolucoes)
    };
    const calc = calcularShopee(qEst, cfg.medalhas[medalhaId]);
    estimadoShopee = {
      recebidos: portalShopee.recebidos, retiradasRecebidas: portalShopee.retiradasRecebidas ?? 0,
      aguardandoColeta: qEst.expedidos - q.shopee.expedidos, aguardandoRetirada: qEst.retiradas - q.shopee.retiradas,
      valor: centavos(Math.max(0, calc.total - shopeePago.total)), totalComEstimado: calc.total,
      incluido: cfg.incluirEstimadoShopee
    };
  }
  const shopee = { ...shopeePago, pago: shopeePago.total, estimado: estimadoShopee,
    total: estimadoShopee && estimadoShopee.incluido ? centavos(shopeePago.total + estimadoShopee.valor) : shopeePago.total };
  const q1 = quinzenaMl(db, mes, 'q1', auto.ml.q1, ajustes.ml.q1, cfg.incluirEstimadoMl);
  const q2 = quinzenaMl(db, mes, 'q2', auto.ml.q2, ajustes.ml.q2, cfg.incluirEstimadoMl);
  const ml = { q1, q2, total: centavos(q1.total + q2.total) };
  q.ml.q1 = q1.quantidades;
  q.ml.q2 = q2.quantidades;
  const correios = { total: centavos(q.correios.pacotes * VALOR_CORREIOS) };
  const pacotes = q.shopee.expedidos + q.shopee.retiradas + q.shopee.devolucoes
    + ['q1', 'q2'].reduce((s, k) => s + q.ml[k].delivery + q.ml[k].pickup + q.ml[k].falhas, 0)
    + q.correios.pacotes;
  const { ultimoDia } = limitesDoMes(mes);
  const total = centavos(shopee.total + ml.total + correios.total);
  // Pagamento dos entregadores (R$ por pacote entregue): separado do que é lucro.
  let ent = { entregues: 0, valorPacote: 0, valor: 0 };
  try { ent = require('./entregas').totalMes(db, mes); } catch { /* sem registros */ }
  const entregadores = { ...ent, descontar: cfg.descontarEntregas };
  // Custo das entregas do Mercado Livre (motoristas, pelo Monitoramento de entregas): só para ver o líquido.
  let custoMl = { entregues: 0, valor: 0 };
  try { custoMl = require('./rotas-ml').totalMes(db, mes); } catch { /* sem rotas */ }
  const mlEntregas = { ...custoMl, descontar: cfg.descontarEntregasMl, liquido: centavos(ml.total - custoMl.valor) };
  return {
    mes, ultimoDia, mesAtual: mesAtual(), quinzenaAtual: new Date(Date.now() + FUSO_MS).getUTCDate() <= 15 ? 'q1' : 'q2',
    total, pacotes, entregadores, mlEntregas,
    liquido: centavos(total - (cfg.descontarEntregas ? ent.valor : 0) - (cfg.descontarEntregasMl ? custoMl.valor : 0)),
    quantidades: q, automatico: auto, ajustes,
    shopee: { ...shopee, medalha: medalhaId, portal: portalShopee ? { lidoEm: portalShopee.lidoEm, devolucoes: portalShopee.devolucoes !== null && portalShopee.devolucoes !== undefined } : null },
    ml, correios,
    medalhas: cfg.medalhas,
    valores: { faixasShopee: FAIXAS_SHOPEE.map(([qtd, v]) => [qtd === Infinity ? null : qtd, v]), devolucaoShopee: DEVOLUCAO_SHOPEE, ml: VALORES_ML, correios: VALOR_CORREIOS },
    ultimos: ultimos(lista),
    agora: new Date().toISOString()
  };
}

// ---------- relatório do ano ----------
// Os pacotes antigos são apagados depois de alguns dias; para o relatório não perder os
// meses passados, guardamos o fechamento de cada mês ("fechamento:AAAA-MM") e mantemos
// sempre o maior valor visto (os números de um mês só crescem enquanto ele acontece).
function linhaDoMes(r) {
  const q = r.quantidades;
  const pacMl = ['q1', 'q2'].reduce((s, k) => s + q.ml[k].delivery + q.ml[k].pickup + q.ml[k].falhas, 0);
  return {
    mes: r.mes,
    total: r.total,
    pacotes: r.pacotes,
    shopee: { valor: r.shopee.total, pacotes: q.shopee.expedidos + q.shopee.retiradas + q.shopee.devolucoes, expedidos: q.shopee.expedidos, retiradas: q.shopee.retiradas, devolucoes: q.shopee.devolucoes },
    ml: { valor: r.ml.total, pacotes: pacMl, entregas: q.ml.q1.delivery + q.ml.q2.delivery, retiradas: q.ml.q1.pickup + q.ml.q2.pickup },
    correios: { valor: r.correios.total, pacotes: q.correios.pacotes }
  };
}
function registrarFechamento(db, r) {
  const linha = linhaDoMes(r);
  const atual = ler(db, `fechamento:${r.mes}`, null);
  if (atual && atual.pacotes > linha.pacotes) return atual;
  if (!atual && !linha.pacotes) return linha;
  if (!atual || atual.pacotes !== linha.pacotes || atual.total !== linha.total) {
    gravar(db, `fechamento:${r.mes}`, { ...linha, atualizadoEm: new Date().toISOString() });
  }
  return linha;
}
// As notas emitidas somam bem mais que o apurado: o sistema não pegou o mês inteiro e a conta dos custos sairia errada.
function mesIncompleto(db, m) {
  if (m.emAndamento) return false;
  const notas = ler(db, 'contab:notas', []).filter((n) => String(n.ref || '').startsWith(m.mes)).reduce((t, n) => t + (Number(n.valor) || 0), 0);
  return notas > m.total * 1.5;
}
function relatorioAno(db, ano = Number(mesAtual().slice(0, 4))) {
  ano = Number(ano);
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) throw new Error('Ano inválido.');
  const atual = mesAtual();
  const meses = [];
  for (let m = 1; m <= 12; m++) {
    const mes = `${ano}-${String(m).padStart(2, '0')}`;
    if (mes > atual) break;
    let linha;
    try { linha = registrarFechamento(db, resumo(db, mes)); } catch { linha = null; }
    const salvo = ler(db, `fechamento:${mes}`, null);
    if (salvo && (!linha || salvo.pacotes > linha.pacotes)) linha = salvo;
    meses.push(linha && linha.pacotes ? { ...linha, emAndamento: mes === atual } : { mes, semDados: true });
  }
  const custos = require('./custos');
  for (const m of meses) if (!m.semDados) { m.incompleto = mesIncompleto(db, m); m.custos = m.incompleto ? null : custos.doMes(db, m.mes, m.total).total; }
  return { ano, mesAtual: atual, geradoEm: new Date().toISOString(), meses };
}


// ---------- Dia a dia ----------
// Para cada dia do mês: quantos pacotes entraram, quantos saíram e quanto rendeu cada empresa.
// O ganho do dia segue as mesmas regras do mês (Shopee pela saída, em faixas; ML e Correios pela
// chegada) e é ajustado para que a soma dos dias bata com o total do mês na aba "Mês".
// Os dias já contados ficam guardados (os pacotes antigos são apagados depois de 60 dias).
const cacheDias = new Map();
function diaADia(db, mes = mesAtual()) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new Error('Mês inválido.');
  const c = cacheDias.get(mes);
  if (c && c.db === db && (c.versao === versaoPacotes || Date.now() - c.em < CACHE_MS)) return c.res;
  const res = calcularDias(db, mes);
  cacheDias.set(mes, { db, versao: versaoPacotes, em: Date.now(), res });
  if (cacheDias.size > 24) cacheDias.delete(cacheDias.keys().next().value);
  return res;
}
function calcularDias(db, mes) {
  const r = resumo(db, mes);
  const { ini, fim, ultimoDia } = limitesDoMes(mes);
  // Agrupa pela hora (UTC) e o dia local sai aqui: calcular a data de cada pacote no banco levava 5 s no celular.
  const diaDe = (h) => new Date(Date.parse(`${h}:00:00Z`) + FUSO_MS).getUTCDate();
  const vazio = () => ({ entraram: { shopee: 0, ml: 0, correios: 0 }, sairam: 0, shopeeExp: 0, shopeeRet: 0, ml: { delivery: 0, pickup: 0 }, correios: 0 });
  const dias = Array.from({ length: ultimoDia }, vazio);
  const chegada = 'COALESCE(recebido_em, first_seen_at)';
  const FONTES = "source IN ('shopee', 'ml', 'correios')";
  for (const l of db.prepare(`SELECT source, tipo, substr(${chegada}, 1, 13) AS h, COUNT(*) AS n FROM packages
    WHERE ${FONTES} AND ${chegada} >= ? AND ${chegada} < ? AND (volume IS NULL OR volume = 'shipment') GROUP BY 1, 2, 3`).all(ini, fim)) {
    const x = dias[diaDe(l.h) - 1];
    if (!x) continue;
    x.entraram[l.source] += l.n;
    if (l.source === 'correios') x.correios += l.n;
    else if (l.source === 'ml' && l.tipo === 'retirada') x.ml.pickup += l.n;
    else if (l.source === 'ml' && l.tipo !== 'nex') x.ml.delivery += l.n;
  }
  for (const l of db.prepare(`SELECT source, tipo, situacao, substr(saida_em, 1, 13) AS h, COUNT(*) AS n FROM packages
    WHERE ${FONTES} AND saida_em >= ? AND saida_em < ? GROUP BY 1, 2, 3, 4`).all(ini, fim)) {
    const x = dias[diaDe(l.h) - 1];
    if (!x) continue;
    x.sairam += l.n;
    if (l.source !== 'shopee') continue;
    if (l.tipo === 'retirada') { if (l.situacao === 'retirado') x.shopeeRet += l.n; } else if (l.situacao === 'enviado' || l.situacao === 'saiu') x.shopeeExp += l.n;
  }
  // Valor bruto de cada dia (Shopee em faixas acumuladas no mês).
  let accExp = 0; let accRet = 0;
  const bruto = dias.map((x) => {
    const shopee = porFaixas(accExp + x.shopeeExp) - porFaixas(accExp) + porFaixas(accRet + x.shopeeRet) - porFaixas(accRet);
    accExp += x.shopeeExp; accRet += x.shopeeRet;
    return { shopee, ml: x.ml.delivery * VALORES_ML.delivery + x.ml.pickup * VALORES_ML.pickup, correios: x.correios * VALOR_CORREIOS };
  });
  // Ajusta para bater com o total do mês (medalha, totais oficiais dos portais, ajustes manuais).
  const alvo = { shopee: r.shopee.total, ml: r.ml.total, correios: r.correios.total };
  const fator = {};
  for (const k of ['shopee', 'ml', 'correios']) {
    const soma = bruto.reduce((s, b) => s + b[k], 0);
    fator[k] = soma > 0 ? alvo[k] / soma : 1;
  }
  const guardado = ler(db, `diario:${mes}`, {});
  const hoje = mes === mesAtual() ? new Date(Date.now() + FUSO_MS).getUTCDate() : ultimoDia;
  const lista = [];
  const novoGuardado = { ...guardado };
  for (let i = 0; i < ultimoDia; i += 1) {
    const x = dias[i]; const b = bruto[i];
    let linha = {
      dia: i + 1,
      entraram: x.entraram.shopee + x.entraram.ml + x.entraram.correios,
      entraramPor: x.entraram,
      sairam: x.sairam,
      ganho: { shopee: centavos(b.shopee * fator.shopee), ml: centavos(b.ml * fator.ml), correios: centavos(b.correios * fator.correios) }
    };
    linha.total = centavos(linha.ganho.shopee + linha.ganho.ml + linha.ganho.correios);
    // Pacotes antigos já apagados: vale o que foi guardado quando ainda existiam.
    const g = guardado[i + 1];
    // Só nesse caso: num dia recente a contagem pode baixar porque o portal corrigiu a data ou tirou o pacote, e vale a de agora.
    const antigo = Date.now() - Date.parse(`${mes}-${String(i + 1).padStart(2, '0')}T12:00:00Z`) > 50 * 86400_000;
    if (g && g.entraram > linha.entraram && (antigo || linha.entraram < g.entraram * 0.5)) linha = { ...g, ganho: { ...g.ganho }, dia: i + 1, guardado: true };
    else if (linha.entraram || linha.sairam || linha.total) novoGuardado[i + 1] = { entraram: linha.entraram, entraramPor: linha.entraramPor, sairam: linha.sairam, ganho: linha.ganho, total: linha.total };
    lista.push(linha);
  }
  // A soma dos dias fecha com o total do mês, empresa por empresa, até nos centavos.
  for (const k of ['shopee', 'ml', 'correios']) {
    const soma = lista.reduce((t, l) => t + (l.ganho[k] || 0), 0);
    if (soma <= 0) continue;
    let resto = centavos(alvo[k]); let maior = null;
    for (const l of lista) {
      l.ganho[k] = centavos((l.ganho[k] || 0) * alvo[k] / soma); resto -= l.ganho[k];
      if (!maior || l.ganho[k] > maior.ganho[k]) maior = l;
    }
    maior.ganho[k] = centavos(maior.ganho[k] + resto);
  }
  for (const l of lista) l.total = centavos(l.ganho.shopee + l.ganho.ml + l.ganho.correios);
  if (JSON.stringify(novoGuardado) !== JSON.stringify(guardado)) gravar(db, `diario:${mes}`, novoGuardado);
  const passados = lista.slice(0, hoje);
  const comMovimento = passados.filter((l) => l.entraram || l.total);
  const somaTotal = centavos(lista.reduce((s, l) => s + l.total, 0));
  const melhor = comMovimento.reduce((m, l) => (!m || l.total > m.total ? l : m), null);
  return {
    mes, ultimoDia, hoje: mes === mesAtual() ? hoje : null, dias: lista,
    resumo: {
      total: somaTotal, totalMes: r.total,
      entraram: lista.reduce((s, l) => s + l.entraram, 0),
      sairam: lista.reduce((s, l) => s + l.sairam, 0),
      mediaDia: comMovimento.length ? centavos(somaTotal / comMovimento.length) : 0,
      diasComMovimento: comMovimento.length,
      melhorDia: melhor ? { dia: melhor.dia, total: melhor.total } : null
    }
  };
}

// ---------- Análise ----------
// Junta o dia a dia guardado ("diario:AAAA-MM") e os fechamentos ("fechamento:AAAA-MM")
// dos últimos 12 meses: média por dia da semana, ranking dos meses e o que mudou de
// um mês para o outro em cada empresa.
const NOMES_DIA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const NOMES_EMPRESA = { shopee: 'Shopee', ml: 'Mercado Livre', correios: 'Correios' };
function mesesAtras(mes, n) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 - n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
function analise(db, agora = Date.now()) {
  const atual = mesAtual(agora);
  // Atualiza o guardado do mês atual e do anterior antes de ler.
  for (const m of [mesesAtras(atual, 1), atual]) { try { diaADia(db, m); } catch { /* sem dados */ } }
  const hojeDia = new Date(agora + FUSO_MS).getUTCDate();
  const semana = Array.from({ length: 7 }, (_, i) => ({ dia: i, nome: NOMES_DIA[i], total: 0, dias: 0, pacotes: 0 }));
  const meses = [];
  for (let i = 11; i >= 0; i -= 1) {
    const mes = mesesAtras(atual, i);
    const guardado = ler(db, `diario:${mes}`, {});
    const [a, m] = mes.split('-').map(Number);
    let somaDias = 0; let diasMov = 0;
    const porEmpresa = { shopee: 0, ml: 0, correios: 0 };
    for (const [d, l] of Object.entries(guardado)) {
      if (mes === atual && Number(d) >= hojeDia) continue; // hoje ainda está acontecendo
      const w = new Date(Date.UTC(a, m - 1, Number(d))).getUTCDay();
      if (!(l.total || l.entraram)) continue;
      semana[w].total += l.total || 0; semana[w].dias += 1; semana[w].pacotes += l.entraram || 0;
      somaDias += l.total || 0; diasMov += 1;
      for (const k of Object.keys(porEmpresa)) porEmpresa[k] += (l.ganho && l.ganho[k]) || 0;
    }
    let fech = ler(db, `fechamento:${mes}`, null);
    if (mes === atual) { try { fech = linhaDoMes(resumo(db, mes)); } catch { /* usa o guardado */ } }
    const total = fech ? fech.total : centavos(somaDias);
    if (!total && !diasMov) continue;
    const empresas = fech ? { shopee: fech.shopee.valor, ml: fech.ml.valor, correios: fech.correios.valor }
      : { shopee: centavos(porEmpresa.shopee), ml: centavos(porEmpresa.ml), correios: centavos(porEmpresa.correios) };
    const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
    meses.push({
      mes, total: centavos(total), pacotes: fech ? fech.pacotes : null, empresas,
      diasComMovimento: diasMov, mediaDia: diasMov ? centavos(somaDias / diasMov) : 0,
      emAndamento: mes === atual,
      projecao: mes === atual && diasMov ? centavos(total / Math.max(1, hojeDia - 1) * ultimo) : null
    });
  }
  for (const w of semana) { w.media = w.dias ? centavos(w.total / w.dias) : 0; w.total = centavos(w.total); }
  const comDados = semana.filter((w) => w.dias);
  const melhorDia = comDados.reduce((x, w) => (!x || w.media > x.media ? w : x), null);
  const piorDia = comDados.reduce((x, w) => (!x || w.media < x.media ? w : x), null);
  const fechados = meses.filter((m) => !m.emAndamento);
  const melhorMes = fechados.reduce((x, m) => (!x || m.total > x.total ? m : x), null);
  const piorMes = fechados.reduce((x, m) => (!x || m.total < x.total ? m : x), null);
  // O que mudou: último mês fechado contra o anterior, por empresa.
  const mudancas = [];
  if (fechados.length >= 2) {
    const [ant, ult] = fechados.slice(-2);
    for (const k of ['shopee', 'ml', 'correios']) {
      const de = ant.empresas[k] || 0; const para = ult.empresas[k] || 0;
      const dif = centavos(para - de);
      if (Math.abs(dif) < 1) continue;
      mudancas.push({ empresa: k, nome: NOMES_EMPRESA[k], de, para, diferenca: dif, percentual: de ? Math.round((dif / de) * 1000) / 10 : null, mes: ult.mes, mesAnterior: ant.mes });
    }
    mudancas.sort((x, y) => Math.abs(y.diferenca) - Math.abs(x.diferenca));
  }
  // Participação de cada empresa nos últimos 12 meses.
  const participacao = { shopee: 0, ml: 0, correios: 0 };
  for (const m of meses) for (const k of Object.keys(participacao)) participacao[k] += m.empresas[k] || 0;
  for (const k of Object.keys(participacao)) participacao[k] = centavos(participacao[k]);
  // Custos de cada mês, para o botão "Tirar meus custos".
  const custos = require('./custos');
  for (const m of meses) {
    m.incompleto = mesIncompleto(db, m);
    try {
      const c = custos.doMes(db, m.mes, m.total);
      m.custos = c.total;
      // Projeção: entregadores e imposto crescem com o movimento; o resto já é o mês inteiro.
      m.custosProjecao = m.projecao ? centavos(c.total + (m.total ? (c.entregadores.valor + c.imposto.valor) * (m.projecao / m.total - 1) : 0)) : null;
    } catch { m.custos = 0; m.custosProjecao = null; }
  }
  return { mesAtual: atual, semana, meses, melhorDia, piorDia, melhorMes, piorMes, mudancas, participacao, geradoEm: new Date(agora).toISOString() };
}

module.exports = { ler, gravar,
  analise,
  diaADia, relatorioAno, registrarFechamento,
  resumo, salvarAjustes, salvarMedalha, salvarEstimado, salvarDescontoEntregas, salvarEstimadoMl, salvarOficialMl, salvarTotaisShopee, mesAtual, limitesDoMes,
  calcularShopee, calcularMlQuinzena, porFaixas, valorDoPacote, MEDALHAS_PADRAO
};
