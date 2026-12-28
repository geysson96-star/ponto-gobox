'use strict';
// Painel dos Achadinhos do Dia: liga/desliga, abastece ofertas (Shopee automática, planilhas e links), fila e horários.
(function () {
  let trocandoChave = location.hash === '#ach-shopee-form';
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
  async function api(caminho, opcoes = {}) {
    const corpoTexto = typeof opcoes.texto === 'string';
    const r = await fetch('/admin/api' + caminho, {
      method: opcoes.method || 'GET', credentials: 'same-origin',
      headers: corpoTexto ? { 'Content-Type': 'text/plain' } : { 'Content-Type': 'application/json' },
      body: corpoTexto ? opcoes.texto : (opcoes.body ? JSON.stringify(opcoes.body) : undefined)
    });
    if (r.status === 401) { location.href = '/admin/'; throw new Error('login'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.erro || 'Não deu certo agora.');
    return j;
  }
  const aviso = (t) => { const a = $('#ach-aviso'); a.textContent = t || ''; a.hidden = !t; };
  const hora = (v) => (v ? new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Bahia' }) : '—');
  const brl = (v) => (v ? Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '');
  let d = null;

  async function carregar() {
    d = await api('/achadinhos');
    const c = d.config;
    $('#ach-ativo').checked = c.ativo;
    $('#ach-ativo-txt').textContent = c.ativo ? 'Postando' : 'Desligado';
    $('#ach-min').value = c.intervaloMin; $('#ach-max').value = c.intervaloMax;
    $('#ach-inicio').value = c.inicio; $('#ach-fim').value = c.fim; $('#ach-cupons').value = c.cupomCada;
    const lojas = Object.entries(d.porLoja);
    const novas = lojas.reduce((t, [, l]) => t + l.novas, 0);
    $('#ach-status').replaceChildren(
      el('div', { class: 'ach-box' }, el('b', {}, d.postadosHoje), el('span', {}, 'postadas hoje')),
      el('div', { class: 'ach-box' }, el('b', {}, c.ativo ? (d.proximoEm && d.proximoEm > Date.now() ? hora(d.proximoEm).slice(-5) : 'já') : '—'), el('span', {}, c.ativo ? 'próxima postagem' : 'robô desligado')),
      el('div', { class: 'ach-box' }, el('b', {}, novas), el('span', {}, 'ofertas novas na fila')),
      el('div', { class: 'ach-box' }, el('b', {}, lojas.length), el('span', {}, lojas.length ? lojas.map(([n, l]) => `${n} ${l.total}`).join(' · ') : 'nenhuma loja ainda')));
    // Shopee
    const sp = d.shopeeApi;
    $('#ach-shopee-form').hidden = sp.configurada && !trocandoChave; $('#ach-shopee-trocar').hidden = !sp.configurada || trocandoChave;
    $('#ach-shopee-buscar').hidden = !sp.configurada;
    const ub = sp.ultimaBusca;
    $('#ach-shopee-st').textContent = sp.configurada
      ? (ub ? (ub.erro ? `Erro na última busca (${hora(ub.em)}): ${ub.erro}` : `Última busca ${hora(ub.em)}: ${ub.vistas} vistas, ${ub.novas} novas na fila. Busca de novo a cada 3 horas.`) : 'Conectada. A primeira busca sai em instantes.')
      : 'Open API ainda não liberada pela Shopee (opcional). Enquanto isso, as ofertas vêm do portal de afiliados aberto no S23:';
    const st = (b, nome) => (b ? (b.erro ? `${nome}: erro na última busca (${hora(b.em)}): ${b.erro.split('\n')[0]}` : `${nome}: última busca ${hora(b.em)}, ${b.vistas} vistas, ${b.novas} novas na fila.`) : `${nome}: a primeira busca sai em alguns minutos.`);
    $('#ach-shopee-portal-st').textContent = sp.configurada ? '' : st(d.shopeePortalBusca, 'Portal de afiliados');
    $('#ach-ml-st').textContent = `${st(d.mlBusca, 'Mercado Livre')} ${st(d.amazonBusca, 'Amazon (Ofertas do dia)')}`;
    // Fila
    $('#ach-fila').replaceChildren(...(d.fila.length ? d.fila.map((o) => el('li', { class: 'ach-of' },
      o.img ? el('img', { src: o.img, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : el('img', { alt: '' }),
      el('div', { class: 'ach-txt' }, el('b', {}, o.titulo || o.link),
        el('small', {}, el('span', { class: 'ach-tag' }, o.loja), o.desconto ? el('span', { class: 'ach-tag desc' }, `${Math.round(o.desconto)}% OFF`) : null,
          [brl(o.preco), o.vendas ? `${o.vendas >= 1000 ? `${Math.floor(o.vendas / 1000)} mil+` : Math.round(o.vendas)} vendidos` : '', o.comissao ? `comissão ${Math.round(o.comissao)}%` : ''].filter(Boolean).join(' · '))),
      el('button', { type: 'button', class: 'botao secundario', 'aria-label': `Tirar ${o.titulo || 'oferta'} da fila`, onclick: async () => { await api(`/achadinhos/oferta?chave=${encodeURIComponent(o.chave)}`, { method: 'DELETE' }); carregar(); } }, 'Tirar')))
      : [el('li', { class: 'lj-vazio' }, 'Fila vazia: conecte a Shopee ou envie planilhas e links acima.')]));
    // Cupons
    const cb = d.cuponsBusca; const lidos = cb ? [['Amazon', cb.amazon], ['Mercado Livre', cb.ml]].filter(([, x]) => x).map(([n, x]) => `${n} ${x.bons}`).join(', ') : '';
    $('#ach-cupons-st').textContent = `${c.cupomCada ? `Um cupom a cada ${c.cupomCada} ofertas.` : 'Cupons desligados: escolha “um cupom a cada…” em Horários.'} ${cb ? `Última busca ${hora(cb.em)}${lidos ? `: ${lidos}` : ''}.${cb.erros.length ? ` Com erro: ${cb.erros.join(' ')}` : ''}` : 'A primeira busca sai em alguns minutos.'} Busca de novo a cada 4 horas e só usa cupom conferido, com o seu link.`;
    $('#ach-cupons-lista').replaceChildren(...(d.cupons.length ? d.cupons.map((o) => el('li', { class: 'ach-of' },
      o.img ? el('img', { src: o.img, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : el('img', { alt: '' }),
      el('div', { class: 'ach-txt' }, el('b', {}, o.titulo), el('small', {}, el('span', { class: 'ach-tag' }, o.loja),
        [o.produto, o.preco && o.precoDe ? `${brl(o.precoDe)} por ${brl(o.preco)}` : '', o.codigo ? `código ${o.codigo}` : '', o.validade ? `até ${o.validade}` : '', o.postado ? `postado ${hora(o.postado)}` : ''].filter(Boolean).join(' · '))),
      el('button', { type: 'button', class: 'botao secundario', 'aria-label': `Tirar o cupom ${o.titulo}`, onclick: async () => { await api(`/achadinhos/oferta?chave=${encodeURIComponent(o.chave)}`, { method: 'DELETE' }); carregar(); } }, 'Tirar')))
      : [el('li', { class: 'lj-vazio' }, 'Nenhum cupom pronto agora.')]));
    // Últimos
    $('#ach-ultimos').replaceChildren(...(d.ultimos.length ? d.ultimos.map((p) => el('li', { class: p.ok ? '' : 'erro' },
      `${hora(p.em)} · ${p.tipo === 'cupom' ? 'Cupom ' : ''}${p.loja || ''} · ${p.titulo ? p.titulo.slice(0, 70) : p.chave}${p.ok ? '' : ` — falhou: ${p.erro || ''}`}`)) : [el('li', {}, 'Nada postado ainda.')]));
  }

  $('#ach-ml-buscar').addEventListener('click', async (ev) => {
    ev.target.disabled = true; aviso('Buscando no Mercado Livre… leva cerca de 1 minuto.');
    try { const r = await api('/achadinhos/ml/buscar', { method: 'POST' }); aviso(`${r.novas} oferta(s) nova(s) do Mercado Livre na fila.`); carregar(); } catch (e) { aviso(e.message); }
    ev.target.disabled = false;
  });
  $('#ach-cupons-buscar').addEventListener('click', async () => {
    try { await api('/achadinhos/cupons/buscar', { method: 'POST' }); aviso('Buscando cupons na Amazon e no Mercado Livre. Leva uns 8 minutos e aparece aqui sozinho.'); } catch (e) { aviso(e.message); }
  });
  $('#ach-cupom-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      await api('/achadinhos/cupons', { method: 'POST', body: { titulo: $('#ach-c-titulo').value, link: $('#ach-c-link').value, codigo: $('#ach-c-codigo').value, validade: $('#ach-c-validade').value } });
      ev.target.reset(); aviso('Cupom adicionado.'); carregar();
    } catch (e) { aviso(e.message); }
  });
  $('#ach-ativo').addEventListener('change', async (ev) => {
    try { await api('/achadinhos/config', { method: 'PUT', body: { ativo: ev.target.checked } }); aviso(ev.target.checked ? 'Ligado: o robô posta a próxima oferta em até 1 minuto.' : 'Desligado: nada mais será postado.'); carregar(); }
    catch (e) { aviso(e.message); }
  });
  $('#ach-agora').addEventListener('click', async () => {
    try { await api('/achadinhos/postar-agora', { method: 'POST' }); aviso(d && d.config.ativo ? 'A próxima oferta sai em até 1 minuto.' : 'Ligue o robô para postar.'); carregar(); } catch (e) { aviso(e.message); }
  });
  $('#ach-config').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      await api('/achadinhos/config', { method: 'PUT', body: { intervaloMin: $('#ach-min').value, intervaloMax: $('#ach-max').value, inicio: $('#ach-inicio').value, fim: $('#ach-fim').value, cupomCada: $('#ach-cupons').value || 0 } });
      aviso('Horários salvos.'); carregar();
    } catch (e) { aviso(e.message); }
  });
  $('#ach-importar').addEventListener('click', async () => {
    const textos = [];
    for (const f of $('#ach-arquivo').files) textos.push([f.name, await f.text()]);
    if ($('#ach-links').value.trim()) textos.push(['links', $('#ach-links').value.trim()]);
    if (!textos.length) { aviso('Escolha uma planilha ou cole os links.'); return; }
    let novas = 0; let lidas = 0; const erros = [];
    for (const [nome, t] of textos) {
      try { const r = await api(`/achadinhos/importar?origem=${encodeURIComponent(nome.slice(0, 40))}`, { method: 'POST', texto: t }); novas += r.novas; lidas += r.lidas; }
      catch (e) { erros.push(`${nome}: ${e.message}`); }
    }
    $('#ach-arquivo').value = ''; $('#ach-links').value = '';
    aviso(`${lidas} oferta(s) lida(s), ${novas} nova(s) na fila.${erros.length ? ` ${erros.join(' ')}` : ''}`);
    carregar();
  });
  $('#ach-shopee-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      await api('/achadinhos/shopee', { method: 'POST', body: { appId: $('#ach-appid').value, segredo: $('#ach-segredo').value } }); trocandoChave = false;
      $('#ach-segredo').value = '';
      aviso('Shopee conectada. Buscando ofertas…');
      const r = await api('/achadinhos/shopee/buscar', { method: 'POST' });
      aviso(`Shopee conectada: ${r.novas} oferta(s) nova(s) na fila.`);
    } catch (e) { aviso(e.message); }
    carregar();
  });
  // Por qual WhatsApp as ofertas saem. Os números são os mesmos da tela WhatsApp; aqui só se escolhe.
  const NUM = { servidor: 'Número do servidor', pessoal: 'Número pessoal' }; const dia = (t) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  function mostrarNumero(d) {
    const f = d.funcoes.find((x) => x.id === 'achadinhos'); const s = $('#ach-num'); const ok = d[f.numero] && d[f.numero].conectado;
    s.replaceChildren(...f.opcoes.map((o) => new Option(NUM[o], o, false, o === f.numero))); s.disabled = f.opcoes.length < 2;
    $('#ach-num-st').textContent = d.aquecendoAte ? `Até ${dia(d.aquecendoAte)}, o do servidor e o seu dividem as ofertas, para o número novo não ser bloqueado.` : !ok ? `${NUM[f.numero]} está desconectado.` : d.devagarAte ? `Conectado. Até ${dia(d.devagarAte)} as ofertas saem mais espaçadas, para o número novo não ser bloqueado.` : d.achadinhosSoServidor ? 'Conectado. Só o número do servidor é administrador do grupo, então só ele pode postar.' : 'Conectado.';
    const b = $('#ach-num-ja'); b.hidden = !(d.aquecendoAte || d.devagarAte); b.textContent = d.aquecendoAte ? 'Usar só o do servidor já' : 'Voltar ao ritmo normal já';
  }
  const mudarNumero = async (corpo) => { try { mostrarNumero(await api('/whatsapp', corpo ? { method: 'POST', body: corpo } : undefined)); if (corpo) aviso('Pronto.'); } catch (e) { if (corpo) { aviso(e.message); mudarNumero(); } else $('#ach-num-st').textContent = 'Não consegui ver os números agora.'; } };
  $('#ach-num').addEventListener('change', (ev) => mudarNumero(ev.target.value === 'pessoal' ? { acao: 'voltar', funcao: 'achadinhos' } : { acao: 'passar', funcao: 'achadinhos', para: 'servidor' }));
  $('#ach-num-ja').addEventListener('click', () => { if (confirm('O risco de o WhatsApp bloquear o número novo aumenta. Continuar?')) mudarNumero({ acao: 'sem-dividir' }); });
  mudarNumero();
  $('#ach-shopee-trocar').addEventListener('click', () => { trocandoChave = true; $('#ach-shopee-form').hidden = false; $('#ach-shopee-trocar').hidden = true; $('#ach-appid').focus(); });
  $('#ach-shopee-buscar').addEventListener('click', async () => {
    try { aviso('Buscando na Shopee…'); const r = await api('/achadinhos/shopee/buscar', { method: 'POST' }); aviso(`${r.novas} nova(s), ${r.atualizadas} atualizada(s).`); } catch (e) { aviso(e.message); }
    carregar();
  });
  carregar().catch((e) => aviso(e.message));
  setInterval(() => carregar().catch(() => {}), 60_000);
})();
