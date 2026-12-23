'use strict';
// Devolução na agência: 1º o QR do entregador, depois os pacotes que voltaram.
// A mesma tela serve à equipe (com login) e ao link de autoatendimento dos entregadores (/devolver/…, sem login).
(function () {
  const $ = (s) => document.querySelector(s);
  const auto = (location.pathname.match(/^\/devolver\/([A-Za-z0-9_-]{16,64})/) || [])[1] || null;
  if (/GoBoxEntregador\//.test(navigator.userAgent)) document.documentElement.classList.add('no-app');
  const BASE = auto ? `/api/devolver/${auto}` : '/equipe/api/devolucao'; let sessao = ''; let comMl = false; let vigia = null;
  let atual = null; let chave = null; let ocupado = false; let fila = [];
  const el = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
  async function api(c, o = {}) {
    let r; try { r = await fetch(BASE + c, { credentials: 'same-origin', ...o, headers: { ...(o.body ? { 'Content-Type': 'application/json' } : {}), ...(sessao ? { 'x-sessao': sessao } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined }); } catch { throw new Error('Sem internet. O pacote não foi registrado: leia de novo.'); }
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && auto) { reiniciar(); throw new Error(d.erro || 'Leia o QR do entregador de novo.'); }
    if (r.status === 401) { location.href = '/equipe/'; throw new Error('Entre de novo.'); }
    if (!r.ok) throw new Error(d.erro || 'Não consegui registrar. Leia de novo.');
    return d;
  }
  function avisar(tipo, texto) {
    const m = $('#msg'); m.className = `dv-msg ${tipo}`; m.textContent = texto;
    const c = $('#caixa'); c.classList.remove('certo', 'aviso', 'ruim'); void c.offsetWidth; c.classList.add({ ok: 'certo', alerta: 'aviso', erro: 'ruim' }[tipo]); setTimeout(() => c.classList.remove('certo', 'aviso', 'ruim'), 900);
  }
  const br = (d) => d.split('-').reverse().slice(0, 2).join('/');
  const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  function mostrar(d) {
    if (d.sessao) sessao = d.sessao; $('#pronto').hidden = true;
    atual = d.motorista; chave = null; $('#vincular').hidden = true; $('#pessoa').hidden = false; $('#sem-qr').open = false; $('#sem-qr').hidden = true; $('#outro').hidden = true;
    $('#passo').textContent = '2. Agora leia cada pacote devolvido';
    $('#nome').textContent = d.motorista;
    $('#rota').textContent = d.levou !== null ? `Rota de ${d.dia === d.hoje ? 'hoje' : br(d.dia)}: levou ${d.levou}, entregou ${d.entregues}` : 'Sem rota nos últimos dias. As leituras ficam registradas em hoje.';
    const c = $('#conta'); c.replaceChildren();
    const num = (v, t, cls) => { const x = el('div', cls); x.append(el('b', '', v === null ? '—' : String(v)), el('span', '', t)); c.append(x); };
    // No autoatendimento, "faltando" conta o que ele ainda não leu; quem confere é a GoBox ou o ML.
    const lidos = auto ? d.itens.length : d.itens.filter((i) => i.origem === 'agencia').length; const faltam = auto ? (d.esperado === null ? null : Math.max(0, d.esperado - lidos)) : d.faltam;
    num(d.esperado, 'para devolver'); num(lidos, 'lidos aqui');
    num(faltam, faltam === 0 ? 'faltando: tudo certo' : 'faltando', faltam ? 'falta' : faltam === 0 ? 'certo' : '');
    mostrarMl(d.ml);
    $('#itens').replaceChildren(...d.itens.map((i) => {
      const li = el('li'); const a = el('div'); a.append(el('strong', '', i.codigo));
      const noMl = d.ml && d.ml.pacotes && d.ml.pacotes[i.codigo];
      const [t, cl] = i.baixaMl ? [`Lido às ${hora(i.em)} · baixa no Mercado Livre feita`, 'feito'] : noMl ? textoMl(noMl, i) : auto ? [`Lido às ${hora(i.em)}${i.encontrado ? '' : ' · a GoBox vai conferir'}`, i.encontrado ? 'feito' : 'pend'] : i.origem === 'link' && !i.baixaMl ? ['O entregador disse que devolveu. Leia para confirmar', 'pend'] : !i.encontrado ? [`Lido às ${hora(i.em)} · não aparece no sistema`, 'pend'] : i.baixaMl ? [`Lido às ${hora(i.em)} · baixa no Mercado Livre feita`, 'feito'] : [`Lido às ${hora(i.em)} · falta receber no Mercado Livre`, 'pend'];
      a.append(el('small', cl, t)); li.append(a);
      if (i.podeDesfazer && !(noMl && noMl.situacao === 'enviado')) { const b = el('button', '', 'Desfazer'); b.type = 'button'; b.setAttribute('aria-label', `Desfazer ${i.codigo}`); b.addEventListener('click', async () => { try { mostrar(await api(`/${i.id}`, { method: 'DELETE' })); avisar('alerta', `${i.codigo} desfeito.`); } catch (e) { avisar('erro', e.message); } }); li.append(b); }
      return li;
    }));
  }
  function textoMl(p, i) {
    if (p.situacao === 'enviando') return [`Lido às ${hora(i.em)} · enviando ao Mercado Livre…`, 'pend'];
    if (p.situacao === 'enviado') return [`Lido às ${hora(i.em)} · enviado ao Mercado Livre`, 'feito'];
    return [auto ? 'Lido. No Mercado Livre a equipe da GoBox confere' : `O Mercado Livre não aceitou: ${p.texto}. Receba pelo aplicativo do ML`, 'pend'];
  }
  // Situação no Mercado Livre. Os botões são os da tela do ML, e só a equipe os vê.
  function mostrarMl(m) {
    clearTimeout(vigia); $('#ml').hidden = !m; if (!m) return;
    $('#ml').className = `dv-ml ${{ aberta: 'ok', terminada: 'ok', falhou: 'ruim', ocupada: 'ruim' }[m.estado] || ''}`; $('#ml-msg').textContent = m.mensagem || '';
    const antes = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.ml : null;
    $('#ml-botoes').replaceChildren(...(m.botoes || []).map((r) => { const b = el('button', '', r); b.type = 'button'; b.dataset.ml = r; b.addEventListener('click', () => tocarMl(r)); if (r === antes) setTimeout(() => b.focus(), 0); return b; }));
    if (m.estado === 'abrindo' || m.estado === 'aberta') vigia = setTimeout(atualizar, m.estado === 'abrindo' || Object.values(m.pacotes || {}).some((p) => p.situacao === 'enviando') ? 1500 : 6000);
  }
  async function atualizar() { if (!atual || document.hidden) { vigia = setTimeout(atualizar, 4000); return; } const quem = atual; try { const d = await api(auto ? '/estado' : `/motorista?nome=${encodeURIComponent(atual)}`); if (atual === quem && !ocupado) mostrar(d); } catch { vigia = setTimeout(atualizar, 6000); } }
  async function tocarMl(rotulo) {
    const sempre = dono && confirm(`Tocar em "${rotulo}" no Mercado Livre.\n\nOK = tocar agora e usar este botão sozinho no fim de toda devolução.\nCancelar = tocar só desta vez.`);
    avisar('alerta', `Tocando em "${rotulo}"…`);
    try { mostrar(await api('/ml/botao', { method: 'POST', body: { motorista: atual, rotulo, sempre } })); avisar('ok', `Mercado Livre: ${rotulo}.`); } catch (e) { avisar('erro', e.message); }
  }
  let dono = false;
  async function terminar() {
    if (!auto) { if (!$('#ml').hidden && $('#ml-botoes').children.length && !confirm('A devolução continua aberta no Mercado Livre. Terminar mesmo assim?')) return; if (comMl && atual) api('/ml/fechar', { method: 'POST', body: { motorista: atual } }).catch(() => {}); reiniciar(); return; }
    $('#trocar').disabled = true;
    try {
      const d = await api('/terminar', { method: 'POST', body: {} }); const n = d.itens.length; reiniciar();
      $('#pronto-nome').textContent = `Pronto, ${d.motorista.split(' ')[0]}`; $('#pronto-txt').textContent = `${n} pacote(s) lido(s). Entregue ${n === 1 ? 'o pacote' : 'os pacotes'} no balcão da GoBox.${d.esperado !== null && n < d.esperado ? ` Ainda falta(m) ${d.esperado - n} da sua rota.` : ''}`; $('#pronto').hidden = false;
      window.LeitorQr.som('pessoa');
    } catch (e) { avisar('erro', e.message); }
    $('#trocar').disabled = false;
  }
  function reiniciar() { clearTimeout(vigia); sessao = ''; $('#ml').hidden = true; atual = null; chave = null; fila = []; leitor.repetir(); $('#pessoa').hidden = true; $('#vincular').hidden = true; $('#sem-qr').hidden = Boolean(auto); $('#outro').hidden = !auto; $('#passo').textContent = auto ? '1. Leia o QR do aplicativo do Mercado Livre do entregador' : '1. Leia o QR Code do entregador'; $('#msg').textContent = ''; }
  function botoes(alvo, nomes, acao) { alvo.replaceChildren(...nomes.map((n) => { const b = el('button', '', n); b.type = 'button'; b.addEventListener('click', () => acao(n)); return b; })); }

  const TXT = { ok: ['ok', 'Devolvido'], confirmado: ['ok', 'Confirmado'], repetido: ['alerta', 'Já tinha sido lido'], nao_encontrado: ['alerta', 'Registrado, mas não aparece no sistema'], outra_empresa: ['alerta', 'Registrado. Não é do Mercado Livre'], com_outro: ['erro', 'Este pacote já foi devolvido por'] };
  async function processar(texto) {
    if (atual) {
      try {
        const r = await api('/pacote', { method: 'POST', body: { motorista: atual, texto } }); const [t, m] = TXT[r.situacao] || TXT.ok;
        window.LeitorQr.som(t); mostrar(r); avisar(t, r.situacao === 'com_outro' ? `${m} ${r.com}: ${r.codigo}` : `${m}: ${r.codigo}`);
      } catch (e) {
        // QR de outra pessoa no meio da leitura: troca de entregador.
        if (/QR do entregador|Não entendi/.test(e.message)) { try { const p = await api('/entregador', { method: 'POST', body: { texto } }); if (p.motorista && p.motorista !== atual) { window.LeitorQr.som('pessoa'); mostrar(p); avisar('ok', `Agora: ${p.motorista}`); return; } } catch { /* mostra o erro do pacote */ } }
        window.LeitorQr.som('erro'); avisar('erro', e.message);
      }
      return;
    }
    if (chave) return;
    try {
      const p = await api('/entregador', { method: 'POST', body: { texto } });
      if (p.motorista) { window.LeitorQr.som('pessoa'); mostrar(p); avisar('ok', `Olá, ${p.motorista.split(' ')[0]}. Leia os pacotes.`); return; }
      window.LeitorQr.som('alerta'); chave = p.chave; $('#vincular').hidden = false; $('#sem-qr').hidden = true; $('#passo').textContent = 'De quem é este QR?'; avisar('alerta', 'QR lido. Escolha o nome.');
      botoes($('#nomes'), p.motoristas, async (nome) => { try { mostrar(await api('/vincular', { method: 'POST', body: { chave, motorista: nome } })); avisar('ok', `QR ligado a ${nome}. Leia os pacotes.`); } catch (e) { avisar('erro', e.message); } });
    } catch (e) { window.LeitorQr.som('erro'); avisar('erro', e.message); }
  }
  // Uma leitura por vez: o leitor USB pode mandar vários códigos seguidos.
  async function ler(t) { fila.push(t); if (ocupado) return; ocupado = true; while (fila.length) await processar(fila.shift()); ocupado = false; }

  const leitor = window.LeitorQr.criar({ video: $('#video'), aoLer: ler });
  async function abrir() {
    $('#abrir').disabled = true; $('#abrir').textContent = 'Abrindo…';
    try { await leitor.abrir(); $('#abrir').hidden = true; $('#luz').hidden = !leitor.temLuz(); } catch (e) { avisar('erro', e.message); }
    $('#abrir').disabled = false; $('#abrir').textContent = 'Abrir a câmera';
  }
  let acesa = false;
  $('#abrir').addEventListener('click', abrir);
  $('#luz').addEventListener('click', async () => { acesa = !acesa; await leitor.luz(acesa).catch(() => {}); });
  $('#form').addEventListener('submit', (e) => { e.preventDefault(); const c = $('#codigo'); const v = c.value.trim(); c.value = ''; if (v) ler(v); c.focus(); });
  $('#foto').addEventListener('change', async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { const t = await window.LeitorQr.deFoto(f); if (t) ler(t); else { window.LeitorQr.som('erro'); avisar('erro', 'Não achei um código nessa foto. Tire mais de perto e sem reflexo.'); } } catch (er) { avisar('erro', er.message); } });
  $('#trocar').addEventListener('click', terminar);
  $('#proximo').addEventListener('click', () => { $('#pronto').hidden = true; });
  $('#cancelar-vinculo').addEventListener('click', reiniciar);
  // Volta para o início se ninguém ler nada por 3 minutos (não deixa a tela de um entregador aberta para o próximo).
  let parado; const vivo = () => { clearTimeout(parado); parado = setTimeout(reiniciar, 180_000); };
  for (const ev of ['click', 'keydown', 'touchstart']) document.addEventListener(ev, vivo, { passive: true }); vivo();
  addEventListener('pagehide', () => leitor.fechar());
  if (auto) {
    document.title = 'Devolver pacotes · GoBox'; document.querySelector('.dv-topo strong').textContent = 'Devolver pacotes'; $('#voltar').hidden = location.hash !== '#minha-rota' || history.length < 2; $('#voltar').addEventListener('click', (e) => { e.preventDefault(); history.back(); }); $('#foto-caixa').hidden = true; $('#sem-qr').hidden = true;
    $('#passo').textContent = '1. Leia o QR do aplicativo do Mercado Livre do entregador'; $('#form').classList.add('sem-foto'); $('#codigo').placeholder = 'Ou digite o número do pacote'; $('#codigo').inputMode = 'numeric';
    $('#outro').hidden = false; $('#outro').addEventListener('toggle', () => { if ($('#outro').open) $('#outro-qr').src = `${BASE}/qr.svg`; });
  }
  api('').then((d) => {
    comMl = Boolean(d.ml); dono = d.quem === 'Administrador'; if (auto) return;
    $('#quem').textContent = d.quem; if (d.quem === 'Administrador') $('#voltar').href = '/admin/#entregas';
    botoes($('#lista-nomes'), d.motoristas.map((m) => m.nome), async (n) => { try { mostrar(await api(`/motorista?nome=${encodeURIComponent(n)}`)); avisar('ok', `${n}. Leia os pacotes.`); } catch (e) { avisar('erro', e.message); } });
  }).catch((e) => avisar('erro', e.message));
}());
