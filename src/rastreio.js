'use strict';
// Monitoramento dos entregadores: GPS ao vivo do app "GoBox Entregador", comparado com a rota do
// Mercado Livre (paradas lidas pelo rotas-ml).
//
// Regras (pedido do dono):
// - Celular da agência: rastreia sozinho, só dentro do horário de trabalho configurado.
// - Celular pessoal: o entregador liga e desliga ("em serviço"). Desligado, nada é recebido.
// - Ninguém é rastreado sem antes ler e aceitar o termo no app.
// - O trajeto fica guardado só neste servidor e é apagado depois de "guardarDias".
//
// O app usa UMA conexão WebSocket aberta (não um pedido por posição): o endereço público gratuito
// aceita 20 mil pedidos por mês e o GPS por pedidos comuns acabaria com eles em poucos dias.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocketServer } = require('ws');
const auth = require('./auth');
const entregas = require('./entregas');
const rotasMl = require('./rotas-ml');

const TERMO_VERSAO = 2; // 2: a equipe da agência também vê o mapa (26/12/2026)
const TERMO = [
  'Este aplicativo é da GoBox e registra a localização do aparelho enquanto você trabalha nas entregas.',
  'O que é registrado: localização, horário, velocidade e bateria do aparelho, e as paradas feitas.',
  'Para que serve: acompanhar as entregas, saber onde estão os pacotes e conferir o trajeto da rota.',
  'Quando: no celular da agência, dentro do horário de trabalho. No seu celular pessoal, só com o botão "Em serviço" ligado. Fora disso, nada é registrado.',
  'Quem vê: a administração da GoBox e a equipe da agência, que acompanha as entregas do dia. O trajeto é apagado automaticamente depois do prazo de guarda.',
  'Você pode pedir para ver os seus registros ou tirar dúvidas com a GoBox a qualquer momento.'
];
const PADRAO = { paradoMin: 10, paradoEntregaMin: 30, desvioM: 500, semSinalMin: 5, inicio: '07:00', fim: '20:00', guardarDias: 30, avisar: true, base: null, rotaDe: {} };
const PERTO_M = 150; const FUSO_MS = -3 * 3600_000;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const erro = (m, status = 400) => Object.assign(new Error(m), { status });
const txt = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

