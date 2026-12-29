'use strict';
// Pacotes parados na agência que voltam para o cliente (a loja que deixou).
//
// A equipe escaneia a etiqueta no celular. Se o pacote está no sistema e na agência, a resposta diz o
// que fazer com ele. Se não está (duplicado, vencido, com erro...), entra na lista "Para devolver",
// agrupada pelo nome da loja, que o dono devolve todo mês.
//
// O nome vem dos portais (tabela remetentes), da leitura da etiqueta ou é digitado. A foto da etiqueta é
// lida aqui no servidor (tesseract) e descartada: do destinatário não fica nada guardado.
const { spawn } = require('node:child_process');
const clientes = require('./clientes');
const localizar = require('./localizar');
const { normalizeCode } = require('./normalize');
const { codigoPacote } = require('./devolucoes');

const { chaveDe } = clientes;
const erro = (m, status = 400) => Object.assign(new Error(m), { status });
const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const EMPRESA = { shopee: 'Shopee', ml: 'Mercado Livre', correios: 'Correios' };
const MOTIVOS = { duplicado: 'Duplicado', vencido: 'Vencido', insucesso: 'Insucesso', erro: 'Com erro', sem_cadastro: 'Fora do sistema', outro: 'Outro' };

const pronto = new WeakSet();
function garantir(db) {
  if (pronto.has(db)) return; pronto.add(db);
  db.exec(`CREATE TABLE IF NOT EXISTS guardados (id INTEGER PRIMARY KEY AUTOINCREMENT, codigo TEXT NOT NULL, fonte TEXT, cliente TEXT, chave TEXT NOT NULL DEFAULT '',
      motivo TEXT NOT NULL, em TEXT NOT NULL, por TEXT, devolvido_em TEXT, devolvido_por TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_guardados_aberto ON guardados (codigo) WHERE devolvido_em IS NULL;
    CREATE TABLE IF NOT EXISTS clientes_dados (chave TEXT PRIMARY KEY, nome TEXT NOT NULL, telefone TEXT, contato TEXT, documento TEXT, endereco TEXT, obs TEXT, em TEXT NOT NULL);`);
}

function fonteDoCodigo(c) {
  if (/^4\d{10}$/.test(c)) return 'ml';
  if (/^[A-Z]{2}\d{9}[A-Z]{2}$/.test(c)) return 'correios';
  if (/^BR\d{12,13}[A-Z0-9]?$/.test(c)) return 'shopee';
  return null;
}
function lojaDoCodigo(db, codigos) {
  clientes.relatorio(db, { codigos: 'GARANTE000000' }); // cria a tabela na primeira vez
  for (const c of codigos) { const r = c && db.prepare('SELECT * FROM remetentes WHERE code = ?').get(c); if (r) return r; }
  return null;
}
const aberto = (db, codigo) => db.prepare('SELECT * FROM guardados WHERE codigo = ? AND devolvido_em IS NULL').get(codigo);

function adicionar(db, { codigo, fonte, cliente, motivo, por }, agora) {
  const nome = txt(cliente, 80) || null;
  db.prepare('INSERT INTO guardados (codigo, fonte, cliente, chave, motivo, em, por) VALUES (?,?,?,?,?,?,?)')
    .run(codigo, fonte || null, nome, chaveDe(nome), MOTIVOS[motivo] ? motivo : 'outro', new Date(agora).toISOString(), por || null);
  return aberto(db, codigo);
}
function paraTela(db, g) {
  const c = g.chave ? db.prepare('SELECT nome, telefone FROM clientes_dados WHERE chave = ?').get(g.chave) : null;
  const n = g.chave ? db.prepare('SELECT COUNT(*) n FROM guardados WHERE chave = ? AND devolvido_em IS NULL').get(g.chave).n : 0;
  return { id: g.id, codigo: g.codigo, empresa: EMPRESA[g.fonte] || null, cliente: (c && c.nome) || g.cliente, chave: g.chave, telefone: (c && c.telefone) || null, motivo: g.motivo, em: g.em, por: g.por, doCliente: n };
}

