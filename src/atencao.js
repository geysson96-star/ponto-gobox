'use strict';
// "Pacotes para ter atenção": a extensão manda, de cada portal, os pacotes que estão parados na
// agência há dias ou com problema (falha na coleta, falha na entrega, perdido, prazo vencido).
// Guardamos só a última lista de cada empresa; o painel mostra ordenado pelos mais parados.
const FONTES = new Set(['shopee', 'ml', 'correios']);
const DIA = 86400_000;
// Nomes de status que os portais mandam em inglês → como aparecem no painel.
const TRADUZ = [
  [/^Lost in SP.*|^Lost$/i, 'Perdido na agência'],
  [/pickup_pending_failed|pickup_failed|Collection_Failed/i, 'Falha na coleta'],
  [/pickup_retry/i, 'Nova tentativa de coleta'],
  [/Exception_Packing|^Packing$|_Packing$/i, 'Embalando'],
  [/Exception_Packed|^Packed$|_Packed$/i, 'Embalado'],
  [/DOP_Received|SP_Inbound/i, 'Na agência, aguardando coleta'],
  [/Exception_Outbound|Outbound/i, 'Saindo da agência'],
  [/Intercepted/i, 'Interceptado'],
  [/Cancel/i, 'Cancelado']
];
function traduzir(st) {
  if (!st) return st;
  for (const [re, pt] of TRADUZ) if (re.test(st)) return pt;
  return st.replace(/_/g, ' ');
}

function garantir(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS atencao (
    fonte TEXT NOT NULL, codigo TEXT NOT NULL, status TEXT, detalhe TEXT, tipo TEXT,
    recebido_em TEXT, atualizado_em TEXT NOT NULL, PRIMARY KEY (fonte, codigo))`);
  for (const [c, t] of [['problema', 'INTEGER NOT NULL DEFAULT 0'], ['cliente', 'TEXT'], ['telefone', 'TEXT'], ['ultimo_em', 'TEXT'], ['local', 'TEXT']]) {
    try { db.exec(`ALTER TABLE atencao ADD COLUMN ${c} ${t}`); } catch { /* já existe */ }
  }
}

const txt = (v, n) => (v === undefined || v === null ? null : String(v).slice(0, n));

function garantirMarcas(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS atencao_marcas (fonte TEXT NOT NULL, codigo TEXT NOT NULL, perdido_em TEXT NOT NULL, PRIMARY KEY (fonte, codigo));
    CREATE TABLE IF NOT EXISTS atencao_resumo (fonte TEXT NOT NULL, chave TEXT NOT NULL, valor TEXT, em TEXT, PRIMARY KEY (fonte, chave));`);
}
// Marcar/desmarcar um pacote como perdido (decisão do dono, no painel).
function marcarPerdido(db, { fonte, codigo, perdido = true } = {}, agora = Date.now()) {
  garantirMarcas(db);
  if (!FONTES.has(fonte) || !/^[\w-]{4,40}$/.test(String(codigo || ''))) throw Object.assign(new Error('Pacote inválido.'), { status: 400 });
  if (perdido) db.prepare('INSERT OR REPLACE INTO atencao_marcas (fonte, codigo, perdido_em) VALUES (?, ?, ?)').run(fonte, String(codigo), new Date(agora).toISOString());
  else db.prepare('DELETE FROM atencao_marcas WHERE fonte = ? AND codigo = ?').run(fonte, String(codigo));
  return { ok: true };
}

