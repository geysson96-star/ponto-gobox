'use strict';
// Rotas dos motoristas pelo "Monitoramento de entregas" do Mercado Livre (lido pela extensão no S23).
//
// Regras de pagamento (pedido do dono):
// - Paga só pacote ENTREGUE. Valor do dia da entrega: seg a sáb = valorPacote, domingo = valorDomingo
//   (os mesmos valores da aba Entregas da rota).
// - Cada pacote (unidade do ML) é pago UMA vez só, mesmo que tenha falhado e voltado para a rota em
//   outro dia: conta para quem entregou, no dia em que entregou.
// - Falha não é paga. Na conferência do dia seguinte aparece se o pacote voltou para rota, foi
//   entregue depois ou continua parado (precisa estar de volta na agência).
// - "Sem baixa": rota já fechada (ou de dia que já passou) com pacote que não ficou nem entregue nem
//   com falha. Esses precisam ser cobrados do motorista.
const fs = require('node:fs');
const path = require('node:path');
const entregas = require('./entregas');

function garantir(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS ml_rotas (
    route_id TEXT PRIMARY KEY, dia TEXT NOT NULL, driver_id TEXT, motorista TEXT, placa TEXT,
    status TEXT, entregues INTEGER, pendentes INTEGER, falhas INTEGER, atualizado TEXT)`);
  db.exec(`CREATE TABLE IF NOT EXISTS ml_unidades (
    unidade TEXT NOT NULL, route_id TEXT NOT NULL, dia TEXT NOT NULL, status TEXT NOT NULL, atualizado TEXT,
    PRIMARY KEY (unidade, route_id))`);
  // Paradas da rota (ordem e ponto no mapa) para o Monitoramento. "nome" é de quem recebe, para o entregador
  // achar o pacote; é apagado no dia seguinte (limparNomes). Rua e número não são guardados.
  db.exec(`CREATE TABLE IF NOT EXISTS ml_paradas (route_id TEXT NOT NULL, parada TEXT NOT NULL, dia TEXT NOT NULL, seq INTEGER, lat REAL NOT NULL, lng REAL NOT NULL,
    bairro TEXT, unidades TEXT NOT NULL, PRIMARY KEY (route_id, parada))`);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('ml_paradas') WHERE name = 'nome'").get()) db.exec('ALTER TABLE ml_paradas ADD COLUMN nome TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS ml_unidades_dia ON ml_unidades (dia)');
  db.exec('CREATE TABLE IF NOT EXISTS ml_config (chave TEXT PRIMARY KEY, json TEXT NOT NULL)');
  // Edição à mão de um motorista num dia (substitui o que veio do ML naquele dia).
  db.exec(`CREATE TABLE IF NOT EXISTS ml_edicoes (dia TEXT NOT NULL, motorista TEXT NOT NULL, entregues INTEGER NOT NULL,
    falhas INTEGER NOT NULL, nota TEXT, atualizado TEXT, PRIMARY KEY (dia, motorista))`);
  // Insucessos informados pelo próprio motorista no link dele (só a quantidade).
  db.exec(`CREATE TABLE IF NOT EXISTS ml_informados (dia TEXT NOT NULL, motorista TEXT NOT NULL, insucessos INTEGER NOT NULL,
    em TEXT, PRIMARY KEY (dia, motorista))`);
  db.exec(`CREATE TABLE IF NOT EXISTS ml_ajustes (semana TEXT NOT NULL, motorista TEXT NOT NULL, valor REAL NOT NULL, nota TEXT,
    atualizado TEXT, PRIMARY KEY (semana, motorista))`);
  // Pagamento ao motorista: tudo até "pago_ate" (inclusive) já foi pago e sai do "a pagar".
  db.exec(`CREATE TABLE IF NOT EXISTS ml_pagamentos (motorista TEXT PRIMARY KEY, pago_ate TEXT NOT NULL, valor REAL, em TEXT, anterior TEXT)`);
}

function pagoAte(db, motorista) { const r = db.prepare('SELECT pago_ate FROM ml_pagamentos WHERE motorista = ?').get(motorista); return r ? r.pago_ate : ''; }
// "Paguei": zera o que o motorista tinha a receber até o dia informado (padrão: hoje). Dá para desfazer.
function pagar(db, b = {}, agora = Date.now()) {
  garantir(db);
  const ate = RE_DIA.test(String(b.ate || '')) ? String(b.ate) : entregas.hoje(agora);
  const r = resumo(db, entregas.inicioSemana(ate), agora);
  const alvo = b.todos ? r.motoristas : r.motoristas.filter((m) => m.motorista === txt(b.motorista, 80));
  if (!alvo.length) throw Object.assign(new Error('Motorista não encontrado nesta semana.'), { status: 400 });
  const up = db.prepare(`INSERT INTO ml_pagamentos (motorista, pago_ate, valor, em, anterior) VALUES (?,?,?,?,?)
    ON CONFLICT(motorista) DO UPDATE SET anterior = json_object('pago_ate', ml_pagamentos.pago_ate, 'valor', ml_pagamentos.valor, 'em', ml_pagamentos.em),
    pago_ate = excluded.pago_ate, valor = excluded.valor, em = excluded.em`);
  for (const m of alvo) up.run(m.motorista, ate, m.aPagar, new Date(agora).toISOString(), null);
  return { pagos: alvo.map((m) => ({ motorista: m.motorista, valor: m.aPagar })), ate };
}
function desfazerPagamento(db, motorista) {
  garantir(db);
  const r = db.prepare('SELECT anterior FROM ml_pagamentos WHERE motorista = ?').get(txt(motorista, 80));
  if (!r) return { ok: true };
  let a = null; try { a = r.anterior ? JSON.parse(r.anterior) : null; } catch { a = null; }
  if (a && a.pago_ate) db.prepare('UPDATE ml_pagamentos SET pago_ate = ?, valor = ?, em = ?, anterior = NULL WHERE motorista = ?').run(a.pago_ate, a.valor, a.em, txt(motorista, 80));
  else db.prepare('DELETE FROM ml_pagamentos WHERE motorista = ?').run(txt(motorista, 80));
  return { ok: true };
}

// Liga/desliga: desligado, as rotas continuam sendo lidas (para comparar), mas a tela deixa claro que
// não é para pagar por aqui e o aviso das 21:30 não sai. Começa desligado.
function configMl(db) {
  garantir(db);
  let c = {}; try { c = JSON.parse((db.prepare("SELECT json FROM ml_config WHERE chave='config'").get() || {}).json || '{}'); } catch { /* padrão */ }
  return { ativo: c.ativo !== false, relatorio: c.relatorio !== false, aviso: c.aviso === true };
}
function salvarConfigMl(db, b = {}) {
  const c = configMl(db);
  if (typeof b.relatorio === 'boolean') c.relatorio = b.relatorio;
  if (typeof b.ativo === 'boolean') c.ativo = b.ativo;
  if (typeof b.aviso === 'boolean') c.aviso = b.aviso;
  db.prepare("INSERT INTO ml_config (chave, json) VALUES ('config', ?) ON CONFLICT(chave) DO UPDATE SET json=excluded.json").run(JSON.stringify(c));
  return c;
}
function edicao(db, dia, motorista) {
  garantir(db);
  return db.prepare('SELECT entregues, falhas, nota FROM ml_edicoes WHERE dia=? AND motorista=?').get(dia, motorista) || null;
}
// Edita (ou volta ao automático, com limpar=true) o que um motorista fez num dia.
function editarDia(db, b = {}) {
  garantir(db);
  const dia = String(b.dia || ''); const motorista = txt(b.motorista, 80);
  if (!RE_DIA.test(dia) || !motorista) throw Object.assign(new Error('Dia ou motorista inválido.'), { status: 400 });
  if (b.limpar) { db.prepare('DELETE FROM ml_edicoes WHERE dia=? AND motorista=?').run(dia, motorista); return { ok: true }; }
  const ent = Math.trunc(Number(b.entregues)); const fal = Math.trunc(Number(b.falhas));
  if (!(ent >= 0 && ent <= 999) || !(fal >= 0 && fal <= 999)) throw Object.assign(new Error('Quantidade inválida.'), { status: 400 });
  db.prepare(`INSERT INTO ml_edicoes (dia, motorista, entregues, falhas, nota, atualizado) VALUES (?,?,?,?,?,?)
    ON CONFLICT(dia, motorista) DO UPDATE SET entregues=excluded.entregues, falhas=excluded.falhas, nota=excluded.nota, atualizado=excluded.atualizado`)
    .run(dia, motorista, ent, fal, txt(b.nota, 120), new Date().toISOString());
  return { ok: true };
}
// O motorista informa só quantos insucessos teve no dia (pelo link dele).
function informarInsucessos(db, dia, motorista, qtd, agora = Date.now()) {
  garantir(db);
  const n = Math.trunc(Number(qtd));
  if (!RE_DIA.test(dia || '') || !motorista || !(n >= 0 && n <= 300)) throw Object.assign(new Error('Quantidade inválida.'), { status: 400 });
  db.prepare(`INSERT INTO ml_informados (dia, motorista, insucessos, em) VALUES (?,?,?,?)
    ON CONFLICT(dia, motorista) DO UPDATE SET insucessos=excluded.insucessos, em=excluded.em`).run(dia, txt(motorista, 80), n, new Date(agora).toISOString());
  return { ok: true, insucessos: n };
}
function informado(db, dia, motorista) {
  garantir(db);
  const r = db.prepare('SELECT insucessos, em FROM ml_informados WHERE dia=? AND motorista=?').get(dia, motorista);
  return r || null;
}
// Liga o entregador do link ao motorista do ML pelo nome (primeiro nome igual, sem acento).
function motoristaDoNome(db, nome) {
  garantir(db);
  const base = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const n = base(nome); if (!n) return null;
  const nomes = db.prepare('SELECT DISTINCT motorista FROM ml_rotas ORDER BY atualizado DESC').all().map((r) => r.motorista);
  return nomes.find((m) => base(m) === n) || nomes.find((m) => base(m).split(' ')[0] === n.split(' ')[0]) || null;
}

// O que o link do motorista mostra do ML hoje (se a função estiver ligada e o nome bater).
function paraMotorista(db, pessoa, agora = Date.now()) {
  if (!configMl(db).ativo) return null;
  const p = typeof pessoa === 'string' ? { nome: pessoa } : pessoa || {};
  const mot = p.ml || motoristaDoNome(db, p.nome); if (!mot) return null;
  const dia = entregas.hoje(agora);
  const r = db.prepare('SELECT SUM(entregues) e, SUM(falhas) f, SUM(pendentes) p, COUNT(*) n FROM ml_rotas WHERE dia=? AND motorista=?').get(dia, mot);
  const inf = informado(db, dia, mot);
  // Semana dele (domingo a sábado): o que entregou por dia e quanto tem a receber.
  const sem = resumo(db, dia, agora);
  const meu = sem.motoristas.find((m) => m.motorista === mot);
  const semana = { inicio: sem.semana.inicio, fim: sem.semana.fim, entregues: meu ? meu.entregues : 0, falhas: meu ? meu.falhas : 0,
    aReceber: meu ? meu.aPagar : 0, valores: { segSab: sem.config.valorPacote, domingo: sem.config.valorDomingo },
    dias: meu ? Object.entries(meu.dias).filter(([d, v]) => d <= dia && (v.levou || v.editado)).map(([d, v]) => ({ dia: d, entregues: v.entregues, falhas: v.falhas, valor: Math.round(v.entregues * entregas.valorDoDia(sem.config, d) * 100) / 100 })) : [] };
  return { motorista: mot, dia, rotas: r.n || 0, entregues: r.e || 0, falhas: r.f || 0, pendentes: r.p || 0, informados: inf ? inf.insucessos : null, semana };
}

// Ajuste manual por motorista na semana (+ ou −), com observação. Valor 0 apaga.
function ajustar(db, b = {}) {
  garantir(db);
  const semana = String(b.semana || ''); const motorista = txt(b.motorista, 80); const valor = Math.round(Number(b.valor) * 100) / 100;
  if (!RE_DIA.test(semana) || !motorista || !Number.isFinite(valor) || Math.abs(valor) > 5000) throw Object.assign(new Error('Ajuste inválido.'), { status: 400 });
  if (!valor) db.prepare('DELETE FROM ml_ajustes WHERE semana=? AND motorista=?').run(semana, motorista);
  else db.prepare(`INSERT INTO ml_ajustes (semana, motorista, valor, nota, atualizado) VALUES (?,?,?,?,?)
    ON CONFLICT(semana, motorista) DO UPDATE SET valor=excluded.valor, nota=excluded.nota, atualizado=excluded.atualizado`).run(semana, motorista, valor, txt(b.nota, 120), new Date().toISOString());
  return { ok: true };
}

const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;
const dowDia = (dia) => new Date(`${dia}T12:00:00Z`).getUTCDay();
const txt = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const STATUS_UNIDADE = new Set(['delivered', 'failed', 'pending', 'in_route', 'not_visited']);

function registrar(db, corpo, agora = Date.now()) {
  garantir(db);
  const dia = corpo && RE_DIA.test(corpo.dia) ? corpo.dia : entregas.hoje(agora);
  const rotas = Array.isArray(corpo && corpo.rotas) ? corpo.rotas.slice(0, 50) : null;
  if (!rotas) throw Object.assign(new Error('Lista de rotas inválida.'), { status: 400 });
  const em = new Date(agora).toISOString();
  const upRota = db.prepare(`INSERT INTO ml_rotas (route_id, dia, driver_id, motorista, placa, status, entregues, pendentes, falhas, atualizado)
    VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(route_id) DO UPDATE SET status=excluded.status, entregues=excluded.entregues,
    pendentes=excluded.pendentes, falhas=excluded.falhas, motorista=excluded.motorista, placa=excluded.placa, atualizado=excluded.atualizado`);
  const upUni = db.prepare(`INSERT INTO ml_unidades (unidade, route_id, dia, status, atualizado) VALUES (?,?,?,?,?)
    ON CONFLICT(unidade, route_id) DO UPDATE SET status=excluded.status, atualizado=excluded.atualizado`);
  let unidades = 0;
  for (const r of rotas) {
    const id = txt(r.routeId, 30);
    if (!/^\d+$/.test(id)) continue;
    // A rota mantém o dia em que apareceu pela primeira vez.
    const ja = db.prepare('SELECT dia FROM ml_rotas WHERE route_id = ?').get(id);
    // Sem os totais do ML, conta pelas unidades.
    const us = Array.isArray(r.unidades) ? r.unidades : [];
    const conta = (st) => us.filter((u) => u.status === st).length;
    const num = (v, alt) => (v === undefined || v === null ? alt : Number(v) || 0);
    upRota.run(id, ja ? ja.dia : dia, txt(r.driverId, 30), txt(r.driverName, 80) || 'Motorista', txt(r.licensePlate, 12),
      txt(r.status, 20), num(r.delivered, conta('delivered')), num(r.pending, us.length - conta('delivered') - conta('failed')), num(r.failed, conta('failed')), em);
    for (const u of Array.isArray(r.unidades) ? r.unidades.slice(0, 600) : []) {
      const uid = txt(u.id, 30);
      if (!/^\d+$/.test(uid)) continue;
      const st = STATUS_UNIDADE.has(u.status) ? u.status : txt(u.status, 20) || 'pending';
      upUni.run(uid, id, ja ? ja.dia : dia, st, em); unidades += 1;
    }
    if (Array.isArray(r.paradas) && r.paradas.length) registrarParadas(db, id, ja ? ja.dia : dia, r.paradas.slice(0, 400));
  }
  try { sincronizarPessoas(db); } catch { /* links: tenta na próxima leitura */ }
  return { rotas: rotas.length, unidades };
}

// Paradas da rota: troca tudo a cada leitura (o motorista pode ganhar ou perder paradas no dia).
function registrarParadas(db, rota, dia, lista) {
  const boas = lista.map((p) => ({ id: txt(p.id, 30), seq: Math.trunc(Number(p.seq)) || 0, lat: p.lat == null ? NaN : Number(p.lat), lng: p.lng == null ? NaN : Number(p.lng), bairro: txt(p.bairro, 60), nome: txt(p.nome, 60), us: (Array.isArray(p.unidades) ? p.unidades : []).map((u) => txt(u, 30)).filter((u) => /^\d+$/.test(u)).slice(0, 100) }))
    .filter((p) => p.id && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && (p.lat || p.lng));
  if (!boas.length) return;
  db.prepare('DELETE FROM ml_paradas WHERE route_id = ?').run(rota);
  const ins = db.prepare('INSERT OR REPLACE INTO ml_paradas (route_id, parada, dia, seq, lat, lng, bairro, unidades, nome) VALUES (?,?,?,?,?,?,?,?,?)');
  for (const p of boas) ins.run(rota, p.id, dia, p.seq, p.lat, p.lng, p.bairro, JSON.stringify(p.us), p.nome || null);
}
function paradas(db, dia, motorista) {
  garantir(db);
  const rotas = db.prepare('SELECT * FROM ml_rotas WHERE dia = ? AND motorista = ? ORDER BY route_id').all(dia, motorista);
  const r = { paradas: [], entregues: 0, falhas: 0, pendentes: 0, lidoEm: null };
  for (const x of rotas) {
    r.entregues += x.entregues || 0; r.falhas += x.falhas || 0; r.pendentes += x.pendentes || 0; if (!r.lidoEm || x.atualizado > r.lidoEm) r.lidoEm = x.atualizado;
    const st = new Map(db.prepare('SELECT unidade, status FROM ml_unidades WHERE route_id = ?').all(x.route_id).map((u) => [u.unidade, u.status]));
    for (const p of db.prepare('SELECT * FROM ml_paradas WHERE route_id = ? ORDER BY seq, parada').all(x.route_id)) {
      const us = JSON.parse(p.unidades).map((u) => st.get(u) || 'pending');
      const status = us.some((s) => s !== 'delivered' && s !== 'failed') || !us.length ? 'pendente' : us.includes('failed') ? 'falhou' : 'entregue';
      r.paradas.push({ chave: `${x.route_id}:${p.parada}`, seq: p.seq, lat: p.lat, lng: p.lng, bairro: p.bairro, nome: p.nome || '', status, pacotes: us.length, faltam: us.filter((s) => s !== 'delivered' && s !== 'failed').length });
    }
  }
  return r;
}
// Contas de motorista que apareceram no Mercado Livre nos últimos 30 dias.
function motoristas(db) { garantir(db); return db.prepare("SELECT DISTINCT motorista FROM ml_rotas WHERE dia >= date('now','-30 day') AND motorista <> 'Motorista' ORDER BY motorista").all().map((r) => r.motorista); }
// O nome de quem recebe só serve no dia da entrega.
function limparNomes(db, antesDe) { garantir(db); db.prepare('UPDATE ml_paradas SET nome = NULL WHERE dia < ? AND nome IS NOT NULL').run(antesDe); }
function limparParadas(db, antesDe) { garantir(db); db.prepare('DELETE FROM ml_paradas WHERE dia < ?').run(antesDe); }

// Cada motorista que aparece no Monitoramento do ML ganha um link sozinho (Entregas da rota).
// Quem você excluiu não volta. O link mostra o que ele fez na semana e pede só os insucessos.
function sincronizarPessoas(db) {
  const lista = entregas.pessoas(db);
  const recentes = db.prepare("SELECT DISTINCT motorista FROM ml_rotas WHERE dia >= date('now','-30 day')").all().map((r) => r.motorista);
  const criados = [];
  for (const m of recentes) {
    if (!m || m === 'Motorista') continue;
    if (lista.some((p) => p.ml === m)) continue;
    const pelaNome = lista.find((p) => !p.excluido && !p.ml && motoristaDoNome(db, p.nome) === m);
    if (pelaNome) { pelaNome.ml = m; continue; }
    const curto = m.split(' ').slice(0, 2).join(' ');
    criados.push(entregas.criarPessoa(db, { nome: curto, ml: m }));
  }
  // grava o vínculo dos que já existiam
  if (lista.some((p) => p.ml)) {
    const atual = entregas.pessoas(db);
    for (const p of lista) { const a = atual.find((x) => x.id === p.id); if (a && p.ml && !a.ml) a.ml = p.ml; }
    db.prepare('INSERT INTO financeiro (chave, json) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET json=excluded.json').run('entregas:pessoas', JSON.stringify(atual));
  }
  return criados;
}

// Para cada unidade: em qual rota/dia foi entregue (a primeira entrega vale).
function entregasPagas(db, ate) {
  const linhas = db.prepare(`SELECT u.unidade, u.dia, u.route_id, r.motorista, r.driver_id FROM ml_unidades u
    JOIN ml_rotas r ON r.route_id = u.route_id WHERE u.status = 'delivered' AND u.dia <= ? ORDER BY u.dia, u.atualizado`).all(ate);
  const pago = new Map();
  for (const l of linhas) if (!pago.has(l.unidade)) pago.set(l.unidade, l);
  return pago;
}

function resumo(db, semanaIni, agora = Date.now()) {
  garantir(db);
  const hoje = entregas.hoje(agora);
  const ini = semanaIni && RE_DIA.test(semanaIni) ? entregas.inicioSemana(semanaIni) : entregas.inicioSemana(hoje);
  const dias = entregas.diasDaSemana(ini);
  const fim = dias[6];
  const cfg = entregas.config(db);
  const pagas = entregasPagas(db, fim);
  const rotas = db.prepare('SELECT * FROM ml_rotas WHERE dia BETWEEN ? AND ? ORDER BY dia, motorista').all(ini, fim);
  const porMotorista = new Map();
  const m = (r) => {
    const k = r.driver_id || r.motorista;
    if (!porMotorista.has(k)) porMotorista.set(k, { motorista: r.motorista, placa: r.placa, rotas: 0, levou: 0, entregues: 0, falhas: 0, semBaixa: 0, valor: 0, valorPago: 0, pagoAte: pagoAte(db, r.motorista) || null, dias: Object.fromEntries(dias.map((d) => [d, { levou: 0, entregues: 0, falhas: 0 }])) });
    return porMotorista.get(k);
  };
  for (const r of rotas) {
    const x = m(r); x.rotas += 1;
    const unis = db.prepare('SELECT unidade, status FROM ml_unidades WHERE route_id = ?').all(r.route_id);
    const fechada = r.status === 'close' || r.dia < hoje;
    for (const u of unis) {
      x.levou += 1; x.dias[r.dia].levou += 1;
      if (u.status === 'delivered') {
        const p = pagas.get(u.unidade);
        if (p && p.route_id === r.route_id) {
          const v = entregas.valorDoDia(cfg, r.dia);
          x.entregues += 1; x.dias[r.dia].entregues += 1;
          if (x.pagoAte && r.dia <= x.pagoAte) x.valorPago += v; else x.valor += v;
        }
      } else if (u.status === 'failed') { x.falhas += 1; x.dias[r.dia].falhas += 1; }
      else if (fechada) x.semBaixa += 1;
    }
  }
  // Edições à mão substituem o automático naquele dia; insucessos informados ficam ao lado para conferir.
  for (const x of porMotorista.values()) {
    for (const d of dias) {
      const v = x.dias[d];
      v.informados = (informado(db, d, x.motorista) || {}).insucessos ?? null;
      const ed = edicao(db, d, x.motorista);
      if (!ed) continue;
      x.entregues += ed.entregues - v.entregues; x.falhas += ed.falhas - v.falhas;
      if (x.pagoAte && d <= x.pagoAte) x.valorPago += (ed.entregues - v.entregues) * entregas.valorDoDia(cfg, d);
      else x.valor += (ed.entregues - v.entregues) * entregas.valorDoDia(cfg, d);
      v.auto = { entregues: v.entregues, falhas: v.falhas }; v.entregues = ed.entregues; v.falhas = ed.falhas; v.editado = ed.nota || true;
    }
  }
  // Pacotes que o motorista ainda não devolveu (insucessos da semana que não voltaram para a agência).
  const faltaDevolver = new Map();
  try {
    for (const d of retornoMotoristas(db, agora, 14)) {
      if (d.dia < ini || d.dia > fim || d.hoje) continue;
      for (const m of d.motoristas) if (m.faltam) faltaDevolver.set(m.motorista, (faltaDevolver.get(m.motorista) || 0) + m.faltam);
    }
  } catch { /* sem conferência */ }
  const ajustes = new Map(db.prepare('SELECT motorista, valor, nota FROM ml_ajustes WHERE semana = ?').all(ini).map((a) => [a.motorista, a]));
  const lista = [...porMotorista.values()].map((x) => {
    // Ajuste da semana: conta enquanto a semana não foi paga inteira.
    const a = x.pagoAte && x.pagoAte >= fim ? null : ajustes.get(x.motorista);
    for (const d of dias) if (x.pagoAte && d <= x.pagoAte) x.dias[d].pago = true;
    const valor = Math.round(x.valor * 100) / 100;
    return { ...x, faltaDevolver: faltaDevolver.get(x.motorista) || 0, valor, valorPago: Math.round(x.valorPago * 100) / 100, ajuste: a ? a.valor : 0, notaAjuste: a ? a.nota || '' : '', aPagar: Math.round((valor + (a ? a.valor : 0)) * 100) / 100 };
  });
  return {
    semana: { inicio: ini, fim }, hoje, config: cfg, ml: configMl(db), motoristas: lista,
    total: Math.round(lista.reduce((a, x) => a + x.aPagar, 0) * 100) / 100,
    ultimaLeitura: (db.prepare('SELECT MAX(atualizado) AS em FROM ml_rotas').get() || {}).em || null
  };
}

// Custo das entregas do ML no mês (para o faturamento): pacotes entregues pagos uma vez + ajustes.
function totalMes(db, mes) {
  garantir(db);
  const cfg = entregas.config(db);
  let entregues = 0; let valor = 0; const semana = { qtd: 0, valor: 0 }; const domingo = { qtd: 0, valor: 0 };
  const soma = (dia, n) => {
    const v = entregas.valorDoDia(cfg, dia); const alvo = dowDia(dia) === 0 ? domingo : semana;
    alvo.qtd += n; alvo.valor += n * v; entregues += n; valor += n * v;
  };
  for (const p of entregasPagas(db, `${mes}-31`).values()) {
    if (!p.dia.startsWith(mes)) continue;
    if (edicao(db, p.dia, p.motorista)) continue; // dia editado à mão: conta o valor editado (somado abaixo)
    soma(p.dia, 1);
  }
  for (const e of db.prepare("SELECT dia, entregues FROM ml_edicoes WHERE dia LIKE ?").all(`${mes}-%`)) soma(e.dia, e.entregues);
  // Antes do S23 ler o Monitoramento de entregas: estima pelos pacotes Delivery do ML que chegaram em cada dia.
  const estimado = { dias: 0, qtd: 0, valor: 0 };
  const primeiro = (db.prepare('SELECT MIN(dia) AS d FROM (SELECT dia FROM ml_rotas UNION SELECT dia FROM ml_edicoes)').get() || {}).d || '9999-12-31';
  if (`${mes}-01` < primeiro) {
    try {
      const chegada = 'COALESCE(recebido_em, first_seen_at)';
      const linhas = db.prepare(`SELECT date(datetime(${chegada}, '-3 hours')) AS dia, COUNT(DISTINCT COALESCE(external_id, code)) AS n FROM packages
        WHERE source = 'ml' AND COALESCE(tipo, '') NOT IN ('retirada', 'nex', 'devolucao') AND (volume IS NULL OR volume = 'shipment')
          AND date(datetime(${chegada}, '-3 hours')) LIKE ? GROUP BY 1`).all(`${mes}-%`);
      for (const l of linhas) {
        if (!l.dia || l.dia >= primeiro) continue;
        soma(l.dia, l.n);
        estimado.dias += 1; estimado.qtd += l.n; estimado.valor += l.n * entregas.valorDoDia(cfg, l.dia);
      }
    } catch { /* sem tabela de pacotes (testes) */ }
  }
  let ajustes = 0;
  for (const a of db.prepare('SELECT valor FROM ml_ajustes WHERE semana LIKE ?').all(`${mes}-%`)) ajustes += a.valor;
  valor += ajustes;
  const r2 = (v) => Math.round(v * 100) / 100;
  return { entregues, valor: r2(valor), segSab: { qtd: semana.qtd, valorPacote: cfg.valorPacote, valor: r2(semana.valor) },
    domingo: { qtd: domingo.qtd, valorPacote: cfg.valorDomingo, valor: r2(domingo.valor) }, ajustes: r2(ajustes),
    estimado: { dias: estimado.dias, qtd: estimado.qtd, valor: r2(estimado.valor) } };
}

// Conferência de um dia (normalmente o de ontem): falhas e o que aconteceu com elas, e pacotes sem baixa.
function conferencia(db, dia, agora = Date.now()) {
  garantir(db);
  const hoje = entregas.hoje(agora);
  if (!RE_DIA.test(dia || '')) dia = hoje;
  const rotas = db.prepare('SELECT * FROM ml_rotas WHERE dia = ? ORDER BY motorista').all(dia);
  const falhas = []; const semBaixa = []; const abertas = [];
  for (const r of rotas) {
    const fechada = r.status === 'close' || dia < hoje;
    if (!fechada) abertas.push({ motorista: r.motorista, pendentes: r.pendentes });
    for (const u of db.prepare('SELECT unidade, status FROM ml_unidades WHERE route_id = ?').all(r.route_id)) {
      if (u.status === 'failed') {
        const depois = db.prepare(`SELECT u.dia, u.status, r2.motorista FROM ml_unidades u JOIN ml_rotas r2 ON r2.route_id = u.route_id
          WHERE u.unidade = ? AND u.route_id != ? AND u.dia >= ? ORDER BY u.dia`).all(u.unidade, r.route_id, dia);
        const entregue = depois.find((d) => d.status === 'delivered');
        falhas.push({
          unidade: u.unidade, motorista: r.motorista,
          destino: entregue ? `entregue em ${entregue.dia.split('-').reverse().slice(0, 2).join('/')} por ${entregue.motorista}`
            : depois.length ? `voltou para rota em ${depois[0].dia.split('-').reverse().slice(0, 2).join('/')} com ${depois[0].motorista}`
            : 'ainda não voltou para rota: precisa estar de volta na agência'
        });
      } else if (u.status !== 'delivered' && fechada) semBaixa.push({ unidade: u.unidade, motorista: r.motorista, status: u.status });
    }
  }
  // Conferência dos insucessos: o que o motorista informou x o que o ML registrou como falha.
  const porMot = new Map();
  for (const r of rotas) {
    const x = porMot.get(r.motorista) || { motorista: r.motorista, status: r.status, entregues: 0, pendentes: 0, falhas: 0 };
    x.entregues += r.entregues; x.pendentes += r.pendentes; x.falhas += r.falhas; if (r.status !== 'close') x.status = r.status;
    porMot.set(r.motorista, x);
  }
  const lista = [...porMot.values()].map((x) => {
    const inf = informado(db, dia, x.motorista); const ed = edicao(db, dia, x.motorista);
    const informados = inf ? inf.insucessos : null;
    return { ...x, informados, confere: informados === null ? null : informados === x.falhas, editado: ed ? { entregues: ed.entregues, falhas: ed.falhas, nota: ed.nota || '' } : null };
  });
  // Quem falhou tem que trazer o pacote de volta: compara as falhas do dia com os pacotes do ML que
  // voltaram para a agência (lidos do portal) naquele dia ou no dia seguinte.
  let voltaram = [];
  try {
    const ini = new Date(`${dia}T00:00:00-03:00`).toISOString();
    const fim = new Date(Date.parse(`${dia}T00:00:00-03:00`) + 2 * 86400_000).toISOString();
    voltaram = db.prepare(`SELECT code, voltou_em FROM packages WHERE source = 'ml' AND voltou_em >= ? AND voltou_em < ? ORDER BY voltou_em`).all(ini, fim);
  } catch { /* sem tabela de pacotes */ }
  const totalFalhas = lista.reduce((a, x) => a + x.falhas, 0);
  const retorno = { esperado: totalFalhas, voltaram: voltaram.length, codigos: voltaram.map((v) => v.code), faltam: Math.max(0, totalFalhas - voltaram.length) };
  return { dia, rotas: lista, falhas, semBaixa, abertas, retorno };
}

// Retorno dos insucessos por motorista, dia a dia (a conferência que roda sempre, a cada leitura):
// falhas que o ML registrou na rota x o que o motorista informou no link x pacotes que voltaram de fato
// para a agência (com os códigos). Cada pacote que voltou conta para o dia de rota mais recente antes da
// volta (no máximo 2 dias antes). O ML não liga o pacote da rota ao código, então com mais de um motorista
// com falha no mesmo dia os códigos ficam no dia, sem dono.
function retornoMotoristas(db, agora = Date.now(), nDias = 7) {
  garantir(db);
  const hoje = entregas.hoje(agora);
  const dias = [];
  for (let i = 0; i < nDias; i += 1) dias.push(new Date(Date.parse(`${hoje}T12:00:00Z`) - i * 86400_000).toISOString().slice(0, 10));
  const confs = new Map(dias.map((d) => [d, conferencia(db, d, agora)]));
  const comFalha = dias.filter((d) => confs.get(d).rotas.some((r) => r.falhas > 0 || r.informados > 0));
  let voltas = [];
  try {
    const ini = new Date(`${dias[dias.length - 1]}T00:00:00-03:00`).toISOString();
    voltas = db.prepare("SELECT code, voltou_em FROM packages WHERE source = 'ml' AND voltou_em >= ? AND COALESCE(tipo, 'delivery') = 'delivery' ORDER BY voltou_em").all(ini);
  } catch { /* sem tabela de pacotes */ }
  const porDia = new Map(dias.map((d) => [d, []]));
  // Devoluções lidas por QR: aqui se sabe exatamente quem devolveu cada pacote.
  const dv = require('./devolucoes'); dv.garantir(db);
  const lidas = db.prepare("SELECT codigo, motorista, dia_rota, origem FROM devolucoes WHERE dia_rota >= ?").all(dias[dias.length - 1])
    .filter((x) => x.origem === 'agencia' || dv.voltouNoMl(dv.noSistema(db, x.codigo), x.dia_rota));
  const donoLido = new Map(lidas.map((x) => [x.codigo, x]));
  for (const v of voltas) {
    if (donoLido.has(v.code)) continue; // já tem dono pela leitura
    const dv = new Date(Date.parse(v.voltou_em) - 3 * 3600_000).toISOString().slice(0, 10);
    const d = comFalha.find((x) => x <= dv && Date.parse(`${dv}T12:00:00Z`) - Date.parse(`${x}T12:00:00Z`) <= 2 * 86400_000);
    if (d) porDia.get(d).push(v.code);
  }
  return dias.map((dia) => {
    const c = confs.get(dia);
    const codigos = porDia.get(dia);
    const comFalhaNoDia = c.rotas.filter((r) => r.falhas > 0 || r.informados > 0);
    const sozinho = comFalhaNoDia.length === 1 ? comFalhaNoDia[0].motorista : null;
    const motoristas = c.rotas.map((r) => {
      const minhas = c.falhas.filter((f) => f.motorista === r.motorista);
      const entreguesDepois = minhas.filter((f) => /^entregue/.test(f.destino)).length;
      const teve = r.falhas > 0 || r.informados > 0;
      const doQr = lidas.filter((x) => x.dia_rota === dia && x.motorista === r.motorista).map((x) => x.codigo);
      const meus = teve && sozinho === r.motorista ? [...new Set([...codigos, ...doQr])] : (doQr.length ? doQr : (teve ? null : []));
      // Esperado de volta: o maior entre o que o ML registrou e o que o motorista disse no link.
      const esperado = Math.max(r.falhas, r.informados || 0);
      const faltam = meus === null ? null : Math.max(0, esperado - entreguesDepois - meus.length);
      return { motorista: r.motorista, entregues: r.entregues, falhas: r.falhas, informados: r.informados, confere: r.confere, esperado, entreguesDepois, voltaram: meus === null ? null : meus.length, codigos: meus, faltam };
    }).filter((m) => m.entregues || m.falhas || m.informados);
    const totalFalhas = motoristas.reduce((a, m) => a + m.esperado, 0);
    const depois = motoristas.reduce((a, m) => a + m.entreguesDepois, 0);
    const qrDoDia = lidas.filter((x) => x.dia_rota === dia).map((x) => x.codigo);
    const todos = [...new Set([...codigos, ...qrDoDia])];
    return { dia, hoje: dia === hoje, motoristas, codigos: todos, soltos: codigos, lidosPorQr: qrDoDia.length, faltamDia: Math.max(0, totalFalhas - depois - todos.length), semDono: comFalhaNoDia.length > 1 && codigos.length > 0 };
  }).filter((d) => d.motoristas.length);
}

// Aviso no celular (ntfy) uma vez por dia, às 21:30: resumo das rotas e pacotes sem baixa.
function avisoDiario(db, dataDir, agora = Date.now(), fetchFn = fetch) {
  const local = new Date(agora - 3 * 3600_000);
  const hm = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (hm < 21 * 60 + 30) return false;
  const cm = configMl(db); if (!cm.ativo || !cm.aviso) return false;
  const dia = entregas.hoje(agora);
  const marca = path.join(dataDir, 'rotas-ml-aviso.txt');
  try { if (fs.readFileSync(marca, 'utf8').trim() === dia) return false; } catch { /* primeiro */ }
  const c = conferencia(db, dia, agora);
  if (!c.rotas.length) return false;
  fs.writeFileSync(marca, dia);
  let topico = '';
  try { topico = JSON.parse(fs.readFileSync(path.join(dataDir, 'monitor.json'), 'utf8')).topico || ''; } catch { /* sem monitor */ }
  if (!topico) return false;
  const linhas = c.rotas.map((r) => `${r.motorista}: ${r.entregues} entregues, ${r.falhas} falhas${r.pendentes ? `, ${r.pendentes} pendentes` : ''}${r.status === 'close' ? '' : ' (rota aberta)'}`);
  if (c.semBaixa.length) linhas.push(`Atenção: ${c.semBaixa.length} pacote(s) sem baixa.`);
  if (c.falhas.length) linhas.push(`${c.falhas.length} falha(s): conferir amanhã se voltaram para a agência.`);
  const titulo = 'Rotas do Mercado Livre de hoje';
  fetchFn(`https://ntfy.sh/${encodeURIComponent(topico)}`, { method: 'POST', headers: { Title: `=?UTF-8?B?${Buffer.from(titulo).toString('base64')}?=`, Tags: 'truck' }, body: linhas.join('\n') }).catch(() => {});
  return true;
}

