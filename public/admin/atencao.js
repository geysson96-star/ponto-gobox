'use strict';
// Aba Atenção: pacotes parados há dias ou com problema na Shopee e no Mercado Livre (lidos dos portais).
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
  let dados = null; let minimo = 4; let timer = null; let abaMl = 'falha';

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
  function bloco(fonte, nome, itens, { filtrar = true, extra = null, classe = '' } = {}) {
    const lista = filtrar ? itens.filter((i) => (i.dias ?? 0) >= minimo || i.problema) : itens;
    const at = dados.atualizado[fonte];
    return el('section', { class: `tabela-bloco at-bloco ${classe}` },
      el('div', { class: 'at-topo' }, el('h2', {}, `${nome} `, el('span', { class: 'contador' }, String(lista.length))),
        el('span', { class: 'nota' }, at ? `Lido do portal ${quando(at)}` : 'Ainda não lido do portal')),
      extra,
      lista.length ? el('ul', { class: 'at-lista' }, lista.map((i) => {
        const b = el('div', { class: 'at-acoes' },
          el('button', { type: 'button', class: 'botao secundario at-copiar', onclick: (ev) => copiar(i.codigo, ev.currentTarget) }, 'Copiar'),
          el('button', { type: 'button', class: 'botao secundario at-copiar', onclick: () => marcar(i._fonte || fonte, i.codigo, !i.perdidoEm) }, i.perdidoEm ? 'Desmarcar perdido' : 'Marcar como perdido'));
        return el('li', { class: `at-item ${(i.dias ?? 0) >= 7 ? 'grave' : ''}` },
          el('div', { class: 'at-dias' }, el('b', {}, i.dias ?? '?'), el('small', {}, i.dias === 1 ? 'dia' : 'dias')),
          el('div', { class: 'at-info' }, el('code', {}, i.codigo),
            el('span', { class: 'at-status' }, i._fonte ? `${i._fonte === 'ml' ? 'Mercado Livre' : 'Shopee'} · ` : '', i.perdidoEm ? `Marcado como perdido em ${quando(i.perdidoEm)} · ` : '', i.status || 'Parado na agência', i.statusPortal && i.statusPortal !== i.status ? el('small', { class: 'nota' }, ` (${i.statusPortal})`) : null),
            (i.cliente || i.telefone || i.local) ? el('span', { class: 'at-cliente' }, [i.cliente, i.telefone ? `tel. ${i.telefone}` : null, i.local ? `local ${i.local}` : null].filter(Boolean).join(' · ')) : null,
            el('small', { class: 'nota' }, `${TIPO[i.tipo] || i.tipo || ''} · entrou ${quando(i.recebidoEm)}${i.ultimoEm ? ` · última movimentação ${quando(i.ultimoEm)}` : ''}${i.detalhe ? ` · ${i.detalhe}` : ''}`)),
          b);
      })) : el('p', { class: 'nota' }, 'Nada para conferir agora. 👍'));
  }
  // Retorno dos motoristas do ML: falhas de cada dia x pacotes que voltaram para a agência.
  function retorno() {
    const dias = dados.retornoMl || [];
    const dataBr = (d) => d.split('-').reverse().slice(0, 2).join('/');
    return el('section', { class: 'tabela-bloco at-bloco' },
      el('div', { class: 'at-topo' }, el('h2', {}, 'Retorno dos motoristas (Mercado Livre)'),
        el('span', { class: 'nota' }, 'Falhas da rota que tinham que voltar para a agência, últimos 7 dias')),
      dias.length ? el('ul', { class: 'at-lista' }, dias.map((d) => el('li', { class: `at-item ${d.faltam ? 'grave' : ''}` },
        el('div', { class: 'at-dias' }, el('b', {}, d.faltam), el('small', {}, d.faltam ? 'faltam' : 'ok')),
        el('div', { class: 'at-info' },
          el('span', { class: 'at-status' }, `${dataBr(d.dia)} · ${d.esperado} falha(s) para voltar · ${d.voltaram} voltaram${d.faltam ? ` · faltam ${d.faltam}` : ' · tudo voltou'}`),
          el('small', { class: 'nota' }, [Object.entries(d.porMotorista).map(([m, n]) => `${m}: ${n} falha(s)`).join(' · '),
            d.entreguesDepois ? `${d.entreguesDepois} entregue(s) depois em outra rota` : null,
            d.semBaixa ? `${d.semBaixa} sem baixa` : null].filter(Boolean).join(' · ')))))) : el('p', { class: 'nota' }, 'Sem rotas do Mercado Livre lidas nos últimos 7 dias.'));
  }
  function desenhar() {
    if (!dados) return;
    const filtros = el('div', { class: 'at-filtros', role: 'group', 'aria-label': 'Parados há' },
      el('span', { class: 'nota' }, 'Parados há:'),
      [3, 4, 5, 7].map((d) => el('button', { type: 'button', class: `botao ${d === minimo ? '' : 'secundario'}`, 'aria-pressed': String(d === minimo), onclick: () => { minimo = d; desenhar(); } }, `${d}+ dias`)));
    // Mercado Livre separado: vencidos para reportar (em destaque no topo), falha/nova tentativa e outros.
    const ml = dados.ml;
    const reportar = ml.filter((i) => /reportar/i.test(i.status || ''));
    const falha = ml.filter((i) => !/reportar/i.test(i.status || '') && /falha na entrega|voltou da rota/i.test(i.status || ''));
    const outros = ml.filter((i) => !reportar.includes(i) && !falha.includes(i));
    // Perdidos: perdas oficiais do ML, "Lost" da Shopee, marcados à mão e vencidos para reportar há 7+ dias.
    const ehPerdido = (i) => i.perdidoEm || /perdid|perda oficial|lost/i.test(`${i.status} ${i.statusPortal || ''}`) || (/reportar/i.test(i.status || '') && (i.dias ?? 0) >= 7);
    const perdidos = [...ml.filter(ehPerdido).map((i) => ({ ...i, _fonte: 'ml' })), ...dados.shopee.filter(ehPerdido).map((i) => ({ ...i, _fonte: 'shopee' }))];
    const rs = (dados.resumo && dados.resumo.ml) || {};
    const abas = [['falha', 'Falha na entrega / nova tentativa', falha], ['reportar', 'Vencidos (reportar)', reportar], ['perdidos', 'Perdidos', perdidos], ['outros', 'Outros', outros]];
    const seletor = el('div', { class: 'at-abas', role: 'tablist', 'aria-label': 'Mercado Livre' },
      abas.map(([id, nome, l]) => el('button', { type: 'button', role: 'tab', class: `at-aba ${abaMl === id ? 'ativa' : ''}`, 'aria-selected': String(abaMl === id), onclick: () => { abaMl = id; desenhar(); } }, `${nome} (${l.length})`)));
    const [, nomeAba, listaAba] = abas.find(([id]) => id === abaMl);
    $('#at-lista').replaceChildren(
      bloco('ml', 'Mercado Livre · Pacotes vencidos para reportar', reportar, { filtrar: false, classe: 'at-destaque',
        extra: el('p', { class: 'nota' }, 'Os mesmos da tela “Reportar pacotes” do Mercado Livre Places: escaneie ou reporte cada um.') }),
      filtros,
      bloco('ml', `Mercado Livre · ${nomeAba}`, listaAba, { filtrar: abaMl === 'outros', extra: [seletor,
        abaMl === 'perdidos' ? el('p', { class: 'nota' }, `${rs.perdasPeriodo !== undefined ? `Meu desempenho do ML: ${rs.perdasPeriodo} perda(s) do seu estoque${rs.periodo ? ` (${rs.periodo})` : ''}. ` : ''}Aqui entram as perdas oficiais do ML (a lista de cada quinzena aparece quando ela fecha), os perdidos da Shopee, os vencidos para reportar há 7 dias ou mais e os que você marcar como perdido.`) : null] }),
      retorno(),
      bloco('shopee', 'Shopee', dados.shopee));
    const n = dados.shopee.length + dados.ml.length;
    const c = $('#contador-atencao'); if (c) { c.textContent = String(n); c.hidden = !n; }
  }
  window.goboxAtencao = {
    abrir() { carregar(); clearInterval(timer); timer = setInterval(carregar, 60_000); },
    fechar() { clearInterval(timer); timer = null; }
  };
  // Contador no menu, mesmo com a aba fechada.
  setTimeout(() => { fetch('/admin/api/atencao', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (!d) return; const n = d.shopee.length + d.ml.length; const c = $('#contador-atencao'); if (c) { c.textContent = String(n); c.hidden = !n; } }).catch(() => {}); }, 1500);
}());
