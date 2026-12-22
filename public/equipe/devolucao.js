'use strict';
// Devolução na agência: 1º o QR do entregador, depois os pacotes que voltaram.
(function () {
  const $ = (s) => document.querySelector(s);
  let atual = null; let chave = null; let ocupado = false; let fila = [];
  const el = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
  async function api(c, o = {}) {
    let r; try { r = await fetch('/equipe/api/devolucao' + c, { credentials: 'same-origin', ...o, headers: o.body ? { 'Content-Type': 'application/json' } : {}, body: o.body ? JSON.stringify(o.body) : undefined }); } catch { throw new Error('Sem internet. O pacote não foi registrado: leia de novo.'); }
    const d = await r.json().catch(() => ({}));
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
    atual = d.motorista; chave = null; $('#vincular').hidden = true; $('#pessoa').hidden = false; $('#sem-qr').open = false; $('#sem-qr').hidden = true;
    $('#passo').textContent = '2. Agora leia cada pacote devolvido';
    $('#nome').textContent = d.motorista;
    $('#rota').textContent = d.levou !== null ? `Rota de ${d.dia === d.hoje ? 'hoje' : br(d.dia)}: levou ${d.levou}, entregou ${d.entregues}` : 'Sem rota nos últimos dias. As leituras ficam registradas em hoje.';
    const c = $('#conta'); c.replaceChildren();
    const num = (v, t, cls) => { const x = el('div', cls); x.append(el('b', '', v === null ? '—' : String(v)), el('span', '', t)); c.append(x); };
    num(d.esperado, 'para devolver'); num(d.itens.filter((i) => i.origem === 'agencia').length, 'lidos aqui');
    num(d.faltam, d.faltam === 0 ? 'faltando: tudo certo' : 'faltando', d.faltam ? 'falta' : d.faltam === 0 ? 'certo' : '');
    $('#itens').replaceChildren(...d.itens.map((i) => {
      const li = el('li'); const a = el('div'); a.append(el('strong', '', i.codigo));
      const [t, cl] = i.origem === 'link' && !i.baixaMl ? ['O entregador disse que devolveu. Leia para confirmar', 'pend'] : !i.encontrado ? [`Lido às ${hora(i.em)} · não aparece no sistema`, 'pend'] : i.baixaMl ? [`Lido às ${hora(i.em)} · baixa no Mercado Livre feita`, 'feito'] : [`Lido às ${hora(i.em)} · falta receber no Mercado Livre`, 'pend'];
      a.append(el('small', cl, t)); li.append(a);
      if (i.podeDesfazer) { const b = el('button', '', 'Desfazer'); b.type = 'button'; b.setAttribute('aria-label', `Desfazer ${i.codigo}`); b.addEventListener('click', async () => { try { mostrar(await api(`/${i.id}`, { method: 'DELETE' })); avisar('alerta', `${i.codigo} desfeito.`); } catch (e) { avisar('erro', e.message); } }); li.append(b); }
      return li;
    }));
  }
  function reiniciar() { atual = null; chave = null; fila = []; leitor.repetir(); $('#pessoa').hidden = true; $('#vincular').hidden = true; $('#sem-qr').hidden = false; $('#passo').textContent = '1. Leia o QR Code do entregador'; $('#msg').textContent = ''; }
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
  $('#trocar').addEventListener('click', reiniciar);
  $('#cancelar-vinculo').addEventListener('click', reiniciar);
  // Volta para o início se ninguém ler nada por 3 minutos (não deixa a tela de um entregador aberta para o próximo).
  let parado; const vivo = () => { clearTimeout(parado); parado = setTimeout(reiniciar, 180_000); };
  for (const ev of ['click', 'keydown', 'touchstart']) document.addEventListener(ev, vivo, { passive: true }); vivo();
  addEventListener('pagehide', () => leitor.fechar());
  api('').then((d) => {
    $('#quem').textContent = d.quem; if (d.quem === 'Administrador') $('#voltar').href = '/admin/#entregas';
    botoes($('#lista-nomes'), d.motoristas.map((m) => m.nome), async (n) => { try { mostrar(await api(`/motorista?nome=${encodeURIComponent(n)}`)); avisar('ok', `${n}. Leia os pacotes.`); } catch (e) { avisar('erro', e.message); } });
  }).catch((e) => avisar('erro', e.message));
}());
