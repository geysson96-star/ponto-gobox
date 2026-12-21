'use strict';
// Aba Atenção: um cartão para a Shopee e outro para o Mercado Livre, cada um com três abinhas.
// Shopee: Procurar / devolver (parados) · Falha na coleta · Perdidos
// Mercado Livre: Reportar (vencidos) · Nova tentativa (voltou da rota) · Perdidos
(function () {
  const $ = (s) => document.querySelector(s);
  function el(tag, attrs, ...filhos) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const f of filhos.flat()) if (f !== null && f !== undefined && f !== false) n.append(f instanceof Node ? f : document.createTextNode(String(f)));
    return n;
  }
  const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Bahia' }) : '—');
  const TIPO = { drop_off: 'Envio', retirada: 'Retirada', delivery: 'Delivery', nex: 'NEx', devolucao: 'Devolução' };
  let dados = null; let timer = null;
  const estado = { empresa: 'ml', shopee: 'retirada', ml: 'reportar', minimo: 4 };

  async function carregar() {
    try {
      const r = await fetch('/admin/api/atencao', { credentials: 'same-origin' });
      if (!r.ok) throw new Error('Não consegui carregar.');
      dados = await r.json();
      desenhar();
    } catch (e) { $('#at-lista').replaceChildren(el('p', { class: 'nota erro' }, e.message)); }
  }
  async function marcar(fonte, codigo, perdido) {
    if (perdido && !window.confirm(`Marcar o pacote ${codigo} como perdido? (Só no painel da GoBox; nada muda no portal.)`)) return;
    try {
      const r = await fetch('/admin/api/atencao/perdido', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fonte, codigo, perdido }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || 'Não deu certo.');
      await carregar();
    } catch (e) { window.alert(e.message); }
  }
  function copiar(c, b) { navigator.clipboard.writeText(c).then(() => { b.textContent = 'Copiado'; setTimeout(() => { b.textContent = 'Copiar'; }, 1500); }).catch(() => {}); }

  // Uma linha de pacote.
  function item(fonte, i) {
    const linhaCliente = [i.cliente, i.telefone ? `tel. ${i.telefone}` : null, i.local ? `local ${i.local}` : null].filter(Boolean).join(' · ');
    const linhaRota = i.motorista ? `Motorista: ${i.motorista}${i.rotaEm ? ` · saiu ${quando(i.rotaEm)}` : ''}` : '';
    const tempos = [TIPO[i.tipo] || i.tipo, i.recebidoEm ? `entrou ${quando(i.recebidoEm)}` : null, i.ultimoEm ? `última movimentação ${quando(i.ultimoEm)}` : null, i.perdidoEm ? `marcado como perdido ${quando(i.perdidoEm)}` : null].filter(Boolean).join(' · ');
    return el('li', { class: `at-item ${(i.dias ?? 0) >= 7 ? 'grave' : ''}` },
      el('div', { class: 'at-dias' }, el('b', {}, i.dias ?? '—'), el('small', {}, i.dias === 1 ? 'dia' : 'dias')),
      el('div', { class: 'at-info' },
        el('code', {}, i.codigo),
        el('span', { class: 'at-status' }, i.status || 'Parado na agência', i.statusPortal && i.statusPortal !== i.status ? el('small', { class: 'nota' }, ` (${i.statusPortal})`) : null),
        linhaCliente ? el('span', { class: 'at-cliente' }, linhaCliente) : null,
        linhaRota ? el('span', { class: 'at-cliente' }, linhaRota) : null,
        fonte === 'ml' && /reportar/i.test(i.status || '') && (i.dias ?? 0) >= 7 && !i.perdidoEm ? el('span', { class: 'at-aviso' }, 'Vencido há 7+ dias: se não achar, reporte ou marque como perdido') : null,
        el('small', { class: 'nota' }, tempos)),
      el('div', { class: 'at-acoes' },
        el('button', { type: 'button', class: 'botao secundario at-copiar', onclick: (ev) => copiar(i.codigo, ev.currentTarget) }, 'Copiar'),
        el('button', { type: 'button', class: 'botao secundario at-copiar', onclick: () => marcar(fonte, i.codigo, !i.perdidoEm) }, i.perdidoEm ? 'Desmarcar perdido' : 'Marcar perdido')));
  }
  const lista = (fonte, itens, vazio) => (itens.length ? el('ul', { class: 'at-lista' }, itens.map((i) => item(fonte, i))) : el('p', { class: 'at-vazio' }, vazio));

  // Cartão com abinhas: [{ id, nome, itens, ajuda, vazio, extra }]
  function cartao(fonte, titulo, abas, topo = null) {
    const atual = abas.find((a) => a.id === estado[fonte]) || abas[0];
    const at = dados.atualizado[fonte];
    return el('section', { class: `tabela-bloco at-cartao at-${fonte}` },
      el('header', { class: 'at-cab' },
        el('h2', {}, el('span', { class: `fin-ponto ${fonte}` }), titulo),
        el('span', { class: 'nota' }, at ? `Lido do portal ${quando(at)}` : 'Ainda não lido do portal')),
      topo,
      el('div', { class: 'at-abas', role: 'tablist', 'aria-label': titulo },
        abas.map((a) => el('button', {
          type: 'button', role: 'tab', class: `at-aba ${a.id === atual.id ? 'ativa' : ''} ${a.itens.length && a.alerta ? 'alerta' : ''}`,
          'aria-selected': String(a.id === atual.id), onclick: () => { estado[fonte] = a.id; desenhar(); }
        }, a.icone ? el('span', { 'aria-hidden': 'true' }, a.icone) : null, a.nome, el('span', { class: 'at-num' }, String(a.itens.length))))),
      el('div', { class: 'at-painel', role: 'tabpanel' },
        atual.ajuda ? el('p', { class: 'nota at-ajuda' }, atual.ajuda) : null,
        atual.extra || null,
        lista(fonte, atual.itens, atual.vazio)));
  }

  const txt = (i) => `${i.status || ''} ${i.statusPortal || ''}`;
  const perdido = (i) => i.perdidoEm || /perda oficial|perdid|lost/i.test(txt(i));

  function filtroDias() {
    return el('div', { class: 'at-filtros', role: 'group', 'aria-label': 'Parados há' },
      el('span', { class: 'nota' }, 'Parados há:'),
      [3, 4, 5, 7].map((d) => el('button', { type: 'button', class: `at-aba ${d === estado.minimo ? 'ativa' : ''}`, 'aria-pressed': String(d === estado.minimo), onclick: () => { estado.minimo = d; desenhar(); } }, `${d}+ dias`)));
  }

  // Retorno dos motoristas (dentro de "Nova tentativa" do ML).
  function retorno() {
    const dias = dados.retornoMl || [];
    if (!dias.length) return null;
    const dataBr = (d) => d.split('-').reverse().slice(0, 2).join('/');
    return el('div', { class: 'at-retorno' },
      el('h3', {}, 'Conferência de retorno dos motoristas'),
      el('ul', { class: 'at-lista' }, dias.map((d) => el('li', { class: `at-item ${d.faltam ? 'grave' : ''}` },
        el('div', { class: 'at-dias' }, el('b', {}, d.faltam), el('small', {}, d.faltam ? 'faltam' : 'ok')),
        el('div', { class: 'at-info' },
          el('span', { class: 'at-status' }, `${dataBr(d.dia)} · ${d.esperado} falha(s) para voltar · ${d.voltaram} voltaram${d.faltam ? ` · faltam ${d.faltam}` : ' · tudo voltou'}`),
          el('small', { class: 'nota' }, [Object.entries(d.porMotorista).map(([m, n]) => `${m}: ${n}`).join(' · '),
            d.entreguesDepois ? `${d.entreguesDepois} entregue(s) depois` : null, d.semBaixa ? `${d.semBaixa} sem baixa` : null].filter(Boolean).join(' · ')))))));
  }

  // Números do próprio portal (tela inicial do Places).
  function resumoMl() {
    const r = (dados.resumo && dados.resumo.ml) || {};
    if (r.estoque_total === undefined) return null;
    const chip = (rot, v, cls = '') => el('div', { class: `at-chip ${cls}` }, el('b', {}, v ?? '—'), el('span', {}, rot));
    return el('div', { class: 'at-chips' },
      chip('no estoque', r.estoque_total), chip('para coleta do ML', r.estoque_collect), chip('para compradores', r.estoque_deliver),
      chip('para distribuir', r.estoque_distribute), r.perdasPeriodo !== undefined ? chip('perda(s) no período', r.perdasPeriodo, Number(r.perdasPeriodo) ? 'ruim' : '') : null);
  }

  function desenhar() {
    if (!dados) return;
    // ---------- Shopee ----------
    const sp = dados.shopee;
    const spPerdidos = sp.filter(perdido);
    const spRetirada = sp.filter((i) => !perdido(i) && i.tipo === 'retirada');
    const spFalha = sp.filter((i) => !perdido(i) && i.tipo !== 'retirada' && /falha na coleta|tentativa de coleta|fail|retry/i.test(txt(i)));
    const spParados = sp.filter((i) => !perdido(i) && i.tipo !== 'retirada' && !spFalha.includes(i) && (i.dias ?? 0) >= estado.minimo);
    // ---------- Mercado Livre ----------
    const ml = dados.ml;
    const mlPerdidos = ml.filter(perdido);
    const resto = ml.filter((i) => !perdido(i));
    const mlReportar = resto.filter((i) => /reportar/i.test(i.status || ''));
    const mlNova = resto.filter((i) => !mlReportar.includes(i) && /falha na entrega|voltou da rota/i.test(i.status || ''));
    const mlDistribuir = resto.filter((i) => !mlReportar.includes(i) && !mlNova.includes(i) && i.tipo === 'delivery');
    const mlRetirada = resto.filter((i) => !mlReportar.includes(i) && i.tipo === 'retirada');
    const mlParados = resto.filter((i) => ![mlReportar, mlNova, mlDistribuir, mlRetirada].some((l) => l.includes(i)) && (i.dias ?? 0) >= estado.minimo);

    const cartoes = {
      ml: () => cartao('ml', 'Mercado Livre', [
        { id: 'reportar', icone: '🚨', nome: 'Reportar', itens: mlReportar, alerta: true, ajuda: 'Pacotes vencidos (“Reportar pacotes” no Places). O que fazer: procure o pacote e escaneie; se não achar, reporte.', vazio: 'Nenhum vencido para reportar. 👍' },
        { id: 'nova', icone: '🔁', nome: 'Nova tentativa', itens: mlNova, ajuda: 'Delivery que o motorista devolveu: vai para nova tentativa de entrega (o ML tenta até 3 vezes). O que fazer: separe para sair na próxima rota.', vazio: 'Nenhum pacote voltou da rota.', extra: retorno() },
        { id: 'distribuir', icone: '🛵', nome: 'Para distribuir', itens: mlDistribuir, alerta: true, ajuda: 'Delivery na agência que os meninos ainda não levaram. O que fazer: confira se entrou na rota de hoje.', vazio: 'Nenhum Delivery parado na agência.' },
        { id: 'retirada', icone: '🙋', nome: 'Retirada vencida', itens: mlRetirada, alerta: true, ajuda: 'O comprador não veio retirar no prazo. O que fazer: separe para devolver na coleta do ML.', vazio: 'Nenhuma retirada vencida.' },
        { id: 'parados', icone: '📦', nome: 'Parados', itens: mlParados, ajuda: 'NEx e devoluções parados há dias na agência, aguardando a coleta do ML.', vazio: `Nada parado há ${estado.minimo}+ dias.`, extra: filtroDias() },
        { id: 'perdidos', icone: '❓', nome: 'Perdidos', itens: mlPerdidos, alerta: true, ajuda: 'Perdas oficiais do ML (Meu desempenho) e os que você marcar como perdido.', vazio: 'Nenhum pacote perdido.' }
      ], resumoMl()),
      shopee: () => cartao('shopee', 'Shopee', [
        { id: 'retirada', icone: '🙋', nome: 'Retirada vencida', itens: spRetirada, alerta: true, ajuda: 'O cliente não retirou no prazo (falha na retirada) ou já está no fim do prazo (4º lembrete em diante). O que fazer: separe para devolver.', vazio: 'Nenhuma retirada vencida. 👍' },
        { id: 'falha', icone: '⚠️', nome: 'Falha na coleta', itens: spFalha, alerta: true, ajuda: 'A Shopee não conseguiu coletar o envio ou vai tentar de novo. O que fazer: deixe separado para a próxima coleta.', vazio: 'Nenhuma falha na coleta.' },
        { id: 'parados', icone: '📦', nome: 'Parados', itens: spParados, ajuda: 'Envios parados na agência há dias. O que fazer: procure e confira se foram expedidos.', vazio: `Nenhum envio parado há ${estado.minimo}+ dias.`, extra: filtroDias() },
        { id: 'perdidos', icone: '❓', nome: 'Perdidos', itens: spPerdidos, alerta: true, ajuda: '“Lost in SP” da Shopee e os que você marcar como perdido.', vazio: 'Nenhum pacote perdido.' }
      ])
    };
    const totalMl = mlReportar.length + mlDistribuir.length + mlRetirada.length + mlPerdidos.length;
    const totalSp = spRetirada.length + spFalha.length + spPerdidos.length;
    const empresas = el('div', { class: 'at-empresas', role: 'tablist', 'aria-label': 'Empresa' },
      [['ml', 'Mercado Livre', totalMl], ['shopee', 'Shopee', totalSp]].map(([id, nome, n]) =>
        el('button', { type: 'button', role: 'tab', class: `at-empresa ${estado.empresa === id ? 'ativa' : ''}`, 'aria-selected': String(estado.empresa === id), onclick: () => { estado.empresa = id; desenhar(); } },
          el('span', { class: `fin-ponto ${id}` }), nome, n ? el('span', { class: 'at-num' }, String(n)) : null)));
    $('#at-lista').replaceChildren(empresas, cartoes[estado.empresa]());
    const n = totalMl + totalSp;
    const c = $('#contador-atencao'); if (c) { c.textContent = String(n); c.hidden = !n; }
  }
  window.goboxAtencao = {
    abrir() { carregar(); clearInterval(timer); timer = setInterval(carregar, 60_000); },
    fechar() { clearInterval(timer); timer = null; }
  };
  // Contador no menu, mesmo com a aba fechada.
  setTimeout(() => { fetch('/admin/api/atencao', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (!d) return; dados = d; desenhar(); }).catch(() => {}); }, 1500);
}());
