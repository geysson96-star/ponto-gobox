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
  // Ícones de traço (mesmo estilo do menu do painel).
  const ICONES = {
    reportar: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4.5M12 17.5v.5"/>',
    nova: '<path d="M20 11a8 8 0 0 0-14.6-4.5M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5M20 20v-4h-4"/>',
    distribuir: '<path d="M3 16V7h11v9M14 10h4l3 3v3h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>',
    retirada: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c1-4 4-6 7-6s6 2 7 6"/>',
    parado: '<path d="M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10"/>',
    perdido: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5M9.5 9.2a1.7 1.7 0 1 1 2.3 1.6c-.6.3-.8.6-.8 1.2M11 14v.3"/>',
    falha: '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>'
  };
  const icone = (nome) => { const sp = el('span', { class: 'at-ic', 'aria-hidden': 'true' }); sp.innerHTML = `<svg viewBox="0 0 24 24">${ICONES[nome] || ''}</svg>`; return sp; };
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
  async function resolver(fonte, codigo) {
    if (!window.confirm(`O pacote ${codigo} já foi resolvido? Ele sai desta lista e fica guardado no relatório. Se o status mudar no portal, ele volta.`)) return;
    try {
      const r = await fetch('/admin/api/atencao/resolvido', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fonte, codigo }) });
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
        i.foraDoPortal ? null : el('button', { type: 'button', class: 'botao secundario at-copiar', onclick: () => resolver(fonte, i.codigo) }, 'Já resolvido'),
        i.categoria !== 'perdido' ? el('button', { type: 'button', class: 'botao secundario at-copiar', onclick: () => marcar(fonte, i.codigo, true) }, 'Marcar perdido') : null,
        i.categoria === 'perdido' && i.perdidoManual ? el('button', { type: 'button', class: 'botao secundario at-copiar', onclick: () => marcar(fonte, i.codigo, false) }, 'Desmarcar perdido') : null));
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
        }, a.icone ? icone(a.icone) : null, a.nome, el('span', { class: 'at-num' }, String(a.itens.length))))),
      el('div', { class: 'at-painel', role: 'tabpanel' },
        atual.ajuda ? el('p', { class: 'nota at-ajuda' }, atual.ajuda) : null,
        atual.extra || null,
        lista(fonte, atual.itens, atual.vazio)));
  }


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

  // Mercado Livre no mesmo formato da tela inicial do Places: "Reportar pacotes" em destaque e, abaixo,
  // Para coleta, Para compradores, Para distribuir e Para transportadores (os números são os do Places).
  function cartaoMl(g) {
    const r = (dados.resumo && dados.resumo.ml) || {};
    const num = (v, alt) => (v === undefined || v === null || v === '' ? alt : Number(v));
    const ordem = (l) => [...l].sort((a, b) => Number(b.problema) - Number(a.problema) || (b.dias ?? -1) - (a.dias ?? -1));
    const at = dados.atualizado.ml;
    const linhas = [
      { id: 'coleta', nome: 'Para coleta', n: num(r.estoque_collect, g.mlColeta.length + g.mlRetirada.length), un: 'pacotes', itens: ordem([...g.mlRetirada, ...g.mlColeta]),
        tags: [g.mlRetirada.length ? `${g.mlRetirada.length} retirada(s) vencida(s)` : null, g.mlColeta.filter((i) => i.problema).length ? `${g.mlColeta.filter((i) => i.problema).length} com insucesso` : null],
        ajuda: 'Separar para o motorista da coleta do ML: devoluções, Next com insucesso, Delivery com prazo vencido e retiradas vencidas.', vazio: 'Nada aguardando a coleta.' },
      { id: 'compradores', nome: 'Para compradores', n: num(r.estoque_deliver, g.mlCompradores.length), un: 'pacotes', itens: ordem(g.mlCompradores), tags: [],
        ajuda: 'Retiradas aguardando o comprador, ainda no prazo. Quando o prazo vence, o pacote passa para "Para coleta".', vazio: 'Nenhuma retirada aguardando.' },
      { id: 'distribuir', nome: 'Para distribuir', n: num(r.estoque_distribute, g.mlDistribuir.length + g.mlNova.length), un: 'pacotes', itens: [...ordem(g.mlNova), ...ordem(g.mlDistribuir)],
        tags: [g.mlNova.length ? `${g.mlNova.length} nova tentativa` : null], alerta: true, extra: retorno(),
        ajuda: 'Delivery na agência que ainda não entrou em rota, incluindo os que voltaram da rota (nova tentativa). O motorista bipa e sai em rota.', vazio: 'Nenhum Delivery para distribuir.' },
      { id: 'transportadores', nome: 'Para transportadores', n: num(r.estoque_dispatch, 0), un: 'unidades', itens: null, tags: [],
        ajuda: 'Unidades para entregar a transportadoras. A lista fica no Places.', vazio: 'Nenhuma unidade.' },
      { id: 'perdidos', nome: 'Perdidos', n: g.mlPerdidos.length, un: 'pacotes', itens: g.mlPerdidos, tags: [], alerta: true,
        ajuda: 'Perdas oficiais do ML (Meu desempenho) e os que você marcar como perdido.', vazio: 'Nenhum pacote perdido.' }
    ];
    const aberto = estado.mlAberto;
    const abrir = (id) => { estado.mlAberto = aberto === id ? null : id; desenhar(); };
    const seta = (aberta) => el('span', { class: `at-seta ${aberta ? 'aberta' : ''}`, 'aria-hidden': 'true' }, '›');
    const painel = (l) => el('div', { class: 'at-painel' },
      el('p', { class: 'nota at-ajuda' }, l.ajuda), l.extra || null,
      l.itens ? lista('ml', l.itens, l.vazio) : null);
    const nRep = g.mlReportar.length;
    return el('section', { class: 'tabela-bloco at-cartao at-ml' },
      el('header', { class: 'at-cab' },
        el('h2', {}, el('span', { class: 'fin-ponto ml' }), 'Mercado Livre'),
        el('span', { class: 'nota' }, at ? `Lido do Places ${quando(at)} · ${num(r.estoque_total, '—')} no estoque` : 'Ainda não lido do portal')),
      nRep || aberto === 'reportar' ? el('div', { class: 'at-banner-caixa' },
        el('button', { type: 'button', class: 'at-banner', 'aria-expanded': String(aberto === 'reportar'), onclick: () => abrir('reportar') },
          el('span', {}, el('b', {}, 'Reportar pacotes'), el('small', {}, nRep ? `Você tem ${nRep} vencido${nRep === 1 ? '' : 's'} para escanear` : 'Nenhum vencido')), seta(aberto === 'reportar')),
        aberto === 'reportar' ? painel({ ajuda: 'Procure o pacote e escaneie na tela "Reportar pacotes" do Places; se não achar, reporte.', itens: g.mlReportar, vazio: 'Nenhum vencido.' }) : null) : null,
      el('ul', { class: 'at-places' }, linhas.map((l) => el('li', {},
        el('button', { type: 'button', class: 'at-linha', 'aria-expanded': String(aberto === l.id), onclick: () => abrir(l.id) },
          el('span', { class: 'at-linha-txt' }, el('b', {}, l.nome),
            el('small', {}, `${l.n} ${l.n === 1 ? l.un.replace(/s$/, '') : l.un}`, ...l.tags.filter(Boolean).map((t) => el('span', { class: `at-tag ${l.alerta ? 'alerta' : ''}` }, t)))),
          seta(aberto === l.id)),
        aberto === l.id ? painel(l) : null))));
  }

  function desenhar() {
    if (!dados) return;
    const cat = (l, c) => l.filter((x) => x.categoria === c);
    // ---------- Shopee ----------
    const sp = dados.shopee;
    const spPerdidos = cat(sp, 'perdido'); const spRetirada = cat(sp, 'retirada'); const spFalha = cat(sp, 'falha');
    const spParados = cat(sp, 'parado').filter((i) => (i.dias ?? 0) >= estado.minimo);
    // ---------- Mercado Livre ----------
    const ml = dados.ml;
    const mlPerdidos = cat(ml, 'perdido'); const mlReportar = cat(ml, 'reportar'); const mlNova = cat(ml, 'nova');
    const mlDistribuir = cat(ml, 'distribuir'); const mlRetirada = cat(ml, 'retirada');
    const mlColeta = cat(ml, 'coleta'); const mlCompradores = cat(ml, 'compradores');

    const cartoes = {
      ml: () => cartaoMl({ mlReportar, mlColeta, mlRetirada, mlCompradores, mlDistribuir, mlNova, mlPerdidos }),
      shopee: () => cartao('shopee', 'Shopee', [
        { id: 'retirada', icone: 'retirada', nome: 'Retirada vencida', itens: spRetirada, alerta: true, ajuda: 'O cliente não retirou no prazo (falha na retirada) ou já está no fim do prazo (4º lembrete em diante). O que fazer: separe para devolver.', vazio: 'Nenhuma retirada vencida.' },
        { id: 'falha', icone: 'falha', nome: 'Falha na coleta', itens: spFalha, alerta: true, ajuda: 'A Shopee não conseguiu coletar o envio ou vai tentar de novo. O que fazer: deixe separado para a próxima coleta.', vazio: 'Nenhuma falha na coleta.' },
        { id: 'parados', icone: 'parado', nome: 'Parados', itens: spParados, ajuda: 'Envios parados na agência há dias. O que fazer: procure e confira se foram expedidos.', vazio: `Nenhum envio parado há ${estado.minimo}+ dias.`, extra: filtroDias() },
        { id: 'perdidos', icone: 'perdido', nome: 'Perdidos', itens: spPerdidos, alerta: true, ajuda: '“Lost in SP” da Shopee e os que você marcar como perdido.', vazio: 'Nenhum pacote perdido.' }
      ])
    };
    const totalMl = mlReportar.length + mlDistribuir.length + mlNova.length + mlRetirada.length + mlPerdidos.length;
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
