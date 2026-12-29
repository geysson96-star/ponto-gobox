'use strict';
// Checklist de senhas e acessos do painel. NUNCA guarda senha: só quando cada uma foi revisada ou trocada,
// se a confirmação em duas etapas está ligada, onde o dono guarda e quem mais sabe.
// O repositório é público: nada de e-mail, usuário, telefone ou link secreto nesta lista.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const CHAVE = 'senhas:checklist';
const MESES = 6; // depois disso, volta a aparecer para revisar
const GUARDA = ['iphone', 'google', 'papel', 'cabeca', 'outro'];

// duas = aceita confirmação em duas etapas. O motivo para trocar uma senha já (vazamento, print) fica só nos
// dados do servidor (pedirTroca), nunca aqui.
// O terceiro campo diz em qual dos dois sites o grupo aparece (src/lados.js).
const GRUPOS = [
  ['Contas que abrem as outras', [
    { id: 'google-pessoal', nome: 'Google pessoal', para: 'Entra no GitHub, no Render e na maioria dos portais. Quem abre essa conta abre quase tudo.', link: 'https://myaccount.google.com/security', duas: true, critica: true },
    { id: 'google-gobox', nome: 'Google da GoBox', para: 'E-mail da empresa e o que foi criado com ele.', link: 'https://myaccount.google.com/security', duas: true, critica: true },
    { id: 'github', nome: 'GitHub', para: 'Guarda o código do site. O S23 instala sozinho o que estiver lá.', link: 'https://github.com/settings/security', duas: true, critica: true },
    { id: 'cloudflare', nome: 'Cloudflare', para: 'O caminho entre o goboxtobias.com.br e o S23.', link: 'https://dash.cloudflare.com/profile/authentication', duas: true, critica: true },
    { id: 'registro-br', nome: 'Registro.br', para: 'O dono do goboxtobias.com.br. Sem ela você não renova o domínio.', link: 'https://registro.br/painel/', duas: true, critica: true },
    { id: 'claude', nome: 'Claude', para: 'Daqui dá para mexer no site e no S23.', link: 'https://claude.ai/settings', critica: true }
  ], 'servidor'],
  ['Servidor', [
    { id: 'servidor', nome: 'SERVIDOR_GEYSSON', para: 'O site do servidor: o S23, a IA e os Achadinhos. Diferente da senha do painel da GoBox.', link: '#senha', passos: 'Digite a atual e a nova duas vezes. Os outros aparelhos saem na hora.', critica: true },
    { id: 's23', nome: 'Tela do S23', para: 'Quem pega o celular-servidor entra em tudo.', passos: 'Deixe num lugar fechado, longe do balcão.', critica: true },
    { id: 'avisos', nome: 'Canal de avisos do iPhone', para: 'O nome do canal vale como senha: quem souber lê os avisos.', link: '#avisos', passos: 'Não mande esse nome para ninguém.' },
    { id: 'firebase', nome: 'Chave do Firebase', para: 'O Ponto e a cópia dos dados usam.', passos: 'Peça ao Claude para trocar junto: a chave nova vai direto para o S23.' },
    { id: 'gemini', nome: 'Chave do Gemini', para: 'Assistente, respostas do robô e áudios.', link: '#contas/gemini', passos: 'Só troque se vazar.' }
  ], 'servidor'],
  ['Vendas e afiliados', [
    { id: 'lojas-shopee', nome: 'Lojas Shopee', para: 'Vendas, anúncios e o dinheiro das lojas.', link: '#lojas', duas: true },
    { id: 'tiktok', nome: 'TikTok Shop', para: 'Loja e pagamentos.', link: 'https://seller-br.tiktok.com', duas: true },
    { id: 'afiliados', nome: 'Contas de afiliado', para: 'Shopee, Amazon, Mercado Livre, AliExpress e Shein: a comissão dos Achadinhos cai nelas.', link: '#achadinhos', duas: true },
    { id: 'instagram-esquilo', nome: 'Instagram dos Achadinhos', para: 'O perfil do esquilo e a página dele.', link: 'https://accountscenter.instagram.com/password_and_security/', duas: true },
    { id: 'zap-servidor', nome: 'WhatsApp do servidor', para: 'Administra o grupo dos Achadinhos.', link: '#whatsapp', passos: 'No S23: WhatsApp › Configurações › Conta › Confirmação em duas etapas.', duas: true }
  ], 'servidor'],
  ['Sistemas da GoBox', [
    { id: 'painel', nome: 'Painel, notebook e celulares da agência', para: 'Uma senha só para tudo que é seu na GoBox.', link: '#acesso-equipe/ms-form', passos: 'Digite a atual e a nova duas vezes. Os outros aparelhos saem na hora; o notebook e os celulares mudam junto.', critica: true },
    { id: 'equipe', nome: 'Acessos da equipe', para: 'Os funcionários digitam só para entrar no notebook. O GoBox Equipe abre sozinho.', link: '#acesso-equipe', passos: 'Apague quem saiu e troque a senha de quem dividiu com outra pessoa.' },
    { id: 'ponto-codigos', nome: 'Códigos de 4 números do ponto', para: 'Cada funcionário bate o ponto com o seu.', link: '#ponto', passos: 'Desative quem saiu. Troque o código de quem contou para outra pessoa.' },
    { id: 'aparelhos', nome: 'Celulares dos entregadores', para: 'Quem recebe rota e manda a localização.', link: '#monitoramento', passos: 'Em Aparelhos, remova quem não entrega mais.' },
    { id: 'links', nome: 'Links dos entregadores e da devolução', para: 'Quem tem o link entra sem senha.', link: '#entregas', passos: 'Se um link vazar ou alguém sair, gere outro.' }
  ], 'empresa'],
  ['Portais da agência', [
    { id: 'shopee-spx', nome: 'Shopee SPX', para: 'Envios e retiradas da Shopee.', link: '#servidor/ver=shopee', passos: 'Se trocar, entre de novo pelo navegador do servidor e atualize em Contas conectadas › Login automático dos aparelhos.' },
    { id: 'ml', nome: 'Mercado Livre Places', para: 'Pacotes, sacas e rotas do Mercado Livre.', link: '#servidor/ver=ml', passos: 'Se trocar, entre de novo pelo navegador do servidor.', duas: true },
    { id: 'correios', nome: 'Correios Atende', para: 'Postagens da agência.', link: '#servidor/ver=correios', passos: 'Se trocar, entre de novo pelo navegador do servidor e atualize em Contas conectadas › Login automático dos aparelhos.' }
  ], 'empresa'],
  ['Redes e mensagens', [
    { id: 'instagram', nome: 'Instagram e Facebook da GoBox', para: 'Perfil, página e anúncios.', link: 'https://accountscenter.instagram.com/password_and_security/', duas: true, critica: true },
    { id: 'instagram-chave', nome: 'Chave do Instagram', para: 'Publica os posts e responde as mensagens.', link: '#contas/instagram', passos: 'Só troque se vazar.' },
    { id: 'zap-empresa', nome: 'WhatsApp da empresa', para: 'Responde os clientes.', link: '#whatsapp', passos: 'No celular da empresa: Configurações › Conta › Confirmação em duas etapas. Sem ela, dá para roubar o número com um código.', duas: true, critica: true }
  ], 'empresa'],
  ['Dinheiro da GoBox', [
    { id: 'banco', nome: 'Banco e Pix da GoBox', para: 'Revise só pelo aplicativo do banco, nunca por link.', critica: true },
    { id: 'gov', nome: 'gov.br e nota fiscal', para: 'Notas e documentos da empresa.', link: 'https://www.gov.br', duas: true }
  ], 'empresa'],
  ['Aparelhos e rede', [
    { id: 'wifi', nome: 'Wi-Fi da loja', para: 'O S23, as câmeras e os celulares usam.', passos: 'Cliente deve usar outra rede. Se trocar, coloque a nova no S23 na mesma hora, senão o site sai do ar.' },
    { id: 'roteador', nome: 'Roteador', para: 'A senha de fábrica costuma vir na etiqueta.', passos: 'Troque a que veio de fábrica.' },
    { id: 'cameras', nome: 'Câmeras da loja', para: 'Aplicativo da Intelbras.', passos: 'Tire o acesso de quem saiu.' },
    { id: 'computadores', nome: 'Computador e notebook', para: 'Neles ficam os portais e o Google abertos.', passos: 'Coloque senha para entrar e bloqueio automático.' }
  ], 'empresa']
];
const FIXOS = GRUPOS.flatMap(([grupo, l, lado]) => l.map((i) => ({ ...i, grupo, lado })));
const erro = (m, status = 400) => Object.assign(new Error(m), { status });
const limpo = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

