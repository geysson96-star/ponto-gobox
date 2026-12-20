'use strict';
// Painel do celular-servidor: portais, serviços, bateria e endereço público.
(function () {
  const $ = (s) => document.querySelector(s);
  const NOMES = { 'gobox-site': 'Site', tunel: 'Túnel (endereço público)', navegador: 'Navegador dos portais', tela: 'Tela virtual (VNC)', monitor: 'Monitor de alertas' };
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
    caixa('Rota de hoje', `${r0.entregues ?? 0}/${r0.levados ?? 0}`, `entregues/levados · ${r0.saiuMl ?? 0} saíram pelo ML`, '', '/admin/#entregas');
    if (localStorage.getItem('gobox-oculto') === '1') hoje.classList.add('oculto');
    for (const c of hoje.querySelectorAll('.dinheiro .valor')) c.addEventListener('click', (ev) => { ev.preventDefault(); hoje.classList.toggle('oculto'); localStorage.setItem('gobox-oculto', hoje.classList.contains('oculto') ? '1' : '0'); });

    const fontes = $('#fontes'); fontes.innerHTML = '';
    for (const f of d.fontes) {
      const [cls, txt] = SIT[f.situacao] || ['alerta', f.situacao];
      if (cls !== 'ok') problemas.push(f.nome);
      const sessao = f.erro && /sess[aã]o|login/i.test(f.erro);
      const c = el('div', 'cartao ' + cls);
      c.append(el('div', 'titulo', esc(f.nome)), el('div', 'valor', `<span class="ponto"></span>${txt}`),
        el('div', 'detalhe', `Última leitura ${ha(f.ultima)}${f.erro ? '<br>' + esc(sessao ? 'Login expirou: entre pelo TigerVNC' : f.erro) : ''}`));
      fontes.append(c);
    }
    if (d.sacas) {
      const c = el('div', 'cartao ' + (d.sacas.falhas ? 'alerta' : 'ok'));
      c.append(el('div', 'titulo', 'Sacas (ML Envios)'), el('div', 'valor', `<span class="ponto"></span>${d.sacas.envios} hoje`),
        el('div', 'detalhe', d.sacas.falhas ? `${d.sacas.falhas} aviso(s) com falha` : 'Avisos em dia'));
      fontes.append(c);
    }

    const lista = $('#servicos'); lista.innerHTML = '';
    if (!d.servicos.length) lista.append(el('div', 'linha', '<span>Sem informação do pm2</span>'));
    for (const s of d.servicos) {
      if (!s.online) problemas.push(NOMES[s.nome] || s.nome);
      const l = el('div', 'linha ' + (s.online ? 'ok' : 'erro'));
      l.append(el('span', '', `<span class="ponto"></span>${esc(NOMES[s.nome] || s.nome)}`),
        el('span', 'info', s.online ? `${s.memoriaMb ?? '?'} MB · ${s.reinicios} reinícios` : esc(s.situacao)));
      lista.append(l);
    }

    const cel = $('#celular'); cel.innerHTML = '';
    const card = (t, v, det, cls = '') => { const c = el('div', 'cartao ' + cls); c.append(el('div', 'titulo', t), el('div', 'valor', v), el('div', 'detalhe', det || '')); cel.append(c); };
    if (d.bateria) {
      const b = d.bateria; const ruim = b.nivel < 25 && !b.carregando;
      if (ruim) problemas.push('Bateria');
      card('Bateria', `${b.nivel}%`, `${b.carregando ? 'Na tomada' : 'Fora da tomada'} · ${b.temperatura != null ? Math.round(b.temperatura) + ' °C' : ''}`, ruim ? 'erro' : '');
    } else card('Bateria', '—', 'Instale o Termux:API para ver');
    card('Memória', `${Math.round((1 - d.memoria.livreMb / d.memoria.totalMb) * 100)}%`, `${d.memoria.livreMb} MB livres de ${d.memoria.totalMb}`);
    if (d.disco) card('Armazenamento', `${d.disco.livreGb} GB`, `livres de ${d.disco.totalGb} GB`);
    card('Ligado há', `${d.ligadoHaHoras} h`, `Atualizado ${new Date(d.agora).toLocaleTimeString('pt-BR')}`);

    const a = $('#endereco'); a.textContent = d.enderecoPublico || '—'; a.href = d.enderecoPublico || '#';

    const r = $('#resumo');
    r.textContent = problemas.length ? `Atenção: ${problemas.join(', ')}` : 'Tudo funcionando';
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
  function rodar() { carregar().catch((e) => { $('#resumo').textContent = e.message; $('#resumo').className = 'resumo erro'; }); }
  rodar(); setInterval(rodar, 30_000);
}());
