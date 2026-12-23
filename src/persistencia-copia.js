'use strict';
// Monta a cópia dos pacotes de uma empresa (texto compactado) fora do servidor principal, em outra linha de
// execução. São mais de 100 mil pacotes da Shopee: no processo do site, isso o parava por alguns segundos.
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

const seg = (iso) => (iso ? Math.round(Date.parse(iso) / 1000) : 0);
function foto(rows, ultimaSync) {
  // Dicionário de textos repetidos (situação, rótulo, tipo, volume) para ficar compacto.
  const textos = []; const indice = new Map();
  const t = (s) => { if (s === null || s === undefined) return -1; if (!indice.has(s)) { indice.set(s, textos.length); textos.push(s); } return indice.get(s); };
  const p = rows.map((r) => [
    r.code, r.external_id && r.external_id !== r.code ? r.external_id : 0, r.active ? 1 : 0,
    seg(r.first_seen_at), seg(r.last_updated_at), t(r.situacao), t(r.rotulo), t(r.tipo), seg(r.recebido_em), seg(r.saida_em), t(r.volume)
  ]);
  return { v: 1, t: textos, p, ultimaSync };
}
const COLUNAS = 'code, external_id, active, first_seen_at, last_updated_at, situacao, rotulo, tipo, recebido_em, saida_em, volume';
const ler = (db, fonte) => foto(db.prepare(`SELECT ${COLUNAS} FROM packages WHERE source = ? ORDER BY code`).all(fonte),
  (db.prepare("SELECT finished_at FROM imports WHERE source = ? AND status = 'sucesso' ORDER BY id DESC LIMIT 1").get(fonte) || {}).finished_at || null);

if (!isMainThread && workerData && workerData.copiaDe) {
  const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(workerData.arquivo, { readOnly: true });
  try {
    const f = ler(db, workerData.copiaDe); const texto = zlib.gzipSync(Buffer.from(JSON.stringify(f)), { level: 6 }).toString('base64');
    parentPort.postMessage({ texto, hash: crypto.createHash('sha1').update(texto).digest('hex'), quantidade: f.p.length });
  } finally { db.close(); }
}
function emOutraLinha(arquivo, fonte) {
  return new Promise((ok, falha) => {
    const w = new Worker(__filename, { workerData: { copiaDe: fonte, arquivo } }); let r = null;
    w.on('message', (m) => { r = m; }); w.on('error', falha); w.on('exit', () => (r ? ok(r) : falha(new Error('a cópia não terminou'))));
  });
}
module.exports = { ler, emOutraLinha };