function ler(db) {
  db.exec('CREATE TABLE IF NOT EXISTS financeiro (chave TEXT PRIMARY KEY, json TEXT NOT NULL)');
  let s = {}; try { s = JSON.parse((db.prepare('SELECT json FROM financeiro WHERE chave = ?').get(CHAVE) || {}).json || '{}'); } catch { s = {}; }
  return { itens: s.itens && typeof s.itens === 'object' ? s.itens : {}, meus: Array.isArray(s.meus) ? s.meus : [], fora: Array.isArray(s.fora) ? s.fora : [] };
}
function gravar(db, s) {
  db.prepare('INSERT INTO financeiro (chave, json) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET json = excluded.json').run(CHAVE, JSON.stringify(s));
  require('./eventos').emit('estado');
}
// O que dá para saber sozinho, sem ler nenhum segredo.
function automatico(db, dataDir) {
  const r = {}; const j = (f) => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')); } catch { return null; } };
  if (dataDir) { const p = j('senha-painel.json'); if (p && p.em) r.painel = { trocadaEm: p.em }; const v = j('servidor-acesso.json'); r.servidor = v && v.em ? { trocadaEm: v.em } : { nota: 'Ainda usa a mesma senha do painel da GoBox' }; }
  try { const e = require('./equipe').situacao(db); r.equipe = { nota: e.total ? `${e.total} ${e.total === 1 ? 'login criado' : 'logins criados'}, ${e.ativos} ${e.ativos === 1 ? 'ligado' : 'ligados'}` : 'Nenhum login criado' }; } catch { /* sem a tabela ainda */ }
  const tem = (k) => ({ nota: process.env[k] ? 'Configurada no S23' : 'Não configurada' }); r.gemini = tem('GEMINI_API_KEY'); r['instagram-chave'] = tem('IG_TOKEN');
  return r;
}
function situacaoDe(m, agora) {
  const vista = [m.conferidaEm, m.trocadaEm].filter(Boolean).sort().pop();
  if (m.motivo) return 'trocar';
  if (!vista) return 'falta';
  return agora - Date.parse(vista) > MESES * 30 * 86400_000 ? 'vencida' : 'ok';
}
// lado: 'empresa' ou 'servidor' mostra só a parte daquele site; sem ele, tudo.
function listar(db, { dataDir, agora = Date.now(), lado = '' } = {}) {
  const daqui = (i) => !lado || (i.lado || 'empresa') === lado;
  const s = ler(db); const auto = automatico(db, dataDir);
  const itens = [...FIXOS.filter((i) => daqui(i) && !s.fora.includes(i.id)), ...s.meus.filter(daqui).map((x) => ({ ...x, grupo: 'Outras que você adicionou', minha: true }))].map((i) => {
    const m = { ...(s.itens[i.id] || {}) }; const a = auto[i.id] || {};
    if (a.trocadaEm && (!m.trocadaEm || a.trocadaEm > m.trocadaEm)) { m.trocadaEm = a.trocadaEm; delete m.motivo; }
    return { id: i.id, grupo: i.grupo, nome: i.nome, para: i.para || '', link: i.link || '', passos: i.passos || '', aceitaDuas: Boolean(i.duas), critica: Boolean(i.critica), minha: Boolean(i.minha),
      motivo: m.motivo || '', nota: a.nota || '', conferidaEm: m.conferidaEm || null, trocadaEm: m.trocadaEm || null, duas: Boolean(m.duas), guarda: m.guarda || '', quem: m.quem || '', situacao: situacaoDe(m, agora) };
  });
  const n = (x) => itens.filter((i) => i.situacao === x).length;
  return { itens, retiradas: FIXOS.filter((i) => daqui(i) && s.fora.includes(i.id)).map(({ id, nome }) => ({ id, nome })), resumo: { total: itens.length, ok: n('ok'), trocar: n('trocar'), falta: n('falta'), vencida: n('vencida'), semDuas: itens.filter((i) => i.aceitaDuas && !i.duas).length } };
}
function marcar(db, id, corpo = {}, agora = Date.now()) {
  const s = ler(db); if (!FIXOS.some((i) => i.id === id) && !s.meus.some((i) => i.id === id)) throw erro('Não achei essa conta na lista.', 404);
  const m = s.itens[id] || {}; const iso = new Date(agora).toISOString();
  if (corpo.acao === 'boa') m.conferidaEm = iso;
  else if (corpo.acao === 'troquei') { m.trocadaEm = iso; m.conferidaEm = iso; delete m.motivo; } else if (corpo.acao === 'desfazer') { delete m.trocadaEm; delete m.conferidaEm; } else if (corpo.acao) throw erro('Pedido desconhecido.');
  if (typeof corpo.duas === 'boolean') m.duas = corpo.duas;
  if (corpo.guarda !== undefined) m.guarda = GUARDA.includes(corpo.guarda) ? corpo.guarda : '';
  if (corpo.quem !== undefined) m.quem = limpo(corpo.quem, 60);
  s.itens[id] = m; gravar(db, s);
}
// Marca uma senha para trocar já, com o motivo. Usado por script no servidor.
function pedirTroca(db, id, motivo) { const s = ler(db); if (!FIXOS.some((i) => i.id === id)) throw erro('Não achei essa conta na lista.', 404); s.itens[id] = { ...(s.itens[id] || {}), motivo: limpo(motivo, 160) }; gravar(db, s); }
function adicionar(db, { nome, link } = {}, lado = '') {
  const s = ler(db); const n = limpo(nome, 60); if (!n) throw erro('Escreva o nome da conta.'); if (s.meus.length >= 60) throw erro('A lista já está cheia.');
  const l = limpo(link, 300); if (l && !/^https:\/\/[^\s"'<>]+$/.test(l)) throw erro('O link precisa começar com https://');
  s.meus.push({ id: `m-${crypto.randomBytes(5).toString('hex')}`, nome: n, link: l, ...(lado ? { lado } : {}) }); gravar(db, s);
}
// As que ele adicionou são apagadas. As do sistema saem da lista ("não uso mais"), com tudo que foi anotado, e dá para pôr de volta.
function remover(db, id) {
  const s = ler(db); const minha = s.meus.some((x) => x.id === id); if (!minha && !FIXOS.some((i) => i.id === id)) throw erro('Não achei essa conta na lista.', 404);
  if (minha) s.meus = s.meus.filter((x) => x.id !== id); else if (!s.fora.includes(id)) s.fora.push(id);
  delete s.itens[id]; gravar(db, s);
}
function voltar(db, id) { const s = ler(db); s.fora = s.fora.filter((x) => x !== id); gravar(db, s); }

module.exports = { listar, marcar, pedirTroca, adicionar, remover, voltar, GRUPOS, MESES };
