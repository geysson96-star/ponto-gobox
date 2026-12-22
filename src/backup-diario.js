'use strict';
// Cópia diária do banco inteiro no próprio S23 (data/copias), guardando as 14 últimas.
// O banco também vai para o Firebase aos poucos; esta é a cópia completa, que dá para baixar e guardar.
const fs = require('node:fs');
const path = require('node:path');
const RE = /^gobox-(\d{4}-\d{2}-\d{2})\.sqlite$/;
const MANTER = 14;
const pasta = (dataDir) => path.join(dataDir, 'copias');
const hoje = (agora) => new Date(agora - 3 * 3600_000).toISOString().slice(0, 10);
function lista(dataDir) {
  try { return fs.readdirSync(pasta(dataDir)).filter((f) => RE.test(f)).sort().reverse().map((f) => ({ nome: f, dia: f.match(RE)[1], mb: +(fs.statSync(path.join(pasta(dataDir), f)).size / 1e6).toFixed(1) })); } catch { return []; }
}
function copiar(db, dataDir, agora = Date.now()) {
  fs.mkdirSync(pasta(dataDir), { recursive: true, mode: 0o700 });
  const alvo = path.join(pasta(dataDir), `gobox-${hoje(agora)}.sqlite`); const tmp = `${alvo}.parte`;
  fs.rmSync(tmp, { force: true });
  db.prepare('VACUUM INTO ?').run(tmp); // cópia íntegra mesmo com o site em uso
  // Só vale se abrir e passar no teste.
  const { DatabaseSync } = require('node:sqlite'); const c = new DatabaseSync(tmp, { readOnly: true });
  const ok = c.prepare('PRAGMA quick_check').get(); c.close();
  if (!ok || Object.values(ok)[0] !== 'ok') { fs.rmSync(tmp, { force: true }); throw new Error('a cópia saiu com defeito'); }
  fs.renameSync(tmp, alvo); fs.chmodSync(alvo, 0o600);
  for (const v of lista(dataDir).slice(MANTER)) fs.rmSync(path.join(pasta(dataDir), v.nome), { force: true });
  return lista(dataDir)[0];
}
// Uma por dia, de madrugada (ou assim que ligar, se a de hoje faltar depois das 3h).
function iniciar(db, dataDir) {
  const ver = () => { const a = Date.now(); if (new Date(a - 3 * 3600_000).getUTCHours() < 3 || lista(dataDir).some((x) => x.dia === hoje(a))) return; try { const c = copiar(db, dataDir, a); console.log(`[cópia] banco guardado: ${c.nome} (${c.mb} MB)`); } catch (e) { console.warn('[cópia] não consegui guardar o banco:', e.message); } };
  setTimeout(ver, 5 * 60_000).unref(); setInterval(ver, 30 * 60_000).unref();
}
const caminho = (dataDir, nome) => (RE.test(String(nome || '')) && fs.existsSync(path.join(pasta(dataDir), nome)) ? path.join(pasta(dataDir), nome) : null);
module.exports = { lista, copiar, iniciar, caminho };
