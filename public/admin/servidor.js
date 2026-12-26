'use strict';
// Painel do celular-servidor: portais, serviços, bateria e endereço público.
(function () {
  const $ = (s) => document.querySelector(s);
  const NOMES = { 'gobox-site': 'Site', ngrok: 'Link da internet', dominio: 'Domínio próprio', tunel: 'Túnel antigo', navegador: 'Navegador dos portais', tela: 'Tela do navegador', monitor: 'Avisos', robo: 'Robô do WhatsApp', controle: 'Canal de manutenção', jellyfin: 'Filmes e músicas' };
  const CODIGOS = [['Ligar tudo depois de reiniciar o celular', 'termux-wake-lock; pm2 resurrect'], ['Religar tudo', 'pm2 restart all'], ['Ver o que está no ar', 'pm2 ls'], ['Religar só o link da internet', 'pm2 restart ngrok'], ['Religar o robô do WhatsApp', 'pm2 restart robo'], ['Ver o QR do WhatsApp', 'pm2 logs robo'], ['Buscar atualização', 'bash ~/atualizar.sh'], ['Trocar a senha do painel', 'cd ~/gobox-consulta && bash scripts/trocar-senha-painel.sh']];
  const SIT = { atualizado: ['ok', 'Em dia'], desatualizado: ['alerta', 'Atrasado'], falhou: ['erro', 'Falhou'], sem_dados: ['alerta', 'Sem dados'] };

  function ha(iso) {
    if (!iso) return 'nunca';
    const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (min < 1) return 'agora'; if (min < 60) return `há ${min} min`;
    const h = Math.floor(min / 60); return h < 24 ? `há ${h} h` : `há ${Math.floor(h / 24)} d`;
  }
  function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; }
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  async function carregar() {
    const r = await fetch('/admin/api/servidor', { credentials: 'same-origin' });
    if (r.status === 401) { $('#painel').hidden = true; $('#login').hidden = false; $('#resumo').textContent = 'Entre para ver o servidor'; return; }
    if (!r.ok) throw new Error('O servidor respondeu ' + r.status);
    desenhar(await r.json());
    // Aviso do iPhone abre direto na aba: servidor.html#ver=correios
    const m = location.hash.match(/^#ver=([a-z-]+)$/); if (primeira && m) window.goboxVer(m[1]);
    await seguranca();
    primeira = false;
  }

  function desenhar(d) {
    $('#login').hidden = true; $('#painel').hidden = false;
    const problemas = [];

    // Números do dia (toque num valor em reais para esconder/mostrar).
    const n = d.negocio || {};
    const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const hoje = $('#hoje'); hoje.innerHTML = '';
    const caixa = (t, v, det, cls = '', link) => { const c = el(link ? 'a' : 'div', 'cartao ' + cls); if (link) { c.href = link; c.style.textDecoration = 'none'; c.style.color = 'inherit'; } c.append(el('div', 'titulo', esc(t)), el('div', 'valor', v), el('div', 'detalhe', det || '')); hoje.append(c); return c; };
    caixa('Ganho hoje', brl(n.ganhoHoje), `${n.entraramHoje ?? 0} pacotes entraram · média ${brl(n.mediaDia)}/dia`, 'destaque dinheiro', '/admin/#financeiro');
    caixa('No mês', brl(n.totalMes), n.liquidoMes != null && n.liquidoMes !== n.totalMes ? `Fica para a GoBox: ${brl(n.liquidoMes)}` : `${n.pacotesMes ?? 0} pacotes`, 'dinheiro', '/admin/#financeiro');
    caixa('Na agência', String(n.naAgencia ?? '—'), 'pacotes agora', '', '/admin/#pacotes');
    const r0 = n.rota || {};
    caixa('Rota de hoje', r0.rotas ? `${r0.entregues}/${r0.entregues + r0.falhas + r0.pendentes}` : 'Sem rota', r0.rotas ? `entregues · ${r0.falhas} insucesso(s) · ${r0.pendentes} na rua` : 'nenhuma no Mercado Livre até agora', '', '/admin/#entregas');
    if (localStorage.getItem('gobox-oculto') === '1') hoje.classList.add('oculto');
    for (const c of hoje.querySelectorAll('.dinheiro .valor')) c.addEventListener('click', (ev) => { ev.preventDefault(); hoje.classList.toggle('oculto'); localStorage.setItem('gobox-oculto', hoje.classList.contains('oculto') ? '1' : '0'); });

    const fontes = $('#fontes'); fontes.innerHTML = '';
    const MOT = { login: 'Pede login', sem_internet: 'Sem internet no S23', sem_resposta: 'A aba travou', fechada: 'A aba fechou' };
    for (const f of d.fontes) {
      const motivo = (d.motivos || {})[f.id];
      let [cls, txt] = SIT[f.situacao] || ['alerta', f.situacao];
      if (motivo === 'login') { cls = 'erro'; txt = 'Pede login'; }
      if (cls !== 'ok') problemas.push({ nome: `${f.nome}: ${motivo && MOT[motivo] ? MOT[motivo].toLowerCase() : txt.toLowerCase()}`, ver: f.id, botao: motivo === 'login' ? 'Fazer login' : 'Ver a aba' });
      const c = el('button', 'cartao ' + cls); c.type = 'button';
      c.append(el('span', 'titulo', esc(f.nome)), el('span', 'valor', `<span class="ponto"></span>${esc(txt)}`), el('span', 'detalhe', `Última leitura ${ha(f.ultima)}`));
      // Conferência: o que o portal tem na agência × o que o site mostra.
      const GR = { drop_off: 'Envios', retirada: 'Retiradas', envio: 'Na agência', estoque: 'Na agência' };
      for (const k of (d.conferencia || []).filter((x) => x.fonte === f.id)) c.append(el('span', 'detalhe conf ' + (k.ok ? 'ok' : 'dif'), `${GR[k.grupo] || k.grupo}: ${Number(k.portal)} no portal, ${Number(k.site)} no site ${k.ok ? '✓' : '⚠'}`));
      c.addEventListener('click', () => window.goboxVer(f.id));
      fontes.append(c);
    }
    if (d.sacas) {
      const login = (d.motivos || {}).sacas === 'login';
      const c = el('button', 'cartao ' + (login ? 'erro' : d.sacas.falhas ? 'alerta' : 'ok')); c.type = 'button';
      c.append(el('span', 'titulo', 'Sacas'), el('span', 'valor', `<span class="ponto"></span>${login ? 'Pede login' : `${d.sacas.envios} hoje`}`),
        el('span', 'detalhe', d.sacas.falhas ? `${d.sacas.falhas} aviso(s) com falha` : 'Avisos em dia'));
      c.addEventListener('click', () => window.goboxVer('sacas'));
      fontes.append(c);
    }

    const cel = $('#celular'); cel.innerHTML = '';
    const card = (t, v, det, cls = '') => { const c = el('div', 'cartao ' + cls); c.append(el('div', 'titulo', t), el('div', 'valor', v), el('div', 'detalhe', det || '')); cel.append(c); };
    if (d.bateria) {
      const b = d.bateria; const ruim = b.nivel < 25 && !b.carregando;
      if (ruim) problemas.push({ nome: `Bateria em ${b.nivel}%: ligue o carregador` });
      card('Bateria', `${b.nivel}%`, `${b.carregando ? 'Na tomada' : 'Fora da tomada'}${b.temperatura != null ? ` · ${Math.round(b.temperatura)} °C` : ''}`, ruim ? 'erro' : '');
    } else card('Bateria', '—', 'Sem leitura agora');
    if (d.whatsapp) { if (!d.whatsapp.conectado) problemas.push(d.whatsapp.precisaQr ? { nome: (d.whatsapp.falta || []).includes('servidor') ? 'Falta ler o QR do número do servidor (WhatsApp)' : (d.whatsapp.falta || []).includes('empresa') ? 'Falta ler o QR do número da empresa (WhatsApp)' : 'WhatsApp desconectado: precisa ler o QR', link: '/admin/whatsapp.html', botao: 'Conectar' } : { nome: 'WhatsApp desconectado', acao: 'religar-robo', botao: 'Religar o robô' }); card('WhatsApp', d.whatsapp.conectado ? 'Conectado' : 'Desligado', 'Robô e Achadinhos', d.whatsapp.conectado ? '' : 'erro'); }
    if (d.achadinhos) card('Achadinhos', d.achadinhos.ativo ? `${d.achadinhos.hoje} hoje` : 'Pausado', `${d.achadinhos.fila} ofertas na fila`, d.achadinhos.falhou ? 'alerta' : '');
    if (d.midia) {
      const m = d.midia; const c = el(m.online && m.endereco ? 'a' : 'div', 'cartao ' + (m.online ? '' : 'alerta')); if (m.endereco && m.online) { c.href = m.endereco; c.target = '_blank'; c.rel = 'noopener'; c.style.textDecoration = 'none'; c.style.color = 'inherit'; }
      c.append(el('div', 'titulo', 'Filmes e músicas'), el('div', 'valor', !m.online ? 'Fora do ar' : m.configurado ? 'No ar' : 'Falta criar seu usuário'), el('div', 'detalhe', `${m.hd ? `HD: ${m.hd.livreGb} GB livres de ${m.hd.totalGb}` : 'Sem HD ligado'} · só no Wi-Fi da loja: ${m.endereco || ''}`)); cel.append(c);
    }
    if (d.disco) card('Espaço livre', `${Math.round(d.disco.livreGb)} GB`, `de ${Math.round(d.disco.totalGb)} GB · ligado há ${d.ligadoHaHoras < 48 ? `${Math.round(d.ligadoHaHoras)} h` : `${Math.floor(d.ligadoHaHoras / 24)} dias`}`);

    const lista = $('#servicos'); lista.innerHTML = '';
    if (!d.servicos.length) lista.append(el('div', 'linha', '<span>Sem informação dos serviços agora</span>'));
    for (const s of d.servicos) {
      if (!s.online) problemas.push({ nome: `Parado: ${NOMES[s.nome] || s.nome}`, acao: 'religar-tudo', botao: 'Religar tudo' });
      const l = el('div', 'linha ' + (s.online ? 'ok' : 'erro'));
      l.append(el('span', '', `<span class="ponto"></span>${esc(NOMES[s.nome] || s.nome)}`), el('span', 'info', s.online ? 'No ar' : 'Parado'));
      lista.append(l);
    }

    const ac = $('#acoes'); ac.innerHTML = '';
    for (const x of d.acoes || []) {
      const b = el('button', 'acao', `<b>${esc(x.nome)}</b><small>${esc(x.texto)}</small>`); b.type = 'button';
      b.addEventListener('click', () => executar(x.id, x.nome, b)); ac.append(b);
    }
    const av = $('#avisos'); av.innerHTML = '';
    if (!(d.avisos || []).length) av.append(el('li', 'vazio', 'Nenhum aviso ainda.'));
    for (const x of d.avisos || []) av.append(el('li', x.ruim ? 'ruim' : '', `<b>${esc(x.titulo)}</b><time>${ha(x.em)}</time><p>${esc(x.texto)}</p>`));

    // Domínio próprio: quando vence, aviso de renovação e volta ao endereço anterior.
    const dm = d.dominio || {}; const tem = Boolean(dm.dominio); $('#dom-titulo').textContent = tem ? 'Domínio próprio' : 'Usar um domínio próprio';
    if (tem && dm.voltou) problemas.push({ nome: `${dm.dominio} ${dm.voltou === 'vencido' ? 'venceu' : 'parou de abrir'}: o site está no endereço anterior`, link: 'https://registro.br/painel/', botao: 'Abrir o Registro.br' });
    else if (tem && dm.dias != null && dm.dias <= 30) problemas.push({ nome: dm.dias < 0 ? `Domínio vencido desde ${dm.vence}` : dm.dias === 0 ? 'O domínio vence hoje' : `O domínio vence em ${dm.dias} ${dm.dias === 1 ? 'dia' : 'dias'} (${dm.vence})`, link: 'https://registro.br/painel/', botao: 'Renovar' });
    const dv = $('#dom-validade'); dv.hidden = !(tem && dm.vence); dv.textContent = dm.vence ? `${dm.dominio} ${dm.dias < 0 ? 'venceu' : 'vence'} em ${dm.vence}.${dm.dias > 60 ? ' Você recebe avisos a partir de 60 dias antes.' : ''}` : '';

    const pr = $('#problemas'); pr.innerHTML = ''; pr.hidden = !problemas.length;
    for (const x of problemas) {
      const l = el('div', 'problema', `<span>${esc(x.nome)}</span>`);
      if (x.botao) { const b = el('button', 'botao pequeno', esc(x.botao)); b.type = 'button'; b.addEventListener('click', () => (x.link ? (location.href = x.link) : x.ver ? window.goboxVer(x.ver) : executar(x.acao, x.botao, b))); l.append(b); }
      pr.append(l);
    }

    const a = $('#endereco'); a.textContent = d.enderecoPublico || '—'; a.href = d.enderecoPublico || '#';

    const r = $('#resumo');
    r.textContent = problemas.length ? (problemas.length === 1 ? '1 coisa precisa de você' : `${problemas.length} coisas precisam de você`) : 'Tudo funcionando';
    r.className = 'resumo ' + (problemas.length ? 'erro' : 'ok');
  }

  $('#login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await fetch('/admin/api/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usuario: $('#usuario').value, senha: $('#senha').value }) });
    if (!r.ok) { $('#erro-login').textContent = (await r.json().catch(() => ({}))).erro || 'Não entrou.'; return; }
    rodar();
  });
  $('#copiar').addEventListener('click', () => navigator.clipboard && navigator.clipboard.writeText($('#endereco').textContent));
  $('#atualizar').addEventListener('click', () => rodar());
  async function executar(id, nome, b) {
    if (!confirm(`${nome}?`)) return;
    b.disabled = true; const antes = b.innerHTML; b.textContent = 'Fazendo…';
    try {
      const r = await fetch('/admin/api/servidor/acao', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao: id }) });
      const d = await r.json().catch(() => ({})); b.textContent = r.ok ? d.msg : (d.erro || 'Não deu certo.');
    } catch { b.textContent = 'Sem resposta. Espere 1 minuto e atualize a tela.'; }
    setTimeout(() => { b.innerHTML = antes; b.disabled = false; rodar(); }, 6000);
  }
  for (const [t, c] of CODIGOS) {
    const li = el('li', '', `<span>${esc(t)}</span><code>${esc(c)}</code>`); const b = el('button', 'botao pequeno', 'Copiar'); b.type = 'button';
    b.addEventListener('click', async () => { try { await navigator.clipboard.writeText(c); b.textContent = 'Copiado'; } catch { b.textContent = 'Segure para copiar'; } setTimeout(() => { b.textContent = 'Copiar'; }, 1800); });
    li.append(b); $('#codigos').append(li);
  }
  for (const n of ['gobox-site', 'robo', 'navegador', 'monitor', 'ngrok', 'dominio', 'jellyfin', 'controle']) $('#reg-servico').append(new Option(NOMES[n] || n, n));
  async function registros() {
    const t = $('#reg-texto'); t.textContent = 'Lendo…';
    try { const r = await fetch(`/admin/api/servidor/registros/${$('#reg-servico').value}`, { credentials: 'same-origin' }); const d = await r.json(); t.textContent = r.ok ? [...(d.error.length ? ['— Erros —', ...d.error, ''] : []), '— Atividade —', ...d.out].join('\n') : d.erro; t.scrollTop = t.scrollHeight; } catch { t.textContent = 'Não consegui ler agora.'; }
  }
  $('#reg-servico').addEventListener('change', registros);
  $('#reg-servico').closest('details').addEventListener('toggle', (e) => { if (e.target.open) registros(); });
  // ---------- segurança ----------
  const seg = async (c, m) => { const r = await fetch('/admin/api/seguranca' + c, { method: m || 'GET', credentials: 'same-origin' }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não deu certo.'); return d; };
  const dataBr = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  let copias = []; let liberado = false;
  async function seguranca() {
    let d; try { d = await seg(''); } catch { return; }
    copias = d.copias; liberado = d.liberado;
    const linhas = [[d.errosSenha ? `${d.errosSenha} senha(s) errada(s) nos últimos 15 minutos` : 'Nenhuma tentativa de senha agora', !d.errosSenha], [d.bloqueios ? `${d.bloqueios} robô(s) de ataque barrado(s)` : 'Nenhum robô de ataque barrado', true],
      [copias.length ? `Última cópia dos dados: ${copias[0].dia.split('-').reverse().join('/')} (${copias[0].mb} MB)` : 'Ainda não há cópia dos dados', copias.length > 0]];
    const box = $('#seg-resumo'); box.innerHTML = '';
    for (const [t, ok] of linhas) box.append(el('div', 'seg-linha ' + (ok ? 'ok' : 'alerta'), `<span class="ponto"></span>${esc(t)}`));
    if (d.aparelhos.length) { const x = el('details', 'seg-ap', `<summary>${d.aparelhos.length} aparelho(s) já entraram no painel</summary>`); for (const a of d.aparelhos) x.append(el('div', 'seg-linha', `${esc(a.nome)}<time>último acesso ${dataBr(a.ultimo)}</time>`)); box.append(x); }
    if (location.hash === '#seguranca' && primeira) $('#seguranca').scrollIntoView();
  }
  const ocupar = async (b, f) => { const s = b.querySelector('small'); const antes = s.textContent; b.disabled = true; s.textContent = 'Fazendo…'; try { s.textContent = await f(); } catch (e) { s.textContent = e.message; } setTimeout(() => { s.textContent = antes; b.disabled = false; }, 5000); seguranca(); };
  $('#seg-copiar').addEventListener('click', (e) => ocupar(e.currentTarget, async () => { const d = await seg('/copiar', 'POST'); return `Pronto: ${d.copia.mb} MB guardados.`; }));
  const baixar = () => { if (copias.length) location.href = `/admin/api/seguranca/copia/${copias[0].nome}`; };
  $('#seg-baixar').addEventListener('click', async () => { await seguranca(); if (!copias.length) { alert('Ainda não há cópia. Toque em “Guardar uma cópia” primeiro.'); return; } if (liberado) baixar(); else window.goboxConfirmarSenha(baixar); });
  $('#seg-sair').addEventListener('click', async () => { if (!confirm('Sair de todos os aparelhos, inclusive deste e do painel da equipe?')) return; try { await seg('/sair-de-todos', 'POST'); location.reload(); } catch (e) { alert(e.message); } });

  // ---------- domínio próprio ----------
  const dom = async (c, corpo) => { const r = await fetch('/admin/api/dominio' + c, { method: corpo === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: corpo === undefined ? undefined : JSON.stringify(corpo) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(d.erro || 'Sem resposta. Tente de novo.'), { senha: d.senha }); return d; };
  function mostrarDominio(d) {
    const pronto = d.emUso || Boolean(d.voltou); $('#dom-uso').hidden = !d.dominio; $('#dom-passos').hidden = pronto; $('#dom-form').hidden = pronto; $('#dom-voltar').hidden = !d.emUso;
    $('#dom-txt').textContent = d.emUso ? `https://${d.dominio} está em uso. Se ele parar ou vencer, o site volta sozinho para o endereço anterior, que continua funcionando.` : d.voltou ? `${d.dominio} ${d.voltou === 'vencido' ? 'venceu e' : ''} parou de abrir, e o site voltou para o endereço anterior. Quando o domínio responder, ele volta sozinho.`.replace('  ', ' ') : d.dominio ? `${d.dominio} está configurado, mas ainda não respondeu.` : '';
    if (d.dominio) $('#dom-nome').value = d.dominio;
    const pode = d.autorizado || d.temCodigo || $('#dom-codigo').value; $('#dom-ligar').hidden = !pode; $('#dom-autorizar').hidden = Boolean(d.autorizado || d.temCodigo); if (pode) $('#dom-link').hidden = true; $('#dom-codigo').placeholder = d.temCodigo ? 'Já guardado. Cole só se mudou' : 'cloudflared … eyJ…';
    if (d.ok === true) $('#dom-msg').textContent = 'Pronto. O site já responde pelo domínio novo e vai reiniciar em alguns segundos.'; else if (d.motivo) $('#dom-msg').textContent = d.motivo;
  }
  const domFazer = async (b, txt, f) => { const antes = b.textContent; b.disabled = true; b.textContent = txt; $('#dom-msg').textContent = ''; try { mostrarDominio(await f()); } catch (e) { if (e.senha) window.goboxConfirmarSenha(() => domFazer(b, txt, f)); else $('#dom-msg').textContent = e.message; } b.disabled = false; b.textContent = antes; };
  $('#dominio').addEventListener('toggle', (e) => { if (e.target.open) dom('').then(mostrarDominio, () => {}); });
  $('#dom-form').addEventListener('submit', (e) => { e.preventDefault(); const corpo = { dominio: $('#dom-nome').value, codigo: $('#dom-codigo').value }; domFazer($('#dom-ligar'), 'Ligando… leva até 1 minuto', async () => { const d = await dom('', corpo); $('#dom-codigo').value = ''; return d; }); });
  $('#dom-codigo').addEventListener('input', () => { $('#dom-ligar').hidden = !$('#dom-codigo').value; });
  // Abre a permissão da Cloudflare e espera: quando a pessoa autoriza, liga sozinho.
  let esperaDom = null;
  function esperarDom(n) { clearTimeout(esperaDom); if (n <= 0 || $('#dom-link').hidden) return; esperaDom = setTimeout(async () => { let d = null; try { d = await dom(''); } catch { /* tenta de novo */ } if (d && d.autorizado) { mostrarDominio(d); $('#dom-msg').textContent = 'Autorizado. Ligando o domínio…'; $('#dom-form').requestSubmit(); } else esperarDom(n - 1); }, 4000); }
  $('#dom-autorizar').addEventListener('click', (e) => domFazer(e.currentTarget, 'Preparando…', async () => {
    const r = await dom('/autorizar', {}); const d = await dom(''); if (r.link) { $('#dom-link').href = r.link; $('#dom-link').hidden = false; setTimeout(() => { $('#dom-autorizar').hidden = true; $('#dom-msg').textContent = 'Toque em abrir, entre na Cloudflare, escolha o domínio e toque em Authorize. Depois volte aqui: o resto é sozinho.'; }, 0); esperarDom(200); } return d;
  }));
  $('#dom-conferir').addEventListener('click', (e) => domFazer(e.currentTarget, 'Conferindo…', () => dom('/conferir', {})));
  $('#dom-voltar').addEventListener('click', (e) => { if (confirm('Voltar a usar o endereço anterior? O domínio próprio para de abrir o site até você ligar de novo.')) domFazer(e.currentTarget, 'Voltando…', () => dom('/voltar', {})); });

  document.addEventListener('gobox-atualizar', () => rodar());
  let primeira = true;
  function rodar() { carregar().catch((e) => { $('#resumo').textContent = e.message; $('#resumo').className = 'resumo erro'; }); }
  rodar();
  // Só atualiza com a tela à vista: poupa o limite do link gratuito.
  setInterval(() => { if (!document.hidden && $('#vivo').hidden) rodar(); }, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && $('#vivo').hidden) rodar(); });
}());
