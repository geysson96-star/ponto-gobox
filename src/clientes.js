'use strict';
// Quem deixou cada pacote na agência (a loja), lido dos portais da Shopee e dos Correios pela extensão.
// Serve só ao painel: busca por loja ou por código num período e gera o relatório em PDF para mandar ao cliente.
// Do destinatário (comprador) não entra nada aqui, e a consulta pública e o robô não leem esta tabela.
const path = require('node:path');
const { normalizeCode } = require('./normalize');
const FONTES = { shopee: 'Shopee', correios: 'Correios', ml: 'Mercado Livre' };
const DIA = 86400_000; const RE_DIA = /^\d{4}-\d{2}-\d{2}$/; const MAX_LINHAS = 5000;
const erro = (m, status = 400) => Object.assign(new Error(m), { status });
// "Lar & Cia  LTDA" e "LAR & CIA ltda" são a mesma loja.
const chaveDe = (n) => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const iso = (v) => { if (v === null || v === undefined || v === '') return null; const d = typeof v === 'number' ? new Date(v < 1e11 ? v * 1000 : v) : new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };
const pronto = new WeakSet();
function garantir(db) {
  if (pronto.has(db)) return; pronto.add(db);
  db.exec(`CREATE TABLE IF NOT EXISTS remetentes (source TEXT NOT NULL, code TEXT NOT NULL, nome TEXT NOT NULL, chave TEXT NOT NULL, recebido_em TEXT, saida_em TEXT, situacao TEXT, em TEXT NOT NULL, PRIMARY KEY (source, code));
    CREATE INDEX IF NOT EXISTS idx_remetentes_chave ON remetentes (chave, recebido_em);`);
}

