'use strict';
// Central de senhas: lista por grupo e a revisão uma por uma. Nenhuma senha passa por aqui.
(function () {
  const $ = (s) => document.querySelector(s); let dados = null; let fila = []; let pos = 0;
  function el(tag, a, ...f) { const n = document.createElement(tag); for (const [k, v] of Object.entries(a || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'class') n.className = v; else n.setAttribute(k, v === true ? '' : v); } n.append(...f.flat().filter((x) => x != null && x !== false)); return n; }
  async function api(c, metodo = 'GET', corpo) {
    const r = await fetch('/admin/api/senhas' + c, { method: metodo, credentials: 'same-origin', cache: 'no-store', headers: corpo ? { 'Content-Type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.erro || 'Não deu certo agora. Tente de novo.'); dados = d; return d;
  }
  const dizer = (t) => { const m = $('#sn-msg'); m.textContent = t || ''; m.hidden = !t; };
  const dia = (iso) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const SIT = { trocar: ['Trocar', 'erro'], falta: ['Falta revisar', ''], vencida: ['Revisar de novo', 'alerta'], ok: ['Em dia', 'ok'] };
  const GUARDA = { '': 'Escolha', iphone: 'Senhas do iPhone', google: 'Google (Chrome)', papel: 'Papel ou caderno', cabeca: 'Só de cabeça', outro: 'Outro lugar' };
  const quando = (i) => (i.motivo ? i.motivo : i.trocadaEm ? `Trocada em ${dia(i.trocadaEm)}` : i.conferidaEm ? `Revisada em ${dia(i.conferidaEm)}` : i.critica ? 'Importante, ainda não revisada' : 'Ainda não revisada');

  function desenhar() {
    const r = dados.resumo; const feitas = r.ok; const falta = r.total - feitas;
    $('#sn-resumo').replaceChildren(
      el('div', { class: 'sn-barra', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(r.total), 'aria-valuenow': String(feitas), 'aria-label': 'Senhas revisadas' }, el('i')),
      el('p', {}, el('b', {}, `${feitas} de ${r.total} em dia`), r.trocar ? ` · ${r.trocar} para trocar` : '', r.semDuas ? ` · ${r.semDuas} sem duas etapas marcada` : ''));
    $('.sn-barra i').style.width = `${Math.round(100 * feitas / r.total)}%`;
    $('#sn-comecar').textContent = falta ? (feitas ? 'Continuar a revisão' : 'Revisar uma por uma') : 'Revisar de novo';
    const grupos = [...new Set(dados.itens.map((i) => i.grupo))];
    $('#sn-lista').replaceChildren(...grupos.map((g) => {
      const l = dados.itens.filter((i) => i.grupo === g); const ok = l.filter((i) => i.situacao === 'ok').length;
      return el('section', { class: 'tabela-bloco' }, el('div', { class: 'fin-titulo-bloco' }, el('h2', {}, g), el('span', { class: 'nota' }, `${ok} de ${l.length}`)),
        el('ul', { class: 'sn-itens' }, l.map((i) => el('li', {}, el('button', { type: 'button', onclick: () => { fila = [i.id]; pos = 0; mostrar(); } },
          el('span', {}, el('b', {}, i.nome), el('small', {}, [quando(i), i.nota].filter(Boolean).join(' · '))), el('em', { class: `sn-sit ${SIT[i.situacao][1]}` }, SIT[i.situacao][0]))))));
    }));
    if (dados.retiradas.length) $('#sn-lista').append(el('details', { class: 'tabela-bloco sn-fora' }, el('summary', {}, `Retiradas (${dados.retiradas.length})`),
      el('ul', {}, dados.retiradas.map((i) => el('li', {}, el('span', {}, i.nome), el('button', { type: 'button', class: 'botao-secundario botao-pequeno', onclick: async () => { try { await api(`/${i.id}/voltar`, 'POST'); desenhar(); } catch (e) { dizer(e.message); } } }, 'Colocar de volta'))))));
  }
  const ordemDe = (i) => (i.situacao === 'trocar' ? 0 : i.situacao === 'falta' ? (i.critica ? 1 : 2) : i.situacao === 'vencida' ? 3 : 4);
  function comecar() {
    const l = dados.itens.map((i, n) => [ordemDe(i), n, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
    const abertas = l.filter((i) => i.situacao !== 'ok'); fila = (abertas.length ? abertas : l).map((i) => i.id); pos = 0; mostrar();
  }
  function mostrar() {
    const j = $('#sn-revisao'); const i = dados.itens.find((x) => x.id === fila[pos]);
    if (!i) { j.close(); dizer(fila.length > 1 ? 'Você chegou ao fim da lista.' : ''); desenhar(); return; }
    const varias = fila.length > 1; const duas = el('input', { type: 'checkbox', checked: i.duas }); const quem = el('input', { maxlength: '60', placeholder: 'Ex.: só eu', value: i.quem });
    const guarda = el('select', {}, Object.entries(GUARDA).map(([v, t]) => el('option', { value: v, selected: v === i.guarda }, t)));
    const erro = el('p', { class: 'mensagem-erro', role: 'alert' });
    const mandar = (acao) => async () => { try { await api(`/${i.id}`, 'PUT', { acao, duas: i.aceitaDuas ? duas.checked : undefined, guarda: guarda.value, quem: quem.value }); pos += 1; mostrar(); desenhar(); } catch (e) { erro.textContent = e.message; } };
    const fora = /^https:/.test(i.link);
    j.replaceChildren(...[
      el('p', { class: 'nota' }, varias ? `${pos + 1} de ${fila.length} · ${i.grupo}` : i.grupo),
      el('h2', { id: 'sn-r-nome' }, i.nome), i.para ? el('p', {}, i.para) : null,
      i.motivo ? el('p', { class: 'sn-motivo' }, `Troque: ${i.motivo.charAt(0).toLowerCase()}${i.motivo.slice(1)}`) : null,
      i.passos ? el('p', {}, i.passos) : null, i.nota ? el('p', { class: 'nota' }, i.nota) : null,
      i.link ? el('a', { class: 'botao-secundario botao-link', href: i.link, target: fora ? '_blank' : null, rel: fora ? 'noopener' : null, onclick: fora ? null : () => j.close() }, fora ? 'Abrir o site para conferir' : 'Abrir a tela para conferir') : null,
      i.aceitaDuas ? el('label', { class: 'fin-chave' }, duas, el('span', { class: 'fin-chave-trilho', 'aria-hidden': 'true' }), 'Confirmação em duas etapas ligada') : null,
      el('div', { class: 'sn-campos' }, el('label', {}, 'Onde ela está guardada', guarda), el('label', {}, 'Quem mais sabe', quem)), erro,
      el('div', { class: 'sn-botoes' }, el('button', { type: 'button', class: 'botao-principal', onclick: mandar('troquei') }, 'Troquei agora'),
        i.motivo ? null : el('button', { type: 'button', class: 'botao-secundario', onclick: mandar('boa') }, 'Já está boa'),
        varias ? el('button', { type: 'button', class: 'botao-texto', onclick: () => { pos += 1; mostrar(); } }, 'Pular') : null,
        i.situacao === 'ok' && !varias ? el('button', { type: 'button', class: 'botao-texto', onclick: mandar('desfazer') }, 'Desmarcar') : null,
        el('button', { type: 'button', class: 'botao-texto perigo', onclick: async () => { if (!confirm(`Tirar “${i.nome}” do sistema?\n\nSai desta lista, com o que foi anotado. A conta no site dela continua existindo: se quiser, apague por lá também.`)) return; try { const daVez = i.id; await api(`/${i.id}`, 'DELETE'); fila = fila.filter((x) => x !== daVez); mostrar(); desenhar(); } catch (e) { erro.textContent = e.message; } } }, 'Não uso mais'),
        el('button', { type: 'button', class: 'botao-texto', onclick: () => { j.close(); desenhar(); } }, 'Fechar'))].filter(Boolean));
    if (!j.open) j.showModal();
  }
  $('#sn-comecar').addEventListener('click', () => { if (dados) comecar(); });
  $('#sn-nova').addEventListener('submit', async (e) => { e.preventDefault(); const f = e.target; try { await api('', 'POST', { nome: f.nome.value, link: f.link.value }); f.reset(); dizer('Adicionada no fim da lista.'); desenhar(); } catch (x) { dizer(x.message); } });
  window.goboxSenhas = { async abrir() { try { await api(''); dizer(''); desenhar(); } catch (e) { dizer(e.message); } }, fechar() { const j = $('#sn-revisao'); if (j.open) j.close(); } };
}());