function registrar(db, { fonte, itens, resumo } = {}, agora = Date.now()) {
  garantir(db); garantirMarcas(db);
  if (resumo && typeof resumo === 'object') {
    for (const [k, v] of Object.entries(resumo).slice(0, 10)) {
      db.prepare('INSERT OR REPLACE INTO atencao_resumo (fonte, chave, valor, em) VALUES (?, ?, ?, ?)').run(String(fonte), String(k).slice(0, 40), String(v).slice(0, 200), new Date(agora).toISOString());
    }
  }
  if (!FONTES.has(fonte)) throw Object.assign(new Error('Empresa desconhecida.'), { status: 400 });
  if (!Array.isArray(itens) || itens.length > 3000) throw Object.assign(new Error('Lista inválida.'), { status: 400 });
  const em = new Date(agora).toISOString();
  const ins = db.prepare('INSERT OR REPLACE INTO atencao (fonte, codigo, status, detalhe, tipo, recebido_em, atualizado_em, problema, cliente, telefone, ultimo_em, local) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM atencao WHERE fonte = ?').run(fonte);
    let n = 0;
    for (const it of itens) {
      const codigo = txt(it && it.codigo, 40);
      if (!codigo || !/^[\w-]{4,40}$/.test(codigo)) continue;
      const rec = it.recebidoEm && !Number.isNaN(Date.parse(it.recebidoEm)) ? new Date(it.recebidoEm).toISOString() : null;
      const ult = it.ultimoEm && !Number.isNaN(Date.parse(it.ultimoEm)) ? new Date(it.ultimoEm).toISOString() : null;
      // Telefone: só os 4 últimos dígitos ficam guardados.
      const dig = String(it.telefone || '').replace(/\D/g, '');
      const tel = dig.length >= 3 ? `•••• ${dig.slice(-4)}` : null;
      ins.run(fonte, codigo, txt(it.status, 80), txt(it.detalhe, 160), txt(it.tipo, 20), rec, em, it.problema ? 1 : 0, txt(it.cliente, 60), tel, ult, txt(it.local, 40));
      n += 1;
    }
    db.exec('COMMIT');
    return { fonte, itens: n };
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function listar(db, agora = Date.now()) {
  garantir(db); garantirMarcas(db);
  const linhas = db.prepare('SELECT * FROM atencao').all();
  const marcas = new Map(db.prepare('SELECT * FROM atencao_marcas').all().map((m) => [`${m.fonte}|${m.codigo}`, m.perdido_em]));
  const out = { shopee: [], ml: [], correios: [], atualizado: {} };
  for (const l of linhas) {
    const dias = l.recebido_em ? Math.floor((agora - Date.parse(l.recebido_em)) / DIA) : null;
    const status = traduzir(l.status);
    out[l.fonte].push({ codigo: l.codigo, status, statusPortal: l.status, detalhe: l.detalhe, tipo: l.tipo, recebidoEm: l.recebido_em, ultimoEm: l.ultimo_em, cliente: l.cliente, telefone: l.telefone, local: l.local, dias, perdidoEm: marcas.get(`${l.fonte}|${l.codigo}`) || null, problema: Boolean(l.problema) || /fail|retry|lost|exception|intercept|perdid|falha/i.test(l.status || '') });
    if (!out.atualizado[l.fonte] || l.atualizado_em > out.atualizado[l.fonte]) out.atualizado[l.fonte] = l.atualizado_em;
  }
  for (const f of ['shopee', 'ml', 'correios']) out[f].sort((a, b) => (b.dias ?? -1) - (a.dias ?? -1));
  // Marcados como perdidos que já saíram da lista do portal continuam aparecendo.
  const presentes = new Set(linhas.map((l) => `${l.fonte}|${l.codigo}`));
  for (const [k, em] of marcas) if (!presentes.has(k)) { const [f, c] = k.split('|'); if (out[f]) out[f].push({ codigo: c, status: 'Marcado como perdido', perdidoEm: em, dias: null, problema: true, foraDoPortal: true }); }
  out.resumo = {};
  for (const r of db.prepare('SELECT * FROM atencao_resumo').all()) { out.resumo[r.fonte] = out.resumo[r.fonte] || {}; out.resumo[r.fonte][r.chave] = r.valor; }
  out.retornoMl = retornoMl(db, agora);
  return out;
}

// Mercado Livre: pacotes com falha na rota de cada motorista x pacotes que voltaram para a agência
// (últimos 7 dias). O ML não liga o volume da rota ao código do pacote, então a conferência é pela quantidade.
function retornoMl(db, agora = Date.now()) {
  const dias = [];
  let rotasMl; try { rotasMl = require('./rotas-ml'); } catch { return dias; }
  for (let i = 1; i <= 7; i += 1) {
    const dia = new Date(agora - 3 * 3600_000 - i * DIA).toISOString().slice(0, 10);
    let c; try { c = rotasMl.conferencia(db, dia, agora); } catch { continue; }
    if (!c || !c.rotas || !c.rotas.length) continue;
    const porMotorista = {};
    for (const f of c.falhas || []) porMotorista[f.motorista] = (porMotorista[f.motorista] || 0) + 1;
    const entregues = c.falhas.filter((f) => /^entregue/.test(f.destino || '')).length;
    const esperado = Math.max(0, (c.retorno ? c.retorno.esperado : 0) - entregues);
    const voltaram = c.retorno ? c.retorno.voltaram : 0;
    dias.push({ dia, falhas: c.falhas.length, entreguesDepois: entregues, esperado, voltaram, faltam: Math.max(0, esperado - voltaram), porMotorista, semBaixa: (c.semBaixa || []).length });
  }
  return dias;
}

module.exports = { garantir, registrar, listar, retornoMl, marcarPerdido };
