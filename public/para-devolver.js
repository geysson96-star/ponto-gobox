'use strict';
// "Escanear pacote" (celular da agência) e a lista "Para devolver" (celular e painel).
(function () {
  function el(tag, attrs, ...filhos) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v);
    }
    for (const f of filhos.flat()) if (f !== null && f !== undefined && f !== false) n.append(f instanceof Node ? f : document.createTextNode(String(f)));
    return n;
  }
  const api = (base) => async (caminho, metodo = 'GET', corpo) => {
    const foto = corpo instanceof Blob;
    const r = await fetch(base + caminho, { method: metodo, credentials: 'same-origin', headers: corpo ? { 'Content-Type': foto ? corpo.type : 'application/json' } : {}, body: corpo ? (foto ? corpo : JSON.stringify(corpo)) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erro || 'Não consegui agora. Tente de novo.');
    return d;
  };
  const dia = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '');
  const pacotes = (n) => `${n} ${n === 1 ? 'pacote' : 'pacotes'}`;
  const MOTIVOS = { duplicado: 'Duplicado', vencido: 'Vencido', insucesso: 'Insucesso', erro: 'Com erro', sem_cadastro: 'Fora do sistema', outro: 'Outro' };
  const seletor = (atual, aoMudar) => { const s = el('select', { 'aria-label': 'Motivo' }, Object.entries(MOTIVOS).map(([k, n]) => el('option', { value: k, selected: k === atual }, n))); if (aoMudar) s.addEventListener('change', () => aoMudar(s.value)); return s; };
  // Campo do nome com as lojas que já deixaram pacote aqui.
  let cont = 0;
  function campoNome(chamar, valor) {
    const id = `pd-lojas-${cont += 1}`; const l = el('datalist', { id }); let t = null;
    const i = el('input', { type: 'text', list: id, maxlength: '80', autocomplete: 'off', placeholder: 'Nome da loja na etiqueta', value: valor || '' });
    i.addEventListener('input', () => { clearTimeout(t); if (i.value.trim().length < 2) return; t = setTimeout(async () => { try { l.replaceChildren(...(await chamar(`/guardados/lojas?q=${encodeURIComponent(i.value)}`)).lojas.map((n) => el('option', { value: n }))); } catch { /* só sugestão */ } }, 250); });
    return { i, l };
  }

  // ---------- escanear ----------
  function escaner({ raiz, base }) {
    const chamar = api(base); let leitor = null; let ultimo = null; let ocupado = false; let editando = false;
    const video = el('video', { playsinline: true, muted: true }); const luz = el('button', { type: 'button', class: 'pd-luz', hidden: true }, 'Luz'); let acesa = false;
    const abrirBt = el('button', { type: 'button', class: 'pd-abrir' }, 'Abrir a câmera');
    const camera = el('div', { class: 'pd-camera' }, video, el('div', { class: 'pd-mira', 'aria-hidden': 'true' }), abrirBt, luz);
    const campo = el('input', { type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'Ou digite o código', 'aria-label': 'Código do pacote' });
    const form = el('form', { class: 'pd-digitar', onsubmit: (ev) => { ev.preventDefault(); const v = campo.value.trim(); if (v) { ultimo = null; editando = false; campo.value = ''; campo.blur(); lido(v); } } }, campo, el('button', { type: 'submit', class: 'botao-secundario' }, 'Ver'));
    const area = el('div', { class: 'pd-resultado', 'aria-live': 'polite' });
    raiz.replaceChildren(camera, form, area);

    async function quadro() {
      if (!leitor || !leitor.aberta() || !video.videoWidth) return null;
      const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight; c.getContext('2d').drawImage(video, 0, 0);
      return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
    }
    async function lido(texto) {
      const t = String(texto).trim(); if (ocupado || editando || t === ultimo) return;
      ocupado = true; ultimo = t; area.replaceChildren(el('p', { class: 'nota' }, 'Conferindo…'));
      const foto = await quadro();
      try { mostrar(await chamar('/guardados/ler', 'POST', { texto: t }), foto); }
      catch (e) { ultimo = null; window.LeitorQr.som('erro'); area.replaceChildren(el('div', { class: 'pd-cartao ruim' }, el('strong', {}, e.message))); }
      ocupado = false;
    }
    const seguir = () => { editando = false; ultimo = null; if (raiz.contains(document.activeElement)) document.activeElement.blur(); if (window.innerWidth <= 720) window.scrollTo({ top: 0, behavior: 'smooth' }); area.replaceChildren(el('p', { class: 'nota' }, 'Aponte para o próximo pacote.')); };
    function mostrar(d, foto) {
      if (d.item) { window.LeitorQr.som(d.resultado === 'ja' ? 'alerta' : 'ok'); return noLista(d, foto); }
      window.LeitorQr.som(d.alerta ? 'alerta' : 'ok');
      area.replaceChildren(el('div', { class: `pd-cartao ${d.alerta ? 'aviso' : 'certo'}` },
        el('span', { class: 'pd-cod' }, `${d.codigo} · ${d.empresa}`), el('strong', {}, d.titulo), el('p', {}, d.fazer),
        el('small', {}, [d.cliente, d.saiuEm ? `saiu ${dia(d.saiuEm)}` : d.chegouEm ? `chegou ${dia(d.chegouEm)}` : null].filter(Boolean).join(' · ')),
        el('button', { type: 'button', class: 'botao-secundario', onclick: async (ev) => { ev.target.disabled = true; try { mostrar(await chamar('/guardados/ler', 'POST', { texto: d.codigo, forcar: true }), foto); } catch (e) { window.alert(e.message); } } }, 'Colocar para devolver')));
    }
    function noLista(d, foto) {
      const i = d.item; const falta = !i.cliente;
      const { i: nome, l } = campoNome(chamar, i.cliente); const tel = el('input', { type: 'tel', maxlength: '24', placeholder: 'Telefone (pode ser só o final)', value: i.telefone || '' });
      const msg = el('p', { class: 'nota', role: 'status' }); const motivo = seletor(i.motivo);
      const lerNome = async (img) => {
        if (!img) { msg.textContent = 'Abra a câmera e aponte para o remetente na etiqueta.'; return; }
        msg.textContent = 'Lendo o nome na etiqueta…';
        try {
          const r = await chamar('/guardados/etiqueta', 'POST', img);
          if (r.nome && !nome.value) nome.value = r.nome; if (r.telefone && !tel.value) tel.value = r.telefone;
          msg.textContent = r.nome ? (r.conhecida ? 'Cliente reconhecido. Confira e salve.' : 'Confira se o nome está certo antes de salvar.') : 'Não consegui ler o nome. Aproxime do remetente e toque em "Ler etiqueta", ou digite.';
        } catch (e) { msg.textContent = e.message; }
      };
      const salvar = async (ev) => {
        ev.preventDefault();
        try { await chamar(`/guardados/${i.id}`, 'PUT', { cliente: nome.value, telefone: tel.value || undefined, motivo: motivo.value }); if (tel.value && tel.value !== i.telefone && i.telefone && i.chave) await chamar('/guardados/cliente', 'PUT', { chave: i.chave, telefone: tel.value }); seguir(); }
        catch (e) { msg.textContent = e.message; }
      };
      // Sem nome, a câmera espera a pessoa terminar; com nome, já dá para ler o próximo.
      editando = falta;
      for (const c of [nome, tel, motivo]) c.addEventListener('focus', () => { editando = true; });
      area.replaceChildren(el('form', { class: 'pd-cartao lista', onsubmit: salvar },
        el('span', { class: 'pd-cod' }, [i.codigo, i.empresa].filter(Boolean).join(' · ')),
        el('strong', {}, d.resultado === 'ja' ? `Já está na lista desde ${dia(i.em)}` : 'Entrou na lista para devolver'),
        i.cliente && i.doCliente > 1 ? el('p', {}, `${i.cliente} tem ${pacotes(i.doCliente)} para devolver.`) : null,
        el('label', {}, 'Cliente', nome), l, el('label', {}, 'Telefone', tel), el('label', {}, 'Motivo', motivo), msg,
        el('div', { class: 'pd-botoes' }, el('button', { type: 'submit', class: 'botao-principal' }, 'Salvar e ler o próximo'),
          el('button', { type: 'button', class: 'botao-secundario', onclick: async () => { nome.value = ''; lerNome(await quadro()); } }, 'Ler etiqueta'),
          falta ? el('button', { type: 'button', class: 'pd-link', onclick: seguir }, 'Deixar sem nome') : null,
          el('button', { type: 'button', class: 'pd-link ruim', onclick: async () => { try { await chamar(`/guardados/${i.id}`, 'DELETE'); seguir(); } catch (e) { msg.textContent = e.message; } } }, 'Tirar da lista'))));
      if (window.innerWidth <= 720) form.scrollIntoView({ block: 'start', behavior: 'smooth' });
      if (falta && foto) lerNome(foto);
    }
    async function abrir() {
      if (leitor && leitor.aberta()) return;
      leitor = leitor || window.LeitorQr.criar({ video, aoLer: lido, nitida: true });
      try { abrirBt.textContent = 'Abrindo…'; await leitor.abrir(); abrirBt.hidden = true; luz.hidden = !leitor.temLuz(); if (!area.children.length) seguir(); if (raiz.closest('[hidden]')) fechar(); }
      catch (e) { abrirBt.hidden = false; abrirBt.textContent = 'Abrir a câmera'; area.replaceChildren(el('div', { class: 'pd-cartao ruim' }, el('strong', {}, e.message))); }
    }
    function fechar() { if (leitor) leitor.fechar(); abrirBt.hidden = false; abrirBt.textContent = 'Abrir a câmera'; luz.hidden = true; acesa = false; editando = false; ultimo = null; area.replaceChildren(); }
    abrirBt.addEventListener('click', abrir); luz.addEventListener('click', () => { acesa = !acesa; leitor.luz(acesa); });
    return { abrir, fechar };
  }

  // ---------- lista ----------
  function lista({ raiz, base, irPendencias }) {
    const chamar = api(base); let d = null; let filtro = ''; let busca = ''; const abertos = new Set(); let editar = null;
    const caixa = el('div', { class: 'pd-lista' });
    const campo = el('input', { type: 'search', placeholder: 'Procurar cliente ou código', 'aria-label': 'Procurar cliente ou código', oninput: () => { busca = campo.value.trim().toLowerCase(); desenhar(); } });
    const filtros = el('div', { class: 'pd-filtros', role: 'group', 'aria-label': 'Motivo' }); const topo = el('p', { class: 'pd-topo' });
    raiz.replaceChildren(topo, el('div', { class: 'pd-barra' }, campo, filtros), caixa);
    const mudar = async (caminho, metodo, corpo) => { try { d = await chamar(caminho, metodo, corpo); editar = null; desenhar(); } catch (e) { window.alert(e.message); } };
    const linha = (i, g) => el('li', {},
      el('span', { class: 'pd-info' }, el('b', {}, i.codigo), el('small', {}, [i.empresa, `lido ${dia(i.em)}`, i.por].filter(Boolean).join(' · '))),
      seletor(i.motivo, async (m) => { try { await chamar(`/guardados/${i.id}`, 'PUT', { motivo: m }); await abrir(); } catch (e) { window.alert(e.message); } }),
      el('span', { class: 'pd-acoes' },
        el('button', { type: 'button', class: 'pd-link', onclick: async () => { const n = window.prompt('Nome do cliente deste pacote:', g.nome || ''); if (n === null) return; try { await chamar(`/guardados/${i.id}`, 'PUT', { cliente: n }); await abrir(); } catch (e) { window.alert(e.message); } } }, g.chave ? 'Mudar cliente' : 'Pôr nome'),
        el('button', { type: 'button', class: 'pd-link', onclick: () => mudar('/guardados/devolver', 'POST', { ids: [i.id] }) }, 'Devolvido'),
        el('button', { type: 'button', class: 'pd-link ruim', onclick: () => { if (window.confirm(`Tirar ${i.codigo} da lista?`)) mudar(`/guardados/${i.id}`, 'DELETE'); } }, 'Tirar')));
    function dadosCliente(g) {
      const c = {}; const campoC = (k, rot, extra) => { c[k] = el('input', { type: 'text', value: g[k] || '', ...extra }); return el('label', {}, rot, c[k]); };
      return el('form', { class: 'pd-dados', onsubmit: (ev) => { ev.preventDefault(); mudar('/guardados/cliente', 'PUT', { chave: g.chave, ...Object.fromEntries(Object.entries(c).map(([k, x]) => [k, x.value])) }); } },
        campoC('nome', 'Nome', { required: true, maxlength: '80' }), campoC('telefone', 'Telefone (pode ser só o final)', { inputmode: 'tel', maxlength: '24' }), campoC('contato', 'Falar com', { maxlength: '80' }),
        campoC('documento', 'CNPJ', { maxlength: '24' }), campoC('endereco', 'Endereço', { maxlength: '160' }), campoC('obs', 'Observação', { maxlength: '300' }),
        el('div', { class: 'pd-botoes' }, el('button', { type: 'submit', class: 'botao-principal' }, 'Salvar dados'), el('button', { type: 'button', class: 'botao-secundario', onclick: () => { editar = null; desenhar(); } }, 'Cancelar')));
    }
    function grupo(g) {
      const dig = (g.telefone || '').includes('*') ? '' : (g.telefone || '').replace(/\D/g, '');
      const det = el('details', { open: abertos.has(g.chave) || Boolean(busca), class: 'pd-grupo' },
        el('summary', {}, el('span', { class: 'pd-nome' }, el('b', {}, g.nome || 'Sem nome na etiqueta'), el('small', {}, g.chave ? (g.telefone || 'sem telefone') : 'Ponha o nome para juntar com o cliente certo')), el('span', { class: 'pd-qtd' }, pacotes(g.itens.length))),
        g.chave ? (editar === g.chave ? dadosCliente(g) : el('div', { class: 'pd-botoes' },
          el('button', { type: 'button', class: 'botao-secundario', onclick: () => { if (window.confirm(`Marcar como devolvidos os pacotes de ${g.nome}?`)) mudar('/guardados/devolver', 'POST', { chave: g.chave }); } }, 'Devolvi todos'),
          el('button', { type: 'button', class: 'botao-secundario', onclick: () => { abertos.add(g.chave); editar = g.chave; desenhar(); } }, 'Editar telefone e dados'),
          dig.length >= 10 ? el('a', { class: 'pd-link', target: '_blank', rel: 'noopener', href: `https://wa.me/55${dig}` }, 'Abrir WhatsApp') : null,
          [g.contato, g.documento, g.endereco, g.obs].some(Boolean) ? el('p', { class: 'nota' }, [g.contato && `Falar com ${g.contato}`, g.documento, g.endereco, g.obs].filter(Boolean).join(' · ')) : null)) : null,
        el('ul', {}, g.itens.map((i) => linha(i, g))));
      det.addEventListener('toggle', () => { if (det.open) abertos.add(g.chave); else abertos.delete(g.chave); });
      return det;
    }
    function desenhar() {
      const n = {}; for (const g of d.grupos) for (const i of g.itens) n[i.motivo] = (n[i.motivo] || 0) + 1;
      if (filtro && !n[filtro]) filtro = '';
      const pend = d.pendencias.reduce((s, p) => s + p.n, 0);
      topo.replaceChildren(el('strong', {}, d.total ? `${pacotes(d.total)} de ${d.clientes} ${d.clientes === 1 ? 'cliente' : 'clientes'}` : 'Nenhum pacote para devolver'),
        ...(pend && irPendencias ? [el('span', {}, ` Mais ${pend} na agência com pendência nos portais (${d.pendencias.map((p) => `${p.titulo.toLowerCase()} ${p.n}`).join(', ')}). `), el('button', { type: 'button', class: 'pd-link', onclick: irPendencias }, 'Ver pendências')] : []));
      const chip = (k, nome, q) => el('button', { type: 'button', class: 'pd-chip', 'aria-pressed': String(filtro === k), onclick: () => { filtro = k; desenhar(); } }, nome, el('b', {}, q));
      filtros.replaceChildren(...(d.total ? [chip('', 'Todos', d.total), ...Object.keys(MOTIVOS).filter((k) => n[k]).map((k) => chip(k, MOTIVOS[k], n[k]))] : []));
      const vis = d.grupos.map((g) => ({ ...g, itens: g.itens.filter((i) => (!filtro || i.motivo === filtro) && (!busca || String(g.nome || '').toLowerCase().includes(busca) || i.codigo.toLowerCase().includes(busca))) })).filter((g) => g.itens.length);
      const feitos = d.devolvidos.filter((g) => !busca || String(g.nome || '').toLowerCase().includes(busca) || g.itens.some((i) => i.codigo.toLowerCase().includes(busca)));
      caixa.replaceChildren(...(vis.length ? vis.map(grupo) : [el('p', { class: 'pd-vazio' }, d.total ? 'Nada com esse filtro.' : 'Quando a equipe escanear um pacote parado que não está no sistema, ele aparece aqui.')]),
        feitos.length ? el('details', { class: 'pd-feitos' }, el('summary', {}, 'Já devolvidos'), el('ul', {}, feitos.map((g) => el('li', {}, el('span', { class: 'pd-info' }, el('b', {}, g.nome || 'Sem nome'), el('small', {}, `${dia(`${g.dia}T12:00:00`)} · ${pacotes(g.itens.length)}`)),
          el('button', { type: 'button', class: 'pd-link', onclick: () => mudar('/guardados/devolver', 'POST', { ids: g.itens.slice(0, 400).map((i) => i.id), desfazer: true }) }, 'Voltar para a lista'))))) : '');
    }
    async function abrir() { try { d = await chamar('/guardados'); desenhar(); } catch (e) { caixa.replaceChildren(el('p', { class: 'nota erro' }, e.message)); } }
    return { abrir, expandir() { for (const x of caixa.querySelectorAll('.pd-grupo')) x.open = true; } };
  }
  window.ParaDevolver = { escaner, lista };

  // Aba "Para devolver" do painel do dono.
  const botao = document.getElementById('dev-imprimir');
  if (botao) {
    let l = null; let timer = null;
    botao.addEventListener('click', () => { if (l) l.expandir(); document.body.classList.add('pd-imprimindo'); window.print(); document.body.classList.remove('pd-imprimindo'); });
    window.goboxDevolver = {
      abrir() { l = l || lista({ raiz: document.getElementById('devolver-raiz'), base: '/admin/api', irPendencias: () => window.goboxTrocarAba('atencao') }); l.abrir(); clearInterval(timer);
        timer = setInterval(() => { if (!document.hidden && !document.querySelector('#devolver-raiz form') && !document.getElementById('devolver-raiz').contains(document.activeElement)) l.abrir(); }, 60_000); },
      fechar() { clearInterval(timer); timer = null; }
    };
  }
}());
