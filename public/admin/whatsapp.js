'use strict';
// Números do WhatsApp do robô: conecta o do servidor pelo QR, mostra qual número faz cada função e passa
// uma por vez, sem parar o que já funciona.
(function () {
  const $ = (s) => document.querySelector(s); const msg = $('#msg');
  let ocupado = false; let antes = '';
  const dizer = (t, erro) => { msg.textContent = t || ''; msg.classList.toggle('erro', !!erro); };
  const data = (t) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Bahia' });
  const estado = (el, ok, sim, nao) => { el.textContent = ok ? sim : nao; el.className = 'zap-estado ' + (ok ? 'ok' : 'erro'); };
  async function api(corpo) {
    const r = await fetch('/admin/api/whatsapp' + (corpo ? '' : '?qr=1'), { method: corpo ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
    if (r.status === 401) { location.href = '/admin/'; throw new Error('Entre no painel de novo.'); }
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não deu certo agora.');
    return d;
  }
  function qr(el, svg) { el.hidden = !svg; el.replaceChildren(...(svg ? [document.importNode(new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement, true)] : [])); }
  function mostrar(d) {
    const sv = d.servidor; const ps = d.pessoal;
    ['#servidor', '#empresa', '#funcoes', '#pessoal'].forEach((s) => { $(s).hidden = false; });
    const em = d.empresa; const NOME = { servidor: 'Número do servidor', empresa: 'Número da empresa', pessoal: 'Seu número' };
    estado($('#sv-estado'), sv.conectado, 'Conectado', d.numeroServidor ? 'Falta conectar' : 'Falta o número');
    $('#sv-num').textContent = d.numeroServidor; $('#sv-form').hidden = !!d.numeroServidor;
    $('#sv-passos').hidden = sv.conectado || !d.numeroServidor; qr($('#sv-qr'), sv.svg);
    $('#sv-espera').textContent = sv.svg ? 'Esperando a leitura. O código muda sozinho.' : 'Gerando o código. Leva uns 20 segundos…';
    if (!sv.conectado && sv.erro === 'outro-numero') $('#sv-espera').textContent = 'O código foi lido por outro WhatsApp, não o do servidor. Desfiz. Leia com o WhatsApp do S23.';
    $('#sv-chip').hidden = !sv.conectado; $('#sv-recarga').textContent = d.recargaAte ? `Recarregue o chip até ${data(d.recargaAte)} para não perder o número.` : 'Anote a última recarga do chip para eu avisar da próxima.';

    if (em.usar) estado($('#em-estado'), em.conectado, 'Conectado', 'Falta ler o código'); else { $('#em-estado').textContent = 'Não usado'; $('#em-estado').className = 'zap-estado'; }
    $('#em-num').textContent = em.numero || ''; $('#em-num').hidden = !em.numero;
    $('#em-passos').hidden = !em.usar || em.conectado; qr($('#em-qr'), em.svg);
    $('#em-espera').textContent = em.svg ? 'Esperando a leitura. O código muda sozinho.' : 'Gerando o código. Leva uns 20 segundos…';
    if (!em.conectado && em.erro === 'outro-numero') $('#em-espera').textContent = `O código foi lido pelo WhatsApp de final ${em.outro}, que é o seu ou o do servidor. Desfiz. Leia com o celular da empresa.`;
    $('#em-salvos').hidden = !em.conectado; $('#em-salvos-campo').checked = !!em.responderSalvos;

    $('#sv-sair').hidden = !sv.conectado; $('#em-sair').hidden = !em.conectado;
    const lista = $('#fn-lista'); lista.replaceChildren();
    const ligado = { servidor: sv.conectado, empresa: em.conectado, pessoal: ps.conectado };
    for (const f of d.funcoes) {
      const l = document.createElement('div'); l.className = 'zap-fn';
      const t = document.createElement('div'); const b = document.createElement('b'); b.textContent = f.nome; b.id = `fn-${f.id}`; const s = document.createElement('small');
      const espera = f.numero !== 'pessoal' && !ligado[f.numero];
      s.textContent = f.id === 'achadinhos' && d.aquecendoAte ? 'O do servidor e o seu, dividindo' : espera ? (ps.ativo && !(f.id === 'achadinhos' && d.achadinhosSoServidor) ? 'Falta conectar. Até lá, sai pelo seu' : 'Falta conectar') : 'Funcionando';
      s.className = espera ? '' : 'sv'; t.append(b, s); l.append(t);
      const sel = document.createElement('select'); sel.setAttribute('aria-labelledby', b.id);
      for (const o of f.opcoes) { const op = document.createElement('option'); op.value = o; op.textContent = NOME[o]; op.selected = o === f.numero; sel.append(op); }
      if (f.opcoes.length < 2) sel.disabled = true;
      sel.addEventListener('change', () => fazer(sel.value === 'pessoal' ? { acao: 'voltar', funcao: f.id } : { acao: 'passar', funcao: f.id, para: sel.value }, `Pronto: ${f.nome} no ${NOME[sel.value].toLowerCase()}.`));
      l.append(sel); lista.append(l);
    }
    const n = $('#fn-nota'); n.replaceChildren();
    if (d.aquecendoAte) {
      n.append(`Até ${data(d.aquecendoAte)}, o número do servidor posta 1 de cada 3 ofertas e o seu posta as outras. Número novo que já começa mandando muita propaganda é bloqueado mais fácil. `);
      const b = document.createElement('button'); b.type = 'button'; b.className = 'zap-bt'; b.textContent = 'Usar só o do servidor já'; b.addEventListener('click', () => { if (confirm('O risco de o WhatsApp bloquear o número novo aumenta. Usar só ele mesmo assim?')) fazer({ acao: 'sem-dividir' }, 'Agora só o número do servidor posta.'); }); n.append(b);
    } else if (d.devagarAte) {
      n.append(`Até ${data(d.devagarAte)}, as ofertas saem três vezes mais espaçadas: só o número do servidor posta, e número novo que manda muita propaganda é bloqueado mais fácil. `);
      const b = document.createElement('button'); b.type = 'button'; b.className = 'zap-bt'; b.textContent = 'Voltar ao ritmo normal já'; b.addEventListener('click', () => { if (confirm('O risco de o WhatsApp bloquear o número novo aumenta. Voltar ao ritmo normal mesmo assim?')) fazer({ acao: 'sem-dividir' }, 'Ofertas no ritmo normal.'); }); n.append(b);
    } else n.textContent = ps.ativo ? 'Se o do servidor cair, o seu assume os grupos até ele voltar.' : '';

    estado($('#ps-estado'), ps.conectado, 'Conectado', ps.ativo ? 'Desconectado' : 'Fora do robô');
    $('#ps-nota').textContent = !ps.ativo ? 'Seu número não faz mais nada no robô.' : d.podeTirarPessoal ? 'Tudo já sai pelos outros números. Você pode tirar o seu.' : 'Segura o que ainda não passou e fica de reserva dos grupos. Dá para tirar quando nada mais depender dele.';
    qr($('#ps-qr'), ps.svg); $('#ps-tirar').hidden = !d.podeTirarPessoal; $('#ps-sair').hidden = !ps.conectado; $('#ps-voltar').hidden = ps.ativo; $('#em-usar').hidden = em.usar;
    if (!mostrar.foi) { mostrar.foi = true; const alvo = /^#[a-z]+$/.test(location.hash) && $(location.hash); if (alvo) { const x = alvo.querySelector('details.zap-sair:not([hidden])'); if (x) x.open = true; alvo.scrollIntoView(); } }
  }
  async function fazer(corpo, feito) {
    if (ocupado) return; ocupado = true; dizer('Fazendo…');
    document.querySelectorAll('main button, main select, main input').forEach((b) => { b.disabled = true; });
    try { const d = await api(corpo); antes = ''; mostrar(d); dizer(feito); } catch (e) { antes = ''; dizer(e.message, true); document.querySelectorAll('main select').forEach((x) => { x.disabled = false; }); }
    document.querySelectorAll('main button, main input').forEach((b) => { b.disabled = false; });
    ocupado = false; ver(true);
  }
  let t = null;
  async function ver(quieto) {
    clearTimeout(t);
    if (!ocupado) {
      try { const d = await api(); const j = JSON.stringify(d); if (j !== antes) { antes = j; mostrar(d); } if (!quieto && msg.textContent === 'Carregando…') dizer(''); if (msg.dataset.rede) { delete msg.dataset.rede; dizer(''); } }
      catch { msg.dataset.rede = '1'; dizer('Sem resposta do servidor. Tentando de novo…', true); }
    }
    t = setTimeout(ver, 5000);
  }
  $('#sv-form').addEventListener('submit', (e) => { e.preventDefault(); fazer({ acao: 'numero', numero: $('#sv-campo').value }, 'Número salvo.'); });
  document.querySelector('[data-acao=recarreguei]').addEventListener('click', () => fazer({ acao: 'recarreguei' }, 'Anotado.'));
  $('#em-salvos-campo').addEventListener('change', (e) => fazer({ acao: 'responder-salvos', valor: e.target.checked }, e.target.checked ? 'Agora responde quem está salvo também.' : 'Só responde quem não está salvo.'));
  $('#ps-voltar').addEventListener('click', () => fazer({ acao: 'usar-pessoal' }, 'O código para ler aparece em alguns segundos.'));
  $('#em-usar').addEventListener('click', () => { if (confirm('O número da empresa passa a responder os clientes assim que você ler o código. Continuar?')) fazer({ acao: 'passar', funcao: 'atendimento', para: 'empresa' }, 'O código para ler aparece em alguns segundos.'); });
  $('#ps-tirar').addEventListener('click', () => { if (confirm('Tirar seu número do robô? Você continua nos grupos; só o robô deixa de usar o seu WhatsApp.')) fazer({ acao: 'tirar-pessoal' }, 'Seu número saiu do robô.'); });
  for (const b of document.querySelectorAll('[data-sair]')) b.addEventListener('click', () => {
    const empresa = b.dataset.sair !== 'servidor'; const trocar = b.dataset.modo === 'trocar'; const qual = { empresa: 'da empresa', servidor: 'do servidor', pessoal: 'que é o seu' }[b.dataset.sair];
    if (!confirm(trocar ? `Tirar o número ${qual} do robô e conectar outro? O WhatsApp continua normal no celular.` : `Desconectar o número ${qual}? O WhatsApp continua normal no celular; só o robô sai dele.`)) return;
    b.closest('details').open = false; fazer({ acao: 'sair', numero: b.dataset.sair, valor: b.dataset.modo }, trocar && !empresa ? 'Desconectado. Digite o número novo.' : 'Desconectado. O código para ler aparece em alguns segundos.');
  });
  ver();
}());
