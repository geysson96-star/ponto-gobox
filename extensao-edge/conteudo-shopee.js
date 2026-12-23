'use strict';
/* global goboxBuscarJson, goboxNormalizar, goboxAgendar, GoboxSessaoExpirada */
// Shopee SPX (Agência). Envia cada pacote com a situação e os horários:
//  - Drop-off (vendedor deixa para enviar): na agência = DOP_Received (2),
//    DOP_Packing (5), DOP_Packed (6); enviado = DOP_Outbound (3).
//  - Self-Collection (comprador retira): aguardando retirada, retirado,
//    a caminho da agência, devolvido etc.
// Do comprador, nada é enviado ao site público. O nome da LOJA que deixou o pacote vai para o relatório por cliente do painel.

(function () {
  const DIA = 86400;

  // Status de Self-Collection usados pela própria página do portal.
  const RETIRADA = {
    na_agencia: [1, 2, 3, 4, 5, 69, 70, 71, 60, 61, 62, 63, 34, 7, 68],
    retirado: [6],
    devolvido: [8, 53, 54, 55, 17, 19, 20],
    a_caminho: [28],
    cancelado: [30],
    verificacao: [32, 43, 40, 41, 42]
  };

  function situacaoRetirada(st) {
    if (RETIRADA.retirado.includes(st)) return ['retirado', 'Retirado pelo comprador'];
    if (RETIRADA.na_agencia.includes(st)) {
      if (st === 34) return ['na_agencia', 'Chegou na agência'];
      return ['na_agencia', 'Disponível para retirada'];
    }
    if (RETIRADA.devolvido.includes(st)) return ['enviado', 'Devolvido (não foi retirado no prazo)'];
    if (RETIRADA.a_caminho.includes(st)) return ['outro', 'A caminho da agência'];
    if (RETIRADA.cancelado.includes(st)) return ['outro', 'Pedido cancelado'];
    return ['outro', 'Em verificação na agência'];
  }

  async function garantirPonto() {
    const { trocarPontoShopee = true } = await chrome.storage.local.get('trocarPontoShopee');
    const lista = await goboxBuscarJson('/sp-api/current_user/list_point');
    if (lista.retcode !== 0) throw new GoboxSessaoExpirada('Shopee: sessão expirada. Faça login de novo.');
    const reais = ((lista.data && lista.data.point_list) || []).filter((p) => !/^admin$/i.test(String(p.point_name || '').trim()));
    if (reais.length !== 1) throw new Error('Shopee: a conta tem mais de um ponto de agência.');
    const alvo = reais[0];
    const atual = await goboxBuscarJson('/sp-api/current_user?ignore_point_list_flag=true');
    if (atual.retcode === 0 && String(atual.data.current_point_id) === String(alvo.point_id)) return;
    if (!trocarPontoShopee) {
      throw new Error('Shopee: o portal está no ponto "Admin". Selecione o ponto da agência no topo da página.');
    }
    const r = await goboxBuscarJson('/sp-api/current_user/change_point', { method: 'POST', body: { point_id: alvo.point_id } });
    if (r.retcode !== 0) throw new Error('Shopee: não consegui selecionar o ponto da agência.');
  }

  // O portal não devolve mais de 10.000 pacotes por busca (erro 500 depois disso):
  // lê em partes de 1 dia e, se uma parte falhar, de 6 em 6 horas.
  class ErroPortal extends Error {}
  async function listar(tipoLista, dias, status) {
    const agora = Math.floor(Date.now() / 1000);
    const inicio = agora - Math.ceil(dias * DIA);
    const itens = [];
    for (let fim = agora; fim > inicio; fim -= DIA) {
      const de = Math.max(inicio, fim - DIA);
      try {
        itens.push(...await listarPeriodo(tipoLista, de, fim, status));
      } catch (e) {
        if (!(e instanceof ErroPortal)) throw e;
        for (let f2 = fim; f2 > de; f2 -= DIA / 4) {
          itens.push(...await listarPeriodo(tipoLista, Math.max(de, f2 - DIA / 4), f2, status));
        }
      }
    }
    return itens;
  }

  // Listas pequenas (na agência agora, perdidos): de 15 em 15 dias, bem menos consultas ao portal.
  async function listarCurta(tipoLista, dias, status) {
    const agora = Math.floor(Date.now() / 1000); const inicio = agora - dias * DIA; const itens = [];
    for (let fim = agora; fim > inicio; fim -= 15 * DIA) itens.push(...await listarPeriodo(tipoLista, Math.max(inicio, fim - 15 * DIA), fim, status));
    return itens;
  }
  async function listarPeriodo(tipoLista, de, ate, status) {
    const itens = [];
    let total = Infinity;
    for (let p = 1; itens.length < total && p <= 100; p += 1) {
      const filtro = status ? `&status=${encodeURIComponent(status)}` : '';
      const r = await goboxBuscarJson(`/sp-api/point/order/${tipoLista}/list?inbound_time_start=${de}` +
        `&inbound_time_end=${ate}&pageno=${p}&count=500${filtro}`);
      if (r.retcode !== 0) {
        if (/login|cookie|token|auth|session/i.test(String(r.message || ''))) {
          throw new GoboxSessaoExpirada('Shopee: sessão expirada. Faça login de novo.');
        }
        throw new ErroPortal(`Shopee: o portal respondeu com erro (${r.retcode}${r.message ? `: ${String(r.message).slice(0, 80)}` : ""}).`);
      }
      const lote = (r.data && r.data.list) || [];
      total = Number((r.data && r.data.total) ?? lote.length);
      if (!lote.length) break;
      itens.push(...lote);
    }
    return itens;
  }

  const seg = (t) => (t ? Number(t) : null);

  // Início do mês atual (meia-noite do dia 1, horário da Bahia, UTC-3), em segundos.
  function inicioDoMes() {
    const FUSO = 3 * 3600;
    const agora = Math.floor(Date.now() / 1000);
    const local = new Date((agora - FUSO) * 1000);
    const dia1 = Math.floor(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) / 1000) + FUSO;
    const mes = `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}`;
    return { dia1, agora, mes };
  }

  // Totais do mês direto do portal, pela data de SAÍDA: total expedido (drop-offs
  // coletados, status 3) e retiradas feitas (status 6). Uma consulta cada, sem baixar
  // a lista inteira (o portal não devolve mais de 10.000 pacotes por busca).
  // campo: 'outbound' (saída) ou 'inbound' (chegada); status vazio = todos.
  // Totais do mês do relatório oficial (Report Center > Reports), do dia 1 até hoje:
  //  - Drop-off  "Total Outbounded"                    -> total expedido
  //  - Drop-off  "Total Inbounded"                     -> total recebido (recebimento estimado)
  //  - Self-collection "Total Inbounded"               -> retiradas do comprador (Total de recebidos)
  //  - Self-collection "Total Outbounded (Buyer Collected)" -> devoluções do comprador (Total de saídas)
  async function totaisDoRelatorio() {
    const FUSO = 3 * 3600;
    const { dia1, mes } = inicioDoMes();
    const local = new Date((Math.floor(Date.now() / 1000) - FUSO) * 1000);
    const fimHoje = Math.floor(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1) / 1000) + FUSO - 1;
    const q = `period_time=${dia1},${fimHoje}&period_time_start=${dia1}&period_time_end=${fimHoje}`;
    const r = await goboxBuscarJson(`/sp-api/point/dop/report/total?${q}`);
    if (r.retcode !== 0 || !r.data) throw new ErroPortal(`Shopee: relatório indisponível (${r.retcode}).`);
    const n = (v) => Number(v) || 0;
    const d = r.data;
    return {
      mes,
      expedidos: n(d.outbound_count),
      recebidos: n(d.inbound_count),
      retiradas: n(d.collection_inbound_count),
      retiradasRecebidas: n(d.collection_inbound_count),
      devolucoes: n(d.collection_outbound_count),
      devolucoesRecebidas: n(d.collection_outbound_count),
      fonte: 'relatorio'
    };
  }

  // extra: filtro adicional, ex. '&tags=3' (etiqueta Return/Refund = devolução do comprador).
  async function totalDoMes(tipoLista, status, campo = 'outbound', extra = '') {
    const { dia1, agora } = inicioDoMes();
    const filtro = (status ? `&status=${status}` : '') + extra;
    const r = await goboxBuscarJson(`/sp-api/point/order/${tipoLista}/list?${campo}_time_start=${dia1}` +
      `&${campo}_time_end=${agora}${filtro}&pageno=1&count=1`);
    if (r.retcode !== 0) throw new ErroPortal(`Shopee: não consegui ler o total do mês (${r.retcode}).`);
    return Number(r.data && r.data.total) || 0;
  }

  // Nome de cada status do pedido (fo_status), como o portal mostra.
  let mapaFo = null;
  async function nomesFo() {
    if (mapaFo) return mapaFo;
    try {
      const r = await goboxBuscarJson('/sp-api/fo_status/mapping');
      const lista = (r && r.data && r.data.fo_status_list) || [];
      mapaFo = Object.fromEntries(lista.map((x) => [String(x.tracking_code), String(x.tracking_status || '')]));
    } catch { mapaFo = {}; }
    return mapaFo;
  }
  // Retiradas (Self-Collection): status do portal → texto. Lembretes = dias passando; 7 = não retirado no prazo.
  const NOMES_RETIRADA = { 1: 'Pronto para retirada', 2: '1º lembrete enviado', 3: '2º lembrete enviado', 4: '3º lembrete enviado', 5: '4º lembrete enviado',
    69: '5º lembrete enviado', 70: '6º lembrete enviado', 71: '7º lembrete enviado', 60: 'Prazo de retirada estendido', 61: 'Prazo estendido: 1º lembrete',
    62: 'Prazo estendido: 2º lembrete', 63: 'Prazo estendido: 3º lembrete', 7: 'Falha na retirada (prazo vencido)', 8: 'Devolver: não retirado no prazo', 68: 'Retirada em espera', 34: 'Chegou na agência' };
  async function enviarAtencao(naAgencia, retiradas = [], perdidos = []) {
    const nomes = await nomesFo();
    const agora = Date.now() / 1000;
    const itens = [];
    const vistos = new Set();
    for (const it of [...perdidos, ...naAgencia]) {
      const codigo = goboxNormalizar(it.shipment_id || it.scan_tracking_number);
      if (!codigo || vistos.has(codigo)) continue;
      const dias = it.inbound_time ? (agora - Number(it.inbound_time)) / 86400 : 0;
      const nome = nomes[String(it.fo_status)] || '';
      const falha = /fail|falha|lost|perd|exception|intercept/i.test(nome) || Number(it.status) === 4;
      if (dias < 4 && !falha) continue;
      vistos.add(codigo);
      itens.push({
        codigo, tipo: 'drop_off', problema: falha, recebidoEm: it.inbound_time ? new Date(Number(it.inbound_time) * 1000).toISOString() : null,
        status: Number(it.status) === 4 ? 'Lost in SP (perdido na agência)' : (nome || `status ${it.fo_status}`),
        detalhe: it.scan_tracking_number && it.scan_tracking_number !== it.shipment_id ? `Etiqueta ${String(it.scan_tracking_number).slice(0, 30)}` : null,
        cliente: it.sender_name ? String(it.sender_name).slice(0, 60) : null,
        telefone: it.sender_phone ? String(it.sender_phone).replace(/\D/g, '').slice(-4) : null,
        local: it.storage_id ? String(it.storage_id).slice(0, 40) : null,
        ultimoEm: Number(it.outbound_time) ? new Date(Number(it.outbound_time) * 1000).toISOString() : null
      });
    }
    // Só retirada com o prazo já vencido (status 7) e ainda na agência. Lembretes (prazo correndo)
    // não entram; status 8 (devolver) já foi entregue ao motorista da devolução.
    for (const it of retiradas) {
      const st = Number(it.status);
      if (st !== 7) continue;
      const codigo = goboxNormalizar(it.shipment_id || it.scan_tracking_number);
      if (!codigo || vistos.has(codigo)) continue;
      vistos.add(codigo);
      const nome = it.buyer_name || it.recipient_name || it.sender_name;
      const tel = it.buyer_phone || it.recipient_phone || it.sender_phone;
      itens.push({
        codigo, tipo: 'retirada', problema: st === 7,
        recebidoEm: it.inbound_time ? new Date(Number(it.inbound_time) * 1000).toISOString() : null,
        ultimoEm: Number(it.outbound_time) ? new Date(Number(it.outbound_time) * 1000).toISOString() : null,
        status: NOMES_RETIRADA[st] || `Retirada (status ${st})`, detalhe: `retirada:${st}`,
        cliente: nome ? String(nome).slice(0, 60) : null,
        telefone: tel ? String(tel).replace(/\D/g, '').slice(-4) : null,
        local: it.storage_id ? String(it.storage_id).slice(0, 40) : null
      });
    }
    chrome.runtime.sendMessage({ tipo: 'gobox-atencao', fonte: 'shopee', itens });
  }

  async function ler() {
    await garantirPonto();
    const pacotes = new Map();
    const guardar = (codigoBruto, dados) => {
      const c = goboxNormalizar(codigoBruto);
      if (c) pacotes.set(c, { codigo: c, ...dados });
    };

    // Lista para a consulta pública: na agência (30 dias) e expedidos recentes (3 dias).
    // O financeiro usa os totais do mês (abaixo), não esta lista.
    // Na agência: 75 dias para trás, lista COMPLETA. O que o site tem como "na agência" e não está
    // aqui já saiu (o site confere e fecha; antes ficavam pacotes fantasmas).
    const naAgencia = await listarCurta('dropoff', 75, '2,5,6');
    const perdidos = await listarCurta('dropoff', 75, '4');
    const enviados = await listar('dropoff', 3, '3');
    for (const it of [...enviados, ...naAgencia]) {
      const st = Number(it.status);
      // Etiqueta 3 (Return/Refund) = devolução do comprador.
      const tipoEnvio = (it.tags || []).map(String).includes('3') ? 'devolucao' : 'drop_off';
      const dados = st === 3
        ? { situacao: 'enviado', rotulo: 'Coletado pela Shopee', tipo: tipoEnvio, recebidoEm: seg(it.inbound_time), saidaEm: seg(it.outbound_time) }
        : { situacao: 'na_agencia', rotulo: 'Na agência, aguardando coleta da Shopee', tipo: tipoEnvio, recebidoEm: seg(it.inbound_time), saidaEm: null };
      // O mesmo pacote pode ser guardado com dois códigos; idFonte junta os dois.
      dados.idFonte = String(it.shipment_id || it.scan_tracking_number || '') || null;
      guardar(it.shipment_id || it.scan_tracking_number, dados);
      if (it.scan_tracking_number && it.scan_tracking_number !== it.shipment_id) guardar(it.scan_tracking_number, dados);
    }

    enviarLojas([...enviados, ...perdidos, ...naAgencia]).then((ok) => (ok ? historicoLojas() : null)).catch(() => {});

    // Self-Collection, todos os status: do dia 1 do mês (no mínimo 30 dias) até agora.
    const retiradas = await listar('collection', 30, null);
    try { await enviarAtencao(naAgencia, retiradas, perdidos.filter((x) => Number(x.inbound_time) > Date.now() / 1000 - 30 * DIA)); } catch (e) { chrome.runtime.sendMessage({ tipo: 'gobox-atencao', fonte: 'shopee', itens: [], erro: String((e && e.message) || e).slice(0, 200) }); }
    for (const it of retiradas) {
      const [situacao, rotulo] = situacaoRetirada(Number(it.status));
      const dados = {
        situacao, rotulo, tipo: 'retirada',
        recebidoEm: seg(it.inbound_time),
        saidaEm: situacao === 'retirado' || situacao === 'enviado' ? seg(it.outbound_time) : null,
        idFonte: String(it.shipment_id || it.scan_tracking_number || '') || null
      };
      guardar(it.shipment_id || it.scan_tracking_number, dados);
      if (it.scan_tracking_number && it.scan_tracking_number !== it.shipment_id) guardar(it.scan_tracking_number, dados);
    }
    let financeiro = null;
    try {
      financeiro = await totaisDoRelatorio();
    } catch {
      try {
        // Plano B: totais pelas listas, se o relatório não responder.
        financeiro = {
          mes: inicioDoMes().mes,
          expedidos: await totalDoMes('dropoff', 3),
          retiradas: await totalDoMes('collection', '', 'inbound'),
          recebidos: await totalDoMes('dropoff', '', 'inbound'),
          retiradasRecebidas: await totalDoMes('collection', '', 'inbound')
        };
      } catch { /* sem os totais: o painel conta pela lista */ }
    }
    const codigos = (l) => [...new Set(l.flatMap((it) => [it.shipment_id, it.scan_tracking_number]).map((c) => goboxNormalizar(c)).filter(Boolean))];
    const conferencia = [
      { tipos: ['drop_off', 'devolucao'], presentes: codigos(naAgencia), total: naAgencia.length, perdidos: codigos(perdidos), dias: 75 },
      { tipos: ['retirada'], presentes: codigos(retiradas.filter((it) => situacaoRetirada(Number(it.status))[0] === 'na_agencia')), total: retiradas.filter((it) => situacaoRetirada(Number(it.status))[0] === 'na_agencia').length, dias: 30 }
    ];
    return { pacotes: [...pacotes.values()], modo: 'eventos', financeiro, conferencia };
  }

  // Loja que deixou o pacote (sender_name), para o relatório por cliente do painel. Só o que é novo ou mudou.
  // A página recarrega sozinha a cada poucos minutos: a hora do último envio fica guardada, para não repetir tudo.
  const lojaEnviada = new Map();
  async function enviarLojas(lista, tudo) {
    const novos = []; const comeco = Math.floor(Date.now() / 1000); const { lojasEm = 0 } = await chrome.storage.local.get('lojasEm');
    for (const it of lista) {
      if (!tudo && Number(it.status) !== 4 && Math.max(Number(it.inbound_time) || 0, Number(it.outbound_time) || 0) < lojasEm - 3600) continue;
      const c = goboxNormalizar(it.shipment_id || it.scan_tracking_number); const n = String(it.sender_name || '').trim(); if (!c || !n) continue;
      const st = Number(it.status); const t = st === 3 ? 'enviado' : st === 4 ? 'perdido' : 'na_agencia'; if (lojaEnviada.get(c) === t) continue;
      novos.push({ c, n: n.slice(0, 80), r: seg(it.inbound_time), s: t === 'enviado' ? seg(it.outbound_time) : null, t });
    }
    for (let i = 0; i < novos.length; i += 2000) { const parte = novos.slice(i, i + 2000); const r = await chrome.runtime.sendMessage({ tipo: 'gobox-remetentes', fonte: 'shopee', itens: parte }).catch(() => null); if (!r || !r.ok) return false; for (const x of parte) lojaEnviada.set(x.c, x.t); }
    if (lojaEnviada.size > 30_000) lojaEnviada.clear(); // não cresce para sempre; repetir não faz mal
    if (!tudo) await chrome.storage.local.set({ lojasEm: comeco });
    return true;
  }
  // Histórico: 90 dias para trás, 3 dias por leitura, uma vez só (o portal não sente).
  async function historicoLojas() {
    const { lojasAte = 3 } = await chrome.storage.local.get('lojasAte'); if (lojasAte >= 90) return;
    const agora = Math.floor(Date.now() / 1000); const itens = []; for (let d = lojasAte; d < lojasAte + 3; d += 1) itens.push(...await listarPeriodo('dropoff', agora - (d + 1) * DIA, agora - d * DIA, null));
    if (await enviarLojas(itens, true)) await chrome.storage.local.set({ lojasAte: lojasAte + 3 });
  }

  goboxAgendar('shopee', ler);
}());