// O que fazer com um pacote que o sistema mostra na agência.
function oQueFazer(db, p, codigos, agora) {
  for (const g of localizar.listar(db, agora).grupos) {
    if (g.itens.some((i) => codigos.includes(i.codigo.toUpperCase()))) return { titulo: g.titulo, fazer: g.fazer, alerta: true };
  }
  if (p.tipo === 'retirada') return { titulo: 'Esperando o cliente retirar', fazer: 'Guarde na prateleira de retiradas.' };
  if (p.source === 'ml') return p.tipo === 'nex' ? { titulo: 'Entrega Next', fazer: 'Separe para o entregador do Next.' } : { titulo: 'Para entregar', fazer: 'Separe para a rota do Mercado Livre.' };
  return { titulo: 'Esperando a coleta', fazer: `Separe para a próxima coleta ${p.source === 'correios' ? 'dos Correios' : 'da Shopee'}.` };
}

// Lê uma etiqueta: responde o que fazer ou lança na lista de devolução.
function ler(db, { texto, por, forcar = false, motivo } = {}, agora = Date.now()) {
  garantir(db);
  const codigo = normalizeCode(codigoPacote(String(texto || '').slice(0, 2000)));
  if (!/^[A-Z0-9._-]{5,64}$/.test(codigo) || !/\d{3}/.test(codigo)) throw erro('Não reconheci o código. Leia de novo ou digite o número da etiqueta.');
  const p = db.prepare('SELECT * FROM packages WHERE code = ? OR external_id = ? ORDER BY last_updated_at DESC').get(codigo, codigo);
  const codigos = [...new Set([codigo, p && p.code, p && p.external_id].filter(Boolean).map((c) => String(c).toUpperCase()))];
  for (const c of codigos) { const g = aberto(db, c); if (g) return { resultado: 'ja', item: paraTela(db, g) }; }
  const loja = lojaDoCodigo(db, codigos);
  const base = { codigo, fonte: (p && p.source) || (loja && loja.source) || fonteDoCodigo(codigo), cliente: loja && loja.nome, por };
  if (p && !forcar) {
    const situacao = p.situacao || (p.active === 1 ? 'na_agencia' : 'saiu');
    const info = { codigo, empresa: EMPRESA[p.source] || p.source, cliente: loja ? loja.nome : null, chegouEm: p.recebido_em || p.first_seen_at, saiuEm: p.saida_em || null };
    if (situacao === 'na_agencia') return { resultado: 'agencia', ...info, ...oQueFazer(db, p, codigos, agora) };
    // Consta como entregue ou devolvido, mas é pacote que veio para nós (não foi uma loja que deixou): quem confere é o portal.
    if (p.source === 'ml' || p.tipo === 'retirada') {
      return { resultado: 'saiu', ...info, titulo: situacao === 'retirado' ? 'Consta como retirado pelo cliente' : 'Consta como já entregue ou devolvido', fazer: `Confira no portal ${p.source === 'ml' ? 'do Mercado Livre' : 'da Shopee'} antes de separar.`, alerta: true };
    }
  }
  // A loja deixou e o sistema diz que já foi coletado: a etiqueta foi usada duas vezes.
  const auto = p && p.situacao !== 'na_agencia' ? 'duplicado' : loja ? (loja.situacao === 'enviado' ? 'duplicado' : 'insucesso') : 'sem_cadastro';
  const g = adicionar(db, { ...base, motivo: motivo || (forcar && auto === 'insucesso' ? 'outro' : auto) }, agora);
  return { resultado: 'lista', item: paraTela(db, g) };
}

function editar(db, id, b = {}) {
  garantir(db);
  const g = db.prepare('SELECT * FROM guardados WHERE id = ?').get(Number(id)); if (!g) throw erro('Pacote não encontrado na lista.', 404);
  const nome = b.cliente === undefined ? g.cliente : txt(b.cliente, 80) || null;
  if (b.motivo !== undefined && !MOTIVOS[b.motivo]) throw erro('Motivo inválido.');
  db.prepare('UPDATE guardados SET cliente = ?, chave = ?, motivo = ? WHERE id = ?').run(nome, chaveDe(nome), b.motivo || g.motivo, g.id);
  const tel = telefone(b.telefone);
  if (tel && chaveDe(nome) && !(db.prepare('SELECT telefone FROM clientes_dados WHERE chave = ?').get(chaveDe(nome)) || {}).telefone) salvarCliente(db, chaveDe(nome), { nome, telefone: tel });
  return paraTela(db, db.prepare('SELECT * FROM guardados WHERE id = ?').get(g.id));
}
function remover(db, id) {
  garantir(db);
  if (!db.prepare('DELETE FROM guardados WHERE id = ? AND devolvido_em IS NULL').run(Number(id)).changes) throw erro('Pacote não encontrado na lista.', 404);
}

