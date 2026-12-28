'use strict';
// Teclas do widget do celular: quais aparecem, em que ordem, e os botões que o dono criou.
// Os nomes e as cores ficam no aplicativo (app-android, Dados.java); aqui, só a arrumação.
const erro = (m, status = 400) => Object.assign(new Error(m), { status });
const TECLAS = [['gobox', 'Falar com a GoBox'], ['faturamento', 'Faturamento'], ['entregas', 'Entregas'], ['pacotes', 'Pacotes'], ['sacas', 'Sacas'], ['ponto', 'Ponto'], ['notas', 'Notas'], ['hoje', 'Servidor'], ['consulta', 'Consulta'], ['painel', 'Painel da GoBox'],
  ['site', 'Site no ar'], ['whatsapp', 'WhatsApp'], ['instagram', 'Instagram'], ['ip', 'Copiar o link do site'], ['shopee', 'Shopee SPX'], ['ml', 'Mercado Livre'], ['correios', 'Correios'], ['navegador', 'Navegador'], ['bateria', 'Bateria'], ['alertas', 'Alertas'],
  ['claude', 'Pedir ao Claude'], ['midia', 'Filmes e músicas'], ['achadinhos', 'Achadinhos'], ['loja', 'Lojas Shopee']];
const CORES = ['azul', 'verde', 'roxo', 'magenta', 'ciano', 'rosa', 'teal', 'ambar', 'marinho'];

function criar({ ler, gravar }) {
  // salva: o dono já arrumou por aqui. Antes disso, o widget usa o que já estava guardado no celular.
  const atual = () => { const p = ler() || {}; return { salva: Boolean(p.salva), ordem: Array.isArray(p.ordem) ? p.ordem : [], ocultos: Array.isArray(p.ocultos) ? p.ocultos : [], meus: Array.isArray(p.meus) ? p.meus : [] }; };
  function painel() {
    const p = atual(); const pos = (id) => { const i = p.ordem.indexOf(id); return i < 0 ? 999 : i; };
    const todas = [...TECLAS.map(([id, nome]) => ({ id, nome })), ...p.meus.map((m) => ({ id: m.id, nome: m.nome, link: m.link, minha: true }))];
    return { teclas: todas.map((t, i) => [t, i]).sort((a, b) => pos(a[0].id) - pos(b[0].id) || a[1] - b[1]).map(([t]) => ({ ...t, aparece: !p.ocultos.includes(t.id) })) };
  }
  function salvar({ teclas, meus } = {}) {
    if (!Array.isArray(teclas) || teclas.length > 80) throw erro('Não entendi a arrumação das teclas.');
    const novos = (Array.isArray(meus) ? meus : atual().meus).slice(0, 20).map((m, i) => {
      const nome = String((m && m.nome) || '').replace(/\s+/g, ' ').trim().slice(0, 22); const link = String((m && m.link) || '').trim().slice(0, 300);
      if (!nome) throw erro('Escreva o nome do botão.'); if (!/^(https:\/\/[^\s"'<>]+|\/[^\s"'<>\\]*)$/.test(link)) throw erro('O link do botão precisa começar com https://');
      return { id: /^meu-[a-z0-9]{1,24}$/.test(m.id) ? m.id : `meu-${Date.now().toString(36)}${i}`, nome, link, cor: CORES.includes(m.cor) ? m.cor : CORES[i % CORES.length] };
    });
    const vale = new Set([...TECLAS.map(([id]) => id), ...novos.map((m) => m.id)]); const lista = teclas.filter((t) => t && vale.has(t.id));
    gravar({ salva: true, ordem: [...new Set(lista.map((t) => t.id))], ocultos: lista.filter((t) => t.aparece === false).map((t) => t.id), meus: novos }); return painel();
  }
  const paraWidget = () => { const p = atual(); return p.salva ? { ordem: p.ordem, ocultos: p.ocultos, meus: p.meus } : null; };
  return { painel, salvar, paraWidget };
}
module.exports = { criar, TECLAS };
