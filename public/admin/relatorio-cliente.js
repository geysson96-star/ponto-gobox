'use strict';
// Relatório para o cliente: acha a loja pelo nome (ou os pacotes pelos códigos), mostra e gera o PDF para mandar a ela.
(function () {
  const $ = (s) => document.querySelector(s); const campo = $('#rc-busca'); if (!campo) return;
  const el = (t, a, ...f) => { const e = document.createElement(t); for (const [k, v] of Object.entries(a || {})) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v === true ? '' : v); } e.append(...f.flat().filter((x) => x !== null && x !== undefined)); return e; };
  const num = (n) => Number(n || 0).toLocaleString('pt-BR'); const br = (d) => d.split('-').reverse().slice(0, 2).join('/');
  const quando = (x) => (x ? new Date(x).toLocaleString('pt-BR', { timeZone: 'America/Bahia', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '') : '—');
  const ymd = (ms) => new Date(ms - 3 * 3600_000).toISOString().slice(0, 10);
  let per = '7'; let loja = null; let espera = null; let vez = 0;
  async function api(c, o = {}) { const r = await fetch('/admin/api' + c, { credentials: 'same-origin', cache: 'no-store', ...o, headers: o.body ? { 'Content-Type': 'application/json' } : {} }); if (r.status === 401) { location.reload(); throw new Error('Entre de novo.'); } if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.erro || 'Não consegui buscar agora. Tente de novo.'); } return r; }
  // Tem cara de código: 8 ou mais letras e números, com pelo menos 6 números seguidos.
  const codigos = () => campo.value.split(/[\s,;]+/).filter((c) => /^(?=.*\d{6})[A-Za-z0-9-]{8,40}$/.test(c));
  const porCodigo = () => codigos().length > 0;
  function periodo() { const h = ymd(Date.now()); if (per === 'mes') return [`${h.slice(0, 7)}-01`, h]; if (per === 'datas') return [$('#rc-de').value, $('#rc-ate').value]; return [ymd(Date.now() - Math.max(0, Number(per) - 1) * 86400_000), h]; }
  function altura() { campo.style.height = 'auto'; campo.style.height = `${Math.min(180, campo.scrollHeight + 2)}px`; }
  function escolher(l) { loja = l.nome; campo.value = l.nome; $('#rc-lojas').hidden = true; altura(); ver(); }
  async function sugerir() {
    const q = campo.value.trim(); const n = vez += 1; const ul = $('#rc-lojas'); $('#rc-periodo').hidden = porCodigo(); if (q.length < 2 || porCodigo()) { ul.hidden = true; return []; }
    const { lojas } = await (await api(`/clientes?q=${encodeURIComponent(q.slice(0, 80))}`)).json(); if (n !== vez) return lojas;
    ul.replaceChildren(...lojas.map((l) => el('li', {}, el('button', { type: 'button', onclick: () => escolher(l) }, el('strong', {}, l.nome), el('small', {}, `${num(l.pacotes)} ${l.pacotes === 1 ? 'pacote' : 'pacotes'} · último ${quando(l.ultimo).slice(0, 5)}`)))));
    if (!lojas.length) ul.replaceChildren(el('li', {}, el('p', { class: 'nota' }, 'Nenhuma loja com esse nome. Confira a escrita ou cole os códigos.')));
    ul.hidden = false; return lojas;
  }
  const corpo = (pdf) => { const [de, ate] = periodo(); return JSON.stringify(porCodigo() ? { codigos: codigos().join(' '), pdf } : { loja, de, ate, pdf }); };
  async function pdf(botao, enviar) {
    const antes = botao.textContent; botao.disabled = true; botao.textContent = 'Montando o PDF…';
    try {
      const r = await api('/clientes/relatorio', { method: 'POST', body: corpo(true) }); const nome = (/filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '') || [])[1] || 'GoBox.pdf'; const f = new File([await r.blob()], nome, { type: 'application/pdf' });
      if (enviar && navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f], title: nome }); } catch (e) { if (e.name !== 'AbortError') throw e; } }
      else { const a = el('a', { href: URL.createObjectURL(f), download: nome }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000); }
    } catch (e) { $('#rc-aviso').textContent = e.message; } finally { botao.disabled = false; botao.textContent = antes; }
  }
  async function ver() {
    const s = $('#rc-saida'); const falar = (t) => s.replaceChildren(el('p', { class: 'nota rc-res', role: 'status' }, t));
    try {
      if (!campo.value.trim()) { falar('Escreva o nome da loja ou cole os códigos.'); campo.focus(); return; }
      if (!porCodigo() && loja !== campo.value) { const l = await sugerir(); const igual = l.filter((x) => x.nome.toLowerCase() === campo.value.trim().toLowerCase()); const uma = igual.length === 1 ? igual[0] : l.length === 1 ? l[0] : null; if (!uma) { falar(l.length ? 'Escolha a loja na lista acima.' : 'Nenhuma loja com esse nome.'); return; } escolher(uma); return; }
      const [de, ate] = periodo(); if (!porCodigo() && (!de || !ate)) { falar('Escolha as duas datas.'); return; }
      falar('Buscando…'); const d = await (await api('/clientes/relatorio', { method: 'POST', body: corpo(false) })).json(); const t = d.totais; const pode = navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] });
      const n = (v, nome) => el('span', {}, el('b', {}, num(v)), nome);
      s.replaceChildren(el('div', { class: 'rc-res' }, el('h3', {}, d.loja || 'Pacotes consultados'), el('p', { class: 'nota' }, d.de ? (d.de === d.ate ? `Deixados em ${br(d.de)}` : `Deixados de ${br(d.de)} a ${br(d.ate)}`) : 'Busca pelos códigos'),
        el('p', { class: 'rc-nums' }, n(t.recebidos, 'recebidos'), n(t.coletados, 'coletados'), n(t.naAgencia, 'na agência'), t.naoLocalizados ? n(t.naoLocalizados, 'não localizados') : null),
        d.itens.length ? el('div', { class: 'rc-acoes' }, pode ? el('button', { type: 'button', class: 'botao-principal botao-medio', onclick: (e) => pdf(e.currentTarget, true) }, 'Enviar o PDF') : null, el('button', { type: 'button', class: pode ? 'botao-secundario' : 'botao-principal botao-medio', onclick: (e) => pdf(e.currentTarget, false) }, 'Baixar o PDF')) : null,
        el('p', { class: 'nota erro', id: 'rc-aviso', role: 'alert' }), d.faltam.length ? el('p', { class: 'nota erro' }, `Não encontrados: ${d.faltam.join(', ')}`) : null,
        d.itens.length ? el('ul', { class: 'rc-lista' }, d.itens.map((i) => el('li', {}, el('code', {}, i.codigo), el('small', {}, `${i.fonte} · ${quando(i.recebidoEm)}`), el('span', {}, i.situacao === 'na_agencia' ? 'Na agência, aguardando coleta' : `${i.situacaoNome}${i.saidaEm ? ` em ${quando(i.saidaEm)}` : ''}`, d.porCodigo && !d.loja && i.loja ? ` · ${i.loja}` : '')))) : el('p', { class: 'nota' }, 'Nenhum pacote dessa loja no período. Tente um período maior.'),
        t.recebidos > d.itens.length ? el('p', { class: 'nota' }, `Mostrando os ${num(d.itens.length)} mais recentes. O PDF traz os ${num(t.recebidos)}.`) : null));
    } catch (e) { falar(e.message); }
  }
  campo.addEventListener('input', () => { loja = null; altura(); clearTimeout(espera); espera = setTimeout(() => sugerir().catch(() => {}), 250); });
  campo.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !porCodigo()) { e.preventDefault(); ver(); } });
  $('#rc-form').addEventListener('submit', (e) => { e.preventDefault(); ver(); });
  for (const b of document.querySelectorAll('[data-rc]')) b.addEventListener('click', () => { per = b.dataset.rc; for (const x of document.querySelectorAll('[data-rc]')) { x.setAttribute('aria-pressed', String(x === b)); } $('#rc-datas').hidden = per !== 'datas'; if (loja && per !== 'datas') ver(); });
  for (const i of ['#rc-de', '#rc-ate']) $(i).addEventListener('change', () => { if (loja && $('#rc-de').value && $('#rc-ate').value) ver(); });
}());
