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
  let dados = null; let minimo = 4; let timer = null;

  async function carregar() {
    try {
      const r = await fetch('/admin/api/atencao', { credentials: 'same-origin' });
      if (!r.ok) throw new Error('Não consegui carregar.');
      dados = await r.json();
      desenhar();
    } catch (e) { $('#at-lista').replaceChildren(el('p', { class: 'nota erro' }, e.message)); }
  }
  function copiar(c, b) { navigator.clipboard.writeText(c).then(() => { b.textContent = 'Copiado'; setTimeout(() => { b.textContent = 'Copiar'; }, 1500); }).catch(() => {}); }
  function bloco(fonte, nome, itens) {
    const lista = itens.filter((i) => (i.dias ?? 0) >= minimo || i.problema);
    const at = dados.atualizado[fonte];
    return el('section', { class: 'tabela-bloco at-bloco' },
      el('div', { class: 'at-topo' }, el('h2', {}, `${nome} `, el('span', { class: 'contador' }, String(lista.length))),
        el('span', { class: 'nota' }, at ? `Lido do portal ${quando(at)}` : 'Ainda não lido do portal')),
      lista.length ? el('ul', { class: 'at-lista' }, lista.map((i) => {
        const b = el('button', { type: 'button', class: 'botao secundario at-copiar', onclick: (ev) => copiar(i.codigo, ev.currentTarget) }, 'Copiar');
        return el('li', { class: `at-item ${(i.dias ?? 0) >= 7 ? 'grave' : ''}` },
          el('div', { class: 'at-dias' }, el('b', {}, i.dias ?? '?'), el('small', {}, i.dias === 1 ? 'dia' : 'dias')),
          el('div', { class: 'at-info' }, el('code', {}, i.codigo),
            el('span', { class: 'at-status' }, i.status || 'Parado na agência', i.statusPortal && i.statusPortal !== i.status ? el('small', { class: 'nota' }, ` (${i.statusPortal})`) : null),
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
    $('#at-lista').replaceChildren(filtros, bloco('shopee', 'Shopee', dados.shopee), bloco('ml', 'Mercado Livre', dados.ml), retorno());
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
