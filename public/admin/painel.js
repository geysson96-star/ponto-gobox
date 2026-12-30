'use strict';
// Telas novas do painel: Visão geral, Entregadores e Integrações e ajustes › Site público.
// Também cuida dos contadores do menu e de esconder itens do menu.
(function () {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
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
    if (r.status === 401) { location.reload(); throw new Error('Sessão expirada.'); }
    if (!r.ok) throw new Error(d.erro || 'Não consegui carregar agora. Tente de novo.');
    return d;
  }
  const num = (n) => Number(n || 0).toLocaleString('pt-BR');
  const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const ir = (aba) => () => window.goboxTrocarAba && window.goboxTrocarAba(aba);
  const quando = (iso) => {
    if (!iso) return 'nunca';
    const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (min < 1) return 'agora';
    if (min < 60) return `há ${min} min`;
    const h = Math.round(min / 60);
    return h < 24 ? `há ${h} h` : new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  };
  function aviso(id, msg) { const a = $(id); if (!a) return; a.textContent = msg || ''; a.hidden = !msg; }
  // Sacas: o aviso vermelho some quando você abre a aba e só volta com uma falha nova.
  function falhasSacas(s) {
    let visto = null; try { visto = localStorage.getItem('gobox-sacas-visto'); } catch { /* sem memória */ }
    return s.ultimaFalha && s.ultimaFalha !== visto ? s.falhas : 0;
  }
  function contador(aba, n) {
    const c = $(`#contador-${aba}`);
    if (!c) return;
    c.textContent = n > 99 ? '99+' : String(n || '');
    c.hidden = !n;
  }

  // ================= Visão geral =================
  let vgTimer = null;
  function cartao(titulo, valor, detalhe, aba, extra) {
    return el('button', { type: 'button', class: `vg-cartao${extra ? ` ${extra}` : ''}`, onclick: ir(aba) },
      el('span', { class: 'vg-titulo' }, titulo),
      el('span', { class: 'vg-valor' }, valor),
      el('span', { class: 'vg-detalhe' }, detalhe));
  }
  function oculto() { try { return localStorage.getItem('gobox-fin-oculto') === '1'; } catch { return false; } }

  async function carregarInicio() {
    try {
      const d = await api('/visao-geral');
      aviso('#vg-aviso', '');
      $('#vg-data').textContent = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
      const pf = d.pacotes.porFonte;
      const nomes = { shopee: 'Shopee', ml: 'ML', correios: 'Correios' };
      $('#vg-cartoes').replaceChildren(
        cartao('Pacotes na agência', num(d.pacotes.total), Object.keys(nomes).map((k) => `${nomes[k]} ${num(pf[k])}`).join(' · '), 'pacotes'),
        cartao('Pesquisas no site hoje', num(d.acessos.consultas), `${num(d.acessos.visitantes)} pessoas · ${num(d.acessos.encontrados)} encontradas`, 'acessos'),
        cartao('Faturamento do mês', d.faturamento ? (oculto() ? 'R$ ••••••' : brl(d.faturamento.total)) : '—', d.faturamento ? `${num(d.faturamento.pacotes)} pacotes` : 'sem dados', 'financeiro'),
        cartao('Entregadores', num(d.entregadores.aprovado), d.entregadores.pendente ? `${num(d.entregadores.pendente)} aguardando aceite` : 'na equipe', 'motoboys', d.entregadores.pendente ? 'destaque' : '')
      );
      const itens = [];
      for (const f of d.fontes) {
        if (f.situacao === 'falhou') itens.push(['perigo', `${f.nome}: a última atualização falhou`, 'Ver pacotes', 'pacotes']);
        else if (f.situacao === 'desatualizado') itens.push(['alerta', `${f.nome} sem atualizar ${quando(f.ultima)}`, 'Ver pacotes', 'pacotes']);
        else if (f.situacao === 'sem_dados') itens.push(['alerta', `${f.nome} ainda sem dados. Veja se o portal está logado no navegador do S23.`, 'Integrações', 'configuracoes']);
        if (f.pendentes) itens.push(['alerta', `${f.nome}: importação aguardando sua confirmação`, 'Revisar', 'importacoes']);
      }
      if (d.entregadores.pendente) itens.push(['alerta', `${d.entregadores.pendente} cadastro(s) de entregador aguardando aceite`, 'Entregadores', 'motoboys']);
      if (d.sacas.falhas) itens.push(['perigo', `${d.sacas.falhas} aviso(s) de sacas falharam no envio`, 'Avisos nos grupos', 'sacas']);
      if (d.sacas.envios) itens.push(['ok', `${d.sacas.envios} envio(s) de sacas hoje${d.sacas.envioLigado ? '' : ' (aviso em modo teste)'}`, 'Avisos nos grupos', 'sacas']);
      const art = { Correios: 'dos', Shopee: 'da' };
      for (const e of d.notasParaEmitir) itens.push(['alerta', `Nota fiscal ${art[e] || 'do'} ${e} pronta para emitir`, 'Notas fiscais', 'notas']);
      if (d.persistencia === false) itens.push(['perigo', 'Cópia de segurança no Firebase desligada: os dados se perdem se o servidor reiniciar', 'Integrações', 'configuracoes']);
      // O que precisa de atenção no servidor (portais, WhatsApp, bateria, serviços) aparece aqui também.
      let srv = null; try { srv = await api('/servidor'); } catch { /* sem leitura agora */ }
      if (srv) {
        const doPortal = itens.filter((i) => i[3] === 'pacotes' || i[3] === 'configuracoes').length; if (doPortal) for (let k = itens.length - 1; k >= 0; k -= 1) if (itens[k][3] === 'pacotes' || (itens[k][3] === 'configuracoes' && /portal/.test(itens[k][1]))) itens.splice(k, 1);
        itens.unshift(...window.goboxServidor.problemas(srv).map((p) => ['perigo', p.nome, p.botao || null, p.link ? (p.link === '/admin/whatsapp.html' ? 'whatsapp' : p.link) : p.ver ? `servidor/ver=${p.ver}` : 'servidor']));
      }
      if (d.senhas && d.senhas.trocar) itens.push(['alerta', `${d.senhas.trocar} ${d.senhas.trocar === 1 ? 'senha precisa' : 'senhas precisam'} ser trocada${d.senhas.trocar === 1 ? '' : 's'}`, 'Central de senhas', 'senhas']);
      if (!itens.length) itens.push(['ok', 'Tudo em dia por aqui.', null, null]);
      $('#vg-lista').replaceChildren(...itens.map(([tipo, texto, rotulo, aba]) => el('li', { class: `vg-item ${tipo}` },
        el('span', { class: 'vg-ponto', 'aria-hidden': 'true' }), el('span', null, texto),
        rotulo ? el('button', { type: 'button', class: 'botao-texto', onclick: /^https:/.test(aba) ? () => window.open(aba, '_blank', 'noopener') : ir(aba) }, rotulo) : null)));
      contador('senhas', d.senhas ? d.senhas.trocar : 0);
      $('#vg-hora').textContent = `Atualizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
      contador('motoboys', d.entregadores.pendente);
      contador('sacas', falhasSacas(d.sacas));
    } catch (e) { aviso('#vg-aviso', e.message); }
  }
  $('#vg-atualizar')?.addEventListener('click', carregarInicio);
  window.goboxInicio = {
    abrir() { carregarInicio(); clearInterval(vgTimer); vgTimer = setInterval(carregarInicio, 60_000); },
    fechar() { clearInterval(vgTimer); vgTimer = null; }
  };

  // ================= Entregadores =================
  const DN = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const ORDEM = [1, 2, 3, 4, 5, 6, 0];
  const FUNCAO = { entregador: 'Entregador', coletador: 'Coletador', ambos: 'Entregador e coletador' };
  let ent = null;
  let entFiltro = 'pendente';

  const telefone = (d) => (d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`);
  function diasDe(c) {
    const por = {};
    for (const h of c.horarios || []) { const [d, t] = h.split('-'); (por[d] = por[d] || []).push(t[0]); }
    return ORDEM.map((i) => DN[i]).filter((d) => por[d]).map((d) => `${d} (${por[d].join('')})`).join(' · ');
  }
  function estrelas(c) {
    const box = el('div', { class: 'estrelas', role: 'radiogroup', 'aria-label': 'Nota' });
    for (let i = 1; i <= 5; i++) {
      box.append(el('button', {
        type: 'button', class: i <= (c.nota || 0) ? 'on' : '', 'aria-label': `${i} de 5`, title: `${i} de 5`,
        onclick: () => mudar(c, { nota: c.nota === i ? 0 : i })
      }, '★'));
    }
    return box;
  }
  async function mudar(c, patch) {
    try { const r = await api(`/entregadores/${encodeURIComponent(c.id)}`, { method: 'PUT', body: patch }); Object.assign(c, r.cadastro); desenharEnt(); }
    catch (e) { aviso('#ent-aviso', e.message); }
  }
  async function excluir(c) {
    if (!confirm(`Excluir o cadastro de ${c.nome}? Não dá para desfazer.`)) return;
    try { await api(`/entregadores/${encodeURIComponent(c.id)}`, { method: 'DELETE' }); ent.cadastros = ent.cadastros.filter((x) => x.id !== c.id); desenharEnt(); }
    catch (e) { aviso('#ent-aviso', e.message); }
  }
  function cartaoEnt(c) {
    const nomeServ = Object.fromEntries(ent.config.servicos.map((s) => [s.id, s]));
    const zap = `https://wa.me/55${c.whatsapp}?text=${encodeURIComponent(`Olá, ${c.nome.split(' ')[0]}! Aqui é da GoBox, sobre o seu cadastro de entregador.`)}`;
    const acoes = [];
    if (c.situacao !== 'aprovado') acoes.push(el('button', { type: 'button', class: 'botao-principal botao-pequeno', onclick: () => mudar(c, { situacao: 'aprovado' }) }, 'Aceitar'));
    if (c.situacao !== 'recusado') acoes.push(el('button', { type: 'button', class: 'botao-secundario botao-pequeno', onclick: () => mudar(c, { situacao: 'recusado' }) }, c.situacao === 'aprovado' ? 'Tirar da equipe' : 'Recusar'));
    if (c.situacao === 'recusado') acoes.push(el('button', { type: 'button', class: 'botao-secundario botao-pequeno', onclick: () => mudar(c, { situacao: 'pendente' }) }, 'Voltar para análise'));
    acoes.push(el('a', { class: 'botao-zap botao-pequeno', href: zap, target: '_blank', rel: 'noopener' }, 'WhatsApp'));
    acoes.push(el('button', { type: 'button', class: 'botao-texto perigo', onclick: () => excluir(c) }, 'Excluir'));
    const anot = el('input', { class: 'ent-anotacao', maxlength: '300', placeholder: 'Anotação interna (ex.: conhece os povoados)', value: c.anotacao || '' });
    anot.addEventListener('change', () => mudar(c, { anotacao: anot.value }));
    return el('article', { class: 'ent-cartao' },
      el('div', { class: 'ent-topo' },
        el('div', null, el('h3', null, c.nome), el('span', { class: 'nota' }, `${FUNCAO[c.funcao] || 'Entregador'} · ${telefone(c.whatsapp)} · desde ${new Date(c.criadoEm).toLocaleDateString('pt-BR')}`)),
        c.situacao === 'aprovado' ? estrelas(c) : null),
      el('div', { class: 'ent-servicos' }, (c.servicos || []).map((id) => el('span', { class: 'ent-chip', title: nomeServ[id] && nomeServ[id].valor ? nomeServ[id].valor : '' }, nomeServ[id] ? nomeServ[id].nome : id))),
      el('dl', { class: 'ent-dados' },
        el('dt', null, 'E-mail'), el('dd', null, c.email ? el('a', { href: `mailto:${c.email}` }, c.email) : 'não informado'),
        el('dt', null, 'Disponível'), el('dd', null, diasDe(c) || '—'),
        c.experiencia ? [el('dt', null, 'Experiência'), el('dd', null, c.experiencia)] : null,
        (c.apps || []).length ? [el('dt', null, 'Já rodou em'), el('dd', null, c.apps.join(', '))] : null,
        c.obs ? [el('dt', null, 'Observação'), el('dd', null, c.obs)] : null),
      anot,
      el('div', { class: 'ent-acoes' }, acoes));
  }
  function desenharEnt() {
    if (!ent) return;
    const serv = $('#ent-servico').value;
    const cont = { pendente: 0, aprovado: 0, recusado: 0 };
    for (const c of ent.cadastros) cont[c.situacao] = (cont[c.situacao] || 0) + 1;
    for (const k of Object.keys(cont)) $(`#ent-n-${k}`).textContent = cont[k] ? `(${cont[k]})` : '';
    contador('motoboys', cont.pendente);
    for (const b of $$('[data-ent]')) { if (b.dataset.ent === entFiltro) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
    let lista = ent.cadastros.filter((c) => c.situacao === entFiltro && (!serv || (c.servicos || []).includes(serv)));
    // Com um serviço escolhido, os melhores primeiro (nota, depois quem tem mais horários).
    if (serv || entFiltro === 'aprovado') lista = lista.slice().sort((a, b) => (b.nota || 0) - (a.nota || 0) || (b.horarios || []).length - (a.horarios || []).length);
    const vazio = { pendente: 'Nenhum cadastro aguardando aceite.', aprovado: 'Ninguém na equipe ainda. Aceite um cadastro para ele aparecer aqui.', recusado: 'Nenhum cadastro recusado.' };
    $('#ent-lista').replaceChildren(...(lista.length ? lista.map(cartaoEnt) : [el('p', { class: 'vazio' }, vazio[entFiltro])]));
  }
  async function carregarEnt() {
    try {
      ent = await api('/entregadores');
      fetch('/api/site').then((r) => r.json()).then((x) => { $('#ent-desligado').hidden = !x.abas || x.abas.entregador !== false; }).catch(() => {});
      aviso('#ent-aviso', '');
      const sel = $('#ent-servico'); const atual = sel.value;
      sel.replaceChildren(el('option', { value: '' }, 'Todos'), ...ent.config.servicos.map((s) => el('option', { value: s.id }, s.nome)));
      sel.value = atual;
      desenharEnt();
    } catch (e) { aviso('#ent-aviso', e.message); }
  }
  for (const b of $$('[data-ent]')) b.addEventListener('click', () => { entFiltro = b.dataset.ent; desenharEnt(); });
  $('#ent-servico')?.addEventListener('change', desenharEnt);

  // Serviços e valores
  function linhaServico(s) {
    const dias = el('div', { class: 'ent-dias' }, ORDEM.map((i) => el('label', { class: 'dia' },
      el('input', { type: 'checkbox', value: String(i), checked: (s.dias || []).includes(i) }), el('span', null, DN[i]))));
    return el('fieldset', { class: 'ent-servico-cfg', 'data-id': s.id },
      el('div', { class: 'linha-2' },
        el('label', { class: 'campo' }, 'Nome', el('input', { name: 'nome', value: s.nome, maxlength: '60' })),
        el('label', { class: 'campo' }, 'Valor (só no painel)', el('input', { name: 'valor', value: s.valor || '', maxlength: '80', placeholder: 'Ex.: R$ 1,50 por pacote' }))),
      el('label', { class: 'campo' }, 'Descrição', el('input', { name: 'desc', value: s.desc || '', maxlength: '240' })),
      el('div', { class: 'linha-2' },
        el('label', { class: 'campo' }, 'Para', el('select', { name: 'para' }, ['Entregador', 'Coletador'].map((p) => el('option', { value: p, selected: s.para === p }, p)))),
        el('label', { class: 'campo' }, 'Observação dos dias', el('input', { name: 'obs', value: s.obs || '', maxlength: '80' }))),
      dias);
  }
  $('#ent-config-abrir')?.addEventListener('click', () => {
    if (!ent) return;
    $('#ent-config-servicos').replaceChildren(...ent.config.servicos.map(linhaServico));
    $('#ent-pag-titulo').value = ent.config.pagamento.titulo || '';
    $('#ent-pag-texto').value = ent.config.pagamento.texto || '';
    $('#ent-config-msg').textContent = '';
    $('#ent-config').showModal();
  });
  $('#ent-config-fechar')?.addEventListener('click', () => $('#ent-config').close());
  $('#ent-config-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const servicos = $$('#ent-config-servicos fieldset').map((f) => ({
      id: f.dataset.id,
      nome: f.querySelector('[name=nome]').value, valor: f.querySelector('[name=valor]').value,
      desc: f.querySelector('[name=desc]').value, para: f.querySelector('[name=para]').value, obs: f.querySelector('[name=obs]').value,
      dias: Array.from(f.querySelectorAll('.ent-dias input:checked')).map((i) => Number(i.value))
    }));
    try {
      const r = await api('/entregadores/config', { method: 'PUT', body: { servicos, pagamento: { titulo: $('#ent-pag-titulo').value, texto: $('#ent-pag-texto').value } } });
      ent.config = r.config;
      $('#ent-config-msg').textContent = 'Salvo. A página pública já mostra os dias novos.';
      desenharEnt();
    } catch (e) { $('#ent-config-msg').textContent = e.message; }
  });
  window.goboxEntregadores = { abrir: carregarEnt, fechar() {} };

  // ================= Site público e menu =================
  // Os nomes vêm do próprio menu. Configurações fica sempre à vista: é por ela que se mostra de novo o que foi escondido.
  const NOMES_MENU = Object.fromEntries($$('.item-menu[data-aba]').filter((b) => b.dataset.aba !== 'ajustes').map((b) => [b.dataset.aba, (b.querySelector('span') || b).textContent.trim()]));
  // Entregas desligadas: o grupo "Entregas" sai do menu; o botão para religar fica em Configurações.
  let deliveries = true;
  const DAS_ENTREGAS = ['entregas', 'monitoramento', 'motoboys'];
  function desenharDeliveries() {
    for (const c of $$('[data-deliveries]')) {
      const chave = el('input', { type: 'checkbox', 'aria-label': 'Ligar ou desligar os deliveries' }); chave.checked = deliveries;
      chave.addEventListener('change', async () => {
        const sim = chave.checked;
        if (!sim && !confirm('Desligar os deliveries?\n\nPara: links e aplicativo dos entregadores, mensagens de sacas no grupo Delivery, relatórios de rota e cadastro de novos entregadores.\n\nAs mensagens da Next continuam. O histórico e os pagamentos ficam guardados. Você pode religar aqui quando quiser.')) { chave.checked = true; return; }
        chave.disabled = true;
        try { const { ajustes: a } = await api('/site', { method: 'PUT', body: { deliveries: sim } }); aplicarMenu(a.menuOculto, a.deliveries); if (!sim) window.goboxTrocarAba('ajustes'); }
        catch (e) { chave.checked = !sim; alert(e.message); }
        chave.disabled = false;
      });
      c.replaceChildren(el('label', { class: 'fin-chave' }, chave, el('span', { class: 'fin-chave-trilho', 'aria-hidden': 'true' })),
        el('div', null, el('strong', null, deliveries ? 'Deliveries ligados' : 'Deliveries desligados'),
          el('p', { class: 'nota' }, deliveries ? 'Desligue se parar com as entregas do Mercado Livre: some do painel e do celular da equipe tudo o que é dos entregadores. As mensagens da Next continuam.' : 'Os links, o aplicativo, as mensagens do grupo Delivery e o menu Entregas estão parados. As mensagens da Next continuam. Ligue para voltar tudo como era.')));
    }
  }
  function aplicarMenu(ocultos, comEntregas) {
    if (comEntregas !== undefined) deliveries = comEntregas;
    ocultos = deliveries ? ocultos : [...(ocultos || []), ...DAS_ENTREGAS];
    desenharDeliveries();
    for (const b of $$('.item-menu')) b.hidden = (ocultos || []).includes(b.dataset.aba);
    for (const g of $$('.grupo-menu')) g.hidden = !g.querySelector('.item-menu:not([hidden])');
    for (const r of $$('.menu-rotulo')) { let n = r.nextElementSibling; let tem = false; while (n && !n.matches('.menu-rotulo')) { tem = tem || !n.hidden; n = n.nextElementSibling; } r.hidden = !tem; }
  }
  function campo(nome) { return $(`#site-form [name="${nome}"]`); }
  function mostrarFechados(a) {
    campo('fechados.feriados').checked = a.fechados.feriados; campo('fechados.linhas').value = a.fechados.linhas.join('\n');
    $('#site-fechados').replaceChildren(...a.fechados.proximos.map((p) => el('li', null, el('strong', null, p.motivo), ` ${p.texto}`)));
  }
  async function carregarSite() {
    try {
      const { ajustes: a } = await api('/site');
      campo('aviso.ativo').checked = a.aviso.ativo; campo('aviso.texto').value = a.aviso.texto;
      campo('horario.ativo').checked = a.horario.ativo; campo('horario.linhas').value = a.horario.linhas.join('\n');
      campo('horario.endereco').value = a.horario.endereco; campo('horario.mapa').value = a.horario.mapa;
      mostrarFechados(a);
      campo('whatsapp.ativo').checked = a.whatsapp.ativo; campo('whatsapp.numero').value = a.whatsapp.numero; campo('whatsapp.mensagem').value = a.whatsapp.mensagem;
      campo('abas.frete').checked = a.abas.frete; campo('abas.entregador').checked = a.abas.entregador;
      campo('selos').checked = a.selos; campo('manutencao').checked = a.manutencao;
      $('#site-menu').replaceChildren(...Object.entries(NOMES_MENU).map(([id, nome]) => el('label', { class: 'site-menu-item' },
        el('input', { type: 'checkbox', value: id, checked: !a.menuOculto.includes(id) }), el('span', null, nome))));
      $('#site-msg').textContent = '';
    } catch (e) { $('#site-msg').textContent = e.message; }
  }
  $('#site-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const corpo = {
      aviso: { ativo: campo('aviso.ativo').checked, texto: campo('aviso.texto').value },
      horario: { ativo: campo('horario.ativo').checked, linhas: campo('horario.linhas').value.split('\n'), endereco: campo('horario.endereco').value, mapa: campo('horario.mapa').value.trim() },
      fechados: { feriados: campo('fechados.feriados').checked, linhas: campo('fechados.linhas').value.split('\n') },
      whatsapp: { ativo: campo('whatsapp.ativo').checked, numero: campo('whatsapp.numero').value, mensagem: campo('whatsapp.mensagem').value },
      abas: { frete: campo('abas.frete').checked, entregador: campo('abas.entregador').checked },
      selos: campo('selos').checked, manutencao: campo('manutencao').checked,
      menuOculto: $$('#site-menu input').filter((i) => !i.checked).map((i) => i.value)
    };
    if (corpo.manutencao && !confirm('Ligar o modo manutenção? Os clientes vão ver “Voltamos em instantes” até você desligar.')) return;
    try {
      const { ajustes: a } = await api('/site', { method: 'PUT', body: corpo });
      aplicarMenu(a.menuOculto, a.deliveries); mostrarFechados(a);
      $('#site-msg').textContent = `Salvo às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`;
    } catch (e) { $('#site-msg').textContent = e.message; }
  });
  window.goboxSite = { abrir: carregarSite, fechar() {} };

  // Abrir a aba Avisos nos grupos marca as falhas como vistas.
  document.querySelector('.item-menu[data-aba="sacas"]')?.addEventListener('click', async () => {
    contador('sacas', 0);
    try { const d = await api('/visao-geral'); if (d.sacas.ultimaFalha) localStorage.setItem('gobox-sacas-visto', d.sacas.ultimaFalha); } catch { /* ignora */ }
  });

  // Ao entrar no painel: aplica o menu salvo e os contadores.

  // ================= Acesso dos funcionários =================
  const dataCurta = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'nunca');
  function msgEq(texto, erro) { const m = $('#eq-msg'); m.textContent = texto; m.classList.toggle('erro', Boolean(erro)); }
  function desenharEq(d) {
    $('#eq-situacao').textContent = d.total ? `${d.total} ${d.total === 1 ? 'acesso criado' : 'acessos criados'} · ${d.ativos} ${d.ativos === 1 ? 'ligado' : 'ligados'}` : 'Nenhum acesso criado';
    $('#eq-linhas').replaceChildren(...(d.contas.length ? d.contas.map((c) => {
      const chave = el('input', { type: 'checkbox', 'aria-label': `Ligar ou desligar ${c.nome}` });
      chave.checked = c.ativo;
      chave.addEventListener('change', async () => {
        try { desenharEq(await api(`/equipe-acesso/${c.id}`, { method: 'PUT', body: { ativo: chave.checked } })); msgEq(chave.checked ? `${c.nome} ligado.` : `${c.nome} desligado: saiu de todos os aparelhos.`); }
        catch (e) { chave.checked = !chave.checked; msgEq(e.message, true); }
      });
      return el('tr', { class: c.ativo ? null : 'eq-desligado' },
        el('td', {}, el('strong', {}, c.nome)),
        el('td', {}, el('code', {}, c.usuario)),
        el('td', { 'data-t': 'Criado em' }, dataCurta(c.criadoEm)),
        el('td', { 'data-t': 'Último acesso' }, dataCurta(c.ultimoAcesso), c.aparelhos ? el('small', { class: 'nota' }, ` · ${c.aparelhos} ${c.aparelhos === 1 ? 'aparelho' : 'aparelhos'}`) : null),
        el('td', { 'data-t': 'Entradas' }, num(c.entradas)),
        el('td', { 'data-t': 'Ligado' }, el('label', { class: 'fin-chave' }, chave, el('span', { class: 'fin-chave-trilho', 'aria-hidden': 'true' }))),
        el('td', { class: 'eq-acoes' },
          el('button', { type: 'button', class: 'botao-secundario botao-pequeno', onclick: async () => {
            const nova = window.prompt(`Nova senha para "${c.usuario}" (mínimo 6 caracteres). Quem estiver usando esse acesso vai sair.`);
            if (!nova) return;
            try { desenharEq(await api(`/equipe-acesso/${c.id}`, { method: 'PUT', body: { senha: nova } })); msgEq(`Senha de ${c.nome} trocada.`); }
            catch (e) { msgEq(e.message, true); }
          } }, 'Trocar senha'),
          el('button', { type: 'button', class: 'botao-secundario botao-pequeno', onclick: async () => {
            const novo = window.prompt(`Usuário novo no lugar de "${c.usuario}". A senha continua a mesma.`, c.usuario);
            if (!novo || novo === c.usuario) return;
            try { desenharEq(await api(`/equipe-acesso/${c.id}`, { method: 'PUT', body: { usuario: novo } })); msgEq(`Usuário trocado. Entre com ele no notebook.`); }
            catch (e) { msgEq(e.message, true); }
          } }, 'Trocar usuário'),
          el('button', { type: 'button', class: 'botao-secundario botao-pequeno', onclick: async () => {
            if (!window.confirm(`Excluir o acesso "${c.nome}" (${c.usuario})? Quem estiver usando sai na hora.`)) return;
            try { desenharEq(await api(`/equipe-acesso/${c.id}`, { method: 'DELETE' })); msgEq(`Acesso ${c.nome} excluído.`); }
            catch (e) { msgEq(e.message, true); }
          } }, 'Excluir')));
    }) : [el('tr', { class: 'eq-vazio-linha' }, el('td', { colspan: '7' }, 'Nenhum acesso ainda. Crie o primeiro abaixo.'))]));
  }
  async function carregarEq() {
    try { desenharEq(await api('/equipe-acesso')); } catch (e) { msgEq(e.message, true); }
  }
  $('#eq-ver')?.addEventListener('click', () => {
    const i = $('#eq-form [name="eq-chave"]');
    i.type = i.type === 'password' ? 'text' : 'password';
    $('#eq-ver').textContent = i.type === 'password' ? 'Mostrar' : 'Ocultar';
  });
  $('#eq-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const corpo = { nome: f['eq-nome'].value, usuario: f['eq-login'].value, senha: f['eq-chave'].value };
    if (!corpo.usuario.trim()) { msgEq('Escolha um usuário.', true); f['eq-login'].focus(); return; }
    if (corpo.senha.length < 6) { msgEq('A senha precisa ter pelo menos 6 caracteres.', true); f['eq-chave'].focus(); return; }
    msgEq('Criando…');
    try {
      desenharEq(await api('/equipe-acesso', { method: 'POST', body: corpo }));
      msgEq(`Acesso criado. Usuário: ${corpo.usuario.trim().toLowerCase()}. Passe a senha pessoalmente.`);
      f.reset(); f['eq-chave'].type = 'password'; $('#eq-ver').textContent = 'Mostrar';
    } catch (e) { msgEq(e.message, true); }
  });
  // Senha do administrador.
  const msgMs = (texto, erro) => { const m = $('#ms-msg'); m.textContent = texto; m.classList.toggle('erro', Boolean(erro)); };
  const verMs = (mostrar) => { for (const n of ['ms-nova', 'ms-repetida']) $(`#ms-form [name="${n}"]`).type = mostrar ? 'text' : 'password'; $('#ms-ver').textContent = mostrar ? 'Ocultar' : 'Mostrar'; };
  $('#ms-ver')?.addEventListener('click', () => verMs($('#ms-form [name="ms-nova"]').type === 'password'));
  $('#ms-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target; const corpo = { atual: f['ms-atual'].value, nova: f['ms-nova'].value, repetida: f['ms-repetida'].value };
    if (!corpo.atual) { msgMs('Digite a sua senha atual.', true); f['ms-atual'].focus(); return; }
    if (corpo.nova.length < 8) { msgMs('A senha nova precisa ter pelo menos 8 caracteres.', true); f['ms-nova'].focus(); return; }
    if (corpo.nova !== corpo.repetida) { msgMs('As duas senhas novas não são iguais.', true); f['ms-repetida'].focus(); return; }
    const b = f.querySelector('[type=submit]'); b.disabled = true; msgMs('Trocando…');
    try { await api('/minha-senha', { method: 'POST', body: corpo }); f.reset(); verMs(false); msgMs('Senha trocada, aqui e no notebook. Este aparelho continua conectado; os outros vão pedir a senha nova.'); carregarNb(); }
    catch (e) { msgMs(e.message, true); }
    b.disabled = false;
  });
  // Senha do usuário "adm" do notebook com GoBox OS, trocada de longe.
  let relogioNb = null;
  const msgNb = (texto, erro) => { const m = $('#nb-msg'); m.textContent = texto; m.classList.toggle('erro', Boolean(erro)); };
  const haNb = (iso) => { const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 5 ? 'ligado agora' : m < 60 ? `visto há ${m} min` : `visto em ${new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`; };
  // Impressora de etiquetas do notebook: como ela está e o teste de longe.
  function cartaoImpressora(n) {
    const d = document.createElement('div'); d.className = 'nb-impressora'; const p = (t, c) => { const x = document.createElement(c || 'p'); x.textContent = t; return x; };
    const f = (n.impressora || []).find((x) => x.padrao) || (n.impressora || [])[0]; const r = n.impressao;
    d.append(p('Impressora de etiquetas', 'h3'), p(!f ? 'Nenhuma impressora configurada no notebook.' : `${f.fila}: ${f.parada ? `parada${f.motivo ? ` (${f.motivo})` : ''}` : f.espera ? `${f.espera} na fila` : 'pronta'}.`));
    if (n.imprimindo) d.append(p('Pedido enviado. As etiquetas saem em até 2 minutos.')); else if (n.semResposta) d.append(p('O notebook não respondeu ao último teste. Veja se ele está ligado e com internet.'));
    if (r) d.append(p(r.ok ? `${r.texto} Se as duas saíram em branco, o problema é o papel ou a cabeça da impressora. Se só a 1ª saiu em branco, é o sistema.` : r.texto));
    const b = p(n.imprimindo ? 'Imprimindo…' : 'Imprimir 2 etiquetas de teste', 'button'); b.type = 'button'; b.className = 'botao-secundario botao-medio'; b.disabled = n.imprimindo;
    b.addEventListener('click', async () => { b.disabled = true; try { desenharNb(await api(`/notebooks/${n.id}/imprimir`, { method: 'POST' })); msgNb(''); } catch (e) { b.disabled = false; msgNb(e.message, true); } }); d.append(b); return d;
  }
  function desenharNb({ notebooks: todos }) {
    const notebooks = todos.filter((n) => n.autorizado); const novos = todos.filter((n) => !n.autorizado);
    $('#nb-campos').hidden = !notebooks.some((n) => !n.igual && !n.pendente);
    $('#nb-novos').replaceChildren(...novos.map((n) => { const d = document.createElement('div'); d.className = 'nb-novo'; const t = document.createElement('p'); t.textContent = `O notebook ${n.nome} (${n.codigo}) quer se ligar ao painel, ${haNb(n.visto)}. Autorize só se for o da agência.`;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'botao-principal botao-medio'; b.textContent = 'Autorizar'; b.addEventListener('click', async () => { b.disabled = true; try { desenharNb(await api(`/notebooks/${n.id}/autorizar`, { method: 'POST' })); msgNb('Autorizado. Em cerca de 1 minuto o GoBox Equipe dele abre sem pedir login.'); } catch (e) { b.disabled = false; msgNb(e.message, true); } });
      d.append(t, b); return d; }));
    $('#nb-estado').textContent = !todos.length ? 'O notebook ainda não apareceu. Ele entra aqui sozinho, uns 15 minutos depois de ligar com internet.'
      : notebooks.map((n) => `${n.nome} (${n.codigo}), versão ${n.versao}: ${haNb(n.visto)}. ${n.pendente ? 'Recebendo a sua senha do painel, leva uns 2 minutos com ele ligado.' : n.igual ? 'Já usa a mesma senha deste painel.' : n.falhou ? 'A senha não entrou. Use uma de 8 ou mais letras sem acento, números e símbolos comuns.' : 'Ainda usa uma senha diferente. Digite a sua senha do painel para igualar.'}`).join(' ');
    $('#nb-impressora').replaceChildren(...notebooks.filter((n) => parseFloat(n.versao) >= 2.4).map(cartaoImpressora));
    clearTimeout(relogioNb); if (!$('#nb-form').closest('.aba').hidden) relogioNb = setTimeout(carregarNb, notebooks.some((n) => n.imprimindo) ? 8000 : 20000);
  }
  async function carregarNb() { try { desenharNb(await api('/notebooks')); } catch (e) { msgNb(e.message, true); } }
  $('#nb-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault(); const f = ev.target; const b = f.querySelector('[type=submit]'); b.disabled = true; msgNb('Enviando…');
    try { desenharNb(await api('/notebooks/igualar', { method: 'POST', body: { senha: f['nb-senha'].value } })); f['nb-senha'].value = ''; msgNb('Pronto. Com o notebook ligado, em uns 2 minutos ele aceita a mesma senha.'); }
    catch (e) { msgNb(e.message, true); }
    b.disabled = false;
  });
  window.goboxAcessoEquipe = { abrir() { carregarNb(); return carregarEq(); }, fechar() { clearTimeout(relogioNb); } };

  window.addEventListener('gobox:painel', async () => {
    try { const { ajustes: a } = await api('/site'); aplicarMenu(a.menuOculto, a.deliveries); } catch { /* menu completo */ }
    try { const d = await api('/visao-geral'); contador('motoboys', d.entregadores.pendente); contador('sacas', falhasSacas(d.sacas)); contador('senhas', d.senhas ? d.senhas.trocar : 0); window.__goboxUltimaFalhaSacas = d.sacas.ultimaFalha; } catch { /* sem contadores */ }
  });
}());
