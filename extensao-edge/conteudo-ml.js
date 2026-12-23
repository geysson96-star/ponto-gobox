'use strict';
/* global goboxBuscarJson, goboxNormalizar, goboxAgendar */
// Mercado Livre Places: tela "Estoque na sua agência".
// A lista só tem o que está na agência agora (com data de entrada e tipo).
// Quando um pacote some da lista, o site registra que ele saiu.

(function () {
  // Aba aberta pela ponte de devolução (src/ponte-ml.js): a leitura do estoque fica só na aba principal.
  try { if (sessionStorage.getItem('gobox-ponte')) return; } catch { /* segue */ }
  function dataIso(v) {
    if (!v) return null;
    // Corta frações de segundo além dos milissegundos (o portal manda nanossegundos).
    const s = String(v).replace(/(\.\d{3})\d+/, '$1');
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  // Tipo do serviço: pick_up (retirada), delivery (entrega) ou nex (rota NEx).
  // volume: 'shipment' (pacote) ou outro valor, como uma saca.
  function descrever(it) {
    const volume = it.volume_type ? String(it.volume_type).slice(0, 20) : null;
    if (it.type === 'pick_up') {
      return {
        tipo: 'retirada', volume,
        rotulo: it.subStatus === 'expired' ? 'Prazo de retirada vencido' : 'Disponível para retirada'
      };
    }
    // drop_off (ex.: return_labelless) = devolução deixada na agência para o ML coletar.
    if (it.type === 'drop_off') return { tipo: 'devolucao', volume, rotulo: 'Devolução na agência, aguardando coleta do Mercado Livre' };
    return { tipo: it.type === 'nex' ? 'nex' : 'delivery', volume, rotulo: 'Na agência, aguardando coleta do Mercado Livre' };
  }

  // Acumulado oficial da quinzena (tela "Recebimento estimado") e faturas da quinzena
  // já fechada. Os dados vêm no próprio HTML da página, como JSON.
  function extrairJson(html, chave) {
    const i = html.indexOf(`"${chave}":`);
    if (i < 0) return null;
    let j = i + chave.length + 3;
    const ini = j;
    let nivel = 0; let aspas = false; let esc = false;
    for (; j < html.length; j += 1) {
      const c = html[j];
      if (aspas) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') aspas = false; continue; }
      if (c === '"') aspas = true;
      else if (c === '{' || c === '[') nivel += 1;
      else if (c === '}' || c === ']') { nivel -= 1; if (nivel === 0) { j += 1; break; } }
    }
    try { return JSON.parse(html.slice(ini, j)); } catch { return null; }
  }
  async function lerFinanceiro() {
    const pagina = await fetch('/finance', { credentials: 'include' }).then((r) => r.text());
    const projecao = extrairJson(pagina, 'financeProjection');
    const id = projecao && projecao.projectionIds && projecao.projectionIds.BIWEEKLY;
    if (!id || !/^\d+$/.test(String(id))) return null;
    const est = await fetch(`/finance/${id}/invoice-estimate?biweekly=${id}`, { credentials: 'include' }).then((r) => r.text());
    const q = extrairJson(est, 'getBiweekly');
    if (!q || !q.period || !Array.isArray(q.items)) return null;
    return {
      de: q.period.from, ate: q.period.to, atualizadoEm: q.updatedAt || null,
      itens: q.items.map((i) => ({ tipo: String(i.type), quantidade: Number(i.quantity) || 0, total: Number(i.total) || 0 }))
    };
  }

  // Pacotes para ter atenção no Places: com status de problema (falha na entrega, vencido...)
  // ou parados há dias (Delivery/NEx 3+, retirada 7+).
  const NOMES_ML = { failed_delivery: 'Falha na entrega (voltou)', expired: 'Prazo vencido', retry: 'Voltou da rota (nova tentativa)', returned: 'Devolvido', lost: 'Perdido', damaged: 'Avariado', missing: 'Faltando', to_audit: 'Para auditar', audit: 'Para auditar', to_report: 'Para reportar' };
  const NORMAIS = new Set(['found', 'available', 'on_time']);
  // Tela "Pacotes para reportar" (Pacotes vencidos: escaneie N de Delivery / NEx): a lista vem no HTML.
  async function paraReportar() {
    const codigos = new Map();
    for (const [tipo, nome] of [['dc', 'delivery'], ['nex', 'nex']]) {
      try {
        const html = await (await fetch(`/processes/places-operations-inventory?criticality=x-medium-000-legacy&type=${tipo}`, { credentials: 'include' })).text();
        // A lista vem num JSON dentro da página: "items":[{"id":"48667239165","woid":...,"type":"Delivery",...}]
        for (const m of html.matchAll(/\{"id":"(\d{8,14})","woid":"[^"]*","type":"(Delivery|NEx|[^"]+)"/g)) codigos.set(m[1], nome);
      } catch { /* tela indisponível agora */ }
    }
    return codigos;
  }
  function atencao(brutos, reportar = new Map()) {
    const itens = [];
    const vistos = new Set();
    for (const it of brutos) {
      if (it.volume_type && it.volume_type !== 'shipment') continue;
      const codigo = goboxNormalizar(it.id); if (!codigo) continue;
      const rec = dataIso(it.inbound_date);
      const problemas = [...new Set([it.status, it.subStatus].filter((x) => x && !NORMAIS.has(x)))];
      if (reportar.has(codigo)) problemas.unshift('to_report');
      // Tudo o que está no estoque do Places vai para a Atenção, separado como no Places: para coleta,
      // para compradores (retirada no prazo), para distribuir. Retirada só é "vencida" quando o ML marca expired.
      const tipo = it.type === 'pick_up' ? 'retirada' : it.type === 'nex' ? 'nex' : it.type === 'drop_off' ? 'devolucao' : 'delivery';
      vistos.add(codigo);
      itens.push({ codigo, tipo, recebidoEm: rec, problema: problemas.length > 0,
        status: problemas.map((x) => NOMES_ML[x] || x).join(' · ') || (it.type === 'delivery' ? 'Para distribuir (ainda não saiu em rota)' : it.type === 'pick_up' ? 'Aguardando o comprador' : it.type === 'drop_off' ? 'Devolução aguardando a coleta' : 'Aguardando a coleta do ML'),
        detalhe: [it.transaction, it.subStatus].filter(Boolean).join(' / ').slice(0, 120) || null });
    }
    // Da tela "para reportar" que não estão mais no estoque: aparecem do mesmo jeito.
    for (const [codigo, tipo] of reportar) if (!vistos.has(codigo)) itens.push({ codigo, tipo, problema: true, status: 'Para reportar (vencido)', detalhe: 'Tela Pacotes para reportar' });
    return itens;
  }

  // Perdas (tela Meu desempenho): número do período atual e a lista de cada quinzena fechada.
  async function perdas() {
    const resumo = {}; const itens = [];
    try {
      const w = await (await fetch('/api/operations/widgets/stock', { credentials: 'include' })).json();
      for (const k of ['total', 'collect', 'deliver', 'distribute', 'dispatch']) if (w && w[k] !== undefined) resumo[`estoque_${k}`] = w[k];
    } catch { /* sem o resumo */ }
    try {
      const html = await (await fetch('/performance', { credentials: 'include' })).text();
      const texto = new DOMParser().parseFromString(html, 'text/html').body.textContent || '';
      const m = texto.replace(/\s+/g, ' ').match(/Perdas\s*(\d+)\s*do seu estoque/i);
      const per = texto.replace(/\s+/g, ' ').match(/Indicadores de ([^P]{3,40}?) Pacotes/i);
      if (m) resumo.perdasPeriodo = m[1];
      if (per) resumo.periodo = per[1].trim();
    } catch { /* sem a tela */ }
    try {
      const html = await (await fetch('/performance/packages', { credentials: 'include' })).text();
      const i = html.indexOf('"losses":['); const f = html.indexOf(',"lossMonths"', i);
      if (i >= 0 && f > i) {
        const lista = JSON.parse(html.slice(i + 9, f));
        for (const q of lista) for (const pk of q.packages || []) {
          const codigo = goboxNormalizar(pk.id || pk.shipment_id || pk.shipmentId || pk.label);
          if (codigo) itens.push({ codigo, tipo: 'delivery', problema: true, status: 'Perda oficial (Meu desempenho do ML)', detalhe: `Quinzena ${q.start} a ${q.end} de ${q.monthName}`, recebidoEm: pk.inbound_date || pk.date || null });
        }
      }
    } catch { /* formato mudou */ }
    return { resumo, itens };
  }

  async function ler() {
    const brutos = [];
    const pacotes = new Map();
    let cursor = '1,20';
    let total = Infinity;
    for (let i = 0; i < 500 && pacotes.size < total; i += 1) {
      const r = await goboxBuscarJson(`/api/reports/stock/v2/details?by_action=&cursor=${encodeURIComponent(cursor)}`);
      if (!r || !r.details) throw new Error('Mercado Livre: resposta em formato inesperado.');
      const itens = r.details.items || [];
      total = Number(r.total ?? itens.length);
      if (!itens.length) break;
      for (const it of itens) {
        const c = goboxNormalizar(it.id);
        if (!c) continue;
        pacotes.set(c, { codigo: c, situacao: 'na_agencia', recebidoEm: dataIso(it.inbound_date), saidaEm: null, ...descrever(it) });
        brutos.push(it);
      }
      if (!Array.isArray(r.cursor) || !r.cursor[0]) break;
      const proximo = r.cursor.join(',');
      if (proximo === cursor) break;
      cursor = proximo;
    }
    try { const perd = await perdas(); const itensAt = atencao(brutos, await paraReportar()); itensAt.push(...perd.itens.filter((p) => !itensAt.some((x) => x.codigo === p.codigo))); chrome.runtime.sendMessage({ tipo: 'gobox-atencao', fonte: 'ml', itens: itensAt, resumo: perd.resumo }); } catch (e) { chrome.runtime.sendMessage({ tipo: 'gobox-atencao', fonte: 'ml', itens: [], erro: String((e && e.message) || e).slice(0, 200) }); }
    let financeiro = null;
    try { financeiro = await lerFinanceiro(); } catch { /* sem o acumulado: segue só com os pacotes */ }
    return { pacotes: [...pacotes.values()], modo: 'estoque', financeiro };
  }

  goboxAgendar('ml', ler);
}());