// ---------- dados do cliente ----------
// Aceita completo ou parcial: "(79) 9****-1234" ou só "1234".
function telefone(v) {
  const t = txt(v, 24).replace(/[xX•]/g, '*'); if (!t) return null;
  if (/[*]/.test(t)) return /\d{2}/.test(t) ? t : null;
  let d = t.replace(/\D/g, ''); if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  if (d.length < 2) return null;
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : d.length <= 9 ? `****-${d.slice(-4)}`.replace(/^\*{4}-(\d{1,3})$/, '***$1') : d;
}
function salvarCliente(db, chave, b = {}, agora = Date.now()) {
  garantir(db);
  const atual = db.prepare('SELECT * FROM clientes_dados WHERE chave = ?').get(chave) || {};
  const nome = txt(b.nome ?? atual.nome, 80); const nova = chaveDe(nome);
  if (!nova) throw erro('Escreva o nome do cliente.');
  if (b.telefone && !telefone(b.telefone)) throw erro('Telefone inválido.');
  const v = (k, n) => (b[k] === undefined ? atual[k] ?? null : txt(b[k], n) || null);
  const linha = [nome, b.telefone === undefined ? atual.telefone ?? null : telefone(b.telefone), v('contato', 80), v('documento', 24), v('endereco', 160), v('obs', 300), new Date(agora).toISOString()];
  // Trocar o nome leva junto os pacotes (e junta com o cliente que já tinha esse nome).
  if (nova !== chave) {
    const outro = db.prepare('SELECT * FROM clientes_dados WHERE chave = ?').get(nova);
    if (outro) ['telefone', 'contato', 'documento', 'endereco', 'obs'].forEach((k, i) => { linha[i + 1] = linha[i + 1] || outro[k]; });
    db.prepare('DELETE FROM clientes_dados WHERE chave = ?').run(chave);
    if (chave) db.prepare('UPDATE guardados SET cliente = ?, chave = ? WHERE chave = ?').run(nome, nova, chave);
  }
  db.prepare(`INSERT INTO clientes_dados (chave, nome, telefone, contato, documento, endereco, obs, em) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(chave) DO UPDATE SET nome = excluded.nome, telefone = excluded.telefone, contato = excluded.contato, documento = excluded.documento, endereco = excluded.endereco, obs = excluded.obs, em = excluded.em`).run(nova, ...linha);
  return nova;
}

