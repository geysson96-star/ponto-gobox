'use strict';
// Relatório de pacotes da agência num período, para imprimir ou salvar em PDF (mesmo modelo do relatório de faturamento).
(function () {
  const $ = (s) => document.querySelector(s);
  const EMP = [{ id: 'shopee', nome: 'Shopee' }, { id: 'ml', nome: 'Mercado Livre' }, { id: 'correios', nome: 'Correios' }];
  const TIPO = { drop_off: 'Envios', retirada: 'Retiradas', delivery: 'Delivery', nex: 'NEx', envio: 'Envios', devolucao: 'Devoluções', reversa: 'Logística reversa', outro: 'Outros' };
  const num = (n) => Number(n || 0).toLocaleString('pt-BR');
  const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const dataBr = (s) => s.split('-').reverse().join('/');
  const ymd = (d) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  function periodo(p) {
    const h = ymd(new Date()); const [a, m] = h.split('-').map(Number);
    if (p === 'semana') { const d = new Date(Date.parse(`${h}T12:00:00-03:00`)); const dow = (d.getUTCDay() + 6) % 7; return [ymd(new Date(d.getTime() - dow * 86400_000)), h]; }
    if (p === 'mes') return [`${h.slice(0, 7)}-01`, h];
    if (p === 'mesPassado') return [new Date(Date.UTC(a, m - 2, 1)).toISOString().slice(0, 10), new Date(Date.UTC(a, m - 1, 0)).toISOString().slice(0, 10)];
    if (p === 'ano') return [`${a}-01-01`, h];
    return [$('#de').value, $('#ate').value];
  }
  const soma = (o) => Object.values(o || {}).reduce((t, n) => t + n, 0);

  function montar(d) {
    const tot = { entraram: 0, sairam: 0, perdidos: 0, atencao: 0, resolvidos: 0, devolucoes: 0, reversa: 0 };
    for (const e of Object.values(d.empresas)) {
      tot.entraram += soma(e.entraram); tot.sairam += soma(e.sairam); tot.perdidos += e.perdidos.length;
      tot.devolucoes += e.entraram.devolucao || 0; tot.reversa += e.entraram.reversa || 0;
      for (const a of Object.values(e.atencao)) { tot.atencao += a.entraram; tot.resolvidos += a.resolvidos; }
    }
    const empresa = (emp) => {
      const e = d.empresas[emp.id];
      const tipos = [...new Set([...Object.keys(e.entraram), ...Object.keys(e.sairam)])];
      const at = Object.values(e.atencao);
      return `<section class="bloco">
        <h2>${emp.nome}</h2>
        <p class="sub">${num(soma(e.entraram))} entraram · ${num(soma(e.sairam))} saíram${emp.id === 'correios' ? ` · ${num(e.entraram.reversa)} de logística reversa` : ` · ${num(e.entraram.devolucao)} devolução(ões)`} · ${num(e.perdidos.length)} perdido(s)</p>
        <div class="dois">
          <table><thead><tr><th>Tipo</th><th>Entraram</th><th>Saíram</th></tr></thead><tbody>
            ${tipos.length ? tipos.map((t) => `<tr><td>${esc(TIPO[t] || t)}</td><td>${num(e.entraram[t])}</td><td>${num(e.sairam[t])}</td></tr>`).join('') : '<tr class="vazio"><td>—</td><td>sem movimento</td><td></td></tr>'}
            <tr class="tot"><td>Total</td><td>${num(soma(e.entraram))}</td><td>${num(soma(e.sairam))}</td></tr>
          </tbody></table>
          <table><thead><tr><th>Pendências</th><th>Entraram</th><th>Resolvidos</th><th>Em aberto</th></tr></thead><tbody>
            ${at.length ? at.map((a) => `<tr><td>${esc(a.nome)}</td><td>${num(a.entraram)}</td><td>${num(a.resolvidos)}${a.noPainel ? ` <small>(${a.noPainel} à mão)</small>` : ''}</td><td>${num(a.abertos)}</td></tr>`).join('') : '<tr class="vazio"><td>—</td><td>nada no período</td><td></td><td></td></tr>'}
          </tbody></table>
        </div>
        ${e.perdidos.length ? `<table><thead><tr><th>Perdido</th><th>Situação</th><th>Desde</th><th>Desfecho</th></tr></thead><tbody>
          ${e.perdidos.map((p) => `<tr><td>${esc(p.codigo)}</td><td>${esc(p.status || '')}</td><td>${new Date(p.entrou_em).toLocaleDateString('pt-BR')}</td><td>${p.saiu_em ? esc(p.como || '') : 'em aberto'}</td></tr>`).join('')}
        </tbody></table>` : ''}
      </section>`;
    };
    const rotulo = (k) => (d.porMes ? `${MESES[Number(k.slice(5, 7)) - 1]}/${k.slice(2, 4)}` : `${k.slice(8, 10)}/${k.slice(5, 7)}`);
    const serie = d.serie.length ? `<section class="bloco quebra">
      <h2>${d.porMes ? 'Mês a mês' : 'Dia a dia'}</h2>
      <p class="sub">Pacotes que entraram (E) e saíram (S) da agência.</p>
      <div class="tabela-rolagem"><table><thead>
        <tr><th></th>${EMP.map((e) => `<th class="grupo" colspan="2">${e.nome}</th>`).join('')}<th class="grupo" colspan="2">Total</th></tr>
        <tr><th>${d.porMes ? 'Mês' : 'Dia'}</th>${EMP.map(() => '<th>E</th><th>S</th>').join('')}<th>E</th><th>S</th></tr></thead><tbody>
        ${d.serie.map((l) => { const te = EMP.reduce((t, e) => t + ((l[e.id] && l[e.id].entraram) || 0), 0); const ts = EMP.reduce((t, e) => t + ((l[e.id] && l[e.id].sairam) || 0), 0);
          return `<tr><td>${rotulo(l.k)}</td>${EMP.map((e) => `<td>${num(l[e.id] && l[e.id].entraram)}</td><td>${num(l[e.id] && l[e.id].sairam)}</td>`).join('')}<td><b>${num(te)}</b></td><td><b>${num(ts)}</b></td></tr>`; }).join('')}
      </tbody></table></div></section>` : '';
    // Horários de pico (hora da Bahia): chegada por empresa e retiradas dos compradores.
    const pc = d.picos;
    const faixa = pc ? pc.horas.filter((x) => x.h >= 6 && x.h <= 22) : [];
    const maxH = Math.max(1, ...faixa.map((x) => x.total + x.retiradas));
    const hh = (h) => (h === null || h === undefined ? '—' : `${String(h).padStart(2, '0')}h`);
    const picos = pc && faixa.some((x) => x.total || x.retiradas) ? `<section class="bloco quebra">
      <h2>Horários de pico</h2>
      <p class="sub">Mais movimento no balcão: <b>${pc.top.map(hh).join(', ')}</b> · Shopee ${hh(pc.porEmpresa.shopee)} · Mercado Livre ${hh(pc.porEmpresa.ml)} · Correios ${hh(pc.porEmpresa.correios)} · Retiradas ${hh(pc.retiradas)}${pc.diaMaisForte ? ` · Dia mais forte: ${esc(pc.diaMaisForte)}` : ''}</p>
      <table><thead><tr><th>Hora</th><th>Shopee</th><th>Mercado Livre</th><th>Correios</th><th>Retiradas</th><th>Movimento</th></tr></thead><tbody>
        ${faixa.map((x) => `<tr${pc.top.includes(x.h) ? ' class="pico"' : ''}><td>${hh(x.h)}</td><td>${num(x.shopee)}</td><td>${num(x.ml)}</td><td>${num(x.correios)}</td><td>${num(x.retiradas)}</td><td><span class="barra" style="width:${Math.round(((x.total + x.retiradas) / maxH) * 100)}%"></span></td></tr>`).join('')}
      </tbody></table>
      <table><thead><tr><th>Dia da semana</th><th>Chegam (média)</th><th>Retiradas (média)</th></tr></thead><tbody>
        ${pc.semana.map((w) => `<tr><td>${esc(w.nome)}</td><td>${num(w.mediaEntraram)}</td><td>${num(w.mediaRetiradas)}</td></tr>`).join('')}
      </tbody></table></section>` : '';
    $('#folha').innerHTML = `
      <header class="cab">
        <div><img src="/assets/wordmark.webp" alt="GoBox"><h1>Relatório de pacotes</h1></div>
        <div class="meta">Período: ${dataBr(d.de)} a ${dataBr(d.ate)}<br>Gerado em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Bahia' })}</div>
      </header>
      <p class="aviso-dados">Pacotes lidos dos portais da Shopee, do Mercado Livre e dos Correios. "Atenção" são os pacotes que precisaram de ação (retirada vencida, falha, reportar, nova tentativa, coleta, perdido); o registro da Atenção começou em 21/12/2026.</p>
      <div class="kpis">
        <div class="kpi"><small>Entraram</small><b>${num(tot.entraram)}</b><span>pacotes na agência</span></div>
        <div class="kpi"><small>Saíram</small><b>${num(tot.sairam)}</b><span>coletados, retirados ou entregues</span></div>
        <div class="kpi"><small>Pendências</small><b>${num(tot.atencao)}</b><span>${num(tot.resolvidos)} resolvidos</span></div>
        <div class="kpi"><small>Devoluções</small><b>${num(tot.devolucoes)}</b><span>Shopee e ML · ${num(tot.reversa)} reversa Correios</span></div>
        <div class="kpi"><small>Perdidos</small><b>${num(tot.perdidos)}</b><span>no período</span></div>
      </div>
      ${EMP.map(empresa).join('')}
      ${picos}
      ${serie}
      <footer class="rodape"><span>GoBox · Tobias Barreto/SE</span><span>${esc(location.host)}</span></footer>`;
    document.title = `Relatório de pacotes ${dataBr(d.de)} a ${dataBr(d.ate)} · GoBox`;
  }
  async function carregar() {
    const p = $('#periodo').value;
    $('#datas').hidden = p !== 'livre';
    const [de, ate] = periodo(p);
    if (!de || !ate) { $('#folha').innerHTML = '<p class="carregando">Escolha as duas datas.</p>'; return; }
    $('#folha').innerHTML = '<p class="carregando">Montando o relatório…</p>';
    const r = await fetch(`/admin/api/relatorio/pacotes?de=${de}&ate=${ate}`, { credentials: 'same-origin' });
    if (r.status === 401) { location.href = '/admin/'; return; }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { $('#folha').innerHTML = `<p class="erro">${esc(d.erro || 'Não consegui montar o relatório.')}</p>`; return; }
    montar(d);
  }
  const q = new URLSearchParams(location.search);
  if (q.get('de') && q.get('ate')) { $('#periodo').value = 'livre'; $('#de').value = q.get('de'); $('#ate').value = q.get('ate'); }
  else if (q.get('periodo')) $('#periodo').value = q.get('periodo');
  $('#periodo').addEventListener('change', carregar);
  $('#de').addEventListener('change', carregar); $('#ate').addEventListener('change', carregar);
  $('#imprimir').addEventListener('click', () => window.print());
  carregar();
}());
