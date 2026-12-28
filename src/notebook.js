'use strict';
// Notebooks com GoBox OS: o dono troca daqui, de qualquer cidade, a senha reserva do usuário "dono".
// Cada notebook cria a própria chave; a senha é fechada com ela na hora e o site guarda só o envelope,
// que só aquele notebook abre. Aplicada a troca, o envelope é apagado.
const crypto = require('node:crypto');
const CHAVE = 'notebooks'; const MAX = 6;
const agora = () => new Date().toISOString();
function erro(m, status = 400) { const e = new Error(m); e.status = status; return e; }
function ler(db) { const r = db.prepare('SELECT json FROM financeiro WHERE chave = ?').get(CHAVE); try { const l = JSON.parse(r.json); return Array.isArray(l) ? l : []; } catch { return []; } }
function gravar(db, l) { db.prepare('INSERT INTO financeiro (chave, json) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET json = excluded.json').run(CHAVE, JSON.stringify(l)); }
const impressao = (pub) => crypto.createHash('sha256').update(pub.export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 32);

/** O notebook dá sinal (com a sessão de quem entrou nele) e recebe a troca pendente, se houver. */
function sinal(db, b = {}, quem = '') {
  let pub; try { pub = crypto.createPublicKey(String(b.pub || '').slice(0, 1200)); } catch { throw erro('Chave inválida.'); }
  if (pub.asymmetricKeyType !== 'rsa' || pub.asymmetricKeyDetails.modulusLength < 2048) throw erro('Chave inválida.');
  const id = impressao(pub); const l = ler(db); let n = l.find((x) => x.id === id);
  if (!n) { if (l.length >= MAX) throw erro('Já há notebooks demais no painel.', 409); n = { id, pub: pub.export({ type: 'spki', format: 'pem' }), desde: agora() }; l.push(n); console.log(`[notebook] novo no painel: ${id.slice(0, 6)}`); }
  n.nome = String(b.nome || 'Notebook').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 40) || 'Notebook'; n.versao = String(b.versao || '').replace(/[^\w.-]/g, '').slice(0, 12); n.quem = String(quem || '').slice(0, 40); n.visto = agora();
  if (n.pendente && b.feito === n.pendente.id) { if (b.ok === true) { n.trocadaEm = agora(); n.falhou = false; } else n.falhou = true; delete n.pendente; console.log(`[notebook] senha do dono ${n.falhou ? 'não entrou' : 'trocada'}: ${id.slice(0, 6)}`); }
  gravar(db, l); return { ordem: n.pendente ? { id: n.pendente.id, caixa: n.pendente.caixa } : null };
}
function trocar(db, id, { nova, repetida } = {}) {
  const s = String(nova || ''); if (s.length < 8) throw erro('A senha nova precisa ter pelo menos 8 caracteres.'); if (s.length > 72 || /[^\x20-\x7e]/.test(s)) throw erro('Use só letras sem acento, números e símbolos comuns.'); if (s !== String(repetida || '')) throw erro('As duas senhas novas não são iguais.');
  const l = ler(db); const n = l.find((x) => x.id === id); if (!n) throw erro('Notebook não encontrado.', 404); const oid = crypto.randomBytes(8).toString('hex');
  n.pendente = { id: oid, em: agora(), caixa: crypto.publicEncrypt({ key: n.pub, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(JSON.stringify({ id: oid, s }))).toString('base64') }; n.falhou = false; gravar(db, l); return listar(db);
}
function excluir(db, id) { gravar(db, ler(db).filter((x) => x.id !== id)); return listar(db); }
const listar = (db) => ({ notebooks: ler(db).map((n) => ({ id: n.id, codigo: n.id.slice(0, 6).toUpperCase(), nome: n.nome, versao: n.versao, quem: n.quem, visto: n.visto, desde: n.desde, pendente: Boolean(n.pendente), falhou: Boolean(n.falhou), trocadaEm: n.trocadaEm || null })) });
module.exports = { sinal, trocar, excluir, listar };