// Relatório semanal para pagar os motoristas (não paga nada sozinho):
// sábado 21:45 = semana de domingo a sábado; domingo 9:00 = a mesma semana, conferida.
function textoRelatorio(r, conf) {
  const dm = (d) => d.split('-').reverse().slice(0, 2).join('/');
  const brl = (v) => `R$ ${v.toFixed(2).replace('.', ',')}`;
  const l = [`Semana ${dm(r.semana.inicio)} a ${dm(r.semana.fim)}`];
  for (const m of r.motoristas) {
    let dom = 0; let resto = 0;
    for (const [d, v] of Object.entries(m.dias)) { if (new Date(d + 'T12:00:00Z').getUTCDay() === 0) dom += v.entregues; else resto += v.entregues; }
    l.push(`${m.motorista}: ${m.entregues} entregues (${resto} seg-sáb${dom ? ` + ${dom} domingo` : ''}) = ${brl(m.aPagar)}${m.ajuste ? ` (ajuste ${brl(m.ajuste)})` : ''}${m.falhas ? ` · ${m.falhas} falhas` : ''}${m.semBaixa ? ` · ${m.semBaixa} SEM BAIXA` : ''}`);
  }
  l.push(`Total: ${brl(r.total)}`);
  if (conf && conf.semBaixa.length) l.push(`Atenção: ${conf.semBaixa.length} pacote(s) do sábado sem baixa.`);
  return l.join('\n');
}
function relatorioSemanal(db, dataDir, agora = Date.now(), fetchFn = fetch) {
  const cfgMl = configMl(db); if (!cfgMl.ativo || !cfgMl.relatorio) return false;
  const local = new Date(agora - 3 * 3600_000); const dow = local.getUTCDay(); const hm = local.getUTCHours() * 60 + local.getUTCMinutes();
  const hoje = entregas.hoje(agora);
  let sabado; let tipo;
  if (dow === 6 && hm >= 21 * 60 + 45) { sabado = hoje; tipo = 'sábado'; }
  else if (dow === 0 && hm >= 9 * 60) { sabado = entregas.hoje(agora - 86400_000); tipo = 'conferido'; }
  else return false;
  const chave = `${sabado}:${tipo}`;
  const marca = path.join(dataDir, 'rotas-ml-relatorio.txt');
  let feitos = []; try { feitos = fs.readFileSync(marca, 'utf8').split('\n'); } catch { /* primeiro */ }
  if (feitos.includes(chave)) return false;
  const r = resumo(db, sabado, agora);
  if (!r.motoristas.length) return false;
  fs.writeFileSync(marca, feitos.concat(chave).slice(-20).join('\n'));
  let topico = '';
  try { topico = JSON.parse(fs.readFileSync(path.join(dataDir, 'monitor.json'), 'utf8')).topico || ''; } catch { /* sem monitor */ }
  if (!topico) return false;
  const titulo = tipo === 'sábado' ? 'Pagamento dos motoristas (ML)' : 'Pagamento dos motoristas (ML) · conferido';
  fetchFn(`https://ntfy.sh/${encodeURIComponent(topico)}`, { method: 'POST', headers: { Title: `=?UTF-8?B?${Buffer.from(titulo).toString('base64')}?=`, Tags: 'moneybag' }, body: textoRelatorio(r, tipo === 'conferido' ? conferencia(db, sabado, agora) : null) }).catch(() => {});
  return true;
}


