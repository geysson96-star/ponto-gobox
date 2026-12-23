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
// Em qual abinha o pacote fica (mesma regra da tela). Shopee: retirada, falha, parado, perdido.
// Mercado Livre: reportar, nova (voltou da rota), distribuir, retirada, parado, perdido.
function categoria(fonte, i) {
  const t = `${i.status || ''} ${i.statusPortal || ''}`;
  if (i.perdidoEm || /perda oficial|perdid|lost/i.test(t)) return 'perdido';
  if (fonte === 'shopee') {
    if (i.tipo === 'retirada') return 'retirada';
    if (/falha na coleta|tentativa de coleta|fail|retry/i.test(t)) return 'falha';
    return 'parado';
  }
  if (/reportar/i.test(i.status || '')) return 'reportar';
  // Só Delivery Cell volta para rota (nova tentativa), até o ML dar o prazo por vencido; vencido vai
  // para a coleta do ML. Insucesso de NEx e devoluções aguardam a coleta do ML.
  if (i.tipo === 'delivery' && /prazo vencido|expired/i.test(`${i.status || ''} ${i.detalhe || ''}`)) return 'coleta';
  if (i.tipo === 'delivery' && /falha na entrega|voltou da rota/i.test(i.status || '')) return 'nova';
  // O Places separa assim: "on_time" ainda pode ir para rota; "found" (passou do dia) ele espera na coleta.
  if (i.tipo === 'delivery') return /\/ found$/.test(i.detalhe || '') ? 'coleta' : 'distribuir';
  if (i.tipo === 'retirada' && /cancel/i.test(`${i.status || ''} ${i.detalhe || ''}`)) return 'coleta';
  if (i.tipo === 'retirada') return /vencid|expired/i.test(`${i.status || ''} ${i.detalhe || ''}`) ? 'retirada' : 'compradores';
  return 'coleta';
}