// itens: [{ c: código, n: loja, r: recebido, s: saída, t: 'na_agencia' | 'enviado' | 'perdido' }]
function registrar(db, { fonte, itens } = {}, agora = Date.now()) {
  if (!['shopee', 'correios'].includes(fonte) || !Array.isArray(itens)) throw erro('Lista inválida.');
  garantir(db); const em = new Date(agora).toISOString(); let n = 0;
  const up = db.prepare(`INSERT INTO remetentes (source, code, nome, chave, recebido_em, saida_em, situacao, em) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(source, code) DO UPDATE SET nome = excluded.nome, chave = excluded.chave, recebido_em = COALESCE(excluded.recebido_em, recebido_em), saida_em = COALESCE(excluded.saida_em, saida_em), situacao = excluded.situacao, em = excluded.em`);
  db.exec('BEGIN');
  try {
    for (const i of itens.slice(0, 5000)) {
      const c = normalizeCode(i && i.c); const nome = String((i && i.n) || '').replace(/\s+/g, ' ').trim().slice(0, 80); const k = chaveDe(nome); if (!c || c.length > 64 || !k) continue;
      up.run(fonte, c, nome, k, iso(i.r), iso(i.s), ['na_agencia', 'enviado', 'perdido'].includes(i.t) ? i.t : null, em); n += 1;
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  if (Math.random() < 0.01) db.prepare('DELETE FROM remetentes WHERE em < ?').run(new Date(agora - 400 * DIA).toISOString()); // guarda pouco mais de um ano
  return { fonte, itens: n };
}

// Lojas que combinam com o que foi digitado (todas as palavras, em qualquer ordem), as que mais deixam pacotes primeiro.
function lojas(db, q, agora = Date.now()) {
  garantir(db); const ps = chaveDe(q).split(' ').filter(Boolean).slice(0, 6); if (!ps.length) return [];
  return db.prepare(`SELECT chave, MAX(nome) nome, COUNT(*) pacotes, MAX(recebido_em) ultimo, GROUP_CONCAT(DISTINCT source) fontes FROM remetentes
    WHERE recebido_em >= ? AND ${ps.map(() => "chave LIKE ? ESCAPE '\\'").join(' AND ')} GROUP BY chave ORDER BY pacotes DESC, nome LIMIT 12`)
    .all(new Date(agora - 120 * DIA).toISOString(), ...ps.map((p) => `%${p}%`)).map((x) => ({ ...x, fontes: x.fontes.split(',') }));
}
// Códigos colados (um por linha, com vírgula, espaço...). Só conta como código o que tem cara de código.
const codigosDe = (t) => [...new Set(String(t || '').split(/[\s,;]+/).map(normalizeCode).filter((c) => /^(?=.*\d{6})[A-Z0-9-]{8,40}$/.test(c)))].slice(0, 500);

const SIT = { na_agencia: 'Na agência', enviado: 'Coletado', perdido: 'Não localizado', retirado: 'Retirado' };
// Situação de agora: a tabela de pacotes manda (é lida a cada poucos minutos); sem ela, vale o que veio junto com a loja.
// "active" só diz que o portal ainda lista o pacote (a Shopee lista os coletados também): quem manda é a situação.
const doPacote = (p) => { const x = p.situacao || (p.active === 1 ? 'na_agencia' : 'saiu'); return x === 'na_agencia' || x === 'retirado' ? x : x === 'outro' && /perdid|lost/i.test(p.rotulo || '') ? 'perdido' : 'enviado'; };
function linha(r, p) {
  const s = r && r.situacao === 'perdido' ? 'perdido' : p ? doPacote(p) : r ? r.situacao || 'enviado' : null;
  return { codigo: (r || p).code, fonte: FONTES[(r || p).source] || (r || p).source, loja: r ? r.nome : null, recebidoEm: (r && r.recebido_em) || (p && p.recebido_em) || null,
    saidaEm: s === 'na_agencia' || s === 'perdido' ? null : (p && p.saida_em) || (r && r.saida_em) || null, situacao: s, situacaoNome: SIT[s] || 'Sem informação', tipo: p ? p.tipo : null };
}
function relatorio(db, b = {}, agora = Date.now()) {
  garantir(db); const codigos = codigosDe(b.codigos); const chave = chaveDe(b.loja); let itens = []; let nome = null; let faltam = []; let de = null; let ate = null;
  const pac = db.prepare('SELECT * FROM packages WHERE source = ? AND code = ?');
  if (codigos.length) {
    for (const c of codigos) {
      const r = db.prepare('SELECT * FROM remetentes WHERE code = ?').get(c); const p = r ? pac.get(r.source, c) : db.prepare('SELECT * FROM packages WHERE code = ? ORDER BY last_updated_at DESC').get(c);
      if (r || p) itens.push(linha(r, p)); else faltam.push(c);
    }
    const ls = [...new Set(itens.map((i) => i.loja).filter(Boolean).map(chaveDe))]; if (ls.length === 1) nome = itens.find((i) => i.loja).loja;
  } else {
    if (!chave) throw erro('Escreva o nome da loja ou os códigos dos pacotes.'); if (!RE_DIA.test(b.de || '') || !RE_DIA.test(b.ate || '') || b.de > b.ate) throw erro('Escolha o período.');
    de = b.de; ate = b.ate; const ini = new Date(`${de}T00:00:00-03:00`).toISOString(); const fim = new Date(Date.parse(`${ate}T00:00:00-03:00`) + DIA).toISOString();
    const rs = db.prepare('SELECT * FROM remetentes WHERE chave = ? AND recebido_em >= ? AND recebido_em < ? ORDER BY recebido_em DESC LIMIT ?').all(chave, ini, fim, MAX_LINHAS + 1);
    if (rs.length > MAX_LINHAS) throw erro('São pacotes demais para um relatório só. Escolha um período menor.');
    itens = rs.map((r) => linha(r, pac.get(r.source, r.code))); const u = db.prepare('SELECT nome FROM remetentes WHERE chave = ? ORDER BY recebido_em DESC LIMIT 1').get(chave); nome = u ? u.nome : String(b.loja).slice(0, 80);
  }
  const conta = (s) => itens.filter((i) => i.situacao === s).length;
  return { loja: nome, de, ate, porCodigo: codigos.length > 0, geradoEm: new Date(agora).toISOString(), itens, faltam,
    totais: { recebidos: itens.length, coletados: conta('enviado') + conta('retirado'), naAgencia: conta('na_agencia'), naoLocalizados: conta('perdido') } };
}

// ---------- PDF ----------
const br = (d) => d.split('-').reverse().join('/');
const quando = (x) => (x ? new Date(x).toLocaleString('pt-BR', { timeZone: 'America/Bahia', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '') : '—');
function pdf(r) {
  const PDF = require('pdfkit'); const pub = path.join(__dirname, '..', 'public'); const f = (n) => path.join(__dirname, 'fontes', `poppins-${n}.ttf`); // em TTF: o pdfkit erra os acentos no WOFF2
  const d = new PDF({ size: 'A4', margins: { top: 40, bottom: 46, left: 40, right: 40 }, bufferPages: true, info: { Title: `Pacotes ${r.loja || ''}`.trim(), Author: 'GoBox' } });
  d.registerFont('n', f(400)); d.registerFont('m', f(500)); d.registerFont('b', f(600));
  const AZUL = '#001866'; const CINZA = '#5A5A60'; const FIO = '#DADADF'; const W = d.page.width - 80; const X = 40; const partes = []; d.on('data', (c) => partes.push(c)); const fim = new Promise((ok, no) => { d.on('end', () => ok(Buffer.concat(partes))); d.on('error', no); });
  const corta = (t, fonte, tam, larg) => { d.font(fonte).fontSize(tam); let s = String(t || ''); if (d.widthOfString(s) <= larg) return s; while (s && d.widthOfString(`${s}…`) > larg) s = s.slice(0, -1); return `${s}…`; };
  const texto = (t, x, y, o = {}) => d.font(o.f || 'n').fontSize(o.t || 9).fillColor(o.c || '#1D1D1F').text(t, x, y, { lineBreak: false, width: o.w, align: o.a });
  d.image(path.join(pub, 'assets', 'wordmark.png'), X, 40, { height: 24 });
  texto('Relatório de pacotes', X, 42, { f: 'm', t: 11, c: CINZA, w: W, a: 'right' });
  d.font('b').fontSize(18).fillColor(AZUL).text(r.loja || 'Consulta por código', X, 82, { width: W }); let y = d.y + 2;
  texto(r.de ? `Pacotes deixados na GoBox de ${br(r.de)} a ${br(r.ate)}` : `${r.itens.length} pacote(s) consultado(s) pelo código`, X, y, { t: 10, c: CINZA }); y += 24;
  const cx = [['Recebidos', r.totais.recebidos], ['Coletados', r.totais.coletados], ['Na agência', r.totais.naAgencia], ...(r.totais.naoLocalizados ? [['Não localizados', r.totais.naoLocalizados]] : [])]; const cw = (W - 10 * (cx.length - 1)) / cx.length;
  cx.forEach(([t, n], i) => { const x = X + i * (cw + 10); d.roundedRect(x, y, cw, 50, 8).lineWidth(0.8).strokeColor(FIO).stroke(); texto(t, x + 12, y + 9, { t: 8.5, c: CINZA }); texto(Number(n).toLocaleString('pt-BR'), x + 12, y + 21, { f: 'b', t: 16, c: AZUL }); }); y += 66;
  const muitas = r.porCodigo && !r.loja; const col = muitas ? [['Código', 118], ['Loja', 142], ['Empresa', 72], ['Recebido', 82], ['Situação', W - 414]] : [['Código', 140], ['Empresa', 95], ['Recebido', 105], ['Situação', W - 340]];
  const topo = () => { d.rect(X, y, W, 20).fill('#EEF1F8'); let x = X; for (const [t, w] of col) { texto(t, x + 8, y + 5, { f: 'b', t: 8.5, c: AZUL }); x += w; } y += 20; }; topo();
  for (const i of r.itens) {
    if (y + 19 > d.page.height - 58) { d.addPage(); y = 40; topo(); }
    const sit = i.situacao === 'enviado' ? `Coletado${i.saidaEm ? ` em ${quando(i.saidaEm)}` : ''}` : i.situacao === 'retirado' ? `Retirado${i.saidaEm ? ` em ${quando(i.saidaEm)}` : ''}` : i.situacao === 'na_agencia' ? 'Na agência, aguardando coleta' : i.situacaoNome;
    const v = muitas ? [i.codigo, i.loja || '—', i.fonte, quando(i.recebidoEm), sit] : [i.codigo, i.fonte, quando(i.recebidoEm), sit]; let x = X;
    v.forEach((t, k) => { const w = col[k][1]; texto(corta(t, k === 0 ? 'm' : 'n', 8.5, w - 12), x + 8, y + 5, { f: k === 0 ? 'm' : 'n', t: 8.5, c: k === v.length - 1 && i.situacao === 'perdido' ? '#B42318' : '#1D1D1F' }); x += w; });
    y += 19; d.moveTo(X, y).lineTo(X + W, y).lineWidth(0.5).strokeColor(FIO).stroke();
  }
  if (!r.itens.length) { texto('Nenhum pacote encontrado neste período.', X + 8, y + 10, { t: 10, c: CINZA }); y += 30; }
  if (r.faltam.length) { const t = `Não encontrados na GoBox: ${r.faltam.join(', ')}`; d.font('n').fontSize(9); const h = d.heightOfString(t, { width: W }); if (y + h + 14 > d.page.height - 58) { d.addPage(); y = 40; } d.fillColor('#B42318').text(t, X, y + 12, { width: W }); }
  const n = d.bufferedPageRange().count;
  for (let p = 0; p < n; p += 1) { d.switchToPage(p); const m = d.page.margins.bottom; d.page.margins.bottom = 0; const yy = d.page.height - 34; texto(`GoBox · Tobias Barreto/SE · goboxtobias.com.br · gerado em ${quando(r.geradoEm)}`, X, yy, { t: 8, c: CINZA }); texto(`${p + 1} de ${n}`, X, yy, { t: 8, c: CINZA, w: W, a: 'right' }); d.page.margins.bottom = m; }
  d.end(); return fim;
}
const arquivo = (r) => `GoBox - ${(r.loja || 'pacotes').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 _-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50) || 'pacotes'}${r.de ? ` ${r.de} a ${r.ate}` : ''}.pdf`;
// Relatório grande: monta o PDF em outra linha de execução, para não parar o site (2 mil pacotes levam 6 s no celular).
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
if (!isMainThread && workerData && workerData.pdfCliente) pdf(workerData.pdfCliente).then((b) => parentPort.postMessage(b));
function pdfEmOutraLinha(r) {
  if (r.itens.length < 60) return pdf(r);
  return new Promise((ok, falha) => { const w = new Worker(__filename, { workerData: { pdfCliente: r } }); let b = null; w.on('message', (m) => { b = Buffer.from(m); }); w.on('error', falha); w.on('exit', () => (b ? ok(b) : falha(new Error('o PDF não terminou')))); });
}

module.exports = { pdfEmOutraLinha, registrar, lojas, relatorio, pdf, arquivo, codigosDe, chaveDe };
