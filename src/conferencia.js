'use strict';
// Conferência dos pacotes "na agência" com a lista completa de cada portal.
//
// A leitura normal traz só o que mudou nos últimos dias. Quando um pacote saía fora dessa janela, ele
// ficava aqui como "na agência" para sempre (22/12: 168 envios da Shopee no site, 7 no portal).
// Agora o portal manda a lista completa do que está lá; o que sobrar aqui é fechado, com a data de
// chegada como referência, para não inflar as saídas de hoje.
const FONTES = { shopee: 'Coletado pela Shopee (conferido no portal)', correios: 'Coletado pelos Correios (conferido no portal)' };
const TIPOS = new Set(['drop_off', 'devolucao', 'retirada', 'envio', 'reversa']);
const garantir = (db) => db.exec('CREATE TABLE IF NOT EXISTS conferencias (fonte TEXT NOT NULL, grupo TEXT NOT NULL, portal INTEGER NOT NULL, site INTEGER NOT NULL, fechados INTEGER NOT NULL, em TEXT NOT NULL, PRIMARY KEY (fonte, grupo))');
const codigosDe = (l) => new Set((Array.isArray(l) ? l : []).slice(0, 20_000).filter((c) => typeof c === 'string').map((c) => c.toUpperCase()));

// ignorar: códigos que vieram nesta mesma leitura (o importador grava a situação certa deles logo em seguida).
function conciliar(db, fonte, grupos, agora = Date.now(), ignorar = new Set()) {
  if (!FONTES[fonte] || !Array.isArray(grupos)) return { fechados: 0 };
  garantir(db); const iso = new Date(agora).toISOString(); let fechados = 0;
  db.exec('BEGIN');
  try {
    for (const g of grupos.slice(0, 5)) {
      const tipos = (g.tipos || []).filter((t) => TIPOS.has(t)); if (!tipos.length || !Array.isArray(g.presentes)) continue;
      const la = codigosDe(g.presentes); const perdidos = codigosDe(g.perdidos);
      // Não mexe no que acabou de chegar (pode ter entrado durante a leitura). O que é mais antigo que o
      // período lido também fecha: nenhum portal deixa pacote parado por mais de 21 dias sem devolver.
      const nossos = db.prepare(`SELECT id, code, external_id, COALESCE(recebido_em, first_seen_at) AS chegou FROM packages
        WHERE source = ? AND active = 1 AND situacao = 'na_agencia' AND tipo IN (${tipos.map(() => '?').join(',')}) AND COALESCE(recebido_em, first_seen_at) < ?`)
        .all(fonte, ...tipos, new Date(agora - 10 * 60_000).toISOString());
      const sai = db.prepare("UPDATE packages SET situacao = ?, rotulo = ?, saida_em = ?, last_updated_at = ? WHERE id = ?");
      let n = 0;
      for (const p of nossos) {
        if (ignorar.has(p.code) || la.has(p.code) || (p.external_id && la.has(p.external_id))) continue;
        if (perdidos.has(p.code) || (p.external_id && perdidos.has(p.external_id))) { sai.run('outro', 'Perdido na agência (Lost in SP)', null, iso, p.id); n += 1; continue; }
        sai.run(tipos[0] === 'retirada' ? 'retirado' : 'enviado', tipos[0] === 'retirada' ? 'Retirado (conferido no portal)' : FONTES[fonte], p.chegou, iso, p.id); n += 1;
      }
      fechados += n;
      const site = db.prepare(`SELECT COUNT(DISTINCT COALESCE(external_id, code)) n FROM packages WHERE source = ? AND active = 1 AND situacao = 'na_agencia' AND tipo IN (${tipos.map(() => '?').join(',')})`).get(fonte, ...tipos).n;
      db.prepare('INSERT OR REPLACE INTO conferencias (fonte, grupo, portal, site, fechados, em) VALUES (?,?,?,?,?,?)').run(fonte, tipos[0], Number(g.total) || la.size, site, n, iso);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  if (fechados) require('./eventos').emit('estado');
  return { fechados };
}
// Situação para o painel: portal × site, por empresa.
function situacao(db) {
  garantir(db);
  // Conta o site agora: a conferência roda antes de os pacotes novos da mesma leitura entrarem no banco.
  const GRUPOS = { drop_off: ['drop_off', 'devolucao'], retirada: ['retirada'], envio: ['envio', 'reversa'] };
  const out = db.prepare('SELECT fonte, grupo, portal, em FROM conferencias').all().map((r) => {
    const t = GRUPOS[r.grupo] || [r.grupo];
    const site = db.prepare(`SELECT COUNT(DISTINCT COALESCE(external_id, code)) n FROM packages WHERE source = ? AND active = 1 AND situacao = 'na_agencia' AND tipo IN (${t.map(() => '?').join(',')})`).get(r.fonte, ...t).n;
    return { ...r, site, ok: Number(r.portal) === Number(site) };
  });
  // Mercado Livre: a lista do Places já vem inteira a cada leitura; compara com o total que a tela dele mostra.
  try {
    const t = db.prepare("SELECT valor, em FROM atencao_resumo WHERE fonte = 'ml' AND chave = 'estoque_total'").get();
    const n = db.prepare("SELECT COUNT(*) n FROM packages WHERE source = 'ml' AND active = 1 AND COALESCE(situacao, 'na_agencia') = 'na_agencia'").get().n;
    if (t) out.unshift({ fonte: 'ml', grupo: 'estoque', portal: Number(t.valor), site: n, em: t.em, ok: Number(t.valor) === n });
  } catch { /* sem leitura do ML */ }
  return out;
}
module.exports = { conciliar, situacao };
