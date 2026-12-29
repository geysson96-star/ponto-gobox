'use strict';
// Contas conectadas: a lista vem pronta do servidor; aqui só desenha e confirma antes de sair ou trocar.
(function () {
  const $ = (s) => document.querySelector(s); const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x !== undefined) e.textContent = x; return e; };
  let some = null; const dizer = (t) => { const m = $('#msg'); clearTimeout(some); m.textContent = t; m.hidden = !t; some = setTimeout(() => { m.hidden = true; }, 7000); };
  async function api(caminho, corpo) {
    const r = await fetch(`/admin/api/contas${caminho}`, { method: corpo ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
    if (r.status === 401) { location.href = '/admin/'; throw new Error('Entre no painel de novo.'); }
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não deu certo agora.'); return d;
  }
  const FORMS = {
    'ponto-senha': { titulo: 'Trocar a senha do Ponto', texto: 'Muda no Ponto e no servidor ao mesmo tempo. O painel e os celulares continuam entrando sozinhos.', campos: [['nova', 'Senha nova', 'password', 'new-password'], ['repetida', 'Repita a senha nova', 'password', 'new-password']], feito: 'Senha do Ponto trocada.' },
    'ponto-conta': { titulo: 'Entrar com outra conta no Ponto', texto: 'Precisa ser uma conta de administrador do Ponto.', campos: [['email', 'E-mail', 'email', 'off'], ['senha', 'Senha', 'password', 'off']], feito: 'O Ponto agora usa essa conta.', botao: 'Entrar' },
    gemini: { titulo: 'Chave do Gemini', texto: 'Crie ou copie a chave no Google AI Studio e cole aqui. Ela fica só no servidor.', link: ['Abrir o Google AI Studio', 'https://aistudio.google.com/app/apikey'], campos: [['chave', 'Chave', 'password', 'off']], feito: 'Chave do Gemini trocada.' },
    'portal-senha': { titulo: 'Login', texto: 'A mesma que você usa para entrar no portal. Fica cifrada no servidor e só vai para os aparelhos da agência.', campos: [['usuario', 'Usuário', 'text', 'off'], ['senha', 'Senha', 'password', 'new-password']], feito: 'Guardada. Os aparelhos puxam quando o login cair.' },
    instagram: { titulo: 'Conta do Instagram', texto: 'Gere a chave da conta no site da Meta e cole aqui. Ela fica só no servidor.', link: ['Abrir o site da Meta', 'https://developers.facebook.com/apps'], campos: [['chave', 'Chave de acesso', 'password', 'off']], feito: 'O robô agora usa essa conta do Instagram.' }
  };
  const janela = $('#janela'); let aoConfirmar = null;
  function abrir({ titulo, texto, link, campos = [], botao = 'Salvar' }, f) {
    $('#j-titulo').textContent = titulo; const t = $('#j-texto'); t.textContent = texto || ''; if (link) { const a = el('a', '', link[0]); a.href = link[1]; a.target = '_blank'; a.rel = 'noopener'; t.append(' ', a); }
    $('#j-campos').replaceChildren(...campos.map(([nome, rotulo, tipo, auto]) => { const l = el('label', '', rotulo); const i = el('input'); i.name = nome; i.type = tipo; i.autocomplete = auto; i.maxLength = 700; l.append(i); return l; }));
    $('#j-sim').textContent = botao; $('#j-erro').hidden = true; aoConfirmar = f; janela.showModal(); const c = $('#j-campos input'); (c || $('#j-nao')).focus();
  }
  $('#j-nao').addEventListener('click', () => janela.close());
  janela.addEventListener('close', () => { $('#j-campos').replaceChildren(); aoConfirmar = null; });
  $('#j-form').addEventListener('submit', async (e) => {
    e.preventDefault(); if (!aoConfirmar) return; const dados = Object.fromEntries([...document.querySelectorAll('#j-campos input')].map((i) => [i.name, i.value])); const b = $('#j-sim'); const nome = b.textContent; b.disabled = true; b.textContent = 'Fazendo…'; $('#j-erro').hidden = true;
    try { const f = aoConfirmar; await f(dados); janela.close(); } catch (er) { $('#j-erro').textContent = er.message; $('#j-erro').hidden = false; }
    b.disabled = false; b.textContent = nome;
  });
  const ir = (destino) => { const a = el('a'); a.href = destino; document.body.append(a); a.click(); a.remove(); };
  function clicou(c, b) {
    if (b.ver) return ir(`/admin/servidor.html#ver=${b.ver}`);
    if (b.form) { const f = b.id ? { ...FORMS[b.form], titulo: `${FORMS[b.form].titulo}: ${c.nome}` } : FORMS[b.form]; return abrir(f, async (d) => { desenhar(await api(`/${b.form}`, b.id ? { ...d, id: b.id } : d)); dizer(f.feito); }); }
    if (b.portal) return abrir({ titulo: b.so === 'sair' ? `Sair de ${c.nome}?` : `Trocar a conta de ${c.nome}?`, texto: `${b.so === 'sair' ? 'A leitura para até alguém entrar de novo.' : 'A conta de agora sai e a tela de login abre para você entrar com a outra.'} ${b.aviso || ''}`, botao: b.so === 'sair' ? 'Sair' : 'Sair e entrar com outra' }, async () => { desenhar(await api('/portal-sair', { id: b.portal })); if (b.so === 'sair') dizer(`Você saiu de ${c.nome}.`); else ir(`/admin/servidor.html#ver=${b.portal}`); });
    if (b.acao) return abrir({ titulo: `${b.t}: ${c.nome}?`, texto: b.aviso || '', botao: b.t }, async () => { desenhar(await api(`/${b.acao}`, b.id ? { id: b.id } : {})); if (b.acao === 'avisos-novo') ir('/admin/avisos.html'); else dizer('Pronto.'); });
    return undefined;
  }
  const juntar = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}` : l[0] || '');
  $('#un-ir').addEventListener('click', () => abrir({ titulo: 'Usar uma senha só', texto: 'Digite a sua senha do painel. Ela passa a valer no notebook e nos celulares, e o Ponto fica automático.', campos: [['senha', 'Senha do painel', 'password', 'current-password']], botao: 'Unificar' }, async (d) => { const r = await api('/unificar', d); desenhar(r); if (r.avisos && r.avisos.length) throw new Error(r.avisos.join(' ')); dizer('Pronto. Agora é uma senha só.'); }));
  function desenhar(d) {
    $('#unificar').hidden = !(d.unificar || []).length; $('#un-texto').textContent = `Ainda têm senha própria: ${juntar(d.unificar || [])}.`;
    const varias = new Set(d.grupos.map((g) => g.area)).size > 1; let area = ''; $('#lista').replaceChildren(...d.grupos.map((g) => {
      const s = el('section'); if (varias && g.area !== area) { area = g.area; s.dataset.area = area; } s.append(el('h2', '', g.nome)); if (g.nota) s.append(el('p', 'nota', g.nota));
      for (const c of g.itens) {
        const l = el('div', 'linha'); l.id = c.id; const q = el('div', 'quem'); q.append(el('b', '', c.nome), el('small', '', c.conta ? `${c.para} · ${c.conta}` : c.para));
        const bs = el('div', 'botoes');
        for (const b of c.botoes) { const x = el(b.ir ? 'a' : 'button', `b${/^Sair/.test(b.t) ? ' sair' : ''}`, b.t); if (b.ir) x.href = `/admin/${b.ir}`; else { x.type = 'button'; x.addEventListener('click', () => clicou(c, b)); } x.setAttribute('aria-label', `${b.t}: ${c.nome}`); bs.append(x); }
        l.append(q, el('span', `estado ${c.estado}`, c.texto), bs); s.append(l);
      }
      return s;
    }));
  }
  api('').then((d) => { desenhar(d); const x = /^#[a-z-]+$/.test(location.hash) && document.getElementById(location.hash.slice(1)); if (x) x.scrollIntoView({ block: 'center' }); }).catch((e) => { $('#lista').replaceChildren(el('p', 'vazio', e.message)); });
}());
