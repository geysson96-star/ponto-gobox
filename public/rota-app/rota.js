'use strict';
// Página do entregador: o link pessoal (/rota/<token>) é a única "senha".
(function () {
  const $ = (s) => document.querySelector(s);
  const token = location.pathname.split('/').filter(Boolean)[1] || '';
  const api = async (caminho, opcoes = {}) => {
    const o = { cache: 'no-store', credentials: 'same-origin', ...opcoes, headers: {} };
    if (o.body) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(o.body); }
    const r = await fetch(`/api/rota/${encodeURIComponent(token)}${caminho}`, o);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erro || 'Sem conexão. Tente de novo.');
    return d;
  };
  const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const br = (d) => d.split('-').reverse().slice(0, 2).join('/');
  const DS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const nomeDia = (d) => { const [a, m, dd] = d.split('-').map(Number); return DS[new Date(a, m - 1, dd).getDay()]; };
  const hora = (iso) => iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
  const el = (tag, attrs = {}, ...filhos) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v != null) e.setAttribute(k, v); }
    for (const f of filhos.flat()) if (f != null) e.append(f);
    return e;
  };
  let toastT;
  const toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3000); };

  function mostrarMl(m) {
    $('#ml').hidden = !m;
    if (!m) return;
    $('#ml-numeros').textContent = m.rotas ? `Pelo Mercado Livre: ${m.entregues} entregue(s), ${m.falhas} insucesso(s)${m.pendentes ? `, ${m.pendentes} pendente(s)` : ''}.` : 'Sua rota de hoje ainda não apareceu no Mercado Livre.';
    if (document.activeElement !== $('#ml-qtd') && m.informados !== null) $('#ml-qtd').value = m.informados;
    $('#ml-conf').textContent = m.informados === null ? '' : m.informados === m.falhas ? `✓ Você informou ${m.informados}: confere com o Mercado Livre.` : `Você informou ${m.informados}, o Mercado Livre mostra ${m.falhas}. A GoBox vai conferir.`;
  }
  // Motorista do Mercado Livre: tudo vem sozinho do ML; ele só informa os insucessos.
  function mostrarSemanaMl(d) {
    const s = d.ml.semana;
    $('#semana').replaceChildren(
      el('div', { class: 'rt-num' }, el('b', {}, String(s.entregues)), el('span', {}, 'entregues na semana')),
      el('div', { class: 'rt-num' }, el('b', {}, String(s.falhas)), el('span', {}, 'insucessos')),
      el('div', { class: 'rt-num destaque' }, el('b', {}, brl(s.aReceber)), el('span', {}, `a receber (${brl(s.valores.segSab)} seg–sáb · ${brl(s.valores.domingo)} dom)`)),
      el('div', { class: 'rt-periodo' }, `Semana de ${br(s.inicio)} a ${br(s.fim)} · lido do Mercado Livre`));
    $('#dias').replaceChildren(el('section', { class: 'rt-bloco' }, el('h2', {}, 'Dia a dia'),
      s.dias.length ? el('ul', { class: 'rt-lista' }, s.dias.slice().reverse().map((x) => el('li', { class: 'rt-item entregue' },
        el('div', {}, el('strong', {}, x.dia === d.hoje ? 'Hoje' : `${nomeDia(x.dia)}, ${br(x.dia)}`), el('small', {}, `${x.entregues} entregue(s)${x.falhas ? ` · ${x.falhas} insucesso(s)` : ''}`)),
        el('div', { class: 'rt-acoes' }, el('b', {}, brl(x.valor))))))
        : el('p', { class: 'rt-vazio' }, 'Nenhuma rota nesta semana ainda.')));
  }
  function mostrar(d) {
    mostrarMl(d.ml);
    mostrarDevolucao(d.devolucao || null);
    $('#bipar').hidden = Boolean(d.ml);
    if (d.ml) { $('#nome').textContent = d.nome; $('#erro').hidden = true; return mostrarSemanaMl(d); }
    $('#nome').textContent = d.nome;
    $('#erro').hidden = true;
    const s = d.semana;
    $('#semana').replaceChildren(
      el('div', { class: 'rt-num' }, el('b', {}, String(s.levou)), el('span', {}, 'levou na semana')),
      el('div', { class: 'rt-num' }, el('b', {}, String(s.entregues)), el('span', {}, 'entregues')),
      el('div', { class: 'rt-num destaque' }, el('b', {}, brl(s.aReceber)), el('span', {}, `a receber (${brl(d.valores.valorPacote)} seg–sáb · ${brl(d.valores.valorDomingo)} dom)`)),
      el('div', { class: 'rt-periodo' }, `Semana de ${br(s.inicio)} a ${br(s.fim)}${s.voltaram ? ` · ${s.voltaram} voltaram` : ''}${s.emRota ? ` · ${s.emRota} ainda em rota` : ''}`)
    );
    const blocos = d.dias.slice().reverse().map((dia) => el('section', { class: 'rt-bloco' },
      el('div', { class: 'rt-dia-h' }, el('h2', {}, dia.dia === d.hoje ? 'Hoje' : `${nomeDia(dia.dia)}, ${br(dia.dia)}`),
        el('span', {}, `${dia.entregues} entregue(s) · ${dia.voltaram} voltou · ${dia.emRota} em rota`)),
      dia.itens.length ? el('ul', { class: 'rt-lista' }, dia.itens.slice().reverse().map((x) => item(x, dia.dia, dia.dia === d.hoje)))
        : el('p', { class: 'rt-vazio' }, 'Nenhum pacote ainda.')));
    if (!d.dias.some((x) => x.dia === d.hoje)) blocos.unshift(el('section', { class: 'rt-bloco' }, el('h2', {}, 'Hoje'), el('p', { class: 'rt-vazio' }, 'Nenhum pacote ainda. Bipe acima o que você levou.')));
    $('#dias').replaceChildren(...blocos);
  }
  $('#ml-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const q = $('#ml-qtd').value;
    if (q === '') { toast('Digite a quantidade (0 se não teve).'); return; }
    try { mostrar(await api('/insucessos', { method: 'POST', body: { quantidade: Number(q) } })); toast('Enviado. Obrigado!'); } catch (e) { toast(e.message); }
  });
  function item(x, dia, deHoje) {
    const marcar = (status) => async () => {
      try { mostrar(await api('/marcar', { method: 'POST', body: { codigo: x.codigo, status, dia } })); }
      catch (e) { toast(e.message); }
    };
    const sit = x.status === 'entregue' ? `Entregue ${hora(x.em)}` : x.status === 'voltou' ? `Voltou ${hora(x.em)}` : `Em rota desde ${hora(x.saiu)}`;
    const acoes = x.status === 'rota'
      ? [el('button', { type: 'button', class: 'ok', onclick: marcar('entregue') }, 'Entregue'), el('button', { type: 'button', class: 'volta', onclick: marcar('voltou') }, 'Voltou'),
        deHoje ? el('button', { type: 'button', class: 'mini', 'aria-label': 'Tirar da rota', onclick: async () => {
          if (!confirm(`Tirar ${x.codigo} da sua rota?`)) return;
          try { mostrar(await api(`/pacote/${encodeURIComponent(x.codigo)}`, { method: 'DELETE' })); } catch (e) { toast(e.message); }
        } }, '✕') : null]
      : [el('button', { type: 'button', class: 'mini', onclick: marcar('rota') }, 'Desfazer')];
    return el('li', { class: `rt-item ${x.status}` }, el('div', {}, el('code', {}, x.codigo), el('small', {}, sit)), el('div', { class: 'rt-acoes' }, acoes));
  }

  const TEXTO = { ok: 'Adicionado', nao_encontrado: 'Adicionado, mas ainda não aparece no sistema (a GoBox confere)', repetido: 'Já estava na sua rota', com_outro: 'Está na rota de' };
  async function enviar(codigos) {
    try {
      const r = await api('/pegar', { method: 'POST', body: { codigos } });
      for (const x of r.resultado) {
        const cls = x.situacao === 'ok' ? '' : x.situacao === 'com_outro' ? 'erro' : 'alerta';
        $('#avisos').prepend(el('li', { class: cls }, `${x.codigo}: ${TEXTO[x.situacao]}${x.com ? ` ${x.com}` : ''}`));
      }
      while ($('#avisos').children.length > 5) $('#avisos').lastChild.remove();
      if (navigator.vibrate) navigator.vibrate(60);
      mostrar(r.painel);
    } catch (e) { toast(e.message); }
  }
  $('#form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const v = $('#codigo').value.trim();
    if (!v) return;
    $('#codigo').value = '';
    enviar(v.split(/[\s,;]+/).filter(Boolean));
    $('#codigo').focus();
  });

  // Leitura pela câmera: Android e iPhone (leitor-qr.js).
  function camera(botao, caixa, video, fecharBt, aoLer) {
    const l = window.LeitorQr.criar({ video: $(video), aoLer });
    const fechar = () => { l.fechar(); $(caixa).hidden = true; $(botao).hidden = false; };
    $(botao).addEventListener('click', async () => { $(caixa).hidden = false; $(botao).hidden = true; try { await l.abrir(); } catch (e) { fechar(); toast(e.message); } });
    $(fecharBt).addEventListener('click', fechar);
    addEventListener('pagehide', () => l.fechar());
  }
  $('#camera').hidden = false;
  camera('#camera', '#leitor', '#video', '#fechar-camera', (t) => { window.LeitorQr.som('ok'); enviar([soCodigo(t)]); });
  // QR da etiqueta do ML vem com mais dados: aproveita só o número do envio.
  function soCodigo(t) { const m = String(t).match(/(?:^|\D)(4\d{10})(?:\D|$)/); if (m) return m[1]; try { const j = JSON.parse(t); return String(j.id || t); } catch { return String(t); } }

  // ---------- devolução ----------
  const DV = { ok: 'Adicionado', repetido: 'Já estava na lista', nao_encontrado: 'Adicionado. A GoBox vai conferir', outra_empresa: 'Adicionado', com_outro: 'Outro entregador já devolveu este pacote', confirmado: 'Confirmado' };
  function mostrarDevolucao(d) {
    $('#devolver').hidden = !d; $('#meu-qr').hidden = false; if (!$('#qr-img').src) $('#qr-img').src = `/api/rota/${encodeURIComponent(token)}/qr.svg`;
    if (!d) return;
    $('#dv-numeros').textContent = d.esperado === null ? 'Leia ou digite cada pacote que você não entregou.' : d.faltam ? `Você tem ${d.esperado} para devolver. Falta a GoBox confirmar ${d.faltam}.` : d.esperado ? 'Tudo devolvido e confirmado.' : 'Nenhum pacote para devolver.';
    $('#dv-lista').replaceChildren(...d.itens.map((i) => el('li', { class: 'rt-item' }, el('div', {}, el('code', {}, i.codigo), el('small', { class: i.origem === 'agencia' || i.baixaMl ? null : 'pend' }, i.origem === 'agencia' || i.baixaMl ? 'Confirmado pela GoBox' : 'Entregue na GoBox para confirmar')),
      i.origem === 'link' && i.podeDesfazer && !i.baixaMl ? el('div', { class: 'rt-acoes' }, el('button', { type: 'button', class: 'mini', onclick: async () => { try { mostrarDevolucao(await api(`/devolver/${i.id}`, { method: 'DELETE' })); } catch (e) { toast(e.message); } } }, 'Tirar')) : null)));
  }
  let lidos = 0;
  const visor = (t, tipo) => { $('#dv-msg').textContent = t; $('#dv-visor').textContent = `${t}${lidos ? ` · ${lidos} lido(s)` : ''}`; $('#dv-visor').dataset.tipo = tipo; };
  async function devolver(texto) {
    try { const r = await api('/devolver', { method: 'POST', body: { texto } }); window.LeitorQr.som(r.situacao === 'ok' ? 'ok' : r.situacao === 'com_outro' ? 'erro' : 'alerta'); lidos += r.situacao === 'ok' || r.situacao === 'nao_encontrado' || r.situacao === 'outra_empresa' ? 1 : 0; visor(`${r.codigo}: ${DV[r.situacao] || 'Adicionado'}`, r.situacao === 'com_outro' ? 'erro' : r.situacao === 'repetido' ? 'alerta' : 'ok'); mostrarDevolucao(r); }
    catch (e) { window.LeitorQr.som('erro'); visor(e.message, 'erro'); }
  }
  camera('#dv-camera', '#dv-leitor', '#dv-video', '#dv-fechar', devolver);
  $('#dv-form').addEventListener('submit', (ev) => { ev.preventDefault(); const c = $('#dv-codigo'); const v = c.value.trim(); c.value = ''; if (v) devolver(v); });

  async function carregar() {
    try { mostrar(await api('')); }
    catch (e) { $('#erro').textContent = e.message; $('#erro').hidden = false; $('#nome').textContent = ''; }
  }
  carregar();
  setInterval(() => { if (!document.hidden) carregar(); }, 60_000);
}());
