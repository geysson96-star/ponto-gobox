'use strict';
// Tela "Localizar" do painel da equipe: os pacotes que precisam ser achados na agência, vindos da
// mesma lista da aba Atenção. Bipou ou tocou em "Achei", ele fica marcado para todos.
// Só marca aqui: não muda nada no portal da Shopee nem do Mercado Livre.
const atencao = require('./atencao');

const GRUPOS = [
  { id: 'ml-reportar', fonte: 'ml', categoria: 'reportar', titulo: 'Reportar', empresa: 'Mercado Livre', fazer: 'Ache o pacote e escaneie na tela "Reportar pacotes" do Mercado Livre.', depois: 'Agora escaneie na tela "Reportar pacotes" do Mercado Livre.' },
  { id: 'shopee-falha', fonte: 'shopee', categoria: 'falha', titulo: 'Falha na coleta', empresa: 'Shopee', fazer: 'Ache o pacote e separe para a próxima coleta da Shopee.', depois: 'Separe para a próxima coleta da Shopee.' },
  { id: 'shopee-retirada', fonte: 'shopee', categoria: 'retirada', titulo: 'Retirada vencida', empresa: 'Shopee', fazer: 'O prazo do cliente acabou. Tire da prateleira e separe para devolver.', depois: 'Separe para devolver.' },
  { id: 'ml-retirada', fonte: 'ml', categoria: 'retirada', titulo: 'Retirada vencida', empresa: 'Mercado Livre', fazer: 'O prazo do cliente acabou. Tire da prateleira e separe para a coleta do Mercado Livre.', depois: 'Separe para a coleta do Mercado Livre.' }
];
const erro = (m, status = 400) => Object.assign(new Error(m), { status });
function preparar(db) {
  db.exec('CREATE TABLE IF NOT EXISTS localizados (fonte TEXT NOT NULL, codigo TEXT NOT NULL, em TEXT NOT NULL, por TEXT, PRIMARY KEY (fonte, codigo))');
}
function listar(db, agora = Date.now()) {
  preparar(db);
  const d = atencao.listar(db, agora);
  // Uma marca com mais de 30 dias é de outra passagem do pacote.
  db.prepare('DELETE FROM localizados WHERE em < ?').run(new Date(agora - 30 * 86400_000).toISOString());
  const marcas = new Map(db.prepare('SELECT * FROM localizados').all().map((m) => [`${m.fonte}|${m.codigo}`, m]));
  const grupos = GRUPOS.map((g) => {
    const itens = d[g.fonte].filter((i) => i.categoria === g.categoria).map((i) => {
      const m = marcas.get(`${g.fonte}|${i.codigo}`);
      return { codigo: i.codigo, status: i.status || null, dias: i.dias, chegouEm: i.recebidoEm || null, cliente: i.cliente || null, local: i.local || null, achadoEm: m ? m.em : null, achadoPor: m ? m.por : null };
    });
    return { id: g.id, fonte: g.fonte, empresa: g.empresa, titulo: g.titulo, fazer: g.fazer, itens, faltam: itens.filter((i) => !i.achadoEm).length };
  });
  return { grupos, faltam: grupos.reduce((t, g) => t + g.faltam, 0), total: grupos.reduce((t, g) => t + g.itens.length, 0), atualizado: { ml: d.atualizado.ml || null, shopee: d.atualizado.shopee || null } };
}
// O texto pode ser o código digitado ou o conteúdo inteiro do QR Code da etiqueta.
function marcar(db, { texto, achei = true, por = '' } = {}, agora = Date.now()) {
  const partes = new Set(String(texto || '').slice(0, 2000).toUpperCase().split(/[^A-Z0-9_-]+/).filter((x) => x.length >= 4));
  if (!partes.size) throw erro('Bipe ou digite o código do pacote.');
  const antes = listar(db, agora);
  let achado = null; let grupo = null;
  for (const g of antes.grupos) for (const i of g.itens) if (partes.has(i.codigo.toUpperCase())) { achado = i; grupo = g; }
  if (!achado) throw erro('Esse pacote não está na lista para localizar.', 404);
  if (achei) db.prepare('INSERT INTO localizados (fonte, codigo, em, por) VALUES (?, ?, ?, ?) ON CONFLICT(fonte, codigo) DO UPDATE SET em = excluded.em, por = excluded.por').run(grupo.fonte, achado.codigo, new Date(agora).toISOString(), String(por || '').slice(0, 40));
  else db.prepare('DELETE FROM localizados WHERE fonte = ? AND codigo = ?').run(grupo.fonte, achado.codigo);
  return { ...listar(db, agora), pacote: { codigo: achado.codigo, empresa: grupo.empresa, titulo: grupo.titulo, depois: GRUPOS.find((g) => g.id === grupo.id).depois, local: achado.local } };
}
module.exports = { listar, marcar, GRUPOS };
