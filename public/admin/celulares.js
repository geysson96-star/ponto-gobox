'use strict';
// Celulares da agência: o que aparece em cada aparelho, a trava e as ordens.
(function () {
  const $ = (s) => document.querySelector(s); let dados = null; const codigos = {}; const qrs = {}; const rascunho = {}; const abertos = new Set();
  function el(tag, attrs, ...f) { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'checked') n.checked = v; else n.setAttribute(k, v === true ? '' : v); } for (const x of f.flat()) if (x != null && x !== false) n.append(x instanceof Node ? x : String(x)); return n; }
  let t = null; function dizer(m) { const p = $('#msg'); p.textContent = m; p.hidden = false; clearTimeout(t); t = setTimeout(() => { p.hidden = true; }, 5000); }
  async function api(c, metodo = 'GET', corpo) {
    const r = await fetch('/admin/api/celulares' + c, { method: metodo, credentials: 'same-origin', cache: 'no-store', headers: corpo ? { 'Content-Type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
    if (r.status === 401) { location.href = '/admin/'; throw new Error('Entre no painel primeiro.'); }
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não deu certo agora.'); return d;
  }
  const tentar = (fn) => async (ev) => { if (ev && ev.preventDefault) ev.preventDefault(); try { const d = await fn(ev); if (d && d.celulares) dados = d; desenhar(); } catch (e) { dizer(e.message); } };
  const ha = (iso) => { if (!iso) return 'nunca'; const m = Math.round((Date.now() - Date.parse(iso)) / 6e4); return m < 1 ? 'agora' : m < 60 ? `há ${m} min` : m < 1440 ? `há ${Math.floor(m / 60)} h` : `há ${Math.floor(m / 1440)} d`; };
  const NOMES = { bloquear: 'bloquear a tela', reiniciar: 'reiniciar', tocar: 'tocar', soltar: 'destravar', travar: 'travar', recado: 'recado', devolver: 'devolver ao normal' };

  function passos(svg) {
    const q = el('div', { class: 'qr' }); q.innerHTML = svg; // desenhado pelo nosso servidor
    return el('div', { class: 'ativar' }, el('div', {}, el('strong', {}, 'Ativação: apaga tudo que está no celular'), el('ol', {}, ['Guarde antes fotos e conversas que ainda servem, e saia da conta Google e da conta Mi/Xiaomi (Configurações > Contas). Sem isso o celular pode pedir a senha antiga depois de limpo.', 'No celular, abra Configurações > Sobre o telefone > Redefinição de fábrica e apague tudo.', 'Quando ligar, na primeira tela (boas-vindas), toque 6 vezes no mesmo lugar.', 'Conecte o Wi-Fi e aponte a câmera para este código.', 'Siga aceitando até o fim e abra o GoBox Celular: ele se liga ao painel sozinho.', 'Entre na Play Store com a conta da agência, instale os aplicativos da Shopee e do Mercado Livre e faça os logins.', 'Por último, marque Travar aqui embaixo e salve.'].map((x) => el('li', {}, x))), el('p', {}, 'O código vale por 2 horas.')), q);
  }
  function cartao(c) {
    const e = c.estado || {}; const r = rascunho[c.id] || c.regras; const mudou = Boolean(rascunho[c.id]);
    const editar = (f) => { const n = JSON.parse(JSON.stringify(r)); f(n); rascunho[c.id] = n; desenhar(); };
    const ordem = (tipo, extra) => tentar(async () => { const d = await api(`/${c.id}/ordem`, 'POST', { tipo, ...extra }); dizer('Enviado. O celular obedece em até 1 minuto.'); return d; });
    const inst = new Map((e.instalados || []).map((x) => [x.pacote, x])); for (const p of [...r.apps, ...r.desligar]) if (!inst.has(p)) inst.set(p, { pacote: p, nome: p === dados.ponto ? 'Ponto GoBox' : p, falta: true });
    const grupo = (p) => (r.apps.includes(p) ? 'mostrar' : (r.apagar || []).includes(p) ? 'apagar' : r.desligar.includes(p) ? 'desligar' : 'esconder');
    const linha = (x) => { const g = grupo(x.pacote); const s = el('select', { class: g, 'aria-label': `O que fazer com ${x.nome}`, onchange: (ev) => { const v = ev.target.value; editar((n) => { n.apps = n.apps.filter((p) => p !== x.pacote); n.desligar = n.desligar.filter((p) => p !== x.pacote); n.apagar = (n.apagar || []).filter((p) => p !== x.pacote); if (v === 'apagar') n.apagar.push(x.pacote); if (v === 'mostrar') n.apps.push(x.pacote); if (v === 'desligar') n.desligar.push(x.pacote); }); } }, [['mostrar', 'Mostrar'], ['esconder', 'Esconder'], ['desligar', 'Desligar'], ['apagar', 'Apagar']].map(([v, nome]) => el('option', { value: v }, nome))); s.value = g; return el('li', {}, el('span', {}, x.nome, el('small', {}, x.falta ? (x.pacote === dados.ponto ? 'Será instalado sozinho' : 'Não está neste celular') : x.desligado ? 'Desligado' : x.versao ? `versão ${x.versao}` : '')), s); };
    const todos = [...inst.values()].filter((x) => !(x.falta && r.desligar.includes(x.pacote))).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')); const por = (g) => todos.filter((x) => grupo(x.pacote) === g);
    const bloco = (id, nome, l) => { const d = el('details', { open: abertos.has(c.id + id) || (id === 'm') }, el('summary', {}, `${nome} (${l.length})`), el('ul', { class: 'apps' }, l.map(linha))); d.addEventListener('toggle', () => { if (d.open) abertos.add(c.id + id); else abertos.delete(c.id + id); }); return d; };
    const sel = !c.ligado ? ['Falta ligar', 'alerta'] : !c.emDia ? [`Sem sinal ${ha(c.visto)}`, 'alerta'] : e.travado ? ['Travado', 'ok'] : e.dono ? ['Ligado, sem trava', ''] : ['Modo teste', 'alerta'];
    const rec = el('input', { maxlength: '200', placeholder: 'Recado para aparecer na tela', 'aria-label': 'Recado' });
    return el('section', { class: 'bloco' },
      el('div', { class: 'cab' }, el('div', {}, el('h2', {}, c.nome), el('p', {}, c.ligado ? [e.modelo, e.android ? `Android ${e.android}` : null, e.bateria != null ? `bateria ${e.bateria}%${e.carregando ? ' carregando' : ''}` : null, e.livreMb != null ? `${Math.round(e.livreMb / 102.4) / 10} GB livres` : null, e.app ? `app ${e.app}` : null, `visto ${ha(c.visto)}`].filter(Boolean).join(' · ') : 'Instale o GoBox Celular e digite o código.')), el('span', { class: `selo ${sel[1]}` }, sel[0])),
      codigos[c.id] ? el('div', { class: 'codigo' }, el('b', {}, codigos[c.id]), el('span', {}, 'Digite no app GoBox Celular. Vale por 30 minutos.')) : null,
      c.ligado && !e.dono ? el('p', {}, 'Em modo teste ele só mostra a tela inicial. A trava, a limpeza de aplicativos e as atualizações sozinhas começam depois da ativação pelo QR Code.') : null,
      !e.dono ? (qrs[c.id] ? qrs[c.id] : el('div', { class: 'linha' }, el('button', { type: 'button', class: 'b forte', onclick: tentar(async () => { const d = await api(`/${c.id}/qr`, 'POST'); qrs[c.id] = passos(d.svg); }) }, 'Ativar com QR Code'))) : null,
      c.ordem ? el('p', {}, `Esperando o celular: ${NOMES[c.ordem] || c.ordem}.`) : null, e.nota ? el('p', {}, `Último aviso do celular: ${e.nota}`) : null,
      el('label', { class: 'trava' }, el('span', {}, 'Travar nos aplicativos liberados', el('small', {}, 'O funcionário não sai da tela da GoBox. Ligação e avisos continuam.')), el('input', { type: 'checkbox', checked: r.travado, onchange: (ev) => editar((n) => { n.travado = ev.target.checked; }) })),
      el('h3', {}, 'Sites como aplicativo'), el('ul', { class: 'apps' }, dados.sites.map((s) => el('li', {}, el('label', { for: `${c.id}-${s.id}` }, s.nome), el('input', { id: `${c.id}-${s.id}`, type: 'checkbox', checked: r.sites.includes(s.id), onchange: (ev) => editar((n) => { n.sites = n.sites.filter((x) => x !== s.id); if (ev.target.checked) n.sites.push(s.id); }) })))),
      el('h3', {}, 'Aplicativos do celular'), el('p', {}, 'Gmail, Fotos, Drive, Contatos, Agenda e os outros aplicativos da sua conta Google ficam sempre desligados.'), bloco('m', 'Aparecem na tela', por('mostrar')), bloco('e', 'Escondidos, mas funcionando', por('esconder')), bloco('d', 'Desligados', por('desligar')), por('apagar').length ? bloco('a', 'Para apagar', por('apagar')) : null,
      mudou ? el('div', { class: 'salvar' }, el('span', {}, 'Mudanças ainda não salvas'), el('span', {}, el('button', { type: 'button', class: 'b forte', onclick: () => { delete rascunho[c.id]; desenhar(); } }, 'Desfazer'), ' ', el('button', { type: 'button', class: 'b', onclick: tentar(async () => { const d = await api(`/${c.id}`, 'PUT', { regras: r }); delete rascunho[c.id]; dizer('Salvo. O celular muda em até 1 minuto.'); return d; }) }, 'Salvar'))) : null,
      el('details', { open: abertos.has(c.id + 'o'), ontoggle: (ev) => { if (ev.target.open) abertos.add(c.id + 'o'); else abertos.delete(c.id + 'o'); } }, el('summary', {}, 'Ordens e ajustes'),
        c.ligado ? el('div', { class: 'linha' }, el('button', { type: 'button', class: 'b', onclick: ordem('tocar') }, 'Tocar para achar'), e.dono ? [el('button', { type: 'button', class: 'b', onclick: ordem('bloquear') }, 'Bloquear a tela'), el('button', { type: 'button', class: 'b', onclick: ordem('soltar') }, 'Destravar 30 min'), el('button', { type: 'button', class: 'b', onclick: ordem('travar') }, 'Travar de volta'), el('button', { type: 'button', class: 'b', onclick: (ev) => { if (window.confirm('Reiniciar este celular agora?')) ordem('reiniciar')(ev); } }, 'Reiniciar')] : null) : null,
        c.ligado ? el('form', { class: 'linha', onsubmit: (ev) => { ev.preventDefault(); ordem('recado', { texto: rec.value })(); } }, rec, el('button', { class: 'b' }, 'Mandar recado')) : null,
        el('div', { class: 'linha' }, el('button', { type: 'button', class: 'b', onclick: tentar(async () => { const d = await api(`/${c.id}/codigo`, 'POST'); codigos[c.id] = d.codigo; }) }, 'Gerar código'),
          el('button', { type: 'button', class: 'b', onclick: tentar(async () => { const n = window.prompt('Novo nome do celular', c.nome); return n ? api(`/${c.id}`, 'PUT', { nome: n }) : null; }) }, 'Mudar nome'),
          c.ligado && e.dono ? el('button', { type: 'button', class: 'b perigo', onclick: (ev) => { if (window.confirm('Devolver o celular ao normal? A trava sai, os apps desligados voltam e ele deixa de obedecer ao painel. Para travar de novo será preciso limpar o celular e ler o QR Code.')) ordem('devolver')(ev); } }, 'Devolver ao normal') : null,
          el('button', { type: 'button', class: 'b perigo', onclick: tentar(async () => (window.confirm(e.dono ? 'Atenção: use antes "Devolver ao normal". Se tirar agora, o celular continua com as regras atuais e só destrava com a senha. Tirar mesmo assim?' : 'Tirar este celular do painel?') ? api(`/${c.id}`, 'DELETE') : null)) }, 'Tirar do painel'))));
  }
  function desenhar() {
    if (!dados) return; $('#tela').hidden = false; const l = dados.celulares; const on = l.filter((c) => c.emDia).length;
    $('#resumo').textContent = l.length ? `${l.length} ${l.length === 1 ? 'celular' : 'celulares'} · ${on} com sinal agora` : 'Nenhum celular ainda. Adicione o primeiro abaixo.';
    $('#senha-texto').textContent = dados.temSenha ? 'Já criada. No celular, toque 5 vezes na logo da GoBox e digite. Para trocar, escreva outra.' : 'Crie antes de travar. No celular, toque 5 vezes na logo da GoBox e digite esta senha.';
    const y = window.scrollY; $('#lista').replaceChildren(...l.map(cartao)); window.scrollTo(0, y);
  }
  $('#senha-form').addEventListener('submit', tentar(async () => { const d = await api('/senha', 'POST', { pin: $('#pin').value }); $('#pin').value = ''; dizer('Senha salva.'); return d; }));
  $('#apagar').addEventListener('click', tentar(async () => {
    const nomes = new Set(); for (const c of dados.celulares) { const m = new Map(((c.estado || {}).instalados || []).map((x) => [x.pacote, x.nome])); for (const p of [...c.regras.desligar, ...(c.regras.apagar || [])]) if (m.has(p)) nomes.add(m.get(p)); }
    if (!window.confirm(`Apagar de todos os celulares da agência?\n\n${[...nomes].sort((a, b) => a.localeCompare(b, 'pt-BR')).join(', ') || 'Os aplicativos da lista Desligados'}\n\nO que estiver guardado dentro deles se perde. Os que vêm de fábrica não podem ser apagados: ficam desligados.`)) return null;
    const d = await api('/apagar-sobras', 'POST'); dizer('Pronto. Cada celular apaga assim que estiver ativado.'); return d;
  }));
  $('#novo').addEventListener('submit', tentar(async () => { const d = await api('', 'POST', { nome: $('#novo-nome').value }); codigos[d.id] = d.codigo; $('#novo-nome').value = ''; return api(''); }));
  const carregar = tentar(() => api('')); carregar();
  setInterval(() => { const a = document.activeElement; if (!document.hidden && !Object.keys(rascunho).length && !(a && /INPUT|SELECT/.test(a.tagName))) carregar(); }, 15_000);
}());
