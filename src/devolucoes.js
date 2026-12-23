'use strict';
// Devolução dos pacotes que os entregadores não entregaram, por QR Code.
//
// 1) Lê o QR do entregador: o do app do Mercado Livre, ou o "Meu QR" do link dele na GoBox.
//    O do ML é ligado à pessoa na primeira vez (a tela pergunta de quem é) e depois é reconhecido.
// 2) Lê cada pacote devolvido (QR da etiqueta, código de barras ou número digitado).
//
// Quem confirma:
// - lido na agência (painel da equipe) = confirmado;
// - lido pelo entregador no próprio link = "declarado"; só confirma quando a agência lê ou quando o
//   Mercado Livre mostra que o pacote voltou. Assim ninguém dá baixa sozinho num pacote perdido.
//
// Do QR do entregador guarda só uma impressão digital (hash) do número dele, nunca o QR.
const crypto = require('node:crypto');
const entregas = require('./entregas');

const erro = (msg, status = 400) => Object.assign(new Error(msg), { status });
const txt = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

function garantir(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS devolucoes (id INTEGER PRIMARY KEY AUTOINCREMENT, codigo TEXT NOT NULL, motorista TEXT NOT NULL,
    dia_rota TEXT NOT NULL, dia TEXT NOT NULL, em TEXT NOT NULL, origem TEXT NOT NULL, por TEXT, encontrado INTEGER NOT NULL DEFAULT 0, UNIQUE (codigo, dia_rota))`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_devolucoes_rota ON devolucoes (dia_rota, motorista)');
  db.exec('CREATE TABLE IF NOT EXISTS qr_entregadores (chave TEXT PRIMARY KEY, motorista TEXT NOT NULL, criado TEXT NOT NULL, usado TEXT)');
}

// ---------- entender o que foi lido ----------
// O QR pode ser um número puro, um JSON ({"id":"488…"}) ou um link. Junta todos os valores soltos.
function valores(texto) {
  const t = String(texto || '').trim(); const v = [];
  const junta = (o, nome = '') => { if (o == null) return; if (typeof o === 'object') { for (const [k, x] of Object.entries(o)) junta(x, k); } else v.push({ nome: String(nome).toLowerCase(), valor: String(o).trim() }); };
  // Leitor USB com teclado trocado manda "ç" e "^" no lugar de ":" e "{"; os números continuam certos.
  if (/^[[{]/.test(t)) { try { junta(JSON.parse(t)); } catch { for (const m of t.matchAll(/([a-z_]+)"?\s*:\s*"?([\w.-]+)/gi)) v.push({ nome: m[1].toLowerCase(), valor: m[2] }); } }
  if (/^https?:\/\//i.test(t)) { try { const u = new URL(t); for (const [k, x] of u.searchParams) v.push({ nome: k.toLowerCase(), valor: x }); for (const p of u.pathname.split('/').filter(Boolean)) v.push({ nome: 'caminho', valor: decodeURIComponent(p) }); } catch { /* não é link */ } }
  if (!v.length) v.push({ nome: '', valor: t });
  return v;
}
// Código do pacote: o número de envio do ML tem 11 dígitos e começa com 4; os demais valem como estão.
function codigoPacote(texto) {
  const v = valores(texto);
  const pref = v.find((x) => /^(id|shipment_?id|shipping_?id|tracking.*|codigo|code)$/.test(x.nome) && entregas.normalizar(x.valor));
  const envio = v.find((x) => /^4\d{10}$/.test(x.valor)); if (envio) return envio.valor;
  const solto = String(texto || '').match(/(?:^|\D)(4\d{10})(?:\D|$)/); if (solto) return solto[1];
  return pref ? entregas.normalizar(pref.valor) : entregas.normalizar(texto);
}
const digital = (s) => crypto.createHash('sha256').update('gobox-ent:' + s).digest('hex').slice(0, 32);
// Parte fixa do QR do entregador (o resto pode mudar a cada vez que o app abre).
function chaveEntregador(texto) {
  const v = valores(texto);
  const fixo = v.find((x) => /^(driver_?id|user_?id|carrier_?id|courier_?id|person_?id|nickname)$/.test(x.nome) && x.valor)
    || v.find((x) => x.nome === 'id' && /^\d{4,15}$/.test(x.valor));
  return digital(fixo ? `${fixo.valor}` : String(texto || '').trim());
}

function motoristas(db) {
  require('./rotas-ml').configMl(db); // garante as tabelas
  const doMl = db.prepare('SELECT motorista AS nome, MAX(dia) AS ultimo FROM ml_rotas WHERE motorista IS NOT NULL GROUP BY motorista ORDER BY ultimo DESC LIMIT 40').all();
  const nomes = new Set(doMl.map((m) => m.nome));
  const soLink = entregas.pessoas(db).filter((p) => p.ativo && !p.excluido && !p.ml && !nomes.has(p.nome)).map((p) => ({ nome: p.nome, ultimo: null }));
  return [...doMl, ...soLink];
}
function identificar(db, texto, agora = Date.now()) {
  garantir(db);
  const t = txt(texto, 2000); if (t.length < 3) throw erro('QR vazio. Leia de novo.');
  // "Meu QR" do link da GoBox
  const g = t.match(/^GOBOX:E:([0-9a-f-]{36})$/i);
  if (g) {
    const p = entregas.pessoas(db).find((x) => x.id === g[1].toLowerCase());
    if (!p || p.ativo === false || p.excluido) throw erro('Este QR da GoBox foi desativado.', 404);
    return { motorista: p.ml || require('./rotas-ml').motoristaDoNome(db, p.nome) || p.nome, via: 'gobox' };
  }
  // Número do motorista que o próprio ML já mostra nas rotas: reconhece sem perguntar.
  require('./rotas-ml').configMl(db);
  for (const x of valores(t)) {
    if (!/^\d{4,15}$/.test(x.valor)) continue;
    const m = db.prepare('SELECT motorista FROM ml_rotas WHERE driver_id = ? AND motorista IS NOT NULL ORDER BY dia DESC LIMIT 1').get(x.valor);
    if (m) return { motorista: m.motorista, via: 'ml' };
  }
  const chave = chaveEntregador(t);
  const q = db.prepare('SELECT motorista FROM qr_entregadores WHERE chave = ?').get(chave);
  if (q) { db.prepare('UPDATE qr_entregadores SET usado = ? WHERE chave = ?').run(new Date(agora).toISOString(), chave); return { motorista: q.motorista, via: 'qr' }; }
  // Bipou um pacote no lugar do QR da pessoa?
  const cod = codigoPacote(t);
  if (cod && (/^4\d{10}$/.test(cod) || noSistema(db, cod))) throw erro('Isso é um pacote. Leia primeiro o QR do entregador.', 409);
  return { motorista: null, chave, motoristas: motoristas(db).map((m) => m.nome) };
}
function vincular(db, chave, motorista, agora = Date.now()) {
  garantir(db);
  const nome = txt(motorista, 80);
  if (!/^[0-9a-f]{32}$/.test(String(chave || '')) || !motoristas(db).some((m) => m.nome === nome)) throw erro('Escolha o entregador da lista.');
  db.prepare('INSERT INTO qr_entregadores (chave, motorista, criado, usado) VALUES (?,?,?,?) ON CONFLICT(chave) DO UPDATE SET motorista = excluded.motorista')
    .run(chave, nome, new Date(agora).toISOString(), new Date(agora).toISOString());
  return { motorista: nome };
}
function esquecerQr(db, motorista) { garantir(db); return { apagados: Number(db.prepare('DELETE FROM qr_entregadores WHERE motorista = ?').run(txt(motorista, 80)).changes) }; }

function noSistema(db, codigo) {
  return db.prepare("SELECT source, code, active, situacao, tipo, voltou_em FROM packages WHERE code = ? OR external_id = ? ORDER BY (source = 'ml') DESC LIMIT 1").get(codigo, codigo) || null;
}
// Rota a que a devolução pertence: a última do motorista nos 5 dias até hoje (quem devolve no dia seguinte).
function diaDaRota(db, motorista, hoje) {
  const min = new Date(Date.parse(`${hoje}T12:00:00Z`) - 5 * 864e5).toISOString().slice(0, 10);
  const r = db.prepare('SELECT MAX(dia) d FROM ml_rotas WHERE motorista = ? AND dia BETWEEN ? AND ? AND falhas > 0').get(motorista, min, hoje);
  return (r && r.d) || hoje;
}
function lerPacote(db, { motorista, texto, origem = 'agencia', por = '' }, agora = Date.now()) {
  garantir(db); require('./rotas-ml').configMl(db);
  const nome = txt(motorista, 80); if (!motoristas(db).some((m) => m.nome === nome)) throw erro('Leia primeiro o QR do entregador.');
  if (/^GOBOX:E:/i.test(String(texto || '').trim())) throw erro('Esse é o QR do entregador. Agora leia os pacotes.', 409);
  if (/^\d{44}$/.test(String(texto || '').trim())) throw erro('Esse é o código da nota fiscal. Leia o de cima (11 números) ou o QR.');
  const codigo = codigoPacote(texto); if (!codigo) throw erro('Não entendi esse código. Tente de novo ou digite o número.');
  const hoje = entregas.hoje(agora); const diaRota = diaDaRota(db, nome, hoje); const s = noSistema(db, codigo);
  const iso = new Date(agora).toISOString();
  const ja = db.prepare("SELECT * FROM devolucoes WHERE codigo = ? AND dia >= date(?, '-3 day') ORDER BY id DESC LIMIT 1").get(codigo, hoje);
  if (ja && ja.motorista === nome) {
    // A agência confirma o que o entregador já tinha declarado no link.
    if (ja.origem === 'link' && origem === 'agencia') { db.prepare("UPDATE devolucoes SET origem = 'agencia', por = ?, em = ? WHERE id = ?").run(txt(por, 40), iso, ja.id); return { codigo, situacao: 'confirmado', ...doMotorista(db, nome, agora) }; }
    return { codigo, situacao: 'repetido', ...doMotorista(db, nome, agora) };
  }
  if (ja) return { codigo, situacao: 'com_outro', com: ja.motorista, ...doMotorista(db, nome, agora) };
  db.prepare('INSERT INTO devolucoes (codigo, motorista, dia_rota, dia, em, origem, por, encontrado) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(codigo, dia_rota) DO UPDATE SET motorista = excluded.motorista, dia = excluded.dia, em = excluded.em, origem = excluded.origem, por = excluded.por')
    .run(codigo, nome, diaRota, hoje, iso, origem === 'link' ? 'link' : 'agencia', txt(por, 40), s ? 1 : 0);
  return { codigo, situacao: s ? (s.source === 'ml' ? 'ok' : 'outra_empresa') : 'nao_encontrado', ...doMotorista(db, nome, agora) };
}
function desfazer(db, id, { motorista = null } = {}, agora = Date.now()) {
  garantir(db);
  const r = db.prepare('SELECT * FROM devolucoes WHERE id = ?').get(Number(id));
  if (!r || (motorista && (r.motorista !== motorista || r.origem !== 'link'))) throw erro('Devolução não encontrada.', 404);
  if (r.dia !== entregas.hoje(agora)) throw erro('Só dá para desfazer no mesmo dia.');
  db.prepare('DELETE FROM devolucoes WHERE id = ?').run(r.id);
  return doMotorista(db, r.motorista, agora);
}
// O pacote está de volta para o ML? (na agência agora, ou o portal registrou a volta)
const voltouNoMl = (s, desde) => Boolean(s && s.source === 'ml' && (Number(s.active) === 1 || (s.voltou_em && s.voltou_em.slice(0, 10) >= desde)));

function lidosDaRota(db, motorista, dia) { garantir(db); return db.prepare('SELECT * FROM devolucoes WHERE motorista = ? AND dia_rota = ? ORDER BY id DESC').all(motorista, dia); }
// O que a tela mostra depois de reconhecer o entregador.
function doMotorista(db, motorista, agora = Date.now()) {
  garantir(db);
  const hoje = entregas.hoje(agora); const dia = diaDaRota(db, motorista, hoje);
  const r = require('./rotas-ml').retornoMotoristas(db, agora, 7).find((d) => d.dia === dia);
  const m = r && r.motoristas.find((x) => x.motorista === motorista);
  const itens = lidosDaRota(db, motorista, dia).map((x) => { const s = noSistema(db, x.codigo); return { id: Number(x.id), codigo: x.codigo, em: x.em, origem: x.origem, encontrado: Boolean(s), baixaMl: voltouNoMl(s, dia), podeDesfazer: x.dia === hoje }; });
  const confirmados = itens.filter((x) => x.origem === 'agencia' || x.baixaMl).length;
  const esperado = m ? Math.max(0, m.esperado - m.entreguesDepois) : null;
  return { motorista, dia, hoje, esperado, levou: m ? m.entregues + m.falhas : null, entregues: m ? m.entregues : null, itens, confirmados, declarados: itens.length - confirmados,
    faltam: esperado === null ? null : Math.max(0, esperado - confirmados), semBaixaMl: itens.filter((x) => x.encontrado && !x.baixaMl).length };
}
function qrDaPessoa(p) { return `GOBOX:E:${p.id}`; }

module.exports = { garantir, valores, codigoPacote, chaveEntregador, identificar, vincular, esquecerQr, motoristas, lerPacote, desfazer, doMotorista, lidosDaRota, voltouNoMl, noSistema, qrDaPessoa };