// ---------- Rota de teste (aba Monitoramento) ----------
// Para testar o rastreio sem rota do Mercado Livre: o dono cola endereços (um por linha) e o servidor
// acha cada um no mapa (OpenStreetMap) e cria uma rota igual às do ML, no nome do motorista TESTE AZUL.
// "Apagar teste" tira a rota, os pacotes, as paradas e o entregador criado para ela.
const MOTORISTA_TESTE = 'TESTE AZUL';
const CIDADE_TESTE = { cidade: 'Tobias Barreto', estado: 'Sergipe' };
const esperar = (ms) => new Promise((r) => { setTimeout(r, ms); });
// O nome pode vir antes ou depois do endereço, separado por ";", "|" ou tabulação, ou antes dele com " - " ou ":":
// "Maria Silva; Rua X, 12 - Centro", "Rua X, 12 - Centro | Maria Silva", "Maria Silva - Rua X, 12 - Centro".
const LOGRADOURO = /^(rua|r\.?|avenida|av\.?|travessa|trav\.?|tv\.?|pra[çc]a|p[çc]a\.?|povoado|pov\.?|rodovia|rod\.?|loteamento|lot\.?|conjunto|conj\.?|estrada|beco|largo|s[ií]tio|fazenda|vila|alameda|al\.?)\s/i;
const eEndereco = (s) => LOGRADOURO.test(s) || /^-?\d{1,2}\.\d+\s*[,;]\s*-?\d/.test(s);
function separarNome(linha) {
  const l = String(linha).trim(); if (/^-?\d{1,2}\.\d+\s*[,;]\s*-?\d/.test(l)) return { nome: '', resto: l };
  const p = l.split(/\s*[;|\t]\s*/).filter(Boolean);
  if (p.length > 1) {
    let i = p.findIndex(eEndereco); if (i < 0) i = p.findIndex((x) => /\d/.test(x)); if (i < 0) i = 1;
    const n = i === 0 ? 1 : 0; return { nome: txt(p[n], 60), resto: p.filter((_, k) => k !== n).join(' - ') };
  }
  const m = !eEndereco(l) && l.match(/^([^\d,]{2,60}?)\s*(?:\s-\s|:)\s*(.+)$/);
  return m && eEndereco(m[2]) ? { nome: txt(m[1], 60), resto: m[2] } : { nome: '', resto: l };
}
function linhaTeste(linha) {
  const { nome, resto } = separarNome(linha); const e = enderecoTeste(resto); return { ...e, linha: txt(linha, 200), nome };
}
function enderecoTeste(linha) {
  const l = txt(linha, 200);
  const coord = l.match(/^(-?\d{1,2}\.\d+)\s*[,;]\s*(-?\d{1,3}\.\d+)/);
  if (coord) return { linha: l, lat: Number(coord[1]), lng: Number(coord[2]), bairro: txt(l.slice(coord[0].length).replace(/^[\s,;-]+/, ''), 60) };
  // "Rua X, 123 - Bairro": o bairro vem depois do último " - ".
  const partes = l.split(/\s+-\s+/);
  const bairro = partes.length > 1 ? txt(partes.pop(), 60) : '';
  const rua = partes.join(' - ').replace(/\b(s\/?n|sn)\b/ig, '').replace(/\b(cond|condominio|condomínio|bloco|ap|apto)\b.*$/i, '').replace(/[,\s]+$/, '').trim();
  const expandida = rua.replace(/^R\.?\s+/i, 'Rua ').replace(/^Av\.?\s+/i, 'Avenida ').replace(/\bMons\.?\s+/i, 'Monsenhor ').replace(/\bDr\.?\s+/i, 'Doutor ').replace(/\bPe\.?\s+/i, 'Padre ');
  return { linha: l, rua: expandida, bairro };
}
async function geocodificar(rua, bairro, fetchFn) {
  const tentar = async (q) => {
    const u = new URL('https://nominatim.openstreetmap.org/search');
    for (const [k, v] of Object.entries({ ...q, city: CIDADE_TESTE.cidade, state: CIDADE_TESTE.estado, country: 'Brasil', format: 'json', limit: '1' })) u.searchParams.set(k, v);
    const r = await fetchFn(u, { headers: { 'User-Agent': 'GoBox-painel/1.0 (goboxtobias.com.br)', 'Accept-Language': 'pt-BR' }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return null;
    const j = await r.json(); const x = Array.isArray(j) && j[0];
    return x ? { lat: Number(x.lat), lng: Number(x.lon) } : null;
  };
  const semNumero = rua.replace(/,?\s*\d+\s*$/, '').trim();
  return (await tentar({ street: rua })) || (semNumero !== rua && (await tentar({ street: semNumero }))) || (bairro && (await tentar({ q: `${semNumero}, ${bairro}` }))) || null;
}
// Lista de endereços colados (um por linha) -> pontos no mapa.
async function acharEnderecos(texto, { fetchFn = fetch, pausaMs = 1100 } = {}) {
  const linhas = String(texto || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 60);
  if (!linhas.length) throw Object.assign(new Error('Cole pelo menos um endereço (um por linha).'), { status: 400 });
  const achados = []; const naoAchados = [];
  for (const [i, linha] of linhas.entries()) {
    const e = linhaTeste(linha);
    if (e.lat === undefined) {
      if (i) await esperar(pausaMs); // o OpenStreetMap pede no máximo 1 busca por segundo
      let g = null; try { g = await geocodificar(e.rua, e.bairro, fetchFn); } catch { g = null; }
      if (g) Object.assign(e, g);
    }
    if (Number.isFinite(e.lat) && Number.isFinite(e.lng)) achados.push(e); else naoAchados.push(e.linha);
  }
  if (!achados.length) throw Object.assign(new Error('Nenhum endereço foi encontrado no mapa. Confira os endereços ou use "latitude, longitude".'), { status: 400 });
  return { achados, naoAchados };
}
async function criarRotaTeste(db, b = {}, { fetchFn = fetch, agora = Date.now(), pausaMs = 1100 } = {}) {
  garantir(db);
  const { achados, naoAchados } = await acharEnderecos(b.texto, { fetchFn, pausaMs });
  const routeId = `9${agora}`;
  const paradas = achados.map((e, i) => ({ id: `t${i + 1}`, seq: i + 1, lat: e.lat, lng: e.lng, bairro: e.bairro || '', nome: e.nome || '', unidades: [`${routeId}${String(i + 1).padStart(2, '0')}`] }));
  registrar(db, { dia: entregas.hoje(agora), rotas: [{ routeId, driverName: MOTORISTA_TESTE, status: 'active',
    unidades: paradas.map((p) => ({ id: p.unidades[0], status: 'pending' })), paradas }] }, agora);
  return { motorista: MOTORISTA_TESTE, rota: routeId, paradas: achados.length, comNome: achados.filter((e) => e.nome).length, achados: achados.map(({ linha, lat, lng }) => ({ linha, lat, lng })), naoAchados };
}
function apagarRotaTeste(db) {
  garantir(db);
  const ids = db.prepare('SELECT route_id FROM ml_rotas WHERE motorista = ?').all(MOTORISTA_TESTE).map((r) => r.route_id);
  for (const id of ids) for (const t of ['ml_paradas', 'ml_unidades', 'ml_rotas']) db.prepare(`DELETE FROM ${t} WHERE route_id = ?`).run(id);
  for (const t of ['ml_edicoes', 'ml_informados', 'ml_ajustes', 'ml_pagamentos']) db.prepare(`DELETE FROM ${t} WHERE motorista = ?`).run(MOTORISTA_TESTE);
  const lista = entregas.pessoas(db); const fica = lista.filter((p) => p.ml !== MOTORISTA_TESTE);
  if (fica.length !== lista.length) db.prepare('INSERT INTO financeiro (chave, json) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET json=excluded.json').run('entregas:pessoas', JSON.stringify(fica));
  return { rotas: ids.length, entregadores: lista.length - fica.length };
}

module.exports = { acharEnderecos, MOTORISTA_TESTE, criarRotaTeste, apagarRotaTeste, linhaTeste, motoristas, paradas, limparParadas, limparNomes, retornoMotoristas, pagar, desfazerPagamento, pagoAte, sincronizarPessoas, paraMotorista, editarDia, informarInsucessos, informado, motoristaDoNome, totalMes, edicao, relatorioSemanal, textoRelatorio, garantir, registrar, resumo, conferencia, avisoDiario, configMl, salvarConfigMl, ajustar };
