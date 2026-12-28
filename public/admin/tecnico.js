'use strict';
// Tela do Técnico: conversa, passos do trabalho, proposta para aprovar com senha e pedidos anteriores.
(function () {
  const $ = (s) => document.querySelector(s); const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x !== undefined) e.textContent = x; return e; };
  let some = null; const dizer = (t) => { const m = $('#msg'); clearTimeout(some); m.textContent = t; m.hidden = !t; some = setTimeout(() => { m.hidden = true; }, 7000); };
  const quando = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Bahia', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  async function api(caminho, corpo) {
    const r = await fetch(`/admin/api/tecnico${caminho}`, { method: corpo ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
    if (r.status === 401) { location.href = '/admin/'; throw new Error('Entre no painel de novo.'); }
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não deu certo agora.'); return d;
  }
  // ---------- senha ----------
  const janela = $('#janela'); let confirmar = null;
  function comSenha({ titulo, texto, botao }, f) { $('#j-titulo').textContent = titulo; $('#j-texto').textContent = texto; $('#j-sim').textContent = botao; $('#j-erro').hidden = true; confirmar = f; janela.showModal(); $('#j-senha').focus(); }
  $('#j-nao').addEventListener('click', () => janela.close()); janela.addEventListener('close', () => { $('#j-senha').value = ''; confirmar = null; });
  $('#j-form').addEventListener('submit', async (e) => {
    e.preventDefault(); if (!confirmar) return; const b = $('#j-sim'); const nome = b.textContent; b.disabled = true; b.textContent = 'Aguarde…';
    try { await confirmar($('#j-senha').value); janela.close(); carregar(); } catch (er) { $('#j-erro').textContent = er.message; $('#j-erro').hidden = false; }
    b.disabled = false; b.textContent = nome;
  });
  // ---------- desenho ----------
  const ESTADOS = { 'no-ar': ['Publicado', ''], feito: ['Feito', ''], desfeito: ['Desfeito', 'alerta'], voltou: ['Voltou sozinho', 'ruim'], descartado: ['Descartado', 'alerta'], erro: ['Não deu certo', 'ruim'], proposta: ['Esperando você', 'alerta'], resposta: ['Respondido', ''], pergunta: ['Esperando você', 'alerta'] };
  const selo = (t, c) => el('span', `selo ${c || ''}`, t);
  function diff(t) { const p = el('pre'); for (const l of t.split('\n')) { if (/^(index |new file|--- |\+\+\+ )/.test(l)) continue; const c = /^diff --git/.test(l) ? 'a' : l[0] === '+' ? 'm' : l[0] === '-' ? 't' : ''; p.append(el('span', c, `${c === 'a' ? l.replace(/^diff --git a\/(.+) b\/.*$/, '$1') : l}\n`)); } return p; }
  function proposta(j) {
    const p = j.proposta; const c = el('div', 'proposta'); c.append(el('h2', '', p.titulo));
    if (p.tipo === 'codigo') { c.append(selo(`${p.testes} testes passaram`)); if (p.testesMudados) c.append(selo('Mexeu num teste que já existia', 'alerta')); }
    c.append(el('p', '', p.resumo)); const linha = (r, t) => { if (!t) return; const q = el('p'); q.append(el('b', '', `${r} `), t); c.append(q); }; linha('Como conferir:', p.conferir); linha('Atenção:', p.risco);
    if (p.tipo === 'codigo') { const d = el('details'); d.append(el('summary', '', `Ver o que muda no código (${p.arquivos.length} ${p.arquivos.length === 1 ? 'arquivo' : 'arquivos'})`), diff(p.diff)); c.append(d); }
    if (j.estado !== 'proposta') return c;
    const a = el('div', 'acoes'); const nao = el('button', 'b', 'Descartar'); nao.type = 'button'; nao.onclick = async () => { try { await api(`/${j.id}/descartar`, {}); carregar(); } catch (e) { dizer(e.message); } };
    const sim = el('button', 'b forte', p.tipo === 'acao' ? 'Fazer agora' : 'Publicar'); sim.type = 'button'; sim.onclick = () => comSenha({ titulo: p.titulo, texto: p.tipo === 'acao' ? 'Confirme para fazer agora no servidor.' : 'O site reinicia e volta em cerca de 1 minuto. Se não voltar bem, a mudança é desfeita sozinha.', botao: p.tipo === 'acao' ? 'Fazer agora' : 'Publicar' }, (senha) => api(`/${j.id}/publicar`, { senha }));
    a.append(nao, sim); c.append(a); return c;
  }
  let ultimo = ''; let vez = null; let dados = null;
  function desenhar(d) {
    dados = d; const j = d.atual; const trabalhando = Boolean(j && ['pensando', 'testando', 'publicando'].includes(j.estado));
    $('#desligado').hidden = d.ligado; $('#desligar').hidden = !d.ligado; $('#pedir').hidden = !d.ligado || trabalhando;
    const c = $('#conversa'); c.hidden = !j; const marca = JSON.stringify([j, d.ligado]);
    if (j && marca !== ultimo) {
      const aberto = c.querySelector('details[open]') !== null; c.replaceChildren(...j.falas.map((f) => el('p', `fala ${f.de}`, f.texto)));
      if (trabalhando) {
        const u = el('ul', 'passos'); const l = j.passos.slice(-8); u.append(...l.map((p, i) => el('li', i === l.length - 1 ? 'agora' : '', p.texto))); if (j.estado === 'publicando') u.append(el('li', 'agora', 'Publicando')); c.append(u);
        if (j.estado !== 'publicando') { const a = el('div', 'acoes'); const b = el('button', 'b', 'Parar'); b.type = 'button'; b.onclick = async () => { b.disabled = true; try { await api('/parar', {}); } catch (e) { dizer(e.message); } }; a.append(b); c.append(a); }
      }
      if (j.proposta) c.append(proposta(j)); if (j.resposta) c.append(el('p', 'fala', j.resposta));
      if (j.estado === 'no-ar') { const a = el('div', 'acoes'); if (j.vigia === 'conferindo') c.append(el('p', 'fala', 'Publicado. Estou conferindo se o site voltou bem…')); else c.append(selo('Publicado e no ar')); const b = el('button', 'b', 'Desfazer'); b.type = 'button'; b.onclick = () => desfazer(j.id, j.proposta.titulo); a.append(b); c.append(a); } else if (['desfeito', 'voltou', 'descartado', 'erro', 'feito'].includes(j.estado)) c.append(selo(...ESTADOS[j.estado]));
      const x = c.querySelector('details'); if (x && aberto) x.open = true; ultimo = marca;
    }
    const continua = Boolean(j && ['pergunta', 'resposta', 'proposta'].includes(j.estado) && !$('#pedir').dataset.novo);
    $('#rotulo').textContent = !continua ? 'O que você precisa?' : j.estado === 'pergunta' ? 'Sua resposta' : j.estado === 'proposta' ? 'Quer ajustar alguma coisa antes?' : 'Quer continuar?'; $('#novo').hidden = !continua; $('#ideias').hidden = continua; $('#pedir').dataset.continuar = continua ? j.id : '';
    $('#antes').hidden = !d.antes.length; $('#lista').replaceChildren(...d.antes.map((a) => { const li = el('li'); const s = el('span', '', a.titulo.slice(0, 120)); s.append(el('small', '', quando(a.em))); li.append(s, selo(...(ESTADOS[a.estado] || [a.estado, 'alerta']))); if (a.estado === 'no-ar') { const b = el('button', 'b', 'Desfazer'); b.type = 'button'; b.onclick = () => desfazer(a.id, a.titulo); li.append(b); } return li; }));
    clearTimeout(vez); vez = setTimeout(carregar, trabalhando ? 2500 : j && j.vigia === 'conferindo' && j.estado === 'no-ar' ? 5000 : 30_000);
  }
  const desfazer = (id, titulo) => comSenha({ titulo: 'Desfazer esta mudança', texto: `“${titulo}” sai do ar e o site volta como era. Leva cerca de 1 minuto.`, botao: 'Desfazer' }, (senha) => api(`/${id}/desfazer`, { senha }));
  async function carregar() { try { desenhar(await api('')); } catch (e) { clearTimeout(vez); vez = setTimeout(carregar, 6000); if (!dados) dizer(e.message); } }
  // ---------- botões ----------
  for (const i of ['Veja se está tudo certo com o servidor', 'Relatório de pessoas de ontem, das 14h às 16h', 'Avise das entregas também no sábado, das 7h às 18h', 'O robô do WhatsApp parou, veja o que houve']) { const b = el('button', 'b', i); b.type = 'button'; b.onclick = () => { $('#texto').value = i; $('#texto').focus(); }; $('#ideias').append(b); }
  $('#novo').addEventListener('click', () => { $('#pedir').dataset.novo = '1'; desenhar(dados); $('#texto').focus(); });
  $('#pedir').addEventListener('submit', async (e) => {
    e.preventDefault(); const b = $('#enviar'); b.disabled = true;
    try { await api('/pedir', { texto: $('#texto').value, continuar: $('#pedir').dataset.continuar || undefined }); $('#texto').value = ''; delete $('#pedir').dataset.novo; await carregar(); } catch (er) { dizer(er.message); }
    b.disabled = false;
  });
  $('#ligar').addEventListener('click', () => comSenha({ titulo: 'Ligar a IA', texto: 'Confirme a senha deste site.', botao: 'Ligar' }, (senha) => api('/ligar', { ligar: true, senha })));
  $('#desligar').addEventListener('click', async () => { try { desenhar(await api('/ligar', { ligar: false })); dizer('IA desligada.'); } catch (e) { dizer(e.message); } });
  // ---------- outra IA ----------
  // O texto é buscado antes do toque: o iPhone só deixa copiar no mesmo instante do toque.
  let paraIa = ''; const buscarIa = () => api('/outra-ia').then((d) => { paraIa = d.texto; }).catch(() => {});
  $('#copiar-ia').addEventListener('click', async () => {
    if (!paraIa) await buscarIa(); if (!paraIa) { dizer('Não consegui montar o texto agora. Tente de novo.'); return; }
    try { await navigator.clipboard.writeText(paraIa); dizer('Copiado. Abra a IA, cole e escreva embaixo o que você precisa.'); } catch { const x = $('#texto-ia'); x.value = paraIa; x.hidden = false; x.focus(); x.select(); dizer('Selecione tudo no quadro e copie.'); }
    buscarIa();
  });
  buscarIa();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { carregar(); buscarIa(); } }); carregar();
})();
