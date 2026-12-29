'use strict';
// Notebooks com GoBox OS: o dono troca daqui, de qualquer cidade, a senha reserva do usuário "adm".
// Cada notebook cria a própria chave; a senha é fechada com ela na hora e o site guarda só o envelope,
// que só aquele notebook abre. Aplicada a troca, o envelope é apagado.
const crypto = require('node:crypto');
const CHAVE = 'notebooks'; const MAX = 6;
const agora = () => new Date().toISOString();
function erro(m, status = 400) { const e = new Error(m); e.status = status; return e; }
function ler(db) { const r = db.prepare('SELECT json FROM financeiro WHERE chave = ?').get(CHAVE); try { const l = JSON.parse(r.json); return Array.isArray(l) ? l : []; } catch { return []; } }
function gravar(db, l) { db.prepare('INSERT INTO financeiro (chave, json) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET json = excluded.json').run(CHAVE, JSON.stringify(l)); }
const impressao = (pub) => crypto.createHash('sha256').update(pub.export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 32);

// Impressora de etiquetas: o notebook conta como ela está e imprime duas etiquetas de teste quando o painel pede.
const VALE_IMPRIMIR = 20 * 60_000;
const texto = (t, n) => String(t ?? '').replace(/[\x00-\x1f<>]/g, ' ').slice(0, n);
const filas = (v) => (Array.isArray(v) ? v : []).slice(0, 4).filter((f) => f && typeof f === 'object').map((f) => ({ fila: texto(f.fila, 40), uri: texto(f.uri, 80), driver: texto(f.driver, 80), padrao: f.padrao === true, parada: f.parada === true, motivo: texto(f.motivo, 120), espera: Math.min(999, Math.max(0, Number(f.espera) || 0)) }));
/** O notebook dá sinal (com a sessão de quem entrou nele) e recebe a troca pendente, se houver. */
function sinal(db, b = {}, quem = '', confiavel = true) {
  let pub; try { pub = crypto.createPublicKey(String(b.pub || '').slice(0, 1200)); } catch { throw erro('Chave inválida.'); }
  if (pub.asymmetricKeyType !== 'rsa' || pub.asymmetricKeyDetails.modulusLength < 2048) throw erro('Chave inválida.');
  const id = impressao(pub); const l = ler(db); let n = l.find((x) => x.id === id);
  if (!n) { if (!confiavel) { const esp = l.filter((x) => x.autorizado === false); if (esp.length >= 3) l.splice(l.indexOf(esp[0]), 1); } if (l.length >= MAX) throw erro('Já há notebooks demais no painel.', 409); n = { id, pub: pub.export({ type: 'spki', format: 'pem' }), desde: agora(), autorizado: confiavel }; l.push(n); console.log(`[notebook] novo no painel: ${id.slice(0, 6)}`); }
  if (confiavel) n.autorizado = true;
  n.nome = String(b.nome || 'Notebook').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 40) || 'Notebook'; n.versao = String(b.versao || '').replace(/[^\w.-]/g, '').slice(0, 12); if (quem) n.quem = String(quem).slice(0, 40); n.visto = agora();
  if (n.autorizado === false) { gravar(db, l); return { aguardando: true, ordem: null }; }
  if (n.pendente && b.feito === n.pendente.id) { if (b.ok === true) { n.trocadaEm = agora(); n.falhou = false; n.marca = n.pendente.marca || ''; } else n.falhou = true; delete n.pendente; console.log(`[notebook] senha do dono ${n.falhou ? 'não entrou' : 'trocada'}: ${id.slice(0, 6)}`); }
  if (Array.isArray(b.impressora)) n.impressora = filas(b.impressora);
  if (n.imprimir && b.impresso && b.impresso.id === n.imprimir.id) { n.impressao = { em: agora(), ok: b.impresso.ok === true, texto: texto(b.impresso.texto, 300), ident: texto(b.impresso.ident, 120) }; delete n.imprimir; }
  const imprimir = n.imprimir && Date.now() - new Date(n.imprimir.em) < VALE_IMPRIMIR ? { imprimir: { id: n.imprimir.id } } : {};
  gravar(db, l); return { ordem: n.pendente ? { id: n.pendente.id, caixa: n.pendente.caixa } : null, ...imprimir };
}
/** Sinal sem ninguém logado no site: vale a assinatura da chave do notebook. Só depois de autorizado no painel ele recebe
 *  a troca de senha e a sessão da equipe (é ela que deixa o GoBox Equipe abrir direto, sem segundo login). */
