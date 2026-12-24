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
    const r = await fetch('/admin/api/whatsapp' + (corpo ? '' : '?qr=servidor'), { method: corpo ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
    if (r.status === 401) { location.href = '/admin/servidor.html'; throw new Error('Entre no painel de novo.'); }
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não deu certo agora.');
    return d;
  }
  function qr(el, svg) { el.hidden = !svg; el.replaceChildren(...(svg ? [document.importNode(new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement, true)] : [])); }
  function mostrar(d) {
    const sv = d.servidor; const ps = d.pessoal;
    ['#servidor', '#funcoes', '#pessoal'].forEach((s) => { $(s).hidden = false; });
    estado($('#sv-estado'), sv.conectado, 'Conectado', d.numeroServidor ? 'Falta conectar' : 'Falta o número');
    $('#sv-num').textContent = d.numeroServidor; $('#sv-form').hidden = !!d.numeroServidor;
    $('#sv-passos').hidden = sv.conectado || !d.numeroServidor; qr($('#sv-qr'), sv.svg);
    $('#sv-espera').textContent = sv.svg ? 'Esperando a leitura. O código muda sozinho.' : 'Gerando o código. Leva uns 20 segundos…';
    if (!sv.conectado && sv.erro === 'outro-numero') $('#sv-espera').textContent = 'O código foi lido por outro WhatsApp, não o do servidor. Desfiz. Leia com o WhatsApp do S23.';
    $('#sv-chip').hidden = !sv.conectado; $('#sv-recarga').textContent = d.recargaAte ? `Recarregue o chip até ${data(d.recargaAte)} para não perder o número.` : 'Anote a última recarga do chip para eu avisar da próxima.';

    const lista = $('#fn-lista'); lista.replaceChildren();
    for (const f of d.funcoes) {
      const no = f.numero === 'servidor'; const l = document.createElement('div'); l.className = 'zap-fn';
      const t = document.createElement('div'); const b = document.createElement('b'); b.textContent = f.nome; const s = document.createElement('small');
      s.textContent = !no ? 'Seu número' : sv.conectado ? (f.id === 'achadinhos' && d.aquecendoAte ? 'Número do servidor e o seu, dividindo' : 'Número do servidor') : ps.ativo && f.id !== 'atendimento' && !(f.id === 'achadinhos' && d.achadinhosSoServidor) ? 'Número do servidor, assim que conectar. Até lá, o seu' : 'Número do servidor';
      s.className = no && sv.conectado ? 'sv' : ''; t.append(b, s); l.append(t);
      if (!no || (ps.ativo && !(f.id === 'achadinhos' && d.achadinhosSoServidor))) {
        const bt = document.createElement('button'); bt.type = 'button'; bt.className = 'zap-bt' + (no ? '' : ' cheio'); bt.textContent = no ? 'Voltar para o meu' : 'Passar para o servidor';
        bt.disabled = !no && !sv.conectado; bt.setAttribute('aria-label', `${bt.textContent}: ${f.nome}`);
        bt.addEventListener('click', () => fazer({ acao: no ? 'voltar' : 'passar', funcao: f.id }, no ? 'Voltou para o seu número.' : 'Pronto, passou para o número do servidor.')); l.append(bt);
      }
      lista.append(l);
    }
    const n = $('#fn-nota'); n.replaceChildren();
    if (d.aquecendoAte) {
      n.append(`Até ${data(d.aquecendoAte)}, o número do servidor posta 1 de cada 3 ofertas e o seu posta as outras. Número novo que já começa mandando muita propaganda é bloqueado mais fácil. `);
      const b = document.createElement('button'); b.type = 'button'; b.className = 'zap-bt'; b.textContent = 'Usar só o do servidor já'; b.addEventListener('click', () => { if (confirm('O risco de o WhatsApp bloquear o número novo aumenta. Usar só ele mesmo assim?')) fazer({ acao: 'sem-dividir' }, 'Agora só o número do servidor posta.'); }); n.append(b);
    } else if (d.devagarAte) {
      n.append(`Até ${data(d.devagarAte)}, as ofertas saem três vezes mais espaçadas: só o número do servidor posta, e número novo que manda muita propaganda é bloqueado mais fácil. `);
      const b = document.createElement('button'); b.type = 'button'; b.className = 'zap-bt'; b.textContent = 'Voltar ao ritmo normal já'; b.addEventListener('click', () => { if (confirm('O risco de o WhatsApp bloquear o número novo aumenta. Voltar ao ritmo normal mesmo assim?')) fazer({ acao: 'sem-dividir' }, 'Ofertas no ritmo normal.'); }); n.append(b);
    } else n.textContent = 'Se um número cair, o outro assume os grupos até ele voltar.';

    estado($('#ps-estado'), ps.conectado, 'Conectado', ps.ativo ? 'Desconectado' : 'Fora do robô');
    $('#ps-nota').textContent = !ps.ativo ? 'Seu número não faz mais nada no robô.' : d.podeTirarPessoal ? 'Tudo já sai pelo número do servidor. Você pode tirar o seu.' : 'Segura tudo que ainda não passou para o número do servidor. Dá para tirar quando as quatro funções passarem.';
    qr($('#ps-qr'), ps.svg); $('#ps-tirar').hidden = !d.podeTirarPessoal;
  }
  async function fazer(corpo, feito) {
    if (ocupado) return; ocupado = true; dizer('Fazendo…');
    document.querySelectorAll('main button').forEach((b) => { b.disabled = true; });
    try { const d = await api(corpo); antes = ''; mostrar(d); dizer(feito); } catch (e) { antes = ''; dizer(e.message, true); }
    document.querySelectorAll('main button').forEach((b) => { b.disabled = false; });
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
  $('#ps-tirar').addEventListener('click', () => { if (confirm('Tirar seu número do robô? Você continua nos grupos; só o robô deixa de usar o seu WhatsApp.')) fazer({ acao: 'tirar-pessoal' }, 'Seu número saiu do robô.'); });
  ver();
}());