function metros(a, b) {
  const r = Math.PI / 180; const dLat = (b.lat - a.lat) * r; const dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
// Distância (m) de um ponto ao trecho reto entre duas paradas.
function aoTrecho(p, a, b) {
  const kx = 111320 * Math.cos(p.lat * Math.PI / 180); const ky = 110540;
  const ax = (a.lng - p.lng) * kx; const ay = (a.lat - p.lat) * ky; const bx = (b.lng - p.lng) * kx; const by = (b.lat - p.lat) * ky;
  const dx = bx - ax; const dy = by - ay; const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}
function distanciaDaRota(p, paradas, base) {
  const l = [...(base ? [base] : []), ...paradas, ...(base ? [base] : [])];
  if (!paradas.length) return null;
  if (l.length === 1) return metros(p, l[0]);
  let m = Infinity; for (let i = 1; i < l.length; i += 1) m = Math.min(m, aoTrecho(p, l[i - 1], l[i]));
  return m;
}
const horaLocal = (ms) => new Date(ms + FUSO_MS).toISOString().slice(11, 16);
const noHorario = (c, ms) => { const h = horaLocal(ms); return c.inicio <= c.fim ? h >= c.inicio && h < c.fim : h >= c.inicio || h < c.fim; };

function preparar(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS rastreio_aparelhos (id TEXT PRIMARY KEY, nome TEXT NOT NULL, modo TEXT NOT NULL, pessoa TEXT, quem_dia TEXT,
    token_hash TEXT, codigo_hash TEXT, codigo_ate INTEGER, servico INTEGER NOT NULL DEFAULT 0, bateria INTEGER, versao INTEGER, gps INTEGER, visto INTEGER, criado TEXT NOT NULL)`);
  db.exec('CREATE TABLE IF NOT EXISTS rastreio_aceites (pessoa TEXT NOT NULL, termo INTEGER NOT NULL, aparelho TEXT, em TEXT NOT NULL, PRIMARY KEY (pessoa, termo))');
  db.exec('CREATE TABLE IF NOT EXISTS rastreio_rotas (id INTEGER PRIMARY KEY, aparelho TEXT NOT NULL, pessoa TEXT NOT NULL, dia TEXT NOT NULL, inicio INTEGER NOT NULL, fim INTEGER, faltavam INTEGER)');
  db.exec('CREATE TABLE IF NOT EXISTS rastreio_pontos (aparelho TEXT NOT NULL, em INTEGER NOT NULL, pessoa TEXT NOT NULL, dia TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, vel REAL, prec REAL, rota INTEGER, PRIMARY KEY (aparelho, em)) WITHOUT ROWID');
  db.exec('CREATE INDEX IF NOT EXISTS rastreio_pontos_dia ON rastreio_pontos (dia, pessoa)');
  db.exec('CREATE TABLE IF NOT EXISTS rastreio_alertas (id INTEGER PRIMARY KEY, aparelho TEXT NOT NULL, pessoa TEXT NOT NULL, dia TEXT NOT NULL, tipo TEXT NOT NULL, texto TEXT NOT NULL, inicio INTEGER NOT NULL, fim INTEGER, lat REAL, lng REAL)');
  // Baixa que o entregador dá no app (Entregue / Não consegui). Não mexe na baixa nem no pagamento do Mercado Livre.
  db.exec('CREATE TABLE IF NOT EXISTS rastreio_baixas (chave TEXT PRIMARY KEY, dia TEXT NOT NULL, pessoa TEXT NOT NULL, status TEXT NOT NULL, em INTEGER NOT NULL)');
  // Qual tela cada celular recebeu e se ela avisou que abriu.
  db.exec('CREATE TABLE IF NOT EXISTS rastreio_telas (aparelho TEXT PRIMARY KEY, base TEXT NOT NULL, n INTEGER NOT NULL, em INTEGER NOT NULL, aberta INTEGER)');
  // Rota lançada pela agência (endereços digitados). Fica fora das tabelas do Mercado Livre: não entra no pagamento dele.
  db.exec('CREATE TABLE IF NOT EXISTS rastreio_avulsas (id INTEGER PRIMARY KEY, dia TEXT NOT NULL, pessoa TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, bairro TEXT, nome TEXT, por TEXT, em INTEGER NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS rastreio_config (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL)');
}

// ---------- ordem das entregas: sempre a mais perto da anterior ----------
// Visita: o celular ficou 1 min a menos de 60 m da parada, depois de já ter saído do ponto de partida.
const VISITA_M = 60; const VISITA_MS = 60_000;
const novasVisitas = (rota, origem) => ({ rota, origem, saiu: false, desde: new Map(), feitas: new Map() });
function anotarVisita(v, p, paradas) {
  if ((p.prec || 0) > 60) return;
  if (!v.origem) v.origem = { lat: p.lat, lng: p.lng };
  if (!v.saiu) { if (metros(v.origem, p) < 100) return; v.saiu = true; }
  for (const x of paradas) {
    if (v.feitas.has(x.chave)) continue;
    if (metros(x, p) > VISITA_M) { v.desde.delete(x.chave); continue; }
    if (!v.desde.has(x.chave)) v.desde.set(x.chave, p.em); else if (p.em - v.desde.get(x.chave) >= VISITA_MS) v.feitas.set(x.chave, v.desde.get(x.chave));
  }
}
// Primeiro as já feitas (na ordem em que foram feitas); depois, a partir da última, sempre a mais perto.
// Fez uma fora da ordem? O resto se reorganiza a partir dali. Sem ponto de partida, vale a ordem original.
// "Feita" é a que teve baixa (no app ou no Mercado Livre); só passar perto não muda a ordem.
function ordenar(ml, v) {
  if (!v || !v.origem || ml.paradas.length < 2) return ml;
  const hora = (x) => x.baixaEm || v.feitas.get(x.chave) || 0;
  const feitas = ml.paradas.filter((x) => x.status !== 'pendente').sort((a, b) => hora(a) - hora(b));
  const resto = ml.paradas.filter((x) => x.status === 'pendente'); const ordem = [...feitas]; let de = feitas.length && hora(feitas[feitas.length - 1]) ? feitas[feitas.length - 1] : v.origem;
  while (resto.length) {
    let k = 0; let menor = Infinity; resto.forEach((x, n) => { const d = metros(de, x); if (d < menor) { menor = d; k = n; } });
    [de] = resto.splice(k, 1); ordem.push(de);
  }
  return { ...ml, paradas: ordem.map((x, n) => ({ ...x, seq: n + 1, original: x.seq, passou: v.feitas.get(x.chave) || null })) };
}
// Número que o app usa para dizer de qual parada é a baixa (cabe em um inteiro comum do Android).
const BAIXA = 1_000_000_000; const TELA = 900_000_000;
const codDe = (chave) => parseInt(sha(chave).slice(0, 12), 16) % 100_000_000;

function criar({ db, config = {}, avisar = require('./avisar').avisar, agora = Date.now }) {
  preparar(db);
  const publico = path.join(config.ROOT || path.join(__dirname, '..'), 'public');
  const um = (s, ...a) => db.prepare(s).get(...a); const todos = (s, ...a) => db.prepare(s).all(...a); const fazer = (s, ...a) => db.prepare(s).run(...a);

  // ---------- configuração ----------
  function cfg() { const r = um('SELECT json FROM rastreio_config WHERE id = 1'); try { return { ...PADRAO, ...(r ? JSON.parse(r.json) : {}) }; } catch { return { ...PADRAO }; } }
  function salvarCfg(b = {}) {
    const c = cfg(); const faixa = { paradoMin: [2, 120], paradoEntregaMin: [5, 240], desvioM: [100, 10000], semSinalMin: [2, 60], guardarDias: [1, 180] };
    for (const [k, [mi, ma]] of Object.entries(faixa)) if (b[k] !== undefined) { const n = Math.round(Number(b[k])); if (!(n >= mi && n <= ma)) throw erro(`Valor fora do permitido (${mi} a ${ma}).`); c[k] = n; }
    for (const k of ['inicio', 'fim']) if (b[k] !== undefined) { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b[k]))) throw erro('Horário inválido.'); c[k] = String(b[k]); }
    if (typeof b.avisar === 'boolean') c.avisar = b.avisar;
    if (b.base !== undefined) { if (b.base === null) c.base = null; else { const p = coord(b.base.lat, b.base.lng); if (!p) throw erro('Local inválido.'); c.base = p; } }
    fazer('INSERT INTO rastreio_config (id, json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json', JSON.stringify(c));
    avisarTodos(); return c;
  }
  const coord = (a, b) => { const lat = Number(a); const lng = Number(b); return a != null && b != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng) ? { lat, lng } : null; };

  // ---------- pessoas e aparelhos ----------
  const pessoas = () => entregas.pessoas(db).filter((p) => p.ativo && !p.excluido);
  const pessoa = (id) => entregas.pessoas(db).find((p) => p.id === id) || null;
  const aparelho = (id) => um('SELECT * FROM rastreio_aparelhos WHERE id = ?', String(id));
  const aceitou = (id) => Boolean(id && um('SELECT 1 FROM rastreio_aceites WHERE pessoa = ? AND termo = ?', id, TERMO_VERSAO));
  // No celular da agência a escolha de "quem está usando" vale só para o dia.
  const quem = (a) => (a.modo === 'agencia' && a.quem_dia !== entregas.hoje(agora()) ? null : a.pessoa);
  const rotaAberta = (a) => um('SELECT * FROM rastreio_rotas WHERE aparelho = ? AND fim IS NULL ORDER BY id DESC LIMIT 1', a.id) || null;
  const podeRastrear = (a, em, c = cfg()) => Boolean(quem(a) && aceitou(quem(a)) && (a.modo === 'agencia' ? noHorario(c, em) : a.servico));

  function novoCodigo(id) {
    const codigo = String(crypto.randomInt(10_000_000, 100_000_000));
    fazer('UPDATE rastreio_aparelhos SET codigo_hash = ?, codigo_ate = ? WHERE id = ?', sha(codigo), agora() + 15 * 60_000, id);
    return codigo;
  }
  function criarAparelho(b = {}) {
    const nome = txt(b.nome, 40); const modo = b.modo === 'pessoal' ? 'pessoal' : 'agencia';
    if (nome.length < 2) throw erro('Dê um nome ao aparelho.');
    if (modo === 'pessoal' && !pessoas().some((p) => p.id === b.pessoa)) throw erro('Escolha de qual entregador é o celular.');
    if (um('SELECT COUNT(*) n FROM rastreio_aparelhos').n >= 40) throw erro('Limite de aparelhos atingido.');
    const id = crypto.randomUUID();
    fazer('INSERT INTO rastreio_aparelhos (id, nome, modo, pessoa, criado) VALUES (?,?,?,?,?)', id, nome, modo, modo === 'pessoal' ? b.pessoa : null, new Date(agora()).toISOString());
    const codigo = novoCodigo(id); painel(); return { id, codigo };
  }
  function outroCodigo(id) { if (!aparelho(id)) throw erro('Aparelho não encontrado.', 404); return { id, codigo: novoCodigo(id) }; }
  function excluirAparelho(id) {
    const a = aparelho(id); if (!a) throw erro('Aparelho não encontrado.', 404);
    const r = rotaAberta(a); if (r) fazer('UPDATE rastreio_rotas SET fim = ? WHERE id = ?', agora(), r.id);
    fecharAlertas(a, null, agora()); fazer('DELETE FROM rastreio_aparelhos WHERE id = ?', id); memoria.delete(id);
    const ws = ligados.get(id); if (ws) ws.close(4001, 'removido'); painel(); return { ok: true };
  }
  function parear(codigo) {
    const c = String(codigo || '').replace(/\D/g, '');
    const a = c.length === 8 && um('SELECT * FROM rastreio_aparelhos WHERE codigo_hash = ? AND codigo_ate > ?', sha(c), agora());
    if (!a) throw erro('Código inválido ou vencido. Peça um novo para a GoBox.', 404);
    const token = crypto.randomBytes(32).toString('base64url');
    fazer('UPDATE rastreio_aparelhos SET token_hash = ?, codigo_hash = NULL, codigo_ate = NULL, servico = 0 WHERE id = ?', sha(token), a.id);
    const ws = ligados.get(a.id); if (ws) ws.close(4001, 'outro aparelho'); painel();
    return { token, nome: a.nome };
  }

  // ---------- rota do Mercado Livre ----------
  // Normalmente a rota é a da própria pessoa. O dono pode dizer que ela está fazendo a rota de outra conta do ML
  // (vale só aqui no mapa: o pagamento continua por quem está na rota no Mercado Livre).
  const motoristaDe = (p) => cfg().rotaDe[p.id] || p.ml || rotasMl.motoristaDoNome(db, p.nome);
  function definirRota(id, motorista) {
    if (!pessoa(id)) throw erro('Entregador não encontrado.', 404); const c = cfg(); const m = txt(motorista, 80);
    if (m && !rotasMl.motoristas(db).includes(m)) throw erro('Essa rota não apareceu no Mercado Livre.');
    c.rotaDe = { ...c.rotaDe }; if (m) c.rotaDe[id] = m; else delete c.rotaDe[id];
    fazer('INSERT INTO rastreio_config (id, json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json', JSON.stringify(c)); avisarTodos(); return { ok: true };
  }
  function criarPessoa(b = {}) {
    const nome = txt(b.nome, 60); if (pessoas().some((p) => p.nome.toLowerCase() === nome.toLowerCase())) throw erro('Já existe um entregador com esse nome.');
    if (b.rota && !rotasMl.motoristas(db).includes(txt(b.rota, 80))) throw erro('Essa rota não apareceu no Mercado Livre.');
    const p = entregas.criarPessoa(db, { nome }); if (b.rota) definirRota(p.id, b.rota); else avisarTodos(); return { id: p.id, nome: p.nome };
  }
  function rotaMl(pessoaId, dia) {
    const p = pessoa(pessoaId); if (!p) return { paradas: [], entregues: 0, falhas: 0, pendentes: 0, lidoEm: null };
    const mot = motoristaDe(p); const ml = mot ? rotasMl.paradas(db, dia, mot) : { paradas: [], entregues: 0, falhas: 0, pendentes: 0, lidoEm: null };
    const av = todos('SELECT * FROM rastreio_avulsas WHERE dia = ? AND pessoa = ? ORDER BY id', dia, p.id); const n = ml.paradas.reduce((m, x) => Math.max(m, x.seq || 0), 0);
    av.forEach((x, k) => ml.paradas.push({ chave: `ag${x.id}:t1`, avulsa: x.id, seq: n + k + 1, lat: x.lat, lng: x.lng, bairro: x.bairro || '', nome: x.nome || '', status: 'pendente', pacotes: 1, faltam: 1 }));
    if (av.length) { ml.pendentes += av.length; const em = new Date(av[av.length - 1].em).toISOString(); if (!ml.lidoEm || em > ml.lidoEm) ml.lidoEm = em; }
    return comBaixas(ml, dia);
  }

  // ---------- rota lançada pela agência ----------
  async function lancarRota(b = {}, por = '', opcoes = {}) {
    const p = pessoas().find((x) => x.id === b.pessoa); if (!p) throw erro('Escolha o entregador.');
    const dia = entregas.hoje(agora()); const { achados, naoAchados } = await rotasMl.acharEnderecos(b.texto, opcoes);
    if (um('SELECT COUNT(*) n FROM rastreio_avulsas WHERE dia = ? AND pessoa = ?', dia, p.id).n + achados.length > 150) throw erro('Limite de 150 paradas por entregador no dia.');
    for (const e of achados) fazer('INSERT INTO rastreio_avulsas (dia, pessoa, lat, lng, bairro, nome, por, em) VALUES (?,?,?,?,?,?,?,?)', dia, p.id, e.lat, e.lng, txt(e.rua ? [e.rua, e.bairro].filter(Boolean).join(' - ') : e.bairro, 90), txt(e.nome, 60), txt(por, 40), agora());
    visitas.clear(); avisarTodos(); return { pessoa: p.nome, paradas: achados.length, naoAchados };
  }
  function tirarParada(id) {
    const x = um('SELECT * FROM rastreio_avulsas WHERE id = ? AND dia = ?', Number(id) || 0, entregas.hoje(agora())); if (!x) throw erro('Essa parada não está mais na rota.', 404);
    fazer('DELETE FROM rastreio_avulsas WHERE id = ?', x.id); fazer('DELETE FROM rastreio_baixas WHERE chave = ?', `ag${x.id}:t1`); visitas.clear(); avisarTodos(); return { ok: true };
  }

  // Junta a baixa dada no app. Quando o Mercado Livre já tem a situação, ela é a que vale.
  function comBaixas(ml, dia) {
    const b = new Map(todos('SELECT chave, status, em FROM rastreio_baixas WHERE dia = ?', dia).map((x) => [x.chave, x])); if (!b.size) return ml;
    const r = { ...ml, paradas: ml.paradas.map((p) => { const x = b.get(p.chave); return !x ? p : { ...p, baixaEm: x.em, status: p.status === 'pendente' ? x.status : p.status, faltam: 0, soNoApp: p.status === 'pendente' }; }) };
    for (const [i, p] of r.paradas.entries()) if (p.soNoApp) { const n = Math.min(r.pendentes, ml.paradas[i].faltam); r.pendentes -= n; if (p.status === 'falhou') r.falhas += n; else r.entregues += n; }
    return r;
  }
  function darBaixa(q, codigo, em) {
    const cod = Math.trunc((codigo - BAIXA) / 10); const s = { 0: null, 1: 'entregue', 2: 'falhou' }[(codigo - BAIXA) % 10]; const dia = entregas.hoje(em);
    const p = s !== undefined && rotaMl(q, dia).paradas.find((x) => codDe(x.chave) === cod); if (!p) return;
    if (s) fazer('INSERT INTO rastreio_baixas (chave, dia, pessoa, status, em) VALUES (?,?,?,?,?) ON CONFLICT(chave) DO UPDATE SET status = excluded.status, em = excluded.em', p.chave, dia, q, s, em); else fazer('DELETE FROM rastreio_baixas WHERE chave = ?', p.chave);
  }

  // De onde a rota partiu: a posição do celular ao iniciar (até 10 min antes, ou a primeira depois); sem GPS, a GoBox.
  function partida(rota) {
    const p = um('SELECT lat, lng FROM rastreio_pontos WHERE aparelho = ? AND em <= ? AND em >= ? AND prec <= 100 ORDER BY em DESC LIMIT 1', rota.aparelho, rota.inicio, rota.inicio - 600_000)
      || um('SELECT lat, lng FROM rastreio_pontos WHERE aparelho = ? AND em > ? AND em <= ? AND prec <= 100 ORDER BY em LIMIT 1', rota.aparelho, rota.inicio, rota.fim || Number.MAX_SAFE_INTEGER);
    return p ? { lat: p.lat, lng: p.lng } : cfg().base;
  }
  const visitas = new Map(); // rota -> visitas (refeito do banco quando o servidor reinicia)
  function visitasDe(rota, paradas) {
    let v = visitas.get(rota.id);
    if (!v) {
      v = novasVisitas(rota.id, partida(rota));
      for (const p of todos('SELECT em, lat, lng, prec FROM rastreio_pontos WHERE aparelho = ? AND em >= ? AND rota = ? ORDER BY em', rota.aparelho, rota.inicio, rota.id)) anotarVisita(v, p, paradas);
      if (visitas.size > 60) visitas.delete(visitas.keys().next().value);
      visitas.set(rota.id, v);
    } else if (!v.origem) v.origem = partida(rota);
    return v;
  }
  function rotaOrdenada(pessoaId, dia, rota) {
    const ml = rotaMl(pessoaId, dia); if (ml.paradas.length < 2) return ml;
    return ordenar(ml, rota ? visitasDe(rota, ml.paradas) : novasVisitas(0, cfg().base));
  }

  // ---------- alertas ----------
  const memoria = new Map(); // aparelho -> { ancora, foraDesde, foraN, ultimo }
  const mem = (id) => { if (!memoria.has(id)) memoria.set(id, { ancora: null, foraDesde: 0, foraN: 0, ultimo: null }); return memoria.get(id); };
  const aberto = (a, tipo) => um('SELECT * FROM rastreio_alertas WHERE aparelho = ? AND tipo = ? AND fim IS NULL', a.id, tipo);
  function alertar(a, tipo, texto, em, p, instantaneo = false) {
    if (aberto(a, tipo)) return;
    const quemE = quem(a) || a.pessoa || '';
    fazer('INSERT INTO rastreio_alertas (aparelho, pessoa, dia, tipo, texto, inicio, fim, lat, lng) VALUES (?,?,?,?,?,?,?,?,?)', a.id, quemE, entregas.hoje(em), tipo, texto, em, instantaneo ? em : null, p ? p.lat : null, p ? p.lng : null);
    // Aviso no celular do dono, sem localização no texto. Alerta antigo (chegou depois da falta de internet) só fica no painel.
    if (cfg().avisar && agora() - em < 15 * 60_000) Promise.resolve(avisar(config.DATA_DIR || 'data', `${(pessoa(quemE) || { nome: a.nome }).nome}: ${TITULO[tipo] || 'alerta'}`, texto, { tags: 'motor_scooter', pagina: '/admin/#monitoramento' })).catch(() => {});
  }
  const TITULO = { parado: 'parado há muito tempo', desvio: 'fora da rota', sem_sinal: 'sem sinal', gps: 'GPS desligado', encerrou: 'encerrou com entregas pendentes', servico: 'saiu de serviço com entregas pendentes', falso: 'localização falsa' };
  function fecharAlertas(a, tipo, em) { fazer(`UPDATE rastreio_alertas SET fim = ? WHERE aparelho = ? AND fim IS NULL${tipo ? ' AND tipo = ?' : ''}`, ...[em, a.id, ...(tipo ? [tipo] : [])]); }

  function conferirPonto(a, p, rota, ml, c) {
    const m = mem(a.id); m.ultimo = p;
    if (!m.ancora || metros(m.ancora, p) > Math.max(60, Math.min(120, p.prec || 0))) { m.ancora = { ...p }; fecharAlertas(a, 'parado', p.em); }
    if (!rota) { m.foraDesde = 0; m.foraN = 0; return; }
    const minutos = (p.em - m.ancora.em) / 60_000;
    const perto = ml.paradas.some((x) => metros(x, p) < PERTO_M);
    const naBase = c.base && metros(c.base, p) < PERTO_M;
    if (!naBase && minutos >= (perto ? c.paradoEntregaMin : c.paradoMin)) alertar(a, 'parado', `Parado há ${Math.floor(minutos)} min ${perto ? 'perto de uma entrega' : 'longe das entregas'}.`, p.em, p);
    // Fora da rota: precisa de pelo menos 3 posições boas seguidas e 2 minutos (um erro do GPS não dispara).
    if ((p.prec || 0) > 100) return;
    const d = distanciaDaRota(p, ml.paradas, (visitas.get(rota.id) || {}).origem || c.base);
    if (d !== null && d > c.desvioM) {
      if (!m.foraN) m.foraDesde = p.em;
      m.foraN += 1;
      if (m.foraN >= 3 && p.em - m.foraDesde >= 120_000) alertar(a, 'desvio', `Está a ${d >= 1000 ? `${(d / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(d)} m`} da rota.`, p.em, p);
    } else { m.foraN = 0; fecharAlertas(a, 'desvio', p.em); }
  }

  // ---------- mensagens do app ----------
  // Cada item: { i, t, em, ... }. O app guarda numa fila e só apaga depois do "ok"; repetir não duplica nada.
  function receber(id, itens) {
    const c = cfg(); const novos = []; let mudou = false; let ate = 0; const lidas = new Map();
    const rotaDe = (q, dia) => { const k = `${q}|${dia}`; if (!lidas.has(k)) lidas.set(k, rotaOrdenada(q, dia, rotaAberta(aparelho(id)))); return lidas.get(k); };
    for (const it of (Array.isArray(itens) ? itens : []).slice(0, 500)) {
      const a = aparelho(id); if (!a) break;
      ate = Math.max(ate, Number(it.i) || 0);
      let em = Number(it.em) || agora(); if (em > agora() + 60_000) em = agora(); if (em < agora() - 3 * 86400_000) continue;
      const rota = rotaAberta(a); const q = quem(a);
      if (it.t === 'p') {
        const p = coord(it.lat, it.lng); if (!p || !podeRastrear(a, em, c)) continue;
        Object.assign(p, { em, vel: Math.max(0, Math.min(80, Number(it.v) || 0)), prec: Math.max(0, Math.min(5000, Number(it.a) || 0)) });
        const r = fazer('INSERT OR IGNORE INTO rastreio_pontos (aparelho, em, pessoa, dia, lat, lng, vel, prec, rota) VALUES (?,?,?,?,?,?,?,?,?)', a.id, em, q, entregas.hoje(em), p.lat, p.lng, p.vel, p.prec, rota ? rota.id : null);
        if (!r.changes) continue;
        novos.push(p);
        { const k = entregas.hoje(em); const lista = rotaDe(q, k); if (rota && lista.paradas.length) { const v = visitasDe(rota, lista.paradas); const antes = v.feitas.size; anotarVisita(v, p, lista.paradas); if (v.feitas.size !== antes) { lidas.delete(`${q}|${k}`); mudou = true; } } conferirPonto(a, p, rota, rotaDe(q, k), c); }
        if (it.m) alertar(a, 'falso', 'O celular está usando um aplicativo de localização falsa.', em, p); else fecharAlertas(a, 'falso', em);
        continue;
      }
      mudou = true; lidas.clear();
      if (it.t === 'quem' && a.modo === 'agencia') {
        if (rota || !pessoas().some((x) => x.id === it.pessoa)) continue;
        fazer('UPDATE rastreio_aparelhos SET pessoa = ?, quem_dia = ? WHERE id = ?', it.pessoa, entregas.hoje(em), a.id); memoria.delete(a.id);
      } else if (it.t === 'aceite' && q && Number(it.termo) === TERMO_VERSAO) fazer('INSERT OR IGNORE INTO rastreio_aceites (pessoa, termo, aparelho, em) VALUES (?,?,?,?)', q, TERMO_VERSAO, a.id, new Date(em).toISOString());
      // O app manda a baixa pelo mesmo caminho do aceite, com um número maior: assim funciona sem reinstalar o app.
      else if (it.t === 'aceite' && q && Number(it.termo) >= BAIXA) darBaixa(q, Number(it.termo), em);
      else if (it.t === 'diag') console.log(`[app] ${a.nome}: ${String(it.texto || '').replace(/[^\p{L}\p{N} .,;:()_'-]/gu, ' ').slice(0, 300)}`);
      else if (it.t === 'aceite' && Number(it.termo) >= TELA) telaAberta(a, Number(it.termo) - TELA);
      else if (it.t === 'servico' && a.modo === 'pessoal') {
        fazer('UPDATE rastreio_aparelhos SET servico = ? WHERE id = ?', it.ligado ? 1 : 0, a.id);
        if (!it.ligado) { if (rota) encerrar(a, rota, em, 'servico'); fecharAlertas(a, null, em); memoria.delete(a.id); }
      } else if (it.t === 'iniciar' && !rota && podeRastrear(a, em, c)) { fazer('INSERT INTO rastreio_rotas (aparelho, pessoa, dia, inicio) VALUES (?,?,?,?)', a.id, q, entregas.hoje(em), em); const m = mem(a.id); m.ancora = null; m.foraN = 0; }
      else if (it.t === 'encerrar' && rota) encerrar(a, rota, em, 'encerrou');
      else if (it.t === 'gps') { fazer('UPDATE rastreio_aparelhos SET gps = ? WHERE id = ?', it.ligado ? 1 : 0, a.id); if (it.ligado) fecharAlertas(a, 'gps', em); else if (rota) alertar(a, 'gps', 'O GPS do celular foi desligado durante a rota.', em, mem(a.id).ultimo); }
      else if (it.t === 'bat') fazer('UPDATE rastreio_aparelhos SET bateria = ? WHERE id = ?', Math.max(0, Math.min(100, Math.round(Number(it.v) || 0))), a.id);
    }
    const a = aparelho(id);
    if (a) { fazer('UPDATE rastreio_aparelhos SET visto = ? WHERE id = ?', agora(), id); fecharAlertas(a, 'sem_sinal', agora()); }
    if (novos.length) difundir({ t: 'p', id, l: novos.slice(-60) });
    painel();
    return { ate, mudou };
  }
  function encerrar(a, rota, em, tipo) {
    const ml = rotaMl(rota.pessoa, rota.dia);
    fazer('UPDATE rastreio_rotas SET fim = ?, faltavam = ? WHERE id = ?', em, ml.pendentes, rota.id);
    fecharAlertas(a, null, em);
    if (ml.pendentes) alertar(a, tipo, `${tipo === 'servico' ? 'Saiu de serviço' : 'Encerrou a rota'} com ${ml.pendentes} pacote(s) pendente(s) no Mercado Livre.`, em, mem(a.id).ultimo, true);
  }
  // A cada 30 s: quem está em rota e sumiu; rota esquecida aberta; limpeza do que passou do prazo.
  let limpoEm = 0;
  function vigiar() {
    const t = agora(); const c = cfg(); let mudou = false;
    for (const a of todos('SELECT * FROM rastreio_aparelhos')) {
      const r = rotaAberta(a); if (!r) continue;
      if (r.dia !== entregas.hoje(t) || (a.modo === 'agencia' && !noHorario(c, t))) { encerrar(a, r, Math.min(t, Math.max(r.inicio, a.visto || r.inicio)), 'encerrou'); mandarEstado(a.id); mudou = true; continue; }
      if (t - (a.visto || r.inicio) > c.semSinalMin * 60_000 && !aberto(a, 'sem_sinal')) { alertar(a, 'sem_sinal', `Sem notícias do celular há ${Math.floor((t - (a.visto || r.inicio)) / 60_000)} min (sem internet, desligado ou app fechado).`, t, mem(a.id).ultimo); mudou = true; }
    }
    if (t - limpoEm > 3600_000) {
      limpoEm = t; const corte = entregas.somarDias(entregas.hoje(t), -c.guardarDias);
      for (const x of ['rastreio_pontos', 'rastreio_alertas', 'rastreio_rotas', 'rastreio_baixas', 'rastreio_avulsas']) fazer(`DELETE FROM ${x} WHERE dia < ?`, corte);
      rotasMl.limparParadas(db, corte); rotasMl.limparNomes(db, entregas.hoje(t));
      fazer('UPDATE rastreio_avulsas SET nome = NULL WHERE dia < ? AND nome IS NOT NULL', entregas.hoje(t));
    }
    if (mudou) painel();
  }

  // ---------- estado para o app ----------
  const versoes = () => {
    let apk = null; try { apk = JSON.parse(fs.readFileSync(path.join(publico, 'app', 'versao.json'), 'utf8')); } catch { /* ainda sem apk */ }
    return { apk };
  };
  // A tela nova que chega com o app em segundo plano pode ser recusada por ele (não abre a tempo), e ele não tenta
  // a mesma de novo. Por isso cada tela leva um número; se o celular não avisar que abriu, em 3 min vai a mesma com outro número.
  let base = ''; let html = ''; try { html = fs.readFileSync(path.join(publico, 'app', 'tela.html'), 'utf8'); base = sha(html).slice(0, 12); } catch { /* sem tela */ }
  const REPETIR = 180_000; const feitas = new Map();
  function telaN(n) {
    if (!feitas.has(n)) { const num = parseInt(sha(base + n).slice(0, 12), 16) % 100_000_000; const corpo = html.replace('TELA = 0', `TELA = ${num}`); feitas.set(n, { num, corpo, hash: sha(corpo).slice(0, 12) }); }
    return feitas.get(n);
  }
  // O app instalado já vem com esta tela? Então não há o que trocar.
  const vemNoApp = (id) => { const a = aparelho(id); return Boolean(a && vers.apk && vers.apk.tela === base && a.versao === vers.apk.v); };
  function telaDe(id) {
    if (!base) return ''; if (vemNoApp(id)) return base; const t = agora(); let x = um('SELECT * FROM rastreio_telas WHERE aparelho = ?', id);
    if (!x || x.base !== base) { fazer('INSERT INTO rastreio_telas (aparelho, base, n, em, aberta) VALUES (?,?,0,?,NULL) ON CONFLICT(aparelho) DO UPDATE SET base = excluded.base, n = 0, em = excluded.em, aberta = NULL', id, base, t); x = { n: 0 }; }
    return telaN(x.n).hash;
  }
  const telaRegistrar = (id) => fazer('INSERT INTO rastreio_telas (aparelho, base, n, em, aberta) VALUES (?,?,0,?,?) ON CONFLICT(aparelho) DO UPDATE SET base = excluded.base, em = excluded.em, aberta = excluded.aberta', id, base, agora(), agora());
  function telaAberta(a, num) {
    if (!num && vemNoApp(a.id)) { telaRegistrar(a.id); console.log(`[app] ${a.nome} abriu a tela que vem no app ${a.versao}`); return; }
    const x = um('SELECT * FROM rastreio_telas WHERE aparelho = ? AND base = ?', a.id, base); if (!x || telaN(x.n).num !== num || x.aberta) return;
    fazer('UPDATE rastreio_telas SET aberta = ? WHERE aparelho = ?', agora(), a.id); console.log(`[app] ${a.nome} abriu a tela ${telaN(x.n).hash}`);
  }
  // Depois de cinco tentativas espaça para 15 min, para não gastar a internet do celular à toa.
  function repetirTelas(ids = ligados.keys()) {
    for (const id of ids) if (!vemNoApp(id) && fazer('UPDATE rastreio_telas SET n = n + 1, em = ? WHERE aparelho = ? AND aberta IS NULL AND em < ? - CASE WHEN n < 5 THEN ? ELSE ? END', agora(), id, agora(), REPETIR, REPETIR * 5).changes) mandarEstado(id);
  }
  const telaPorHash = (h) => { for (const x of feitas.values()) if (x.hash === h) return x.corpo; for (const { n } of todos('SELECT DISTINCT n FROM rastreio_telas')) if (telaN(n).hash === h) return telaN(n).corpo; return null; };
  const vers = versoes(); // o servidor reinicia a cada publicação
  const devolver = () => { try { const x = require('./autodevolucao').config(db); return x.ativo ? `/devolver/${x.token}` : null; } catch { return null; } };
  // "original" é o número que o Mercado Livre deu à parada (o que pode estar anotado no pacote).
  function paraApp({ seq, original, passou, chave, lat, lng, status, bairro, nome, pacotes }) {
    const doMl = original && original !== seq && !/:t\d+$/.test(chave) ? `nº ${original} no Mercado Livre` : ''; const foi = passou && status === 'pendente' ? `passou às ${horaLocal(passou)}` : '';
    const extra = [nome ? bairro : '', doMl, foi].filter(Boolean).join(' · ');
    return { cod: codDe(chave), seq, lat, lng, status, bairro: nome ? [nome, bairro].filter(Boolean).join(' · ') : bairro || (extra ? `Parada ${seq}` : ''), nome: nome || (extra ? bairro || `Parada ${seq}` : ''), local: extra, pacotes };
  }
  function estadoApp(id) {
    const a = aparelho(id); if (!a) return null;
    const c = cfg(); const q = quem(a); const p = q && pessoa(q); const r = rotaAberta(a); const ml = q ? rotaOrdenada(q, entregas.hoje(agora()), r) : null;
    return { t: 'estado', aparelho: a.nome, modo: a.modo, quem: p ? { id: p.id, nome: p.nome } : null, pessoas: a.modo === 'agencia' ? pessoas().map((x) => ({ id: x.id, nome: x.nome })) : [],
      aceito: aceitou(q), termo: { v: TERMO_VERSAO, texto: TERMO }, servico: Boolean(a.servico), horario: { inicio: c.inicio, fim: c.fim }, rota: r ? { inicio: r.inicio } : null,
      // "bairro" leva nome e endereço juntos: a tela antiga do app só mostra esse campo. O lugar vai em "local".
      // Sem iniciar a rota, o app mostra só a quantidade: as paradas aparecem depois.
      ml: ml ? { total: ml.paradas.length, entregues: ml.entregues, falhas: ml.falhas, pendentes: ml.pendentes, lidoEm: ml.lidoEm, doMl: ml.paradas.some((p) => !/:t\d+$/.test(p.chave)), paradas: r ? ml.paradas.map(paraApp) : [] } : null,
      // Menu do app: a devolução (igual para todos) e, só no celular da própria pessoa, a semana dela.
      paginas: { devolver: devolver(), semana: a.modo === 'pessoal' && p && p.ativo && p.token ? `/rota/${p.token}` : null },
      // Endereço atual do site: se mudar (domínio próprio), o app passa a usar o novo sozinho.
      servidor: String(process.env.SITE_FIXO || '').replace(/\/$/, '') || null, versoes: { ...vers, tela: telaDe(id) }, dia: entregas.hoje(agora()), agora: agora() };
  }

  // ---------- painel ----------
  function estadoPainel() {
    const dia = entregas.hoje(agora()); const c = cfg(); const gente = pessoas();
    // Quem está com rota hoje no Mercado Livre aparece mesmo sem o app (só as entregas, sem GPS).
    const noApp = new Set(todos('SELECT * FROM rastreio_aparelhos WHERE token_hash IS NOT NULL').map(quem).filter(Boolean)); const comAvulsa = new Set(todos('SELECT DISTINCT pessoa FROM rastreio_avulsas WHERE dia = ?', dia).map((x) => x.pessoa)); const cobertas = new Set(gente.filter((p) => noApp.has(p.id) || c.rotaDe[p.id]).map(motoristaDe));
    const semApp = gente.filter((p) => !noApp.has(p.id)).map((p) => ({ p, mot: motoristaDe(p) })).filter(({ p, mot }) => comAvulsa.has(p.id) || mot && (c.rotaDe[p.id] || !cobertas.has(mot)))
      .map(({ p }) => ({ id: `r:${p.id}`, semApp: true, quem: { id: p.id, nome: p.nome }, ml: rotaOrdenada(p.id, dia, null) })).filter((x) => x.ml.lidoEm);
    return { t: 'estado', agora: agora(), dia, config: c, semApp, motoristas: rotasMl.motoristas(db), pessoas: gente.map((p) => ({ id: p.id, nome: p.nome, rota: c.rotaDe[p.id] || null, ml: p.ml || null })), apk: vers.apk,
      aparelhos: todos('SELECT * FROM rastreio_aparelhos ORDER BY nome').map((a) => {
        const q = quem(a); const r = rotaAberta(a); const m = mem(a.id);
        const u = q && um('SELECT em, lat, lng, vel, prec FROM rastreio_pontos WHERE aparelho = ? AND pessoa = ? AND dia = ? ORDER BY em DESC LIMIT 1', a.id, q, dia);
        return { id: a.id, nome: a.nome, modo: a.modo, quem: q ? { id: q, nome: (pessoa(q) || {}).nome || 'Entregador' } : null, dono: a.pessoa && a.modo === 'pessoal' ? (pessoa(a.pessoa) || {}).nome : null,
          ligado: Boolean(a.token_hash), online: ligados.has(a.id), visto: a.visto, bateria: a.bateria, versao: a.versao, gps: a.gps !== 0, servico: Boolean(a.servico), aceito: aceitou(q),
          rastreando: podeRastrear(a, agora(), c), rota: r ? { inicio: r.inicio } : null, ponto: u || null, paradoDesde: r && m.ancora ? m.ancora.em : null, ml: q ? rotaOrdenada(q, dia, r) : null };
      }),
      alertas: todos('SELECT * FROM rastreio_alertas WHERE dia = ? ORDER BY inicio DESC LIMIT 60', dia).map((x) => ({ ...x, titulo: TITULO[x.tipo], nome: (pessoa(x.pessoa) || {}).nome || '' })) };
  }
  // O que a equipe vê: mapa e rotas de hoje. Sem ajustes, versões nem códigos de aparelho.
  function estadoEquipe() { const e = estadoPainel(); return { ...e, equipe: true, apk: null, config: { base: e.config.base }, aparelhos: e.aparelhos.map(({ versao, modo, ...a }) => ({ ...a, modo })) }; }
  function resumoEquipe() { const e = estadoPainel(); const l = [...e.aparelhos.filter((a) => a.quem && a.ml), ...e.semApp].filter((a) => a.rota || a.ml.paradas.length); return { emRota: e.aparelhos.filter((a) => a.rota).length, comRota: l.length, entregues: l.reduce((t, a) => t + a.ml.entregues, 0), pendentes: l.reduce((t, a) => t + a.ml.pendentes, 0), alertas: e.alertas.filter((x) => !x.fim).length }; }
  function trajeto(dia, pessoaId) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dia || ''))) throw erro('Dia inválido.');
    const pts = todos('SELECT em, lat, lng, vel, prec, rota FROM rastreio_pontos WHERE dia = ? AND pessoa = ? ORDER BY em', dia, String(pessoaId));
    let m = 0; let ref = null; const paradas = []; let anc = null;
    for (const p of pts) {
      if (p.prec > 60) continue;
      if (!ref) { ref = p; anc = { ...p, ate: p.em }; continue; }
      const d = metros(ref, p); const s = (p.em - ref.em) / 1000;
      if (d > Math.max(12, p.prec / 2)) { if (s > 0 && d / s < 45) m += d; ref = p; }
      if (metros(anc, p) > 60) { if (anc.ate - anc.em >= 180_000) paradas.push(anc); anc = { ...p, ate: p.em }; } else anc.ate = p.em;
    }
    if (anc && anc.ate - anc.em >= 180_000) paradas.push(anc);
    const passo = Math.max(1, Math.ceil(pts.length / 3000));
    return { dia, pontos: pts.filter((_, i) => i % passo === 0 || i === pts.length - 1), resumo: { km: Math.round(m / 100) / 10, paradoMin: Math.round(paradas.reduce((t, x) => t + x.ate - x.em, 0) / 60_000), paradas: paradas.length, inicio: pts.length ? pts[0].em : null, fim: pts.length ? pts[pts.length - 1].em : null },
      paradasLongas: paradas.map((x) => ({ lat: x.lat, lng: x.lng, de: x.em, ate: x.ate })), rotas: todos('SELECT inicio, fim, faltavam FROM rastreio_rotas WHERE dia = ? AND pessoa = ? ORDER BY inicio', dia, String(pessoaId)),
      ml: rotaOrdenada(String(pessoaId), dia, um('SELECT * FROM rastreio_rotas WHERE dia = ? AND pessoa = ? ORDER BY id DESC LIMIT 1', dia, String(pessoaId))), alertas: todos('SELECT tipo, texto, inicio, fim, lat, lng FROM rastreio_alertas WHERE dia = ? AND pessoa = ? ORDER BY inicio', dia, String(pessoaId)).map((x) => ({ ...x, titulo: TITULO[x.tipo] })) };
  }

  // ---------- conexões ----------
  const ligados = new Map(); const paineis = new Set(); let painelT = null;
  const enviar = (ws, o) => { if (ws && ws.readyState === 1 && ws.bufferedAmount < 2_000_000) ws.send(JSON.stringify(o)); };
  // A equipe pode sair ou perder o acesso com o mapa aberto: a cada envio o login é conferido de novo.
  const daEquipe = (ws) => { if (!ws.equipe) return false; if (!require('./equipe').logado(db, ws.equipe)) { ws.close(4001, 'sessão encerrada'); paineis.delete(ws); return null; } return true; };
  function difundir(o) { let eq = null; for (const ws of [...paineis]) { const e = daEquipe(ws); if (e === null) continue; if (e && o.t === 'estado') { eq = eq || estadoEquipe(); enviar(ws, eq); } else enviar(ws, o); } }
  function painel() { if (!paineis.size || painelT) return; painelT = setTimeout(() => { painelT = null; difundir(estadoPainel()); }, 700); if (painelT.unref) painelT.unref(); }
  function mandarEstado(id) { const ws = ligados.get(id); if (ws) enviar(ws, estadoApp(id)); }
  function avisarTodos() { for (const id of ligados.keys()) mandarEstado(id); painel(); }
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  const negar = (s, c) => { s.write(`HTTP/1.1 ${c}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); s.destroy(); };
  function upgradeApp(req, socket, head) {
    const tk = String(req.headers.authorization || '').replace(/^Bearer /, '');
    const a = /^[\w-]{40,50}$/.test(tk) && um('SELECT * FROM rastreio_aparelhos WHERE token_hash = ?', sha(tk));
    if (!a) return negar(socket, '401 Unauthorized');
    wss.handleUpgrade(req, socket, head, (ws) => {
      const antigo = ligados.get(a.id); if (antigo) antigo.close(4000, 'nova conexão');
      ligados.set(a.id, ws); ws.vivo = true;
      const v = Number(req.headers['x-gobox-versao']) || null; fazer('UPDATE rastreio_aparelhos SET visto = ?, versao = ? WHERE id = ?', agora(), v, a.id);
      ws.on('pong', () => { ws.vivo = true; });
      ws.on('message', (d, bin) => {
        ws.vivo = true; if (bin) return; let m; try { m = JSON.parse(d.toString()); } catch { return; }
        try { if (m.t === 'lote') { const r = receber(a.id, m.l); enviar(ws, { t: 'ok', ate: r.ate }); if (r.mudou) mandarEstado(a.id); } else if (m.t === 'estado') mandarEstado(a.id); } catch (e) { console.error('[rastreio]', e.message); }
      });
      ws.on('close', () => { if (ligados.get(a.id) === ws) { ligados.delete(a.id); painel(); } }); ws.on('error', () => {});
      mandarEstado(a.id); painel();
    });
  }
  function upgradePainel(req, socket, head, equipe = false) {
    let o = null; try { o = new URL(String(req.headers.origin || '')).host; } catch { /* sem origem */ }
    if (o !== req.headers.host && o !== req.headers['x-forwarded-host']) return negar(socket, '403 Forbidden');
    if (equipe ? !require('./equipe').logado(db, req) : !auth.isAuthenticated(db, req)) return negar(socket, '401 Unauthorized');
    if ([...paineis].filter((w) => Boolean(w.equipe) === equipe).length >= 10) return negar(socket, '429 Too Many Requests');
    wss.handleUpgrade(req, socket, head, (ws) => { ws.vivo = true; if (equipe) ws.equipe = { headers: { cookie: req.headers.cookie } }; paineis.add(ws); ws.on('pong', () => { ws.vivo = true; }); ws.on('close', () => paineis.delete(ws)); ws.on('error', () => {}); enviar(ws, equipe ? estadoEquipe() : estadoPainel()); });
  }
  function upgrade(req, socket, head) {
    const c = String(req.url || '').split('?')[0];
    if (c === '/api/rastreio/ws') upgradeApp(req, socket, head); else if (c === '/admin/rastreio-ws') upgradePainel(req, socket, head); else if (c === '/equipe/rastreio-ws') upgradePainel(req, socket, head, true); else return false;
    return true;
  }
  const relogios = [setInterval(() => { try { vigiar(); repetirTelas(); } catch (e) { console.error('[rastreio] vigia', e.message); } }, 30_000),
    setInterval(() => { for (const ws of [...ligados.values(), ...paineis]) { if (!ws.vivo) { ws.terminate(); continue; } ws.vivo = false; ws.ping(); } }, 45_000)];
  for (const r of relogios) r.unref();
  function parar() { relogios.forEach(clearInterval); clearTimeout(painelT); wss.clients.forEach((w) => w.terminate()); }

  return { lancarRota, tirarParada, estadoEquipe, resumoEquipe, cfg, salvarCfg, criarPessoa, definirRota, criarAparelho, outroCodigo, excluirAparelho, parear, receber, vigiar, repetirTelas, telaPorHash, estadoApp, estadoPainel, trajeto, upgrade, avisarTodos, parar };
}
module.exports = { criar, ordenar, novasVisitas, anotarVisita, metros, distanciaDaRota, noHorario, TERMO_VERSAO };
