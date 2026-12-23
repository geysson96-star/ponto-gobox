'use strict';
// Tecla "Pedir ao Claude" do GoBox Deck: escreve ou fala um pedido, que vai para a fila
// lida pelo Claude (pelo canal de controle do S23). A resposta dele aparece na lista.
(function () {
  const $ = (s) => document.querySelector(s);
  const dlg = $('#pedir');
  if (!dlg) return;
  const ROTULO = { pendente: 'Na fila', fazendo: 'Fazendo', feito: 'Feito', cancelado: 'Cancelado' };
  let origem = 'texto';

  async function api(caminho, opcoes = {}) {
    const r = await fetch('/admin/api' + caminho, { method: opcoes.method || 'GET', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: opcoes.body ? JSON.stringify(opcoes.body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.erro || 'Não deu certo agora.');
    return j;
  }
  function quando(iso) {
    const d = new Date(iso);
    return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  async function listar() {
    const { pedidos } = await api('/pedidos').catch(() => ({ pedidos: [] }));
    const ul = $('#pedir-lista');
    if (!pedidos.length) { ul.innerHTML = '<li class="pedir-vazio">Nenhum pedido ainda.</li>'; return pedidos; }
    ul.replaceChildren(...pedidos.slice(0, 20).map((p) => {
      const li = document.createElement('li'); li.className = `pedir-item ${p.status}`;
      const topo = document.createElement('div'); topo.className = 'pedir-topo';
      const st = document.createElement('span'); st.className = 'pedir-status'; st.textContent = ROTULO[p.status] || p.status;
      const qd = document.createElement('span'); qd.textContent = quando(p.criado);
      topo.append(st, qd);
      const tx = document.createElement('p'); tx.className = 'pedir-texto'; tx.textContent = p.texto;
      li.append(topo, tx);
      if (p.resposta) { const rp = document.createElement('p'); rp.className = 'pedir-resposta'; rp.textContent = 'Claude: ' + p.resposta; li.append(rp); }
      return li;
    }));
    return pedidos;
  }
  function abrir() { $('#pedir-aviso').textContent = ''; origem = 'texto'; dlg.showModal(); listar(); setTimeout(() => $('#pedir-texto').focus(), 50); }
  window.GoBoxPedir = abrir;

  $('#pedir-fechar').addEventListener('click', () => dlg.close());
  $('#pedir-enviar').addEventListener('click', async () => {
    const texto = $('#pedir-texto').value.trim();
    if (texto.length < 3) { $('#pedir-aviso').textContent = 'Escreva ou fale o pedido.'; return; }
    $('#pedir-enviar').disabled = true;
    try {
      await api('/pedidos', { method: 'POST', body: { texto, origem } });
      $('#pedir-texto').value = ''; origem = 'texto';
      $('#pedir-aviso').textContent = 'Pedido enviado. O Claude recebe na fila e responde aqui.';
      listar(); if (window.GoBoxDeck) window.GoBoxDeck.atualizar();
    } catch (e) { $('#pedir-aviso').textContent = e.message; }
    finally { $('#pedir-enviar').disabled = false; }
  });
  // Falar o pedido: no app Android usa o microfone do celular; no navegador, o reconhecimento de voz.
  $('#pedir-falar').addEventListener('click', () => {
    const b = $('#pedir-falar'); const campo = $('#pedir-texto'); const antes = campo.value ? campo.value + ' ' : '';
    const fim = (t) => { b.classList.remove('ouvindo'); if (t) { campo.value = antes + t; origem = 'voz'; } };
    const O = window.GoBoxOuvido;
    if (O && O.pode() && window.GoBoxApp) {
      if (O.ouvindo()) { O.parar(); return; }
      O.ouvir({ aoOuvir: () => b.classList.add('ouvindo'), aoParar: () => { b.classList.remove('ouvindo'); $('#pedir-aviso').textContent = 'Entendendo…'; } })
        .then((t) => { $('#pedir-aviso').textContent = ''; fim(t); }).catch((e) => { fim(''); $('#pedir-aviso').textContent = `Não consegui ouvir (${e.message}).`; });
      return;
    }
    if (window.GoBoxApp && window.GoBoxApp.noApp && window.GoBoxApp.noApp()) {
      const anterior = window.GoBoxAppVoz;
      window.GoBoxAppVoz = (tipo, texto) => {
        if (tipo === 'ouvindo') b.classList.add('ouvindo');
        else if (tipo === 'parcial') campo.value = antes + texto;
        else { window.GoBoxAppVoz = anterior; fim(tipo === 'final' ? texto : ''); if (tipo !== 'final' && texto) $('#pedir-aviso').textContent = 'Não consegui ouvir (' + texto + ').'; }
      };
      window.GoBoxApp.ouvir();
      return;
    }
    const R = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!R) { $('#pedir-aviso').textContent = 'Este navegador não ouve. Escreva o pedido.'; return; }
    const r = new R(); r.lang = 'pt-BR'; r.interimResults = true;
    r.onstart = () => b.classList.add('ouvindo');
    r.onresult = (e) => { campo.value = antes + [...e.results].map((x) => x[0].transcript).join(' '); };
    r.onend = () => fim(''); r.onerror = () => fim('');
    origem = 'voz'; r.start();
  });
}());
