'use strict';
// Aba "Entregas da rota": links dos entregadores, conferência do dia e pagamento semanal.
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
  async function api(path, opts = {}) {
    const o = { credentials: 'same-origin', cache: 'no-store', ...opts, headers: {} };
    if (o.body) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(o.body); }
    const r = await fetch('/admin/api' + path, o);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erro || 'Não consegui falar com o servidor.');
    return d;
  }
  const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const br = (d) => (d ? d.split('-').reverse().slice(0, 2).join('/') : '');
  const DS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const somarDias = (s, n) => { const [a, m, d] = s.split('-').map(Number); const x = new Date(Date.UTC(a, m - 1, d + n)); return x.toISOString().slice(0, 10); };
  const aviso = (msg) => { const a = $('#etg-aviso'); a.textContent = msg || ''; a.hidden = !msg; };

  let semana = null;
  let dados = null;
  let timer = null;

  async function carregar() {
    setTimeout(carregarMl, 0);
    try {
      dados = await api(`/entregas${semana ? `?semana=${semana}` : ''}`);
      semana = dados.semana.inicio;
      aviso('');
      desenhar();
    } catch (e) { aviso(e.message); }
  }
  // Link pessoal do entregador sempre no endereço fixo (não no endereço em que o painel foi aberto).
  let origemFixa = location.origin;
  fetch('/api/endereco').then((r) => r.json()).then((j) => { if (j && j.fixo) { origemFixa = j.fixo; if (dados) desenhar(); } }).catch(() => {});
  function linkDe(p) { return p.token ? `${origemFixa}/rota/${p.token}` : ''; }

  function desenhar() {
    const d = dados;
    if (document.activeElement !== $('#etg-valor')) $('#etg-valor').value = d.config.valorPacote.toFixed(2);
    if (document.activeElement !== $('#etg-valor-dom')) $('#etg-valor-dom').value = d.config.valorDomingo.toFixed(2);
    $('#etg-periodo').textContent = `${br(d.semana.inicio)} a ${br(d.semana.fim)}`;
    $('#etg-prox').disabled = d.semana.fim >= d.hoje;
    const cab = el('thead', {}, el('tr', {}, el('th', {}, 'Entregador'),
      d.semana.dias.map((x) => el('th', {}, `${DS[new Date(`${x}T12:00:00`).getDay()]} ${br(x)}`)),
      el('th', {}, 'Entregues'), el('th', {}, 'Voltaram'), el('th', {}, 'A pagar'), el('th', {}, '')));
    const corpo = el('tbody', {}, d.linhas.length ? d.linhas.map((l) => el('tr', {},
      el('td', {}, el('strong', {}, l.nome), l.emRota ? el('small', {}, `${l.emRota} ainda em rota (sem baixa)`) : null),
      l.porDia.map((x) => el('td', {}, x.levou ? `${x.entregues}/${x.levou}` : '—')),
      el('td', {}, String(l.entregues)), el('td', {}, String(l.voltaram)),
      el('td', { class: 'etg-pagar' }, brl(l.aPagar)),
      el('td', {}, l.entregues ? (l.pagoEm
        ? el('button', { type: 'button', class: 'botao-texto', title: 'Desfazer', onclick: () => pagar(l.id, false) }, `Pago ${br(l.pagoEm)}`)
        : el('button', { type: 'button', class: 'botao-secundario', onclick: () => pagar(l.id, true) }, 'Marcar pago')) : '')))
      : el('tr', {}, el('td', { colspan: 14 }, 'Nenhuma entrega registrada nesta semana.')));
    $('#etg-semana').replaceChildren(cab, corpo);
    $('#etg-total').replaceChildren(
      el('span', {}, 'Entregues na semana: ', el('b', {}, String(d.total.entregues))),
      el('span', {}, 'Total a pagar: ', el('b', {}, brl(d.total.aPagar))));
    if (!$('#etg-dia').value) $('#etg-dia').value = d.conferencia.dia;
    if ($('#etg-dia').value === d.conferencia.dia) desenharConferencia(d.conferencia);
    else carregarConferencia();
    desenharPessoas(d.pessoas);
    // A bipagem no link só vale para quem não aparece nas rotas do ML. Sem registro na semana, não ocupa a tela.
    $('#etg-manual').hidden = !d.linhas.some((l) => l.porDia.some((x) => x.levou)) && !d.conferencia.pegos;
  }

  function desenharConferencia(c) {
    const grupo = (titulo, lista, fn, vazio) => el('div', { class: 'etg-grupo' }, el('h3', {}, `${titulo} (${lista.length})`),
      lista.length ? el('ul', {}, lista.slice(0, 200).map(fn)) : el('p', { class: 'nota' }, vazio));
    const a = c.automatico || {};
    const bate = a.sairamParaRota === c.pegos;
    $('#etg-conf').replaceChildren(
      el('h3', { class: 'etg-sub' }, 'Pelo Mercado Livre (automático)'),
      el('div', { class: 'etg-numeros' },
        el('div', {}, el('b', {}, String(a.entraram ?? 0)), el('span', {}, 'Delivery bipados na entrada')),
        el('div', {}, el('b', {}, String(a.sairamParaRota ?? 0)), el('span', {}, 'saíram da agência (em rota)')),
        el('div', {}, el('b', {}, String(a.voltaram ?? 0)), el('span', {}, 'voltaram para a agência')),
        el('div', {}, el('b', {}, String(a.aindaNaAgencia ?? 0)), el('span', {}, 'ainda na agência'))),
      el('p', { class: bate ? 'nota' : 'aviso-geral' }, bate
        ? 'Os entregadores registraram a mesma quantidade que saiu da agência.'
        : `Os entregadores registraram ${c.pegos} pacote(s); pelo Mercado Livre saíram ${a.sairamParaRota ?? 0}. Confira abaixo.`),
      el('h3', { class: 'etg-sub' }, 'Pelos links dos entregadores'),
      el('div', { class: 'etg-numeros' },
        el('div', {}, el('b', {}, String(c.entraram)), el('span', {}, 'Delivery deram entrada')),
        el('div', {}, el('b', {}, String(c.pegos)), el('span', {}, 'levados pelos entregadores')),
        el('div', {}, el('b', {}, String(c.entregues)), el('span', {}, 'entregues')),
        el('div', {}, el('b', {}, String(c.voltaram.length)), el('span', {}, 'voltaram')),
        el('div', {}, el('b', {}, String(c.emRota)), el('span', {}, 'ainda em rota'))),
      grupo('Deram entrada e nenhum entregador levou', c.semEntregador,
        (x) => el('li', {}, el('code', {}, x.codigo), x.naAgencia ? ' · ainda na agência' : ' · já saiu da agência'), 'Tudo que entrou foi levado.'),
      grupo('Levados, mas não aparecem no sistema', c.naoEncontrados,
        (x) => el('li', {}, el('code', {}, x.codigo), ` · ${x.entregador}`), 'Todos os códigos bipados existem no sistema.'),
      grupo('Voltaram (não entregues)', c.voltaram,
        (x) => el('li', {}, el('code', {}, x.codigo), ` · ${x.entregador}${x.naAgencia === true ? ' · de volta na agência' : x.naAgencia === false ? ' · não consta na agência' : ''}`), 'Nenhum pacote voltou.'));
  }
  // ---------- Mercado Livre (Monitoramento de entregas) ----------
  const dm = (x) => x.split('-').reverse().slice(0, 2).join('/');
  document.addEventListener('click', (ev) => {
    if (ev.target && ev.target.id === 'etg-ml-pagar-todos') pagarMl({ todos: true }, `Todos os motoristas: ${$('#etg-ml-total').textContent}`);
  });
  async function carregarMl() {
    try {
      const d = await api(`/entregas/ml${semana ? `?semana=${semana}` : ''}`);
      $('#etg-ml-ativo').checked = d.ml.ativo; $('#etg-ml-ligado').checked = d.ml.relatorio; $('#etg-ml-aviso').checked = d.ml.aviso;
      $('#etg-ml-ligado').disabled = !d.ml.ativo; $('#etg-ml-aviso').disabled = !d.ml.ativo;
      $('#etg-ml-corpo').hidden = !d.ml.ativo;
      $('#etg-ml-leitura').textContent = d.ultimaLeitura ? `lido às ${new Date(d.ultimaLeitura).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} de ${new Date(d.ultimaLeitura).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}` : 'ainda sem leitura';
      if (!d.ml.ativo) return;
      const dias = Array.from({ length: 7 }, (_, i) => somarDias(d.semana.inicio, i));
      const cartoes = d.motoristas.map((m) => el('article', { class: 'etg-ml-cartao' },
        el('header', {}, el('div', {}, el('strong', {}, m.motorista), el('span', { class: 'nota' }, m.placa || '')),
          el('div', { class: 'etg-ml-valor' }, el('small', {}, 'a pagar'), el('b', {}, brl(m.aPagar)),
            m.pagoAte ? el('small', { class: 'etg-ml-pago' }, `pago até ${dm(m.pagoAte)}${m.valorPago ? ` · ${brl(m.valorPago)}` : ''}`) : null)),
        el('div', { class: 'etg-ml-chips' },
          el('span', { class: 'chip ok' }, `${m.entregues} entregues`),
          el('span', { class: `chip ${m.falhas ? 'atencao' : ''}` }, `${m.falhas} insucessos`),
          m.semBaixa ? el('span', { class: 'chip erro' }, `${m.semBaixa} sem baixa`) : null,
          m.faltaDevolver ? el('span', { class: 'chip erro', title: 'Insucessos da semana que não voltaram para a agência (o maior entre o ML e o que ele informou)' }, `falta devolver ${m.faltaDevolver}`) : null,
          el('button', { type: 'button', class: 'chip botao', title: m.notaAjuste || 'Somar ou descontar um valor na semana', onclick: () => ajustarMl(d.semana.inicio, m) }, m.ajuste ? `ajuste ${m.ajuste > 0 ? '+' : ''}${brl(m.ajuste)}` : '+ ajuste'),
          m.aPagar > 0 ? el('button', { type: 'button', class: 'chip botao ok', onclick: () => pagarMl({ motorista: m.motorista }, `${m.motorista}: ${brl(m.aPagar)}`) }, 'Paguei') : null,
          m.pagoAte ? el('button', { type: 'button', class: 'chip botao', title: 'Volta o pagamento anterior', onclick: () => desfazerMl(m.motorista) }, 'Desfazer pagamento') : null),
        el('div', { class: 'etg-ml-dias' }, ...dias.map((x) => {
          const v = m.dias[x] || { levou: 0, entregues: 0, falhas: 0 };
          const futuro = x > d.hoje;
          const pago = Boolean(v.pago);
          const inf = v.informados;
          return el('button', { type: 'button', class: `etg-ml-dia${v.editado ? ' editado' : ''}${futuro ? ' futuro' : ''}${pago ? ' pago' : ''}`, disabled: futuro, title: v.editado ? `Editado à mão${typeof v.editado === 'string' ? `: ${v.editado}` : ''} (ML: ${v.auto.entregues} entregues)` : 'Tocar para corrigir', onclick: () => editarDiaMl(x, m.motorista, v) },
            el('small', {}, `${DS[new Date(x + 'T12:00:00Z').getUTCDay()]} ${dm(x)}`),
            el('b', {}, v.levou || v.editado ? String(v.entregues) : '–'),
            el('span', { class: 'nota' }, v.falhas || (inf !== null && inf !== undefined) ? `${v.falhas} ins.${inf !== null && inf !== undefined ? (inf === v.falhas ? ' ✓' : ` ≠ ${inf}`) : ''}` : ''));
        }))));
      $('#etg-ml').replaceChildren(...(cartoes.length ? cartoes : [el('p', { class: 'nota' }, 'Nenhuma rota do Mercado Livre nesta semana ainda.')]));
      $('#etg-ml-total').textContent = brl(d.total);
      $('#etg-ml-pagar-todos').hidden = !(d.total > 0);
      if (!$('#etg-ml-dia').value) $('#etg-ml-dia').value = d.hoje >= d.semana.inicio && d.hoje <= d.semana.fim ? d.hoje : d.semana.fim;
      carregarMlConf();
      carregarRetorno();
    } catch (e) { aviso(e.message); }
  }
  async function carregarRetorno() {
    let dias; try { dias = await api('/entregas/ml/retorno'); } catch { return; }
    const box = $('#etg-ml-retorno');
    if (!dias.length) { box.replaceChildren(el('p', { class: 'nota' }, 'Nenhuma rota do Mercado Livre nos últimos 7 dias.')); return; }
    box.replaceChildren(...dias.map((d) => el('article', { class: `etg-ret-dia${d.faltamDia ? ' falta' : ''}` },
      el('header', {}, el('strong', {}, `${DS[new Date(d.dia + 'T12:00:00Z').getUTCDay()]} ${dm(d.dia)}${d.hoje ? ' · hoje (rota em andamento)' : ''}`),
        el('span', { class: `chip ${d.faltamDia ? 'erro' : 'ok'}` }, d.faltamDia ? `falta devolver ${d.faltamDia}` : 'tudo certo')),
      el('ul', {}, d.motoristas.map((m) => el('li', {},
        el('b', {}, m.motorista),
        el('span', {}, ` · ${m.entregues} entregues · ${m.falhas} insucesso${m.falhas === 1 ? '' : 's'} no ML`),
        el('span', { class: m.informados === null ? 'nota' : m.confere ? 'ok-txt' : 'erro-txt' }, m.informados === null ? ' · não informou no link' : ` · informou ${m.informados}${m.confere ? '' : ' (diferente)'}`),
        m.falhas ? el('span', {}, m.voltaram === null ? ' · voltaram: ver o dia' : ` · voltaram ${m.voltaram}${m.entreguesDepois ? ` · ${m.entreguesDepois} entregue(s) depois` : ''}`) : null,
        m.faltam ? el('span', { class: 'erro-txt' }, ` · falta devolver ${m.faltam}`) : null))),
      d.codigos.length ? el('p', { class: 'nota' }, `Voltaram para a agência${d.semDono ? ' (mais de um motorista com falha nesse dia)' : ''}: `, ...d.codigos.map((c) => el('code', {}, c + ' '))) : null)));
  }
  // "Paguei": zera o que o motorista tinha a receber até hoje (os pacotes continuam no histórico).
  async function pagarMl(alvo, texto) {
    if (!confirm(`Marcar como pago até hoje?\n${texto}\n\nO "a pagar" zera e recomeça a contar a partir de amanhã. Dá para desfazer.`)) return;
    try { await api('/entregas/ml/pagar', { method: 'POST', body: alvo }); carregarMl(); } catch (e) { aviso(e.message); }
  }
  async function desfazerMl(motorista) {
    if (!confirm(`Desfazer o último pagamento de ${motorista}?`)) return;
    try { await api('/entregas/ml/desfazer-pagamento', { method: 'POST', body: { motorista } }); carregarMl(); } catch (e) { aviso(e.message); }
  }
  async function editarDiaMl(dia, motorista, v) {
    const e = prompt(`${motorista} · ${dm(dia)}\nQuantos ENTREGUES? (vazio = voltar ao automático do ML)`, String(v.entregues));
    if (e === null) return;
    try {
      if (e.trim() === '') { await api('/entregas/ml/dia', { method: 'PUT', body: { dia, motorista, limpar: true } }); return carregarMl(); }
      const f = prompt('Quantos INSUCESSOS?', String(v.falhas)); if (f === null) return;
      const nota = prompt('Motivo da correção (opcional):', typeof v.editado === 'string' ? v.editado : '') || '';
      await api('/entregas/ml/dia', { method: 'PUT', body: { dia, motorista, entregues: Number(e), falhas: Number(f), nota } });
      carregarMl();
    } catch (x) { aviso(x.message); }
  }
  async function carregarMlConf() {
    try {
      const c = await api(`/entregas/ml/conferencia?dia=${$('#etg-ml-dia').value}`);
      const bloco = (t, itens, fmt, vazio) => el('div', { class: 'etg-grupo' }, el('h4', {}, `${t} (${itens.length})`),
        itens.length ? el('ul', {}, ...itens.map(fmt)) : el('p', { class: 'nota' }, vazio));
      const linhas = c.rotas.map((r) => el('div', { class: 'etg-ml-conf-linha' },
        el('strong', {}, r.motorista),
        el('span', {}, `${r.entregues} entregues · ${r.falhas} insucessos no ML${r.status === 'close' ? '' : ' · rota aberta'}`),
        el('span', { class: `chip ${r.confere === null ? '' : r.confere ? 'ok' : 'erro'}` }, r.informados === null ? 'motorista não informou' : r.confere ? `informou ${r.informados} ✓` : `informou ${r.informados} ≠ ML ${r.falhas}`),
        r.editado ? el('span', { class: 'chip' }, `editado: ${r.editado.entregues} entregues`) : null));
      $('#etg-ml-conf').replaceChildren(
        ...(linhas.length ? linhas : [el('p', { class: 'nota' }, 'Nenhuma rota neste dia.')]),
        bloco('Sem baixa (cobrar do motorista)', c.semBaixa, (x) => el('li', {}, el('code', {}, `#${x.unidade}`), ` · ${x.motorista}`), 'Todos os pacotes tiveram baixa.'),
        bloco('Insucessos: de quem e o que aconteceu', c.falhas, (x) => el('li', {}, el('code', {}, `#${x.unidade}`), ` · ${x.motorista} · ${x.destino}`), 'Nenhum insucesso.'));
    } catch (e) { aviso(e.message); }
  }
  $('#etg-ml-dia').addEventListener('change', carregarMlConf);
  async function ajustarMl(sem, m) {
    const v = prompt(`Ajuste para ${m.motorista} nesta semana (ex.: 10 para somar, -5 para descontar, 0 para tirar):`, m.ajuste ? String(m.ajuste).replace('.', ',') : '');
    if (v === null) return;
    const nota = prompt('Motivo do ajuste (opcional):', m.notaAjuste || '') || '';
    try { await api('/entregas/ml/ajuste', { method: 'PUT', body: { semana: sem, motorista: m.motorista, valor: Number(String(v).replace(',', '.')) || 0, nota } }); carregarMl(); } catch (e) { aviso(e.message); }
  }
  for (const id of ['#etg-ml-ativo', '#etg-ml-ligado', '#etg-ml-aviso']) {
    $(id).addEventListener('change', async () => {
      try { await api('/entregas/ml/config', { method: 'PUT', body: { ativo: $('#etg-ml-ativo').checked, relatorio: $('#etg-ml-ligado').checked, aviso: $('#etg-ml-aviso').checked } }); carregarMl(); } catch (e) { aviso(e.message); }
    });
  }

  async function carregarConferencia() {
    try { desenharConferencia(await api(`/entregas/conferencia?dia=${$('#etg-dia').value}`)); } catch (e) { aviso(e.message); }
  }

  function desenharPessoas(lista) {
    $('#etg-pessoas').replaceChildren(...(lista.length ? lista.map((p) => el('div', { class: 'etg-pessoa' },
      el('strong', {}, p.nome, p.ativo ? '' : ' (pausado)', p.ml ? el('span', { class: 'chip ok', title: `No Mercado Livre: ${p.ml}` }, 'ML') : ''),
      el('code', {}, linkDe(p)),
      el('button', { type: 'button', class: 'botao-secundario', onclick: () => copiar(linkDe(p), p.nome) }, 'Copiar link'),
      el('a', { class: 'botao-secundario', href: `https://wa.me/?text=${encodeURIComponent(p.ml ? `Oi, ${p.nome}! Este é o seu link da GoBox. Nele você vê quanto entregou e quanto vai receber na semana (vem sozinho do Mercado Livre). No fim do dia, coloque só a quantidade de insucessos: ${linkDe(p)}` : `Oi, ${p.nome}! Este é o seu link da rota GoBox. Bipe os pacotes que você levar e marque entregue ou voltou: ${linkDe(p)}`)}`, target: '_blank', rel: 'noopener' }, 'WhatsApp'),
      el('button', { type: 'button', class: 'botao-texto', onclick: () => acao(() => api(`/entregas/pessoas/${p.id}`, { method: 'PUT', body: { ativo: !p.ativo } })) }, p.ativo ? 'Pausar' : 'Reativar'),
      el('button', { type: 'button', class: 'botao-texto', onclick: () => { if (confirm(`Gerar um link novo para ${p.nome}? O antigo para de funcionar.`)) acao(() => api(`/entregas/pessoas/${p.id}/link`, { method: 'POST' })); } }, 'Novo link'),
      el('button', { type: 'button', class: 'botao-texto', onclick: () => { if (confirm(`Excluir ${p.nome}? O que ele já registrou continua nas semanas.`)) acao(() => api(`/entregas/pessoas/${p.id}`, { method: 'DELETE' })); } }, 'Excluir')))
      : [el('p', { class: 'nota' }, 'Os motoristas do Mercado Livre aparecem aqui sozinhos, com o link pronto. Adicione acima só quem não está no ML.')]));
  }
  async function copiar(txt, nome) {
    try { await navigator.clipboard.writeText(txt); aviso(`Link de ${nome} copiado.`); } catch { prompt('Copie o link:', txt); }
  }
  async function acao(fn) { try { await fn(); await carregar(); } catch (e) { aviso(e.message); } }
  function pagar(id, pago) { acao(() => api('/entregas/pago', { method: 'PUT', body: { semana, id, pago } })); }

  $('#etg-ant').addEventListener('click', () => { semana = somarDias(semana, -7); $('#etg-dia').value = ''; carregar(); });
  $('#etg-prox').addEventListener('click', () => { semana = somarDias(semana, 7); $('#etg-dia').value = ''; carregar(); });
  $('#etg-dia').addEventListener('change', carregarConferencia);
  $('#etg-valor').addEventListener('change', () => acao(() => api('/entregas/config', { method: 'PUT', body: { valorPacote: $('#etg-valor').value } })));
  $('#etg-valor-dom').addEventListener('change', () => acao(() => api('/entregas/config', { method: 'PUT', body: { valorDomingo: $('#etg-valor-dom').value } })));
  $('#etg-nova').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const nome = $('#etg-nome').value.trim();
    if (!nome) return;
    acao(async () => { const p = await api('/entregas/pessoas', { method: 'POST', body: { nome } }); $('#etg-nome').value = ''; await copiar(linkDe(p), p.nome); });
  });

  // Devolução por QR Code: link dos entregadores e entrada no Mercado Livre.
  function desenharAuto(d) {
    const link = location.origin + d.caminho; $('#etg-auto-link').textContent = link; $('#etg-auto-abrir').href = d.caminho;
    $('#etg-auto-copiar').onclick = () => copiar(link, 'devolução');
    $('#etg-auto-zap').href = `https://wa.me/?text=${encodeURIComponent(`Para devolver pacotes na GoBox: abra este link em um celular, leia o QR do aplicativo do Mercado Livre do entregador e depois leia cada pacote. No fim, toque em Terminar e entregue os pacotes no balcão. ${link}`)}`;
    $('#etg-auto-ativo').checked = d.ativo; $('#etg-auto-modo').value = d.modo;
    $('#etg-auto-nota').textContent = d.modo === 'desligada' ? 'As leituras ficam registradas aqui e você recebe os pacotes no aplicativo do Mercado Livre como hoje.'
      : `O servidor digita os códigos no leitor do Mercado Livre com a conta da agência.${d.botaoFinal ? ` No fim, toca sozinho em "${d.botaoFinal}".` : ' Na primeira devolução, leia você mesmo e toque no botão final que aparecer: o sistema aprende qual é.'}${d.modo === 'todos' ? ' Atenção: o pacote entra no nome da agência na hora em que o entregador lê. Confira se ele deixou o pacote no balcão.' : ''}`;
    $('#etg-auto-final').hidden = !d.botaoFinal; $('#etg-auto-diario').hidden = !d.diario.length;
    $('#etg-auto-lista').replaceChildren(...d.diario.map((x) => el('li', {}, `${new Date(x.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${x.motorista || ''} · ${x.etapa}${x.codigo ? ` ${x.codigo}` : ''}${x.botao ? ` "${x.botao}"` : ''}: ${x.novo || (x.mudou === false ? 'sem resposta' : (x.texto || '').slice(0, 160))}`)));
  }
  const autoAcao = async (fn) => { try { desenharAuto(await fn()); } catch (e) { aviso(e.message); } };
  const carregarAuto = () => autoAcao(() => api('/entregas/devolucao'));
  $('#etg-auto-ativo').addEventListener('change', () => autoAcao(() => api('/entregas/devolucao', { method: 'PUT', body: { ativo: $('#etg-auto-ativo').checked } })));
  $('#etg-auto-modo').addEventListener('change', () => autoAcao(() => api('/entregas/devolucao', { method: 'PUT', body: { modo: $('#etg-auto-modo').value } })));
  $('#etg-auto-final').addEventListener('click', () => autoAcao(() => api('/entregas/devolucao', { method: 'PUT', body: { botaoFinal: null } })));
  $('#etg-auto-novo').addEventListener('click', () => { if (confirm('Trocar o link de devolução? O atual para de funcionar para todos os entregadores.')) autoAcao(() => api('/entregas/devolucao/link', { method: 'POST' })); });

  window.goboxEntregas = {
    abrir() { carregar(); carregarAuto(); clearInterval(timer); timer = setInterval(() => { if (!document.hidden) carregar(); }, 60_000); },
    fechar() { clearInterval(timer); }
  };
}());
