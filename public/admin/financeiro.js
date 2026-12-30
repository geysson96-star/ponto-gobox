'use strict';
// Aba Financeiro do painel: total do mês e de cada empresa, atualizado a cada 30 s.
(function () {
  const $ = (s) => document.querySelector(s);
  const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const num = (n) => Number(n || 0).toLocaleString('pt-BR');

  // Olho: oculta os valores ganhos (as tarifas nas regras continuam visíveis).
  // A escolha fica salva neste navegador.
  let oculto = false;
  try { oculto = localStorage.getItem('gobox-fin-oculto') === '1'; } catch { /* sem armazenamento */ }
  const val = (v) => (oculto ? 'R$ ••••••' : brl(v));
  const OLHO_ABERTO = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
  const OLHO_FECHADO = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17.5 17.5 0 0 1-3.2 4.1M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function atualizarOlho() {
    const b = document.getElementById('fin-olho');
    if (!b) return;
    b.innerHTML = oculto ? OLHO_FECHADO : OLHO_ABERTO;
    b.setAttribute('aria-pressed', String(oculto));
    b.setAttribute('aria-label', oculto ? 'Mostrar valores' : 'Ocultar valores');
    b.title = oculto ? 'Mostrar valores' : 'Ocultar valores';
    const aba = document.getElementById('aba-financeiro');
    if (aba) aba.classList.toggle('fin-valores-ocultos', oculto);
  }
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
  async function api(path, opts = {}) {
    const o = { credentials: 'same-origin', ...opts, headers: {} };
    if (o.body) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(o.body); }
    const r = await fetch('/admin/api' + path, o);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erro || 'Não consegui carregar o financeiro.');
    return d;
  }

  const NOME = { shopee: 'Shopee SPX', ml: 'Mercado Livre', correios: 'Correios' };
  const COR = { shopee: '#EE4D2D', ml: '#F2A900', correios: '#0B4EA2' };
  const svgNovo = (tag, attrs) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v); return n; };
  const pct = (v, t) => (t ? `${Math.round((v / t) * 1000) / 10}%`.replace('.', ',') : '0%');
  // Rosca (estilo app de banco): fatias por empresa com fresta branca, total no meio e legenda com valor e %.
  function rosca(partes, rotuloCentro) {
    const total = partes.reduce((a, [, v]) => a + (v || 0), 0);
    const R = 70; const r = 48; const cx = 85; const cy = 85;
    const svg = svgNovo('svg', { viewBox: '0 0 170 170', class: 'rosca-svg', 'aria-hidden': 'true' });
    if (!total) svg.append(svgNovo('circle', { cx, cy, r: (R + r) / 2, fill: 'none', stroke: '#E5E5EA', 'stroke-width': R - r }));
    let ang = -Math.PI / 2;
    const ponto = (raio, a) => [cx + raio * Math.cos(a), cy + raio * Math.sin(a)];
    for (const [k, v] of partes) {
      if (!v) continue;
      const fatia = (v / total) * Math.PI * 2;
      const fim = ang + fatia - (partes.filter(([, x]) => x).length > 1 ? 0.03 : 0); // fresta entre fatias
      const grande = fim - ang > Math.PI ? 1 : 0;
      let d;
      if (fatia >= Math.PI * 2 - 0.001) d = `M ${cx} ${cy - R} A ${R} ${R} 0 1 1 ${cx - 0.01} ${cy - R} L ${cx - 0.01} ${cy - r} A ${r} ${r} 0 1 0 ${cx} ${cy - r} Z`;
      else {
        const [x1, y1] = ponto(R, ang); const [x2, y2] = ponto(R, fim); const [x3, y3] = ponto(r, fim); const [x4, y4] = ponto(r, ang);
        d = `M ${x1} ${y1} A ${R} ${R} 0 ${grande} 1 ${x2} ${y2} L ${x3} ${y3} A ${r} ${r} 0 ${grande} 0 ${x4} ${y4} Z`;
      }
      const path = svgNovo('path', { d, fill: COR[k] });
      const t = svgNovo('title'); t.textContent = `${NOME[k]}: ${oculto ? 'R$ ••••' : brl(v)} (${pct(v, total)})`; path.append(t);
      svg.append(path);
      ang += fatia;
    }
    const tv = svgNovo('text', { x: cx, y: cy + 2, 'text-anchor': 'middle', class: 'rosca-centro-v' }); tv.textContent = oculto ? 'R$ ••••' : brl(total).replace(',00', '');
    const tr = svgNovo('text', { x: cx, y: cy + 16, 'text-anchor': 'middle', class: 'rosca-centro-r' }); tr.textContent = rotuloCentro || 'total';
    svg.append(tv, tr);
    const leg = el('ul', { class: 'rosca-leg' }, partes.map(([k, v]) => {
      const i = el('i'); i.style.background = COR[k];
      return el('li', {}, i, el('span', {}, NOME[k]), el('b', {}, val(v)), el('small', {}, pct(v, total)));
    }));
    return [svg, leg];
  }
  const ITENS = {
    shopee: [['expedidos', 'Total expedido', 'Drop-off: Total Outbounded no mês. Faixas por quantidade.'],
      ['retiradas', 'Retiradas do comprador', 'Self-collection: Total de recebidos no mês. Mesmas faixas, contadas à parte.'],
      ['devolucoes', 'Devoluções do comprador', 'Self-collection: Total de saídas (comprador coletou). R$ 0,80 cada, descontadas do expedido.']],
    ml: [['delivery', 'Delivery', 'R$ 2,60 por pacote'], ['pickup', 'Pick Up', 'R$ 0,65 por pacote'],
      ['falhas', 'Falhas de entrega', 'R$ 0,65 cada'], ['nex', 'NEx', 'R$ 10,00 por rota']],
    correios: [['pacotes', 'Pacotes', 'R$ 1,20 por pacote']]
  };
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const nomeMes = (m) => { const [a, n] = m.split('-').map(Number); return `${MESES[n - 1][0].toUpperCase()}${MESES[n - 1].slice(1)} de ${a}`; };

  let dados = null;
  let mes = null;
  let timer = null;
  let ultimoTotal = null;
  let editando = false;

  function preencherMeses(atual) {
    const sel = $('#fin-mes');
    if (sel.options.length) return;
    const [a, m] = atual.split('-').map(Number);
    for (let i = 0; i < 12; i += 1) {
      const d = new Date(Date.UTC(a, m - 1 - i, 1));
      const v = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      sel.append(el('option', { value: v }, nomeMes(v)));
    }
    sel.value = atual;
    sel.addEventListener('change', () => { mes = sel.value; dados = null; custosMes = null; custosAno = null; editandoCusto = null; tirandoCusto = null; atualizarTudo(); });
  }

  function qtd(fonte, item, quinzena) {
    const q = dados.quantidades[fonte];
    return fonte === 'ml' ? q[quinzena][item] : q[item];
  }
  function valorItem(fonte, item, quinzena) {
    if (fonte === 'shopee') return dados.shopee.itens[item];
    if (fonte === 'ml') return dados.ml[quinzena].itens[item];
    return dados.correios.total;
  }
  function textoBase(fonte, item, quinzena) {
    if (fonte === 'ml' && dados.ml[quinzena].fonte === 'oficial') {
      const q = dados.ml[quinzena];
      const est = !q.estimadoDia.incluido ? 0 : item === 'delivery' ? q.estimadoDia.delivery : item === 'pickup' ? q.estimadoDia.pickup : 0;
      const of = q.quantidades[item] - est - dados.ajustes.ml[quinzena][item];
      return est ? `Oficial ${num(of)} + hoje ${num(est)}` : `Oficial ${num(of)}`;
    }
    const auto = fonte === 'ml' ? dados.automatico.ml[quinzena][item] : dados.automatico[fonte][item];
    if (fonte === 'shopee' && dados.shopee.portal && (item !== 'devolucoes' || dados.shopee.portal.devolucoes)) return `Portal ${num(auto)}`;
    return `Automático ${num(auto)}`;
  }
  function campoAjuste(fonte, item, quinzena) {
    const a = fonte === 'ml' ? dados.ajustes.ml[quinzena][item] : dados.ajustes[fonte][item];
    const id = `fin-aj-${fonte}-${quinzena || 'm'}-${item}`;
    const input = el('input', { id, type: 'number', step: '1', inputmode: 'numeric', value: String(a), 'aria-label': 'Ajuste' });
    input.dataset.fonte = fonte; input.dataset.item = item; if (quinzena) input.dataset.q = quinzena;
    input.addEventListener('focus', () => { editando = true; });
    input.addEventListener('blur', () => { editando = false; });
    input.addEventListener('change', salvarAjustes);
    return el('div', { class: 'fin-ajuste' },
      el('span', { class: 'nota' }, textoBase(fonte, item, quinzena)),
      el('label', { for: id }, 'Ajuste'), input);
  }
  function linha(fonte, [item, nome, desc], quinzena) {
    return el('div', { class: 'fin-linha' },
      el('div', { class: 'fin-linha-topo' },
        el('div', {}, el('div', { class: 'fin-item' }, nome), el('div', { class: 'nota' }, `${num(qtd(fonte, item, quinzena))} · ${desc}`)),
        el('div', { class: 'fin-item-valor' }, val(valorItem(fonte, item, quinzena)))),
      campoAjuste(fonte, item, quinzena));
  }

  function estimadoShopee() {
    const s = dados.shopee;
    const e = s.estimado;
    if (!e) return null;
    return el('div', { class: 'fin-origem' },
      el('div', {}, el('span', {}, 'Pago (expedido e retiradas feitas)'), el('strong', {}, val(s.pago))),
      el('div', { class: e.incluido ? '' : 'fin-desligado' },
        el('span', {}, `Recebimento estimado · recebidos no mês: ${num(e.recebidos)} drop-offs, ${num(e.retiradasRecebidas)} retiradas · ainda na agência: ${num(e.aguardandoColeta)} + ${num(e.aguardandoRetirada)}`),
        el('strong', {}, e.incluido ? `+${val(e.valor)}` : val(e.valor))),
      chaveEstimado('shopee', 'm', e.incluido));
  }
  function cartaoShopee() {
    const s = dados.shopee;
    const sel = el('select', { id: 'fin-medalha', 'aria-label': 'Medalha do mês' },
      Object.entries(dados.medalhas).map(([id, m]) => el('option', { value: id, selected: id === s.medalha }, m.nome)));
    sel.addEventListener('change', () => salvarMedalha({ medalha: sel.value }));
    const m = dados.medalhas[s.medalha];
    const pct = el('input', { id: 'fin-med-pct', type: 'number', step: '0.1', min: '0', value: String(m.percentual), 'aria-label': 'Acréscimo em porcentagem' });
    const fixo = el('input', { id: 'fin-med-fixo', type: 'number', step: '1', min: '0', value: String(m.fixo), 'aria-label': 'Bônus fixo em reais' });
    const salvarValores = () => salvarMedalha({ valores: { [s.medalha]: { percentual: pct.value, fixo: fixo.value } } });
    for (const i of [pct, fixo]) {
      i.addEventListener('focus', () => { editando = true; });
      i.addEventListener('blur', () => { editando = false; });
      i.addEventListener('change', salvarValores);
    }
    return el('article', { class: 'fin-cartao' },
      el('div', { class: 'fin-cartao-topo' },
        el('div', {}, el('h2', {}, el('span', { class: 'fin-ponto shopee' }), NOME.shopee),
          el('div', { class: 'nota' }, s.portal ? `Totais do portal, lidos em ${new Date(s.portal.lidoEm).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : 'Mês inteiro, contado pelos pacotes')),
        el('div', { class: 'fin-cartao-total' }, val(s.total))),
      estimadoShopee(),
      ITENS.shopee.map((i) => linha('shopee', i)),
      el('div', { class: 'fin-medalha' },
        el('label', { for: 'fin-medalha' }, 'Medalha do mês'), sel,
        el('div', { class: 'fin-medalha-valores' },
          el('label', { for: 'fin-med-pct' }, 'Acréscimo'), pct, '%',
          el('label', { for: 'fin-med-fixo' }, '+ R$'), fixo),
        el('p', { class: 'nota' }, `Sem medalha ${val(s.base)} · bônus ${m.nome} ${val(s.bonusMedalha)}`)));
  }
  // Chave para incluir ou não o estimado do dia no total do Mercado Livre.
  function chaveEstimado(fonte, q, ligado) {
    const id = `fin-estimado-${fonte}-${q}`;
    const input = el('input', { id, type: 'checkbox', role: 'switch', checked: ligado });
    input.addEventListener('change', async () => {
      input.disabled = true;
      try { dados = await api(`/financeiro/${dados.mes}/estimado`, { method: 'PUT', body: { fonte, ligado: input.checked } }); desenhar(); }
      catch (e) { input.checked = !input.checked; input.disabled = false; window.alert(e.message); }
    });
    return el('label', { class: 'fin-chave', for: id }, input, el('span', { class: 'fin-chave-trilho', 'aria-hidden': 'true' }),
      ligado ? 'Estimado entra na conta' : 'Estimado fora da conta (só o oficial)');
  }
  function cartaoMl() {
    const qa = dados.mes === dados.mesAtual ? dados.quinzenaAtual : 'q2';
    const dataBr = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const origem = (q) => {
      const m = dados.ml[q];
      if (m.fonte !== 'oficial') return el('p', { class: 'nota fin-origem' }, 'Sem o acumulado oficial desta quinzena: valor contado pelos pacotes que chegaram.');
      const e = m.estimadoDia;
      const partes = [`${num(e.delivery)} Delivery`, `${num(e.pickup)} Pick Up`];
      if (e.sacas) partes.push(`${num(e.sacas)} ${e.sacas === 1 ? 'saca' : 'sacas'}`);
      return el('div', { class: 'fin-origem' },
        el('div', {}, el('span', {}, 'Oficial do Mercado Livre'), el('strong', {}, val(m.oficial.total))),
        el('div', { class: e.incluido ? '' : 'fin-desligado' },
          el('span', {}, `Estimado desde ${dataBr(e.desde)} · ${partes.join(' · ')}`),
          el('strong', {}, e.incluido ? `+${val(e.valor)}` : val(e.valor))),
        chaveEstimado('ml', q, e.incluido),
        el('p', { class: 'nota' }, `Lido do portal em ${dataBr(m.oficial.lidoEm)}.${e.sacas ? ' Sacas aparecem para controle; os pacotes delas entram quando forem lidos no estoque.' : ''}`));
    };
    const blocos = [['q1', `1 a 15`], ['q2', `16 a ${dados.ultimoDia}`]].map(([q, rot]) =>
      el('details', { class: 'fin-quinzena', open: q === qa },
        el('summary', {}, el('span', {}, `Quinzena ${rot}`), el('strong', {}, val(dados.ml[q].total))),
        origem(q),
        ITENS.ml.map((i) => linha('ml', i, q))));
    const m = dados.mlEntregas;
    const lucro = Boolean(m && m.descontar);
    return el('article', { class: 'fin-cartao' },
      el('div', { class: 'fin-cartao-topo' },
        el('div', {}, el('h2', {}, el('span', { class: 'fin-ponto ml' }), NOME.ml), el('div', { class: 'nota' }, lucro ? 'Lucro real, já sem os entregadores' : 'Fecha por quinzena')),
        el('div', { class: 'fin-cartao-total' }, val(lucro ? m.liquido : dados.ml.total))),
      ...chaveMl(dados),
      blocos);
  }
  function cartaoCorreios() {
    return el('article', { class: 'fin-cartao' },
      el('div', { class: 'fin-cartao-topo' },
        el('div', {}, el('h2', {}, el('span', { class: 'fin-ponto correios' }), NOME.correios), el('div', { class: 'nota' }, 'Mês inteiro')),
        el('div', { class: 'fin-cartao-total' }, val(dados.correios.total))),
      ITENS.correios.map((i) => linha('correios', i)));
  }

  function desenhar() {
    const d = dados;
    const tot = $('#fin-total');
    tot.textContent = val(d.total);
    if (ultimoTotal !== null && d.total > ultimoTotal) { tot.classList.remove('fin-subiu'); void tot.offsetWidth; tot.classList.add('fin-subiu'); }
    ultimoTotal = d.total;
    $('#fin-meta').textContent = `${num(d.pacotes)} pacotes em ${nomeMes(d.mes).toLowerCase()}`;
    const partes = [['shopee', d.shopee.total], ['ml', d.ml.total], ['correios', d.correios.total]];
    $('#fin-partes').replaceChildren(...partes.map(([k, v]) => el('span', {}, NOME[k], el('b', {}, val(v)))));
    const ros = $('#fin-rosca');
    ros.replaceChildren(...rosca(partes, 'no mês'));
    ros.setAttribute('aria-label', `Divisão do faturamento: ${partes.map(([k, v]) => `${NOME[k]} ${pct(v, d.total)}`).join(', ')}`);
    desenharLiquido();
    $('#fin-barra').replaceChildren(...partes.map(([k, v]) => {
      const i = el('i', { class: k, title: NOME[k] }); i.style.width = `${d.total ? (v / d.total) * 100 : 0}%`; return i;
    }));
    if (!editando) $('#fin-cartoes').replaceChildren(cartaoShopee(), cartaoMl(), cartaoCorreios());

    const lista = $('#fin-ultimos');
    lista.replaceChildren(...(d.ultimos.length ? d.ultimos.map((u) => el('li', {},
      el('span', { class: `fin-ponto ${u.fonte}` }),
      el('span', { class: 'fin-u-txt' }, `${NOME[u.fonte]} · ${u.item}`, el('small', {}, u.codigo)),
      el('time', {}, new Date(u.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })),
      el('b', {}, `+${val(u.valor)}`)))
      : [el('li', { class: 'nota' }, 'Nenhum pacote contado neste mês ainda. Eles aparecem aqui assim que a extensão sincronizar os portais.')]));
    $('#fin-atualizado').textContent = `Atualizado às ${new Date(d.agora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;

    const v = d.valores;
    const faixas = v.faixasShopee.map(([q, r], i, arr) => {
      const ini = arr.slice(0, i).reduce((s, [x]) => s + (x || 0), 0) + 1;
      return q ? `${num(ini)} a ${num(ini + q - 1)}: ${brl(r)}` : `acima de ${num(ini - 1)}: ${brl(r)}`;
    }).join(' · ');
    $('#fin-regras').replaceChildren(
      el('p', {}, el('strong', {}, 'Shopee. '), `Números do relatório da Shopee (Report Center › Reports), do dia 1 até hoje. Total expedido (Drop-off Total Outbounded, menos devoluções) e retiradas (Self-collection Total de recebidos), cada um pela tabela de faixas: ${faixas}. Devoluções (Self-collection Total de saídas, comprador coletou) ${brl(v.devolucaoShopee)} cada. A medalha soma um percentual e um bônus fixo ao total.`),
      el('p', {}, el('strong', {}, 'Mercado Livre. '), `Delivery ${brl(v.ml.delivery)}, Pick Up ${brl(v.ml.pickup)}, falhas ${brl(v.ml.falhas)}, NEx ${brl(v.ml.nex)} por rota. Fecha por quinzena. O painel usa o acumulado oficial da tela “Recebimento estimado” (lido pela extensão) e soma o estimado do que chegou depois da última atualização. Sem o oficial, conta os pacotes que chegaram.`),
      el('p', {}, el('strong', {}, 'Correios. '), `${brl(v.correios)} por pacote.`),
      el('p', { class: 'nota' }, 'Ajuste soma ou subtrai da contagem automática. Use para lançar o que o portal não mostra, ou para igualar ao número oficial da empresa.'));
  }

  // Pagamento dos entregadores: chave para descontar do faturamento e ver o que sobra.
  function desenharLiquido() {
    const d = dados; const e = d.entregadores || { entregues: 0, valor: 0, valorPacote: 0, descontar: false };
    const input = el('input', { type: 'checkbox', id: 'fin-desc-ent', onchange: async (ev) => {
      try { dados = await api(`/financeiro/${d.mes}/descontar-entregas`, { method: 'PUT', body: { ligado: ev.target.checked } }); desenhar(); }
      catch (x) { window.alert(x.message); }
    } });
    input.checked = Boolean(e.descontar);
    $('#fin-liquido').replaceChildren(
      el('label', { class: 'fin-chave', for: 'fin-desc-ent' }, input, el('span', { class: 'fin-chave-trilho', 'aria-hidden': 'true' }), 'Descontar o pagamento dos entregadores'),
      el('div', { class: 'liq-num menos' }, el('span', {}, `Entregadores: ${num(e.entregues)} pacotes entregues`), el('b', {}, `− ${val(e.valor)}`)),
      el('div', { class: 'liq-num' }, el('span', {}, (e.descontar || (d.mlEntregas && d.mlEntregas.descontar)) ? 'Fica para a GoBox' : 'Faturamento (sem descontar)'), el('b', {}, val(d.liquido ?? d.total))));
  }
  // Mercado Livre sem o custo das entregas (motoristas lidos do Monitoramento de entregas do ML).
  function chaveMl(d) {
    const m = d.mlEntregas; if (!m) return [];
    const input = el('input', { type: 'checkbox', id: 'fin-desc-ml', onchange: async (ev) => {
      try { dados = await api(`/financeiro/${d.mes}/descontar-entregas`, { method: 'PUT', body: { ligado: ev.target.checked, tipo: 'ml' } }); desenhar(); }
      catch (x) { window.alert(x.message); }
    } });
    input.checked = Boolean(m.descontar);
    return [
      el('label', { class: 'fin-chave', for: 'fin-desc-ml' }, input, el('span', { class: 'fin-chave-trilho', 'aria-hidden': 'true' }), 'Mostrar o lucro real (tirando os entregadores)'),
      ...(m.descontar ? [
      el('div', { class: 'liq-num' }, el('span', {}, 'Faturamento do Mercado Livre'), el('b', {}, val(d.ml.total))),
      el('div', { class: 'liq-num menos' }, el('span', {}, `Delivery seg–sáb: ${num(m.segSab ? m.segSab.qtd : 0)} × ${val(m.segSab ? m.segSab.valorPacote : 0)}`), el('b', {}, `− ${val(m.segSab ? m.segSab.valor : 0)}`)),
      el('div', { class: 'liq-num menos' }, el('span', {}, `Delivery domingo: ${num(m.domingo ? m.domingo.qtd : 0)} × ${val(m.domingo ? m.domingo.valorPacote : 0)}`), el('b', {}, `− ${val(m.domingo ? m.domingo.valor : 0)}`)),
      m.estimado && m.estimado.qtd ? el('p', { class: 'nota' }, `${num(m.estimado.qtd)} entregas de ${num(m.estimado.dias)} dia(s) estimadas pelos pacotes Delivery que chegaram (antes do controle das rotas).`) : null,
      m.ajustes ? el('div', { class: 'liq-num menos' }, el('span', {}, 'Ajustes dos motoristas'), el('b', {}, `${m.ajustes > 0 ? '−' : '+'} ${val(Math.abs(m.ajustes))}`)) : null,
      el('div', { class: 'liq-num fin-lucro' }, el('span', {}, 'Lucro real do Mercado Livre'), el('b', {}, val(m.liquido)))
      ] : [])
    ];
  }

  async function carregar() {
    try {
      dados = await api(`/financeiro${mes ? `?mes=${mes}` : ''}`);
      if (!mes) mes = dados.mes;
      preencherMeses(dados.mesAtual);
      desenhar();
    } catch (e) {
      $('#fin-cartoes').replaceChildren(el('p', { class: 'nota erro' }, e.message));
    }
  }
  async function salvarAjustes() {
    const corpo = { shopee: {}, ml: { q1: {}, q2: {} }, correios: {} };
    for (const i of document.querySelectorAll('#fin-cartoes [data-fonte]')) {
      const v = Number(i.value) || 0;
      if (i.dataset.fonte === 'ml') corpo.ml[i.dataset.q][i.dataset.item] = v;
      else corpo[i.dataset.fonte][i.dataset.item] = v;
    }
    try { editando = false; dados = await api(`/financeiro/${dados.mes}/ajustes`, { method: 'PUT', body: corpo }); desenhar(); }
    catch (e) { window.alert(e.message); }
  }
  async function salvarMedalha(corpo) {
    try { editando = false; dados = await api(`/financeiro/${dados.mes}/medalha`, { method: 'PUT', body: corpo }); desenhar(); }
    catch (e) { window.alert(e.message); }
  }


  // ---------- Dia a dia ----------
  let vista = 'dias';
  let dadosDias = null;
  const SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const svgEl = (tag, attrs) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  function nomeDia(mesStr, dia) {
    const [a, m] = mesStr.split('-').map(Number);
    return `${SEMANA[new Date(Date.UTC(a, m - 1, dia)).getUTCDay()]} ${String(dia).padStart(2, '0')}`;
  }
  function metrica(rotulo, valor, detalhe) {
    return el('div', { class: 'dia-metrica' }, el('span', {}, rotulo), el('b', {}, valor), detalhe ? el('small', {}, detalhe) : null);
  }
  // Filtro por empresa (vale para os números, o gráfico e a tabela). Fica salvo neste navegador.
  let filtroDia = 'todas';
  try { filtroDia = localStorage.getItem('gobox-fin-filtro') || 'todas'; } catch { /* sem armazenamento */ }
  const EMPRESAS_DIA = ['shopee', 'ml', 'correios'];
  const valorDia = (l) => (filtroDia === 'todas' ? l.total : (l.ganho[filtroDia] || 0));
  const entraramDia = (l) => (filtroDia === 'todas' ? l.entraram : ((l.entraramPor || {})[filtroDia] || 0));
  // O gráfico mostra o ganho (R$) ou a quantidade de pacotes que entraram. Fica salvo neste navegador.
  let medida = 'ganho';
  try { medida = localStorage.getItem('gobox-fin-medida') === 'pacotes' ? 'pacotes' : 'ganho'; } catch { /* sem armazenamento */ }
  const pacotesDe = (l, k) => ((l.entraramPor || {})[k] || 0);
  const parte = (l, k) => (medida === 'pacotes' ? pacotesDe(l, k) : (l.ganho[k] || 0));
  const valorG = (l) => (medida === 'pacotes' ? entraramDia(l) : valorDia(l));
  const fmtG = (v) => (medida === 'pacotes' ? `${num(Math.round(v))} pacotes` : val(v));
  for (const b of document.querySelectorAll('#dia-medida [data-medida]')) {
    b.addEventListener('click', () => {
      medida = b.dataset.medida; try { localStorage.setItem('gobox-fin-medida', medida); } catch { /* sem armazenamento */ }
      if (dadosDias) desenharDias();
    });
  }
  const brlCurtoDia = (v) => (oculto ? '••' : v >= 1000 ? `R$ ${(v / 1000).toFixed(1).replace('.', ',')} mil` : `R$ ${Math.round(v)}`);
  function desenharFiltro() {
    const caixa = $('#dia-filtro');
    if (!caixa) return;
    caixa.replaceChildren(...['todas', ...EMPRESAS_DIA].map((k) => {
      const b = el('button', { type: 'button', class: 'dia-chip', 'aria-pressed': String(filtroDia === k), onclick: () => {
        filtroDia = k; try { localStorage.setItem('gobox-fin-filtro', k); } catch { /* sem armazenamento */ }
        desenharDias();
      } }, k === 'todas' ? null : el('i', { class: `fin-ponto ${k}` }), k === 'todas' ? 'Todas as empresas' : NOME[k]);
      return b;
    }));
  }
  function desenharDias() {
    const d = dadosDias;
    desenharFiltro();
    const ate = d.hoje || d.ultimoDia;
    const dias = d.dias.slice(0, ate);
    const ref = d.hoje ? dias[ate - 1] : null;
    const comMov = dias.filter((l) => valorDia(l) > 0 || entraramDia(l) > 0);
    const somaMes = dias.reduce((s, l) => s + valorDia(l), 0);
    const media = comMov.length ? somaMes / comMov.length : 0;
    const melhor = comMov.reduce((m, l) => (!m || valorDia(l) > valorDia(m) ? l : m), null);
    const nomeFiltro = filtroDia === 'todas' ? '' : ` · ${NOME[filtroDia]}`;
    // Com os custos descontados, cada dia mostra também o que custou e o que sobrou.
    const liquido = custoNoDia(); const custoL = (l) => custoDoDia(l.total).total; const sobraL = (l) => l.total - custoL(l);
    const somaCusto = liquido ? dias.reduce((s, l) => s + custoL(l), 0) : 0; const somaSobra = somaMes - somaCusto;
    const variacao = ref && media ? Math.round(((valorDia(ref) - media) / media) * 100) : null;
    $('#dia-metricas').replaceChildren(
      metrica(`Ganho hoje${nomeFiltro}`, ref ? val(valorDia(ref)) : '—', ref ? `${num(entraramDia(ref))} pacotes${variacao !== null ? ` · ${variacao >= 0 ? '+' : ''}${variacao}% vs. média` : ''}` : 'mês encerrado'),
      metrica('Acumulado no mês', val(somaMes), liquido ? `sobra ${saldo(somaSobra)}${d.hoje ? `, com ${d.hoje} dias de custo` : ' depois dos custos'}` : `${num(dias.reduce((s, l) => s + entraramDia(l), 0))} pacotes entraram`),
      metrica('Média por dia', val(media), liquido ? `sobra ${saldo(somaSobra / dias.length)} por dia` : `${comMov.length} dias com movimento`),
      metrica('Melhor dia', melhor ? val(valorDia(melhor)) : '—', melhor ? `${nomeDia(d.mes, melhor.dia)}${liquido ? ` · sobrou ${saldo(sobraL(melhor))}` : ''}` : ''));

    // ---------- gráfico ----------
    const W = 760; const H = 260; const esq = 56; const dir = 8; const topo = 16; const base = H - 26;
    for (const b of document.querySelectorAll('#dia-medida [data-medida]')) b.setAttribute('aria-selected', String(b.dataset.medida === medida));
    const maxBruto = Math.max(1, ...dias.map(valorG));
    const passoEixo = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000].find((p) => maxBruto / p <= 4) || 10000;
    const maior = Math.ceil(maxBruto / passoEixo) * passoEixo;
    const y = (v) => base - ((base - topo) * v) / maior;
    const largUtil = W - esq - dir;
    const passo = largUtil / Math.max(d.ultimoDia, 1);
    const larg = Math.max(3, Math.min(18, passo * 0.62));
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'dia-svg', 'aria-hidden': 'true' });
    for (let v = 0; v <= maior; v += passoEixo) {
      svg.append(svgEl('line', { x1: esq, x2: W - dir, y1: y(v), y2: y(v), class: v === 0 ? 'dia-eixo' : 'dia-grade' }));
      const t = svgEl('text', { x: esq - 8, y: y(v) + 4, class: 'dia-rotulo-y' }); t.textContent = medida === 'pacotes' ? num(v) : (v === 0 ? 'R$ 0' : brlCurtoDia(v)); svg.append(t);
    }
    const dica = $('#dia-dica');
    dias.forEach((l, i) => {
      const cx = esq + i * passo + passo / 2;
      const g = svgEl('g', { class: `dia-barra${d.hoje === l.dia ? ' hoje' : ''}`, 'data-dia': l.dia });
      const partes = filtroDia === 'todas' ? EMPRESAS_DIA.filter((k) => parte(l, k) > 0) : (valorG(l) > 0 ? [filtroDia] : []);
      let topoAtual = base;
      partes.forEach((k, j) => {
        const v = parte(l, k);
        const h = Math.max(1, base - y(v));
        const ultimo = j === partes.length - 1;
        const yTopo = topoAtual - h + (j > 0 ? 2 : 0); // fresta de 2px entre empresas
        const alt = Math.max(1, h - (j > 0 ? 2 : 0));
        const r = ultimo ? Math.min(4, larg / 2, alt) : 0;
        // barra com topo arredondado (só o último pedaço)
        const x0 = cx - larg / 2; const x1 = cx + larg / 2; const yb = yTopo + alt;
        const caminho = r ? `M${x0},${yb} V${yTopo + r} Q${x0},${yTopo} ${x0 + r},${yTopo} H${x1 - r} Q${x1},${yTopo} ${x1},${yTopo + r} V${yb} Z` : `M${x0},${yb} V${yTopo} H${x1} V${yb} Z`;
        g.append(svgEl('path', { d: caminho, class: `dia-${k}` }));
        topoAtual = yTopo;
      });
      const alvo = svgEl('rect', { x: esq + i * passo, y: topo, width: passo, height: base - topo, class: 'dia-alvo' });
      g.append(alvo);
      const mostrar = () => {
        if (!dica) return;
        const linhas = [el('strong', {}, `${nomeDia(d.mes, l.dia)}${d.hoje === l.dia ? ' · hoje' : ''}`), el('b', {}, fmtG(valorG(l)))];
        if (filtroDia === 'todas') for (const k of EMPRESAS_DIA) linhas.push(el('span', {}, el('i', { class: `fin-ponto ${k}` }), `${NOME[k]} ${fmtG(parte(l, k))}`));
        linhas.push(el('small', {}, medida === 'pacotes' ? `ganho ${val(valorDia(l))}` : `${num(entraramDia(l))} pacotes entraram`));
        if (liquido && medida === 'ganho') linhas.push(el('small', {}, `custo ${val(custoL(l))} · sobra ${saldo(sobraL(l))}`));
        dica.replaceChildren(...linhas);
        dica.hidden = false;
        const caixa = $('#dia-grafico').getBoundingClientRect();
        const px = (cx / W) * caixa.width;
        dica.style.left = `${Math.min(Math.max(px, 90), caixa.width - 90)}px`;
        dica.style.top = `${Math.max(0, (y(valorG(l)) / H) * caixa.height - 8)}px`;
        for (const x of svg.querySelectorAll('.dia-barra.ativo')) x.classList.remove('ativo');
        g.classList.add('ativo');
      };
      g.addEventListener('mouseenter', mostrar);
      g.addEventListener('click', () => { mostrar(); marcarDia(l.dia); });
      svg.append(g);
      if (l.dia === 1 || l.dia % 5 === 0 || d.hoje === l.dia) {
        const tx = svgEl('text', { x: cx, y: H - 8, class: `dia-rotulo${d.hoje === l.dia ? ' hoje' : ''}` });
        tx.textContent = d.hoje === l.dia ? 'hoje' : String(l.dia);
        svg.append(tx);
      }
    });
    const mediaG = medida === 'pacotes' ? (comMov.length ? dias.reduce((s, l) => s + entraramDia(l), 0) / comMov.length : 0) : media;
    if (mediaG > 0) {
      svg.append(svgEl('line', { x1: esq, x2: W - dir, y1: y(mediaG), y2: y(mediaG), class: 'dia-media' }));
      const tm = svgEl('text', { x: W - dir, y: y(mediaG) - 6, class: 'dia-media-rotulo' }); tm.textContent = `média ${medida === 'pacotes' ? `${num(Math.round(mediaG))} pacotes` : (oculto ? '••' : brl(media))}`; svg.append(tm);
    }
    svg.addEventListener('mouseleave', () => { if (dica) dica.hidden = true; for (const x of svg.querySelectorAll('.dia-barra.ativo')) x.classList.remove('ativo'); });
    $('#dia-grafico').replaceChildren(svg, dica || '');
    $('#dia-grafico').setAttribute('aria-label', medida === 'pacotes' ? `Pacotes que entraram por dia em ${nomeMes(d.mes).toLowerCase()}${nomeFiltro}. Média ${Math.round(mediaG)} por dia.` : `Ganho por dia em ${nomeMes(d.mes).toLowerCase()}${nomeFiltro}. Média ${brl(media)} por dia.`);
    $('#dia-legenda').hidden = filtroDia !== 'todas';

    // ---------- tabela ----------
    const todas = filtroDia === 'todas';
    $('#dia-cabeca').replaceChildren(el('tr', {}, el('th', { scope: 'col' }, 'Dia'), el('th', { scope: 'col' }, 'Entraram'),
      todas ? el('th', { scope: 'col' }, 'Saíram') : null,
      ...(todas ? EMPRESAS_DIA.map((k) => el('th', { scope: 'col' }, NOME[k])) : []),
      el('th', { scope: 'col' }, todas ? 'Total do dia' : `Ganho · ${NOME[filtroDia]}`),
      ...(liquido ? [el('th', { scope: 'col' }, 'Custo'), el('th', { scope: 'col' }, 'Sobra')] : [])));
    const linhas = dias.slice().reverse().filter((l) => valorDia(l) > 0 || entraramDia(l) > 0 || d.hoje === l.dia).map((l) => el('tr', { 'data-dia': l.dia, class: d.hoje === l.dia ? 'dia-hoje' : liquido && sobraL(l) < 0 ? 'fin-negativo' : null },
      el('th', { scope: 'row' }, nomeDia(d.mes, l.dia), d.hoje === l.dia ? el('small', {}, ' hoje') : null),
      el('td', {}, num(entraramDia(l))),
      todas ? el('td', {}, num(l.sairam)) : null,
      ...(todas ? EMPRESAS_DIA.map((k) => el('td', {}, val(l.ganho[k] || 0))) : []),
      el('td', { class: 'dia-total' }, val(valorDia(l))),
      ...(liquido ? [el('td', {}, val(custoL(l))), el('td', { class: `dia-total${sobraL(l) < 0 ? ' cst-neg' : ''}` }, saldo(sobraL(l)))] : [])));
    $('#dia-linhas').replaceChildren(...linhas, el('tr', { class: `dia-soma${liquido && !d.hoje && somaSobra < 0 ? ' fin-negativo' : ''}` },
      el('th', { scope: 'row' }, 'Mês'), el('td', {}, num(dias.reduce((s, l) => s + entraramDia(l), 0))),
      todas ? el('td', {}, num(d.resumo.sairam)) : null,
      ...(todas ? EMPRESAS_DIA.map((k) => el('td', {}, val(dias.reduce((s, l) => s + (l.ganho[k] || 0), 0)))) : []),
      el('td', { class: 'dia-total' }, val(somaMes)),
      ...(liquido ? [el('td', {}, val(somaCusto)), el('td', { class: 'dia-total' }, saldo(somaSobra))] : [])));
    $('#dia-nota').textContent = `Só os dias com movimento. ${liquido ? 'Em vermelho, os que fecharam no negativo.' : 'Toque numa barra para ver o dia.'}`;
  }
  function marcarDia(dia) {
    for (const tr of document.querySelectorAll('#dia-linhas tr')) tr.classList.toggle('dia-marcado', tr.dataset.dia === String(dia));
    const tr = document.querySelector(`#dia-linhas tr[data-dia="${dia}"]`);
    if (tr) tr.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  async function carregarDias() {
    try {
      dadosDias = await api(`/financeiro/dias${mes ? `?mes=${mes}` : ''}`);
      if (!mes) mes = dadosDias.mes;
      desenharDias();
    } catch (e) {
      $('#dia-metricas').replaceChildren(el('p', { class: 'nota erro' }, e.message));
    }
  }
  // ---------- Análise ----------
  let dadosAn = null;
  const MES_CURTO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const mesCurto = (m) => { const [a, n] = m.split('-').map(Number); return `${MES_CURTO[n - 1]}/${String(a).slice(2)}`; };
  const brlCurto = (v) => (oculto ? '••' : v >= 1000 ? `${(v / 1000).toFixed(1).replace('.', ',')} mil` : brl(v).replace(',00', ''));
  function card(rotulo, valor, detalhe) { return el('div', { class: 'an-card' }, el('span', {}, rotulo), el('b', {}, valor), detalhe ? el('small', {}, detalhe) : null); }
  // Barras verticais simples: uma cor, o destaque em azul forte, rótulo de valor só no destaque.
  function barras(itens, { altura = 190, largura = 640, destaque, projecao } = {}) {
    const W = largura; const H = altura; const base = H - 24; const topo = 18;
    const maior = Math.max(1, ...itens.map((x) => Math.max(x.valor, x.projecao || 0)));
    const passo = W / Math.max(itens.length, 1); const larg = Math.min(44, passo * 0.62);
    const svg = svgNovo('svg', { viewBox: `0 0 ${W} ${H}`, class: 'an-svg', 'aria-hidden': 'true' });
    svg.append(svgNovo('line', { x1: 0, x2: W, y1: base, y2: base, class: 'grade' }));
    itens.forEach((x, i) => {
      const cx = i * passo + passo / 2; const g = svgNovo('g');
      const h = ((base - topo) * x.valor) / maior;
      if (projecao && x.projecao > x.valor) {
        const hp = ((base - topo) * x.projecao) / maior;
        g.append(svgNovo('rect', { x: cx - larg / 2, y: base - hp, width: larg, height: hp, rx: 4, class: 'barra projecao' }));
      }
      g.append(svgNovo('rect', { x: cx - larg / 2, y: base - Math.max(h, 1), width: larg, height: Math.max(h, 1), rx: 4, class: `barra${x.chave === destaque ? ' destaque' : ''}` }));
      const alvo = svgNovo('rect', { x: i * passo, y: 0, width: passo, height: base, class: 'alvo' });
      const t = svgNovo('title'); t.textContent = x.dica; alvo.append(t); g.append(alvo);
      const rt = svgNovo('text', { x: cx, y: H - 6, class: 'rot' }); rt.textContent = x.rotulo; g.append(rt);
      if (x.chave === destaque) { const vt = svgNovo('text', { x: cx, y: base - Math.max(h, x.projecao && projecao ? ((base - topo) * x.projecao) / maior : 0) - 6, class: 'val' }); vt.textContent = brlCurto(x.valor); g.append(vt); }
      svg.append(g);
    });
    return svg;
  }
  function desenharAnalise() {
    const a = dadosAn;
    const nomeMesLongo = (m) => nomeMes(m).toLowerCase();
    const mesAt = a.meses.find((m) => m.emAndamento);
    // Com os custos descontados, os meses mostram o que sobra.
    const liq = (m) => (semCustos ? m.total - (m.custos || 0) : m.total);
    const liqProj = (m) => (m.projecao && semCustos ? m.projecao - (m.custosProjecao || 0) : m.projecao);
    const meses = semCustos ? a.meses.filter((m) => !m.incompleto) : a.meses;
    const fechados = meses.filter((m) => !m.emAndamento);
    const melhorMes = fechados.reduce((x, m) => (!x || liq(m) > liq(x) ? m : x), null);
    $('#an-meses-titulo').textContent = semCustos ? 'O que sobrou em cada mês' : 'Faturamento por mês';
    $('#an-destaques').replaceChildren(
      card('Melhor dia da semana', a.melhorDia ? a.melhorDia.nome : '—', a.melhorDia ? `média de ${val(a.melhorDia.media)} por dia` : 'ainda sem dados'),
      card('Dia mais fraco', a.piorDia ? a.piorDia.nome : '—', a.piorDia ? `média de ${val(a.piorDia.media)} por dia` : ''),
      card('Melhor mês', melhorMes ? mesCurto(melhorMes.mes) : '—', melhorMes ? `${semCustos ? 'sobrou ' : ''}${saldo(liq(melhorMes))}` : 'precisa de um mês fechado'),
      card(semCustos ? 'Este mês deve sobrar' : 'Este mês deve fechar em', mesAt && mesAt.projecao ? saldo(liqProj(mesAt)) : '—', mesAt ? (semCustos ? `até agora ${saldo(liq(mesAt))}, já sem os custos do mês inteiro` : `até agora ${val(mesAt.total)} · média ${val(mesAt.mediaDia)}/dia`) : ''));
    const p = a.participacao; const partes = [['shopee', p.shopee], ['ml', p.ml], ['correios', p.correios]];
    $('#an-rosca').replaceChildren(el('div', { class: 'fin-rosca' }, ...rosca(partes, '12 meses')));
    $('#an-rosca').setAttribute('aria-label', `Participação nos últimos 12 meses: ${partes.map(([k, v]) => `${NOME[k]} ${pct(v, p.shopee + p.ml + p.correios)}`).join(', ')}`);
    const sem = a.semana.map((w) => ({ chave: w.dia, valor: w.media, rotulo: w.nome.slice(0, 3), dica: `${w.nome}: média ${oculto ? 'R$ ••••' : brl(w.media)} em ${w.dias} dia(s)` }));
    $('#an-semana').replaceChildren(barras(sem, { largura: 380, altura: 200, destaque: a.melhorDia ? a.melhorDia.dia : null }));
    $('#an-semana').setAttribute('aria-label', `Média por dia da semana. Melhor: ${a.melhorDia ? a.melhorDia.nome : 'sem dados'}`);
    $('#an-semana-nota').textContent = `${a.semana.reduce((s, w) => s + w.dias, 0)} dias com movimento`;
    const ms = meses.map((m) => ({ chave: m.mes, valor: Math.max(0, liq(m)), projecao: liqProj(m), rotulo: mesCurto(m.mes), dica: `${nomeMes(m.mes)}: ${saldo(liq(m))}${m.projecao ? ` · projeção ${saldo(liqProj(m))}` : ''}` }));
    $('#an-meses').replaceChildren(ms.length ? barras(ms, { altura: 210, destaque: melhorMes ? melhorMes.mes : null, projecao: true }) : el('p', { class: 'nota' }, 'Ainda sem meses registrados.'));
    $('#an-meses').setAttribute('aria-label', semCustos ? 'O que sobrou nos últimos 12 meses' : 'Faturamento dos últimos 12 meses');
    if (a.mudancas.length) {
      const m0 = a.mudancas[0];
      $('#an-mudou-nota').textContent = `${mesCurto(m0.mes)} contra ${mesCurto(m0.mesAnterior)}`;
      $('#an-mudou').replaceChildren(el('ul', { class: 'an-mudou' }, a.mudancas.map((m) => el('li', {},
        el('strong', {}, m.nome), el('span', { class: m.diferenca >= 0 ? 'sobe' : 'desce' }, `${m.diferenca >= 0 ? '▲ subiu' : '▼ caiu'} ${val(Math.abs(m.diferenca))}${m.percentual !== null ? ` (${Math.abs(m.percentual).toString().replace('.', ',')}%)` : ''}`),
        el('span', { class: 'nota' }, `de ${val(m.de)} para ${val(m.para)}`)))));
    } else { $('#an-mudou-nota').textContent = ''; $('#an-mudou').replaceChildren(el('p', { class: 'nota' }, 'Aparece quando houver dois meses fechados para comparar.')); }
    $('#an-tabela').replaceChildren(
      el('thead', {}, el('tr', {}, ['Mês', 'Shopee', 'Mercado Livre', 'Correios', 'Total', ...(semCustos ? ['Custos', 'Sobra'] : []), 'Média/dia'].map((h) => el('th', { scope: 'col' }, h)))),
      el('tbody', {}, meses.slice().reverse().map((m) => el('tr', { class: semCustos && !m.emAndamento && liq(m) < 0 ? 'fin-negativo' : null }, el('th', { scope: 'row' }, nomeMesLongo(m.mes), m.emAndamento ? el('small', {}, ' em andamento') : null),
        el('td', {}, val(m.empresas.shopee)), el('td', {}, val(m.empresas.ml)), el('td', {}, val(m.empresas.correios)), el('td', { class: 'dia-total' }, val(m.total)), ...(semCustos ? [el('td', {}, val(m.custos || 0)), el('td', { class: 'dia-total' }, saldo(liq(m)))] : []), el('td', {}, val(m.mediaDia))))));
  }
  async function carregarAnalise() {
    try { dadosAn = await api('/financeiro/analise'); desenharAnalise(); }
    catch (e) { $('#an-destaques').replaceChildren(el('p', { class: 'nota erro' }, e.message)); }
  }

  // ---------- Tirar meus custos ----------
  // Ligado, mostra o que sobra depois dos entregadores, da folha e dos custos fixos. Fica salvo neste navegador.
  let semCustos = false;
  try { semCustos = localStorage.getItem('gobox-fin-custos') === '1'; } catch { /* sem armazenamento */ }
  let custosMes = null;
  let editandoCusto = null; let tirandoCusto = null; let custosAno = null; let detalhes = false;
  const saldo = (v) => (v < 0 && !oculto ? `− ${brl(-v)}` : val(v));
  const doCampo = (t) => { const s = String(t).replace(/[^\d.,]/g, ''); return Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s); };
  async function mudarCusto(caminho, method, body) {
    try { custosMes = await api(`/financeiro/${custosMes.mes}/custos${caminho}`, { method, body }); editandoCusto = null; tirandoCusto = null; desenharCustos(); if (vista === 'dias' && dadosDias) desenharDias(); return true; }
    catch (e) { window.alert(e.message); return false; }
  }
  function formCusto(c) {
    const nome = el('input', { type: 'text', maxlength: '60', required: true, placeholder: 'Ex.: aluguel', value: c ? c.nome : '', 'aria-label': 'Nome do custo' });
    const valor = el('input', { type: 'text', inputmode: 'decimal', required: true, placeholder: 'R$ 0,00', value: c ? String(c.valor.toFixed(2)).replace('.', ',') : '', 'aria-label': 'Valor por mês' });
    const quando = c && c.repete ? el('select', { 'aria-label': 'Vale para' }, el('option', { value: '0' }, 'Em todos os meses'), el('option', { value: '1' }, 'Deste mês em diante')) : null;
    const repete = c ? null : el('select', { 'aria-label': 'Repetição' }, el('option', { value: '1' }, 'Todo mês'), el('option', { value: '0' }, 'Só neste mês'));
    const f = el('form', { class: 'cst-form', onsubmit: async (ev) => {
      ev.preventDefault();
      const corpo = { nome: nome.value, valor: doCampo(valor.value) };
      if (c) await mudarCusto(`/${c.id}`, 'PUT', { ...corpo, adiante: Boolean(quando && quando.value === '1') });
      else if (await mudarCusto('', 'POST', { ...corpo, repete: repete.value === '1' })) document.querySelector('#fin-custos .cst-novo input')?.focus();
    } }, nome, valor, repete, quando,
    el('button', { type: 'submit', class: 'botao-secundario' }, c ? 'Salvar' : 'Adicionar custo'),
    c ? el('button', { type: 'button', class: 'cst-link', onclick: () => { editandoCusto = null; desenharCustos(); } }, 'Cancelar') : null);
    if (!c) f.classList.add('cst-novo');
    return f;
  }
  const pctBr = (v) => String(v).replace('.', ',');
  function formImposto(i) {
    const p = el('input', { id: 'cst-pct', type: 'text', inputmode: 'decimal', required: true, value: pctBr(i.pct) });
    return el('form', { class: 'cst-form cst-imposto', onsubmit: (ev) => { ev.preventDefault(); mudarCusto('/imposto', 'PUT', { pct: Number(p.value.replace('%', '').trim().replace(',', '.')) }); } },
      el('label', { for: 'cst-pct' }, 'Imposto sobre o faturamento (%)'), p,
      el('button', { type: 'submit', class: 'botao-secundario' }, 'Salvar'),
      el('button', { type: 'button', class: 'cst-link', onclick: () => { editandoCusto = null; desenharCustos(); } }, 'Cancelar'));
  }
  // O custo de um dia: folha e custos fixos divididos pelos dias do mês, entregadores pelos dias que já passaram, e o imposto do que entrou no dia.
  function custoDoDia(ganho) {
    const c = custosMes; const dias = dadosDias.ultimoDia; const corridos = dadosDias.hoje || dias;
    const v = { entregadores: c.entregadores.valor / corridos, funcionarios: c.funcionarios.valor / dias, imposto: ganho * c.imposto.pct / 100, itens: c.itens.map((i) => i.valor / dias) };
    v.total = v.entregadores + v.funcionarios + v.imposto + v.itens.reduce((t, x) => t + x, 0);
    return v;
  }
  const custoNoDia = () => semCustos && filtroDia === 'todas' && custosMes && dadosDias && custosMes.mes === dadosDias.mes;
  // O mesmo quadro mostra o dia, o mês ou o ano, conforme a aba.
  function periodoCustos() {
    if (vista === 'analise') {
      const a = custosAno; if (!a) return null;
      const nomes = a.meses.map((m) => MESES[Number(m.slice(5)) - 1]);
      const quais = nomes.length > 2 ? `de ${nomes[0]} a ${nomes[nomes.length - 1]}` : nomes.join(' e ');
      return { c: a, rot: [`Faturamento de ${a.ano}`, 'Custo do ano', 'Sobra no ano'], falta: 'Falta para cobrir o ano', faturamento: a.faturamento, total: a.total, ent: a.entregadores.valor, fun: a.funcionarios.valor, imp: a.imposto.valor, itens: a.itens.map((i) => i.valor), nota: `Soma ${quais}, os meses com o faturamento completo no sistema. Para mudar um custo, use a aba Mês.` };
    }
    const c = custosMes; if (!c) return null;
    if (vista === 'dias') {
      if (!dadosDias || dadosDias.mes !== c.mes) return null;
      const hoje = dadosDias.hoje; const ganho = hoje ? dadosDias.dias[hoje - 1].total : c.faturamento / dadosDias.ultimoDia; const v = custoDoDia(ganho);
      return { c, dia: true, rot: hoje ? ['Faturamento de hoje', 'Custo do dia', 'Sobra hoje'] : ['Faturamento por dia, em média', 'Custo por dia', 'Sobra por dia'], falta: hoje ? 'Falta para cobrir o dia' : 'Falta por dia', faturamento: ganho, total: v.total, ent: v.entregadores, fun: v.funcionarios, imp: v.imposto, itens: v.itens, nota: `Os custos do mês divididos por ${dadosDias.ultimoDia} dias.` };
    }
    return { c, rot: ['Faturamento', 'Custo do mês', 'Sobra no mês'], falta: 'Falta para cobrir o mês', faturamento: c.faturamento, total: c.total, ent: c.entregadores.valor, fun: c.funcionarios.valor, imp: c.imposto.valor, itens: c.itens.map((i) => i.valor), nota: null };
  }
  function desenharCustos() {
    const b = $('#fin-custos-botao'); const caixa = $('#fin-custos');
    b.setAttribute('aria-pressed', String(semCustos));
    b.textContent = semCustos ? 'Custos descontados' : 'Tirar meus custos';
    $('#fin-liquido').hidden = semCustos;
    const p = semCustos ? periodoCustos() : null;
    caixa.hidden = !p;
    if (!p) return;
    const c = p.c; const ano = vista === 'analise'; const sobra = p.faturamento - p.total;
    caixa.classList.toggle('fin-negativo', sobra < 0 && !ano && !c.emAndamento);
    const linhaC = (nome, detalhe, v, acoes) => el('li', {}, el('span', {}, nome, detalhe ? el('small', {}, detalhe) : null), el('b', {}, val(v)), el('span', { class: 'cst-acoes' }, acoes || []));
    const noMes = (v) => (p.dia ? `${val(v)} no mês` : null);
    const junta = (...x) => x.filter(Boolean).join(' · ');
    const link = (rotulo, aria, fn, ruim) => el('button', { type: 'button', class: `cst-link${ruim ? ' ruim' : ''}`, 'aria-label': aria, onclick: fn }, rotulo);
    const linhaTirar = (i) => el('li', { class: 'cst-editando' }, el('div', { class: 'cst-form' }, el('span', {}, `Tirar "${i.nome}":`),
      el('button', { type: 'button', class: 'botao-secundario', onclick: () => mudarCusto(`/${i.id}`, 'DELETE') }, i.repete ? 'De todos os meses' : 'Tirar'),
      i.repete ? el('button', { type: 'button', class: 'botao-secundario', onclick: () => mudarCusto(`/${i.id}?adiante=1`, 'DELETE') }, `De ${nomeMes(c.mes).toLowerCase()} em diante`) : null,
      link('Cancelar', 'Cancelar', () => { tirandoCusto = null; desenharCustos(); })));
    caixa.replaceChildren(
      el('div', { class: 'cst-topo' },
        el('div', { class: 'cst-num' }, el('span', {}, p.rot[0]), el('b', {}, val(p.faturamento))),
        el('div', { class: 'cst-num' }, el('span', {}, p.rot[1]), el('b', { class: 'menos' }, `− ${val(p.total)}`)),
        el('div', { class: 'cst-num cst-sobra' }, el('span', {}, sobra < 0 ? p.falta : p.rot[2]), el('b', { class: sobra < 0 ? 'menos' : '' }, val(Math.abs(sobra)))),
        el('button', { type: 'button', class: 'cst-seta', 'aria-expanded': String(detalhes), 'aria-controls': 'cst-detalhes', onclick: () => { detalhes = !detalhes; editandoCusto = null; tirandoCusto = null; desenharCustos(); document.querySelector('.cst-seta').focus(); } },
          detalhes ? 'Ocultar custos' : 'Ver custos', svgNovoSeta())),
      el('div', { id: 'cst-detalhes', hidden: !detalhes }, detalhes ? [
        p.nota ? el('p', { class: 'nota cst-nota' }, p.nota) : null,
        el('ul', { class: 'cst-lista' },
          linhaC('Entregadores', junta(`${num(c.entregadores.entregas)} entregas${c.emAndamento ? ' até agora' : ''}`, noMes(c.entregadores.valor)), p.ent),
          linhaC('Funcionários', c.funcionarios.pessoas ? junta(`${num(c.funcionarios.pessoas)} salários da Contabilidade`, noMes(c.funcionarios.valor)) : 'cadastre os salários na Contabilidade', p.fun),
          editandoCusto === 'imposto' ? el('li', { class: 'cst-editando' }, formImposto(c.imposto))
            : linhaC('Imposto', junta(ano ? 'sobre o faturamento' : `${pctBr(c.imposto.pct)}% do faturamento`, c.imposto.estimado ? 'estimativa, confirme com a contadora' : null), p.imp, ano ? [] : [
              link('Editar', 'Editar a porcentagem do imposto', () => { editandoCusto = 'imposto'; desenharCustos(); document.querySelector('#fin-custos .cst-editando input')?.focus(); })]),
          c.itens.map((i, k) => (editandoCusto === i.id && !ano ? el('li', { class: 'cst-editando' }, formCusto(i)) : tirandoCusto === i.id && !ano ? linhaTirar(i)
            : linhaC(i.nome, ano ? null : junta(i.repete ? 'todo mês' : 'só neste mês', noMes(i.valor)), p.itens[k], ano ? [] : [
              link('Editar', `Editar ${i.nome}`, () => { editandoCusto = i.id; tirandoCusto = null; desenharCustos(); }),
              link('Tirar', `Tirar ${i.nome}`, () => { tirandoCusto = i.id; editandoCusto = null; desenharCustos(); })])))),
        ano ? null : formCusto(null)] : []));
  }
  function svgNovoSeta() { const s = svgNovo('svg', { viewBox: '0 0 24 24', width: 20, height: 20, 'aria-hidden': 'true' }); s.append(svgNovo('path', { d: 'M6 9l6 6 6-6', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })); return s; }
  async function carregarCustos() {
    const digitando = document.activeElement && $('#fin-custos').contains(document.activeElement) && /^(INPUT|SELECT)$/.test(document.activeElement.tagName);
    if (semCustos && (editandoCusto || tirandoCusto || digitando)) return;
    if (semCustos) {
      try {
        const m = mes || dados.mesAtual;
        if (vista === 'analise') custosAno = await api(`/financeiro/custos-ano?ano=${m.slice(0, 4)}`);
        else custosMes = await api(`/financeiro/${m}/custos`);
      } catch { /* tenta de novo na próxima leitura */ }
    }
    desenharCustos();
    if (vista === 'dias' && dadosDias) desenharDias();
  }
  $('#fin-custos-botao').addEventListener('click', async () => {
    semCustos = !semCustos; editandoCusto = null; tirandoCusto = null;
    try { localStorage.setItem('gobox-fin-custos', semCustos ? '1' : '0'); } catch { /* sem armazenamento */ }
    if (!dados) await carregar();
    await carregarCustos();
    if (dadosAn) desenharAnalise();
  });

  function trocarVista(v) {
    vista = v; editandoCusto = null; tirandoCusto = null; desenharCustos();
    for (const b of document.querySelectorAll('[data-fin-vista]')) {
      if (b.dataset.finVista === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    $('#fin-vista-dias').hidden = v !== 'dias';
    $('#fin-vista-mes').hidden = v !== 'mes';
    $('#fin-vista-analise').hidden = v !== 'analise';
    atualizarTudo();
  }
  async function atualizarTudo() {
    if (vista === 'dias') {
      // O seletor de meses vem do resumo do mês: carrega uma vez.
      if (!dados) await carregar();
      await carregarDias();
    } else if (vista === 'analise') {
      if (!dados) await carregar();
      await carregarAnalise();
    } else {
      await carregar();
    }
    await carregarCustos();
  }
  for (const b of document.querySelectorAll('[data-fin-vista]')) b.addEventListener('click', () => trocarVista(b.dataset.finVista));

  document.getElementById('fin-olho')?.addEventListener('click', () => {
    oculto = !oculto;
    try { localStorage.setItem('gobox-fin-oculto', oculto ? '1' : '0'); } catch { /* sem armazenamento */ }
    atualizarOlho();
    if (dados) { editando = false; desenhar(); }
    if (dadosDias) desenharDias();
    if (dadosAn) desenharAnalise();
    desenharCustos();
  });
  atualizarOlho();

  window.goboxFinanceiro = {
    abrir() { atualizarTudo(); clearInterval(timer); timer = setInterval(() => { if (!document.hidden) atualizarTudo(); }, 60_000); },
    fechar() { clearInterval(timer); timer = null; }
  };
}());
