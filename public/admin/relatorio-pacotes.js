'use strict';
// Relatório de pacotes por período (semana, mês, ano ou datas livres): o que entrou e saiu da agência
// e o que passou pela aba Pendências (retiradas vencidas, falhas, perdidos…), por empresa.
(function () {
  const $ = (s) => document.querySelector(s);
  function el(tag, attrs, ...filhos) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'style') n.style.cssText = v; else n.setAttribute(k, v === true ? '' : v);
    }
    for (const f of filhos.flat()) if (f !== null && f !== undefined && f !== false) n.append(f instanceof Node ? f : document.createTextNode(String(f)));
    return n;
  }
  const TIPO = { drop_off: 'Envios', retirada: 'Retiradas', delivery: 'Delivery', nex: 'NEx', envio: 'Envios', devolucao: 'Devoluções', reversa: 'Logística reversa', outro: 'Outros' };
  const num = (n) => Number(n || 0).toLocaleString('pt-BR');
  const ymd = (d) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
  function periodo(p) {
    const hoje = new Date(); const h = ymd(hoje); const [a, m] = h.split('-').map(Number);
    if (p === 'semana') { const d = new Date(Date.parse(`${h}T12:00:00-03:00`)); const dow = (d.getUTCDay() + 6) % 7; return [ymd(new Date(d.getTime() - dow * 86400_000)), h]; }
    if (p === 'mes') return [`${h.slice(0, 7)}-01`, h];
    if (p === 'mesPassado') { const ini = new Date(Date.UTC(a, m - 2, 1)); const fim = new Date(Date.UTC(a, m - 1, 0)); return [ini.toISOString().slice(0, 10), fim.toISOString().slice(0, 10)]; }
    if (p === 'ano') return [`${a}-01-01`, h];
    return [$('#rp-de').value, $('#rp-ate').value];
  }
  const dataBr = (s) => s.split('-').reverse().join('/');
  async function carregar(p) {
    const [de, ate] = periodo(p);
    if (!de || !ate) { $('#rp-corpo').replaceChildren(el('p', { class: 'nota' }, 'Escolha as duas datas.')); return; }
    for (const b of document.querySelectorAll('.rp-per')) b.classList.toggle('ativa', b.dataset.per === p);
    $('#rp-corpo').replaceChildren(el('p', { class: 'nota' }, 'Carregando…'));
    const r = await fetch(`/admin/api/relatorio/pacotes?de=${de}&ate=${ate}`, { credentials: 'same-origin' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { $('#rp-corpo').replaceChildren(el('p', { class: 'nota erro' }, d.erro || 'Não consegui gerar.')); return; }
    const linhas = (obj) => Object.entries(obj).map(([t, n]) => el('li', {}, el('span', {}, TIPO[t] || t), el('b', {}, num(n))));
    const soma = (obj) => Object.values(obj).reduce((t, n) => t + n, 0);
    $('#rp-corpo').replaceChildren(
      el('p', { class: 'nota rp-linha' }, `De ${dataBr(d.de)} a ${dataBr(d.ate)}`,
        el('a', { class: 'rp-per rp-pdf', href: `/admin/relatorio-pacotes.html?de=${d.de}&ate=${d.ate}`, target: '_blank', rel: 'noopener' }, 'Salvar em PDF')),
      el('div', { class: 'rp-grade' }, Object.entries(d.empresas).map(([f, e]) => el('article', { class: 'rp-emp' },
        el('h3', {}, el('span', { class: `fin-ponto ${f}` }), e.nome),
        el('div', { class: 'rp-totais' },
          el('div', {}, el('b', {}, num(soma(e.entraram))), el('span', {}, 'entraram')),
          el('div', {}, el('b', {}, num(soma(e.sairam))), el('span', {}, 'saíram')),
          el('div', { class: e.perdidos.length ? 'ruim' : '' }, el('b', {}, num(e.perdidos.length)), el('span', {}, 'perdidos'))),
        el('p', { class: 'nota' }, f === 'correios' ? `${num(e.entraram.reversa)} de logística reversa` : `${num(e.entraram.devolucao)} devolução(ões)`),
        Object.keys(e.entraram).length ? el('ul', { class: 'rp-lista' }, el('li', { class: 'rp-sub' }, 'Entraram por tipo'), linhas(e.entraram)) : null,
        Object.keys(e.atencao).length ? el('ul', { class: 'rp-lista' }, el('li', { class: 'rp-sub' }, 'Passaram pela Atenção'),
          Object.values(e.atencao).map((a) => el('li', {}, el('span', {}, a.nome), el('b', {}, `${num(a.entraram)}`), el('small', {}, `${num(a.resolvidos)} resolvidos${a.noPainel ? ` (${a.noPainel} à mão)` : ''} · ${num(a.abertos)} em aberto`)))) : el('p', { class: 'nota' }, 'Nada passou pela Atenção neste período.'),
        e.perdidos.length ? el('details', { class: 'rp-perd' }, el('summary', {}, `Ver os ${e.perdidos.length} perdidos`),
          el('ul', {}, e.perdidos.map((p) => el('li', {}, el('code', {}, p.codigo), ` · ${p.status || ''} · desde ${new Date(p.entrou_em).toLocaleDateString('pt-BR')}${p.saiu_em ? ` · ${p.como}` : ' · em aberto'}`)))) : null))),
      picos(d.picos) || '');
  }
  // Horários de pico do período (hora da Bahia): barras por hora, das 6h às 22h.
  function picos(pc) {
    if (!pc) return null;
    const faixa = pc.horas.filter((x) => x.h >= 6 && x.h <= 22);
    if (!faixa.some((x) => x.total || x.retiradas)) return null;
    const max = Math.max(1, ...faixa.map((x) => x.total + x.retiradas));
    const hh = (h) => (h === null || h === undefined ? '—' : `${String(h).padStart(2, '0')}h`);
    return el('article', { class: 'rp-emp rp-picos' },
      el('h3', {}, 'Horários de pico'),
      el('p', { class: 'nota' }, `Mais movimento: ${pc.top.map(hh).join(', ')} · Shopee ${hh(pc.porEmpresa.shopee)} · ML ${hh(pc.porEmpresa.ml)} · Correios ${hh(pc.porEmpresa.correios)} · retiradas ${hh(pc.retiradas)}${pc.diaMaisForte ? ` · dia mais forte: ${pc.diaMaisForte}` : ''}`),
      el('ul', { class: 'rp-horas' }, faixa.map((x) => el('li', { class: pc.top.includes(x.h) ? 'pico' : '', title: `${hh(x.h)}: ${num(x.total)} chegaram (Shopee ${num(x.shopee)}, ML ${num(x.ml)}, Correios ${num(x.correios)}) · ${num(x.retiradas)} retiradas` },
        el('span', {}, hh(x.h)), el('i', { style: `width:${Math.max(1, Math.round(((x.total + x.retiradas) / max) * 100))}%` }), el('b', {}, num(x.total + x.retiradas))))));
  }
  for (const b of document.querySelectorAll('.rp-per')) b.addEventListener('click', () => carregar(b.dataset.per).catch(() => {}));
  let aberto = false;
  window.goboxRelatorioPacotes = { abrir() { if (!aberto) { aberto = true; carregar('mes').catch(() => {}); } } };
}());
