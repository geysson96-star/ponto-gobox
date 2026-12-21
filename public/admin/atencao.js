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
  const estado = { shopee: 'procurar', ml: 'reportar', minimo: 4 };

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
  function cartao(fonte, titulo, abas) {
    const atual = abas.find((a) => a.id === estado[fonte]) || abas[0];
    const at = dados.atualizado[fonte];
    return el('section', { class: `tabela-bloco at-cartao at-${fonte}` },
      el('header', { class: 'at-cab' },
        el('h2', {}, el('span', { class: `fin-ponto ${fonte}` }), titulo),
        el('span', { class: 'nota' }, at ? `Lido do portal ${quando(at)}` : 'Ainda não lido do portal')),
      el('div', { class: 'at-abas', role: 'tablist', 'aria-label': titulo },
        abas.map((a) => el('button', {
          type: 'button', role: 'tab', class: `at-aba ${a.id === atual.id ? 'ativa' : ''} ${a.itens.length && a.alerta ? 'alerta' : ''}`,
          'aria-selected': String(a.id === atual.id), onclick: () => { estado[fonte] = a.id; desenhar(); }
        }, a.nome, el('span', { class: 'at-num' }, String(a.itens.length))))),
      el('div', { class: 'at-painel', role: 'tabpanel' },
        atual.ajuda ? el('p', { class: 'nota at-ajuda' }, atual.ajuda) : null,
        atual.extra || null,
        lista(fonte, atual.itens, atual.vazio)));
  }

  const txt = (i) => `${i.status || ''} ${i.statusPortal || ''}`;
  const perdidoShopee = (i) => i.perdidoEm || /perdid|lost/i.test(txt(i));
  const perdidoMl = (i) => i.perdidoEm || /perda oficial|perdid|lost/i.test(txt(i));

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

  function desenhar() {
    if (!dados) return;
    // Shopee
    const sp = dados.shopee;
    const spPerdidos = sp.filter(perdidoShopee);
    const spFalha = sp.filter((i) => !perdidoShopee(i) && /falha na coleta|tentativa de coleta|fail|retry/i.test(txt(i)));
    const spProcurar = sp.filter((i) => !spPerdidos.includes(i) && !spFalha.includes(i) && (i.dias ?? 0) >= estado.minimo);
    // Mercado Livre
    const ml = dados.ml;
    const mlPerdidos = ml.filter(perdidoMl);
    const mlNova = ml.filter((i) => !perdidoMl(i) && !/reportar/i.test(i.status || '') && /falha na entrega|voltou da rota/i.test(i.status || ''));
    const mlReportar = ml.filter((i) => !mlPerdidos.includes(i) && !mlNova.includes(i) && (/reportar|vencid/i.test(i.status || '') || (i.dias ?? 0) >= estado.minimo));
    const rs = (dados.resumo && dados.resumo.ml) || {};

    $('#at-lista').replaceChildren(
      cartao('ml', 'Mercado Livre', [
        { id: 'reportar', nome: 'Reportar', itens: mlReportar, alerta: true, ajuda: 'Pacotes vencidos: os da tela “Reportar pacotes” do Places, retiradas com prazo vencido e pacotes parados. Procure, escaneie ou reporte.', vazio: 'Nenhum pacote para reportar. 👍' },
        { id: 'nova', nome: 'Nova tentativa', itens: mlNova, ajuda: 'Falharam na entrega e voltaram da rota. Saem de novo na próxima rota; se não voltarem, entram em Perdidos.', vazio: 'Nenhum pacote voltou da rota.', extra: retorno() },
        { id: 'perdidos', nome: 'Perdidos', itens: mlPerdidos, alerta: true, ajuda: `${rs.perdasPeriodo !== undefined ? `Meu desempenho do ML: ${rs.perdasPeriodo} perda(s) do seu estoque${rs.periodo ? ` (${rs.periodo})` : ''}. ` : ''}Perdas oficiais do ML e os pacotes que você marcar como perdido.`, vazio: 'Nenhum pacote perdido.' }
      ]),
      cartao('shopee', 'Shopee', [
        { id: 'procurar', nome: 'Procurar / devolver', itens: spProcurar, alerta: true, ajuda: 'Parados na agência há dias: procure o pacote e devolva ou expeça.', vazio: `Nenhum pacote parado há ${estado.minimo}+ dias. 👍`, extra: filtroDias() },
        { id: 'falha', nome: 'Falha na coleta', itens: spFalha, alerta: true, ajuda: 'A Shopee não conseguiu coletar ou vai tentar de novo.', vazio: 'Nenhuma falha na coleta.' },
        { id: 'perdidos', nome: 'Perdidos', itens: spPerdidos, alerta: true, ajuda: '“Lost in SP” da Shopee e os que você marcar como perdido.', vazio: 'Nenhum pacote perdido.' }
      ]));
    const n = mlReportar.length + mlPerdidos.length + spProcurar.length + spFalha.length + spPerdidos.length;
    const c = $('#contador-atencao'); if (c) { c.textContent = String(n); c.hidden = !n; }
  }
  window.goboxAtencao = {
    abrir() { carregar(); clearInterval(timer); timer = setInterval(carregar, 60_000); },
    fechar() { clearInterval(timer); timer = null; }
  };
  // Contador no menu, mesmo com a aba fechada.
  setTimeout(() => { fetch('/admin/api/atencao', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (!d) return; dados = d; desenhar(); }).catch(() => {}); }, 1500);
}());