function garantirHist(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS atencao_hist (id INTEGER PRIMARY KEY, fonte TEXT NOT NULL, codigo TEXT NOT NULL, categoria TEXT, status TEXT, tipo TEXT,
      cliente TEXT, entrou_em TEXT NOT NULL, visto_em TEXT, saiu_em TEXT, como TEXT);
    CREATE INDEX IF NOT EXISTS idx_atencao_hist_aberto ON atencao_hist (fonte, codigo, saiu_em);`);
  try { db.exec('ALTER TABLE atencao_marcas ADD COLUMN resolvido_em TEXT'); } catch { /* já existe */ }
  try { db.exec('ALTER TABLE atencao_marcas ADD COLUMN resolvido_status TEXT'); } catch { /* já existe */ }
}
function fecharHist(db, fonte, codigo, como, em) {
  db.prepare('UPDATE atencao_hist SET saiu_em = ?, como = ? WHERE fonte = ? AND codigo = ? AND saiu_em IS NULL').run(em, como, fonte, codigo);
}

// "Já resolvido": some da lista enquanto o status no portal continuar o mesmo; fica no histórico.
function resolver(db, { fonte, codigo, resolvido = true } = {}, agora = Date.now()) {
  garantirMarcas(db); garantirHist(db);
  if (!FONTES.has(fonte) || !/^[\w-]{4,40}$/.test(String(codigo || ''))) throw Object.assign(new Error('Pacote inválido.'), { status: 400 });
  const em = new Date(agora).toISOString();
  if (resolvido) {
    const atual = db.prepare('SELECT status FROM atencao WHERE fonte = ? AND codigo = ?').get(fonte, String(codigo));
    db.prepare(`INSERT INTO atencao_marcas (fonte, codigo, perdido_em, resolvido_em, resolvido_status) VALUES (?, ?, '', ?, ?)
      ON CONFLICT(fonte, codigo) DO UPDATE SET resolvido_em = excluded.resolvido_em, resolvido_status = excluded.resolvido_status`).run(fonte, String(codigo), em, atual ? atual.status : null);
    fecharHist(db, fonte, String(codigo), 'resolvido no painel', em);
  } else {
    db.prepare('UPDATE atencao_marcas SET resolvido_em = NULL, resolvido_status = NULL WHERE fonte = ? AND codigo = ?').run(fonte, String(codigo));
  }
  return { ok: true };
}

// Marcar/desmarcar um pacote como perdido (decisão do dono, no painel).
function marcarPerdido(db, { fonte, codigo, perdido = true } = {}, agora = Date.now()) {
  garantirMarcas(db);
  if (!FONTES.has(fonte) || !/^[\w-]{4,40}$/.test(String(codigo || ''))) throw Object.assign(new Error('Pacote inválido.'), { status: 400 });
  garantirHist(db);
  const em = new Date(agora).toISOString();
  if (perdido) {
    db.prepare(`INSERT INTO atencao_marcas (fonte, codigo, perdido_em) VALUES (?, ?, ?) ON CONFLICT(fonte, codigo) DO UPDATE SET perdido_em = excluded.perdido_em`).run(fonte, String(codigo), em);
    db.prepare("UPDATE atencao_hist SET categoria = 'perdido' WHERE fonte = ? AND codigo = ? AND saiu_em IS NULL").run(fonte, String(codigo));
    if (!db.prepare('SELECT 1 FROM atencao_hist WHERE fonte = ? AND codigo = ? AND saiu_em IS NULL').get(fonte, String(codigo))) {
      db.prepare("INSERT INTO atencao_hist (fonte, codigo, categoria, status, entrou_em, visto_em) VALUES (?, ?, 'perdido', 'Marcado como perdido', ?, ?)").run(fonte, String(codigo), em, em);
    }
  } else {
    db.prepare("UPDATE atencao_marcas SET perdido_em = '' WHERE fonte = ? AND codigo = ?").run(fonte, String(codigo));
  }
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
  garantirHist(db);
  const antes = new Map(db.prepare('SELECT * FROM atencao WHERE fonte = ?').all(fonte).map((l) => [l.codigo, l]));
  const agoraNa = new Set();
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
      agoraNa.add(codigo);
      // Histórico: abre quando entra, atualiza status/abinha enquanto continua.
      const cat = categoria(fonte, { status: traduzir(txt(it.status, 80)), statusPortal: txt(it.status, 80), tipo: txt(it.tipo, 20), detalhe: txt(it.detalhe, 120) });
      const aberto = db.prepare('SELECT id FROM atencao_hist WHERE fonte = ? AND codigo = ? AND saiu_em IS NULL').get(fonte, codigo);
      if (aberto) db.prepare('UPDATE atencao_hist SET categoria = CASE WHEN categoria = \'perdido\' THEN categoria ELSE ? END, status = ?, visto_em = ? WHERE id = ?').run(cat, txt(it.status, 80), em, aberto.id);
      else db.prepare('INSERT INTO atencao_hist (fonte, codigo, categoria, status, tipo, cliente, entrou_em, visto_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(fonte, codigo, cat, txt(it.status, 80), txt(it.tipo, 20), txt(it.cliente, 60), rec || em, em);
    }
    // Saiu da lista do portal = resolvido sozinho (retirado, devolvido, coletado, entregue…).
    for (const [codigo, l] of antes) if (!agoraNa.has(codigo)) fecharHist(db, fonte, codigo, `saiu do portal (${traduzir(l.status) || 'sem status'})`, em);
    db.exec('COMMIT');
    return { fonte, itens: n };
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function listar(db, agora = Date.now()) {
  garantir(db); garantirMarcas(db);
  const linhas = db.prepare('SELECT * FROM atencao').all();
  garantirHist(db);
  const linhasMarcas = db.prepare('SELECT * FROM atencao_marcas').all();
  const marcas = new Map(linhasMarcas.filter((m) => m.perdido_em && Date.parse(m.perdido_em) > agora - 30 * DIA).map((m) => [`${m.fonte}|${m.codigo}`, m.perdido_em]));
  const resolvidos = new Map(linhasMarcas.filter((m) => m.resolvido_em).map((m) => [`${m.fonte}|${m.codigo}`, m]));
  const out = { shopee: [], ml: [], correios: [], atualizado: {} };
  for (const l of linhas) {
    const r = resolvidos.get(`${l.fonte}|${l.codigo}`);
    if (r && (r.resolvido_status || null) === (l.status || null)) continue; // marcado como resolvido e nada mudou
    const dias = l.recebido_em ? Math.floor((agora - Date.parse(l.recebido_em)) / DIA) : null;
    const status = traduzir(l.status);
    out[l.fonte].push({ codigo: l.codigo, status, statusPortal: l.status, detalhe: l.detalhe, tipo: l.tipo, recebidoEm: l.recebido_em, ultimoEm: l.ultimo_em, cliente: l.cliente, telefone: l.telefone, local: l.local, dias, perdidoEm: marcas.get(`${l.fonte}|${l.codigo}`) || null, perdidoManual: marcas.has(`${l.fonte}|${l.codigo}`), problema: Boolean(l.problema) || /fail|retry|lost|exception|intercept|perdid|falha/i.test(l.status || '') });
    if (!out.atualizado[l.fonte] || l.atualizado_em > out.atualizado[l.fonte]) out.atualizado[l.fonte] = l.atualizado_em;
  }
  for (const f of ['shopee', 'ml', 'correios']) { for (const i of out[f]) { i.categoria = categoria(f, i); if (i.categoria === 'coleta' && /^Para distribuir/.test(i.status || '')) i.status = 'Aguardando a coleta do ML'; } out[f].sort((a, b) => (b.dias ?? -1) - (a.dias ?? -1)); }
  // Marcados como perdidos que já saíram da lista do portal continuam aparecendo.
  const presentes = new Set(linhas.map((l) => `${l.fonte}|${l.codigo}`));
  for (const [k, em] of marcas) if (!presentes.has(k)) { const [f, c] = k.split('|'); if (out[f]) out[f].push({ codigo: c, status: 'Marcado como perdido', perdidoEm: em, perdidoManual: true, categoria: 'perdido', dias: null, problema: true, foraDoPortal: true }); }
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

// Relatório de pacotes de um período: o que entrou e saiu da agência e o que passou pela Atenção.
const NOMES_CAT = { compradores: 'Para compradores', retirada: 'Retirada vencida', falha: 'Falha na coleta', parado: 'Parados', coleta: 'Para coleta do ML', perdido: 'Perdidos', reportar: 'Reportar (vencidos)', nova: 'Nova tentativa', distribuir: 'Para distribuir' };
// Índices para o relatório não varrer os ~100 mil pacotes a cada consulta.
let indicesFeitos = null;
function garantirIndicesRelatorio(db) {
  if (indicesFeitos === db) return;
  try {
    db.exec(`CREATE INDEX IF NOT EXISTS idx_pk_rel_entrada ON packages (source, COALESCE(recebido_em, first_seen_at), tipo, volume);
      CREATE INDEX IF NOT EXISTS idx_pk_rel_entrada_dia ON packages (COALESCE(recebido_em, first_seen_at), source, volume);
      CREATE INDEX IF NOT EXISTS idx_pk_rel_saida ON packages (source, saida_em, tipo);
      CREATE INDEX IF NOT EXISTS idx_pk_rel_saida_dia ON packages (saida_em, source);
      CREATE INDEX IF NOT EXISTS idx_atencao_hist_entrou ON atencao_hist (fonte, entrou_em);`);
    indicesFeitos = db;
  } catch { /* sem tabela de pacotes (testes) */ }
}

// Horários de pico: a que horas os pacotes chegam na agência (por empresa) e a que horas os compradores
// vêm retirar, no horário da Bahia, e o movimento por dia da semana. Só conta quem tem hora de verdade
// (recebido_em vindo do portal), não a hora em que o sistema viu o pacote.
const DIAS_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
function picos(db, ini, fim) {
  const horas = Array.from({ length: 24 }, (_, h) => ({ h, shopee: 0, ml: 0, correios: 0, total: 0, retiradas: 0 }));
  const semana = DIAS_SEMANA.map((nome, d) => ({ d, nome, entraram: 0, retiradas: 0, dias: 0 }));
  try {
    for (const r of db.prepare(`SELECT source AS f, CAST(strftime('%H', datetime(recebido_em, '-3 hours')) AS INTEGER) AS h,
        CAST(strftime('%w', datetime(recebido_em, '-3 hours')) AS INTEGER) AS w, COUNT(*) AS n FROM packages
        WHERE recebido_em >= ? AND recebido_em < ? AND (volume IS NULL OR volume = 'shipment') GROUP BY 1, 2, 3`).all(ini, fim)) {
      if (r.h === null || !horas[r.h]) continue;
      if (horas[r.h][r.f] !== undefined) horas[r.h][r.f] += r.n;
      horas[r.h].total += r.n; semana[r.w].entraram += r.n;
    }
    for (const r of db.prepare(`SELECT CAST(strftime('%H', datetime(saida_em, '-3 hours')) AS INTEGER) AS h,
        CAST(strftime('%w', datetime(saida_em, '-3 hours')) AS INTEGER) AS w, COUNT(*) AS n FROM packages
        WHERE tipo = 'retirada' AND situacao = 'retirado' AND saida_em >= ? AND saida_em < ? GROUP BY 1, 2`).all(ini, fim)) {
      if (r.h === null || !horas[r.h]) continue;
      horas[r.h].retiradas += r.n; semana[r.w].retiradas += r.n;
    }
  } catch { /* sem tabela de pacotes */ }
  // Quantas vezes cada dia da semana aparece no período (para a média).
  for (let t = Date.parse(ini); t < Date.parse(fim); t += DIA) semana[new Date(t - 3 * 3600_000 + 12 * 3600_000).getUTCDay()].dias += 1;
  for (const w of semana) { w.mediaEntraram = w.dias ? Math.round(w.entraram / w.dias) : 0; w.mediaRetiradas = w.dias ? Math.round(w.retiradas / w.dias) : 0; }
  const balcao = (x) => x.total + x.retiradas;
  const top = [...horas].filter((x) => balcao(x) > 0).sort((a, b) => balcao(b) - balcao(a)).slice(0, 3).map((x) => x.h);
  const topEmp = {};
  for (const f of ['shopee', 'ml', 'correios']) { const m = [...horas].sort((a, b) => b[f] - a[f])[0]; topEmp[f] = m && m[f] ? m.h : null; }
  const topRet = [...horas].sort((a, b) => b.retiradas - a.retiradas)[0];
  const diaForte = [...semana].sort((a, b) => (b.mediaEntraram + b.mediaRetiradas) - (a.mediaEntraram + a.mediaRetiradas))[0];
  return { horas, semana, top, porEmpresa: topEmp, retiradas: topRet && topRet.retiradas ? topRet.h : null, diaMaisForte: diaForte && (diaForte.entraram || diaForte.retiradas) ? diaForte.nome : null };
}

function relatorio(db, de, ate) {
  garantir(db); garantirMarcas(db); garantirHist(db); garantirIndicesRelatorio(db);
  const ini = new Date(`${de}T00:00:00-03:00`).toISOString();
  const fim = new Date(Date.parse(`${ate}T00:00:00-03:00`) + DIA).toISOString();
  const empresas = {};
  const nomeEmp = { shopee: 'Shopee', ml: 'Mercado Livre', correios: 'Correios' };
  for (const f of ['shopee', 'ml', 'correios']) {
    const e = empresas[f] = { nome: nomeEmp[f], entraram: {}, sairam: {}, atencao: {} };
    try {
      for (const r of db.prepare(`SELECT COALESCE(tipo, 'outro') AS tipo, COUNT(*) AS n FROM packages WHERE source = ? AND COALESCE(recebido_em, first_seen_at) >= ? AND COALESCE(recebido_em, first_seen_at) < ? AND (volume IS NULL OR volume = 'shipment') GROUP BY 1`).all(f, ini, fim)) e.entraram[r.tipo] = r.n;
      for (const r of db.prepare(`SELECT COALESCE(tipo, 'outro') AS tipo, COUNT(*) AS n FROM packages WHERE source = ? AND saida_em >= ? AND saida_em < ? GROUP BY 1`).all(f, ini, fim)) e.sairam[r.tipo] = r.n;
    } catch { /* sem tabela de pacotes */ }
    for (const r of db.prepare(`SELECT categoria, COUNT(*) AS entraram, SUM(CASE WHEN saiu_em IS NOT NULL AND saiu_em < ? THEN 1 ELSE 0 END) AS resolvidos,
        SUM(CASE WHEN como = 'resolvido no painel' AND saiu_em < ? THEN 1 ELSE 0 END) AS manual FROM atencao_hist
        WHERE fonte = ? AND entrou_em >= ? AND entrou_em < ? GROUP BY categoria`).all(fim, fim, f, ini, fim)) {
      e.atencao[r.categoria || 'outro'] = { nome: NOMES_CAT[r.categoria] || r.categoria, entraram: r.entraram, resolvidos: r.resolvidos, noPainel: r.manual, abertos: r.entraram - r.resolvidos };
    }
    e.perdidos = db.prepare("SELECT codigo, status, entrou_em, saiu_em, como FROM atencao_hist WHERE fonte = ? AND categoria = 'perdido' AND entrou_em >= ? AND entrou_em < ? ORDER BY entrou_em").all(f, ini, fim);
  }
  // Série dia a dia (ou mês a mês em períodos de mais de 62 dias): entraram e saíram por empresa.
  const dias = Math.round((Date.parse(fim) - Date.parse(ini)) / DIA);
  const porMes = dias > 62;
  const serie = {};
  // Uma contagem por dia (ou por mês) usando os índices, em vez de calcular a data de cada pacote.
  const faixas = [];
  if (porMes) {
    let [y, m] = de.split('-').map(Number);
    const [yf, mf] = ate.split('-').map(Number);
    while (y < yf || (y === yf && m <= mf)) {
      const k = `${y}-${String(m).padStart(2, '0')}`;
      const ny = m === 12 ? y + 1 : y; const nm = m === 12 ? 1 : m + 1;
      const a0 = new Date(`${k}-01T00:00:00-03:00`).toISOString();
      const a1 = new Date(`${ny}-${String(nm).padStart(2, '0')}-01T00:00:00-03:00`).toISOString();
      faixas.push([k, a0 < ini ? ini : a0, a1 > fim ? fim : a1]);
      y = ny; m = nm;
    }
  } else {
    for (let t = Date.parse(ini); t < Date.parse(fim); t += DIA) faixas.push([new Date(t - 3 * 3600_000).toISOString().slice(0, 10), new Date(t).toISOString(), new Date(t + DIA).toISOString()]);
  }
  try {
    const qEnt = db.prepare(`SELECT source AS f, COUNT(*) AS n FROM packages WHERE COALESCE(recebido_em, first_seen_at) >= ? AND COALESCE(recebido_em, first_seen_at) < ? AND (volume IS NULL OR volume = 'shipment') GROUP BY 1`);
    const qSai = db.prepare('SELECT source AS f, COUNT(*) AS n FROM packages WHERE saida_em >= ? AND saida_em < ? GROUP BY 1');
    for (const [k, a0, a1] of faixas) {
      for (const r of qEnt.all(a0, a1)) (serie[k] = serie[k] || {})[r.f] = { ...(serie[k][r.f] || {}), entraram: r.n };
      for (const r of qSai.all(a0, a1)) (serie[k] = serie[k] || {})[r.f] = { ...(serie[k][r.f] || {}), sairam: r.n };
    }
  } catch { /* sem tabela de pacotes */ }
  return { de, ate, empresas, porMes, picos: picos(db, ini, fim), serie: Object.keys(serie).sort().map((k) => ({ k, ...serie[k] })) };
}

module.exports = { garantir, registrar, listar, retornoMl, marcarPerdido, resolver, relatorio, picos, categoria };