function sinalAssinado(db, config, { pub, dados, ass } = {}) {
  let ok = false; try { ok = crypto.verify('sha256', Buffer.from(String(dados)), crypto.createPublicKey(String(pub || '').slice(0, 1200)), Buffer.from(String(ass || ''), 'base64')); } catch { ok = false; }
  if (!ok) throw erro('Assinatura inválida.', 403); let d; try { d = JSON.parse(dados); } catch { throw erro('Pedido inválido.'); } if (!d || Math.abs(Date.now() / 1000 - Number(d.t)) > 3600) throw erro('Relógio do notebook errado.');
  const r = sinal(db, { pub, nome: d.nome, versao: d.versao, feito: d.feito, ok: d.ok, impressora: d.impressora, impresso: d.impresso }, d.papel === 'dono' ? 'dono' : '', false);
  if (!r.aguardando && d.papel === 'equipe') { try { const s = require('./equipe').sessaoDoCelular(db, config, `nb:${impressao(crypto.createPublicKey(pub))}`, d.atual); if (s.cookie) { const c = s.cookie.split(';')[0]; r.sessao = { cookie: c.slice(0, c.indexOf('=')), valor: c.slice(c.indexOf('=') + 1) }; } } catch { /* nenhum acesso da equipe ligado */ } }
  if (!r.aguardando) r.passe = passe(db, impressao(crypto.createPublicKey(pub)), d.passe);
  return r;
}
/** Passe de um dia para a extensão do notebook pedir a senha de um portal quando o login cai. O site guarda só a marca dele. */
const marcaPasse = (p) => crypto.createHash('sha256').update(`passe:${p}`).digest('hex');
function passe(db, id, atual) {
  const l = ler(db); const n = l.find((x) => x.id === id); if (!n) return undefined;
  if (n.passe && atual && n.passe.marca === marcaPasse(atual) && n.passe.ate - Date.now() > 6 * 3600_000) return undefined; // o que ele tem ainda serve
  const p = crypto.randomBytes(32).toString('base64url'); n.passe = { marca: marcaPasse(p), ate: Date.now() + 24 * 3600_000 }; gravar(db, l); return p;
}
function doPasse(db, p) { const m = p ? marcaPasse(String(p)) : ''; const n = m && ler(db).find((x) => x.autorizado !== false && x.passe && x.passe.marca === m && x.passe.ate > Date.now()); if (!n) throw erro('Este computador não foi reconhecido.', 403); return n.nome; }
function autorizar(db, id) { const l = ler(db); const n = l.find((x) => x.id === id); if (!n) throw erro('Notebook não encontrado.', 404); n.autorizado = true; gravar(db, l); return listar(db); }
/** A senha do notebook é sempre a do painel. Chamado quando o administrador entra ou troca a senha (só aí ela passa por aqui):
 *  fecha a senha com a chave de cada notebook que ainda não está igual. `marca` identifica a senha sem dizer qual é. */
const marcaDe = (config) => crypto.createHash('sha256').update(`nb:${config.ADMIN_PASSWORD_HASH || ''}`).digest('hex').slice(0, 16);
function igualar(db, config, senha) {
  const marca = marcaDe(config); let n = 0;
  for (const x of ler(db)) { if (x.autorizado === false || x.marca === marca || (x.pendente && x.pendente.marca === marca)) continue; try { trocar(db, x.id, { nova: senha, repetida: senha }, marca); n += 1; } catch { const l = ler(db); const y = l.find((z) => z.id === x.id); if (y) { y.falhou = true; gravar(db, l); } } }
  return n;
}
function trocar(db, id, { nova, repetida } = {}, marca = '') {
  const s = String(nova || ''); if (s.length < 8) throw erro('A senha nova precisa ter pelo menos 8 caracteres.'); if (s.length > 72 || /[^\x20-\x7e]/.test(s)) throw erro('Use só letras sem acento, números e símbolos comuns.'); if (s !== String(repetida || '')) throw erro('As duas senhas novas não são iguais.');
  const l = ler(db); const n = l.find((x) => x.id === id); if (!n) throw erro('Notebook não encontrado.', 404); if (n.autorizado === false) throw erro('Autorize este notebook primeiro.', 409); const oid = crypto.randomBytes(8).toString('hex');
  n.pendente = { id: oid, em: agora(), marca, caixa: crypto.publicEncrypt({ key: n.pub, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(JSON.stringify({ id: oid, s }))).toString('base64') }; n.falhou = false; gravar(db, l); return listar(db);
}
/** Pede as duas etiquetas de teste. O pedido vale 20 minutos: notebook desligado não imprime de surpresa no outro dia. */
function imprimir(db, id) {
  const l = ler(db); const n = l.find((x) => x.id === id); if (!n) throw erro('Notebook não encontrado.', 404); if (n.autorizado === false) throw erro('Autorize este notebook primeiro.', 409);
  if (!((parseFloat(n.versao) || 0) >= 2.4)) throw erro('Este notebook ainda vai receber a atualização 2.4. Deixe ligado com internet por uns 15 minutos.', 409);
  if (!n.imprimir || Date.now() - new Date(n.imprimir.em) >= VALE_IMPRIMIR) n.imprimir = { id: crypto.randomBytes(8).toString('hex'), em: agora() }; delete n.impressao; gravar(db, l); return listar(db);
}
function excluir(db, id) { require('./equipe').sairCelular(db, `nb:${id}`); gravar(db, ler(db).filter((x) => x.id !== id)); return listar(db); }
const listar = (db, config = {}) => ({ notebooks: ler(db).map((n) => ({ id: n.id, codigo: n.id.slice(0, 6).toUpperCase(), nome: n.nome, versao: n.versao, quem: n.quem || '', autorizado: n.autorizado !== false, visto: n.visto, desde: n.desde, igual: Boolean(n.marca) && n.marca === marcaDe(config), pendente: Boolean(n.pendente), falhou: Boolean(n.falhou), trocadaEm: n.trocadaEm || null, impressora: n.impressora || null, impressao: n.impressao || null, imprimindo: Boolean(n.imprimir) && Date.now() - new Date(n.imprimir.em) < VALE_IMPRIMIR, semResposta: Boolean(n.imprimir) && Date.now() - new Date(n.imprimir.em) >= VALE_IMPRIMIR })) });
module.exports = { doPasse, marcaDe, igualar, sinal, sinalAssinado, autorizar, trocar, imprimir, excluir, listar };
