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
  try { db.exec('ALTER TABLE atencao ADD COLUMN problema INTEGER NOT NULL DEFAULT 0'); } catch { /* já existe */ }
}

const txt = (v, n) => (v === undefined || v === null ? null : String(v).slice(0, n));

function registrar(db, { fonte, itens } = {}, agora = Date.now()) {
  garantir(db);
  if (!FONTES.has(fonte)) throw Object.assign(new Error('Empresa desconhecida.'), { status: 400 });
  if (!Array.isArray(itens) || itens.length > 3000) throw Object.assign(new Error('Lista inválida.'), { status: 400 });
  const em = new Date(agora).toISOString();
  const ins = db.prepare('INSERT OR REPLACE INTO atencao (fonte, codigo, status, detalhe, tipo, recebido_em, atualizado_em, problema) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM atencao WHERE fonte = ?').run(fonte);
    let n = 0;
    for (const it of itens) {
      const codigo = txt(it && it.codigo, 40);
      if (!codigo || !/^[\w-]{4,40}$/.test(codigo)) continue;
      const rec = it.recebidoEm && !Number.isNaN(Date.parse(it.recebidoEm)) ? new Date(it.recebidoEm).toISOString() : null;
      ins.run(fonte, codigo, txt(it.status, 80), txt(it.detalhe, 160), txt(it.tipo, 20), rec, em, it.problema ? 1 : 0);
      n += 1;
    }
    db.exec('COMMIT');
    return { fonte, itens: n };
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function listar(db, agora = Date.now()) {
  garantir(db);
  const linhas = db.prepare('SELECT * FROM atencao').all();
  const out = { shopee: [], ml: [], correios: [], atualizado: {} };
  for (const l of linhas) {
    const dias = l.recebido_em ? Math.floor((agora - Date.parse(l.recebido_em)) / DIA) : null;
    const status = traduzir(l.status);
    out[l.fonte].push({ codigo: l.codigo, status, statusPortal: l.status, detalhe: l.detalhe, tipo: l.tipo, recebidoEm: l.recebido_em, dias, problema: Boolean(l.problema) || /fail|retry|lost|exception|intercept|perdid|falha/i.test(l.status || '') });
    if (!out.atualizado[l.fonte] || l.atualizado_em > out.atualizado[l.fonte]) out.atualizado[l.fonte] = l.atualizado_em;
  }
  for (const f of ['shopee', 'ml', 'correios']) out[f].sort((a, b) => (b.dias ?? -1) - (a.dias ?? -1));
  return out;
}

module.exports = { garantir, registrar, listar };