// ---------- lista ----------
function listar(db, agora = Date.now()) {
  garantir(db);
  const dados = new Map(db.prepare('SELECT * FROM clientes_dados').all().map((c) => [c.chave, c]));
  const agrupar = (rows, chaveGrupo) => {
    const m = new Map();
    for (const g of rows) {
      const k = chaveGrupo(g); const c = dados.get(g.chave);
      if (!m.has(k)) m.set(k, { chave: g.chave, nome: (c && c.nome) || g.cliente || null, telefone: (c && c.telefone) || null, contato: (c && c.contato) || null, documento: (c && c.documento) || null, endereco: (c && c.endereco) || null, obs: (c && c.obs) || null, itens: [] });
      m.get(k).itens.push({ id: g.id, codigo: g.codigo, empresa: EMPRESA[g.fonte] || null, motivo: g.motivo, em: g.em, por: g.por, devolvidoEm: g.devolvido_em });
    }
    // Quem tem mais pacotes primeiro; os sem nome no fim.
    return [...m.values()].sort((a, b) => Number(!a.chave) - Number(!b.chave) || b.itens.length - a.itens.length || String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
  };
  const abertos = db.prepare('SELECT * FROM guardados WHERE devolvido_em IS NULL ORDER BY em DESC').all();
  const feitos = db.prepare('SELECT * FROM guardados WHERE devolvido_em >= ? ORDER BY devolvido_em DESC').all(new Date(agora - 400 * 86400_000).toISOString());
  const dia = (iso) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(0, 10);
  const grupos = agrupar(abertos, (g) => g.chave);
  const pend = localizar.listar(db, agora);
  return {
    total: abertos.length, clientes: grupos.filter((g) => g.chave).length, grupos, motivos: MOTIVOS,
    devolvidos: agrupar(feitos, (g) => `${dia(g.devolvido_em)}|${g.chave}`).map((g) => ({ ...g, dia: dia(g.itens[0].devolvidoEm) })).sort((a, b) => b.dia.localeCompare(a.dia)).slice(0, 200),
    pendencias: pend.grupos.filter((g) => g.itens.length).map((g) => ({ titulo: g.titulo, empresa: g.empresa, n: g.itens.length }))
  };
}
function devolver(db, { ids, chave, desfazer = false, por } = {}, agora = Date.now()) {
  garantir(db);
  if (chave) ids = db.prepare('SELECT id FROM guardados WHERE chave = ? AND devolvido_em IS NULL').all(String(chave)).map((g) => g.id);
  const l = (Array.isArray(ids) ? ids : []).map(Number).filter(Number.isInteger).slice(0, 2000); if (!l.length) throw erro('Escolha os pacotes.');
  const st = desfazer ? null : db.prepare('UPDATE guardados SET devolvido_em = ?, devolvido_por = ? WHERE id = ? AND devolvido_em IS NULL');
  let n = 0;
  for (const id of l) {
    if (st) { n += st.run(new Date(agora).toISOString(), por || null, id).changes; continue; }
    const g = db.prepare('SELECT * FROM guardados WHERE id = ?').get(id);
    if (g && !aberto(db, g.codigo)) n += db.prepare('UPDATE guardados SET devolvido_em = NULL, devolvido_por = NULL WHERE id = ?').run(id).changes;
  }
  return n;
}

// ---------- leitura da etiqueta (foto) ----------
let lendo = 0;
function textoDaImagem(imagem) {
  if (lendo >= 2) return Promise.reject(erro('Ainda lendo a etiqueta anterior. Tente de novo.', 429));
  lendo += 1;
  return new Promise((ok, falha) => {
    const p = spawn('tesseract', ['stdin', 'stdout', '-l', 'por', '--psm', '6'], { env: { ...process.env, OMP_THREAD_LIMIT: '2' }, stdio: ['pipe', 'pipe', 'ignore'], timeout: 25_000 });
    const partes = [];
    p.on('error', () => falha(erro('O leitor de etiquetas não está instalado no servidor. Digite o nome.', 503)));
    p.stdout.on('data', (b) => partes.push(b));
    p.on('close', () => ok(Buffer.concat(partes).toString('utf8')));
    p.stdin.on('error', () => {}); p.stdin.end(imagem);
  }).finally(() => { lendo -= 1; });
}
const cacheLojas = new WeakMap(); // são ~200 mil linhas: refaz a cada 10 minutos
function lojasConhecidas(db) {
  const c = cacheLojas.get(db); if (c && Date.now() - c.em < 600_000) return c.l;
  const l = db.prepare('SELECT chave, MAX(nome) nome FROM remetentes WHERE length(chave) >= 5 GROUP BY chave').all();
  cacheLojas.set(db, { em: Date.now(), l }); return l;
}
const ROTULO = /\b(remetente|remet|sender|vendedor|loja)\b\s*[:.\-]?\s*/i;
const DESTINO = /\b(destinat[aá]rio|destinat|recebedor|receiver|comprador)\b/i;
const ENDERECO = /^(rua|r\.|av\b|av\.|avenida|travessa|tv\.|pra[cç]a|rod\b|rodovia|povoado|loteamento|cep|bairro|endere[cç]o|tel|fone|cpf|cnpj|pedido|nf|dados)\b/i;
const FONE = /\(?\b\d{2}\)?\s?9?\s?[\d*xX•]{4,5}[\s-]?\d{4}\b|\(?\d{2}\)?\s?[\d*]{1,5}\*+[\s-]?\d{2,4}/;
function nomeNoTexto(db, bruto) {
  const linhas = String(bruto || '').split(/\r?\n/).map((l) => l.replace(/[|_~«»"“”]/g, ' ').replace(/\s+/g, ' ').trim()).filter((l) => l.length > 2);
  const i = linhas.findIndex((l) => ROTULO.test(l));
  let bloco = [];
  if (i >= 0) { bloco = [linhas[i].split(ROTULO).pop(), ...linhas.slice(i + 1, i + 6)]; const f = bloco.findIndex((l) => DESTINO.test(l)); if (f > 0) bloco = bloco.slice(0, f); }
  // Loja que já deixou pacote aqui: vale o nome certo, mesmo com a leitura cheia de ruído em volta.
  // Sem o bloco do remetente, não procura: o nome no papel pode ser o do comprador.
  clientes.relatorio(db, { codigos: 'GARANTE000000' });
  const lido = ` ${chaveDe(bloco.join(' '))} `;
  let conhecida = null;
  if (lido.trim()) for (const l of lojasConhecidas(db)) if (lido.includes(` ${l.chave} `) && (!conhecida || l.chave.length > conhecida.chave.length)) conhecida = l;
  const cand = bloco.map((l) => l.replace(FONE, '').replace(/^[^A-Za-zÀ-ÿ0-9]+|[^A-Za-zÀ-ÿ0-9.]+$/g, '').trim()).find((l) => !ENDERECO.test(l) && (l.match(/[A-Za-zÀ-ÿ]/g) || []).length >= 4) || null;
  const fone = (bloco.join('\n').match(FONE) || [])[0];
  return { nome: conhecida ? conhecida.nome : cand && cand.slice(0, 60), conhecida: Boolean(conhecida), telefone: fone ? telefone(fone) : null };
}
async function lerEtiqueta(db, imagem) {
  garantir(db);
  if (!Buffer.isBuffer(imagem) || imagem.length < 1000) throw erro('Foto inválida.');
  return nomeNoTexto(db, await textoDaImagem(imagem));
}

// As mesmas rotas servem ao painel do dono e à área da equipe.
function rotas(r, { db, exigir, quem }) {
  const express = require('express');
  const rota = (fn) => async (req, res) => {
    try { res.json(await fn(req)); }
    catch (e) { if (!e.status) console.error('[para devolver]', e.message); res.status(e.status || 500).json({ erro: e.status ? e.message : 'Não consegui agora. Tente de novo.' }); }
  };
  r.get('/guardados', exigir, rota(() => listar(db)));
  r.get('/guardados/lojas', exigir, rota((req) => ({ lojas: clientes.lojas(db, String(req.query.q || '').slice(0, 80)).map((l) => l.nome) })));
  r.post('/guardados/ler', exigir, rota((req) => { const b = req.body || {}; return ler(db, { texto: b.texto, forcar: b.forcar === true, motivo: MOTIVOS[b.motivo] ? b.motivo : undefined, por: quem(req) }); }));
  r.post('/guardados/etiqueta', exigir, express.raw({ type: 'image/*', limit: '4mb' }), rota((req) => lerEtiqueta(db, req.body)));
  r.post('/guardados/devolver', exigir, rota((req) => { devolver(db, { ids: (req.body || {}).ids, chave: (req.body || {}).chave, desfazer: (req.body || {}).desfazer === true, por: quem(req) }); return listar(db); }));
  r.put('/guardados/cliente', exigir, rota((req) => { const b = req.body || {}; salvarCliente(db, String(b.chave || ''), b); return listar(db); }));
  r.put('/guardados/:id', exigir, rota((req) => editar(db, req.params.id, req.body || {})));
  r.delete('/guardados/:id', exigir, rota((req) => { remover(db, req.params.id); return listar(db); }));
}

module.exports = { ler, editar, remover, listar, devolver, salvarCliente, telefone, nomeNoTexto, rotas, MOTIVOS };
