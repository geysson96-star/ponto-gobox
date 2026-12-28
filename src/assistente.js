'use strict';
// Assistente da GoBox: responde perguntas sobre a empresa com os dados reais do site
// (faturamento, projeção, análise, entregas, sacas, pacotes na agência, notas) e com a
// "memória da empresa": um diário que se escreve sozinho com o que o administrador muda
// no painel, mais o que ele pedir para lembrar ("lembre que...").
//
// O texto é gerado pelo Gemini (GEMINI_API_KEY no .env do servidor). A chave nunca vai
// para o navegador. Tudo fica na tabela "financeiro" (chaves "assist:*"), salva no Firebase.

const crypto = require('node:crypto');
const eventos = require('./eventos');

const CHAVE_MEMORIA = 'assist:memoria';
const CHAVE_DIARIO = 'assist:diario';
const MAX_MEMORIA = 500;
const MAX_DIARIO = 400;
const FUSO = 'America/Bahia';

function garantir(db) { db.exec('CREATE TABLE IF NOT EXISTS financeiro (chave TEXT PRIMARY KEY, json TEXT NOT NULL)'); }
function ler(db, chave, padrao) {
  garantir(db);
  const r = db.prepare('SELECT json FROM financeiro WHERE chave = ?').get(chave);
  if (!r) return padrao;
  try { return JSON.parse(r.json); } catch { return padrao; }
}
function gravar(db, chave, valor) {
  garantir(db);
  db.prepare(`INSERT INTO financeiro (chave, json) VALUES (?, ?)
              ON CONFLICT(chave) DO UPDATE SET json = excluded.json`).run(chave, JSON.stringify(valor));
  eventos.emit('estado');
}
const texto = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);
const quando = (iso) => new Date(iso).toLocaleString('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

// ---------- memória (o que o dono pediu para lembrar) ----------
function memoria(db) { return ler(db, CHAVE_MEMORIA, []); }
function lembrar(db, t, origem = 'voce') {
  const fato = texto(t, 500);
  if (fato.length < 3) throw Object.assign(new Error('Escreva o que devo lembrar.'), { status: 400 });
  const lista = memoria(db);
  if (lista.some((x) => x.texto.toLowerCase() === fato.toLowerCase())) return lista;
  lista.push({ id: crypto.randomUUID(), texto: fato, em: new Date().toISOString(), origem });
  gravar(db, CHAVE_MEMORIA, lista.slice(-MAX_MEMORIA));
  return memoria(db);
}
function esquecer(db, id) {
  const lista = memoria(db);
  const nova = lista.filter((x) => x.id !== id);
  if (nova.length === lista.length) throw Object.assign(new Error('Item não encontrado.'), { status: 404 });
  gravar(db, CHAVE_MEMORIA, nova);
  return nova;
}

// ---------- diário (o que foi mudado no painel, escrito sozinho) ----------
function diario(db) { return ler(db, CHAVE_DIARIO, []); }
function registrar(db, t, agora = Date.now()) {
  const linha = texto(t, 200);
  if (!linha) return;
  const lista = diario(db);
  const ult = lista[lista.length - 1];
  // A mesma ação repetida em sequência (ex.: digitar vários valores) vira uma linha só.
  if (ult && ult.texto === linha && agora - Date.parse(ult.em) < 10 * 60_000) { ult.em = new Date(agora).toISOString(); ult.vezes = (ult.vezes || 1) + 1; }
  else lista.push({ texto: linha, em: new Date(agora).toISOString() });
  gravar(db, CHAVE_DIARIO, lista.slice(-MAX_DIARIO));
}
// Descrição legível de cada alteração do painel (sem guardar valores sensíveis).
const ACOES = [
  [/^\/financeiro\/(\d{4}-\d{2})\/ajustes/, (m) => `Ajustou as contagens do faturamento de ${m[1]}`],
  [/^\/financeiro\/(\d{4}-\d{2})\/descontar-entregas/, (m, b) => `${b && b.ligado ? 'Ligou' : 'Desligou'} o desconto dos entregadores no faturamento (${m[1]})`],
  [/^\/financeiro\/(\d{4}-\d{2})\/estimado/, (m) => `Mudou o recebimento estimado no faturamento de ${m[1]}`],
  [/^\/financeiro\/(\d{4}-\d{2})\/medalha/, (m, b) => `Mudou a medalha da Shopee de ${m[1]}${b && b.medalha ? ` para ${texto(b.medalha, 20)}` : ''}`],
  [/^\/entregas\/config/, (m, b) => `Mudou o valor por pacote dos entregadores${b && b.valorPacote ? ` (seg–sáb R$ ${texto(b.valorPacote, 10)})` : ''}${b && b.valorDomingo ? ` (domingo R$ ${texto(b.valorDomingo, 10)})` : ''}`],
  [/^\/entregas\/pessoas\/[^/]+\/link/, () => 'Gerou um link novo para um entregador'],
  [/^\/entregas\/pessoas$/, (m, b) => `Cadastrou o entregador ${texto(b && b.nome, 60)}`],
  [/^\/entregas\/pessoas\//, () => 'Alterou um entregador da rota'],
  [/^\/entregas\/pago/, (m, b) => `${b && b.pago ? 'Marcou como pago' : 'Desfez o pagamento de'} um entregador na semana de ${texto(b && b.semana, 10)}`],
  [/^\/contabilidade\/salarios/, () => 'Alterou o salário ou a carga horária de um funcionário'],
  [/^\/contabilidade\/contracheques\/([^/]+)/, (m) => `Editou um contracheque da quinzena ${m[1]}`],
  [/^\/contabilidade\/notas/, () => 'Registrou ou alterou uma nota fiscal'],
  [/^\/contabilidade\/modelos/, () => 'Alterou o modelo de emissão de nota de uma empresa'],
  [/^\/sacas\/config/, () => 'Mudou a configuração dos avisos de sacas'],
  [/^\/sacas\//, () => 'Reenviou um aviso de saca'],
  [/^\/entregadores\/config/, () => 'Mudou os serviços e valores da página de entregadores'],
  [/^\/entregadores\//, () => 'Atualizou um cadastro de entregador'],
  [/^\/fretes/, () => 'Mudou a cotação de fretes'],
  [/^\/site/, () => 'Mudou os ajustes do site'],
  [/^\/equipe|^\/acesso-equipe/, () => 'Mudou o acesso dos funcionários'],
  [/^\/assistente/, () => null],
  [/^\/(login|logout)/, () => null]
];
function descrever(caminho, corpo) {
  for (const [re, fn] of ACOES) { const m = re.exec(caminho); if (m) return fn(m, corpo || {}); }
  return `Alteração no painel (${caminho.split('/').filter(Boolean).slice(0, 2).join(' › ')})`;
}
// Middleware do painel: registra no diário cada alteração que deu certo.
function middlewareDiario(db) {
  return (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    res.on('finish', () => {
      if (res.statusCode >= 400) return;
      try { const d = descrever(req.path, req.body); if (d) registrar(db, d); } catch { /* diário é opcional */ }
    });
    return next();
  };
}

// ---------- contexto com os dados do site ----------
function contexto(db, fontes) {
  const partes = {};
  const tentar = (nome, fn) => { try { partes[nome] = fn(); } catch (e) { partes[nome] = { erro: e.message }; } };
  const financeiro = require('./financeiro');
  const entregas = require('./entregas');
  tentar('agora', () => quando(Date.now()));
  tentar('faturamentoMesAtual', () => {
    const r = financeiro.resumo(db);
    return { mes: r.mes, total: r.total, pacotes: r.pacotes, shopee: r.shopee.total, mercadoLivre: r.ml.total, correios: r.correios.total,
      quinzenasMl: { q1: r.ml.q1.total, q2: r.ml.q2.total }, entregadores: r.entregadores, liquidoDepoisDosEntregadores: r.liquido };
  });
  tentar('analise12Meses', () => {
    const a = financeiro.analise(db);
    return { meses: a.meses.map((m) => ({ mes: m.mes, total: m.total, empresas: m.empresas, mediaDia: m.mediaDia, emAndamento: m.emAndamento, projecaoFimDoMes: m.projecao })),
      mediaPorDiaDaSemana: a.semana.map((w) => ({ dia: w.nome, media: w.media, dias: w.dias })),
      melhorDiaDaSemana: a.melhorDia && a.melhorDia.nome, piorDiaDaSemana: a.piorDia && a.piorDia.nome,
      melhorMes: a.melhorMes && a.melhorMes.mes, piorMes: a.piorMes && a.piorMes.mes, mudancasUltimoMes: a.mudancas, participacao12Meses: a.participacao };
  });
  tentar('diaADiaMesAtual', () => financeiro.diaADia(db).dias.filter((d) => d.total || d.entraram).map((d) => ({ dia: d.dia, ganho: d.total, entraram: d.entraram, sairam: d.sairam })));
  tentar('entregasSemana', () => {
    const s = entregas.resumo(db);
    return { semana: s.semana, valores: s.config, porEntregador: s.linhas.map((l) => ({ nome: l.nome, levou: l.levou, entregues: l.entregues, voltaram: l.voltaram, emRota: l.emRota, aPagar: l.aPagar, pagoEm: l.pagoEm })),
      total: s.total, conferenciaHoje: { ...s.conferencia, semEntregador: s.conferencia.semEntregador.length, naoEncontrados: s.conferencia.naoEncontrados.length, voltaram: s.conferencia.voltaram.length } };
  });
  tentar('horariosDePicoUltimos30Dias', () => {
    const fim = new Date(); const ini = new Date(fim.getTime() - 30 * 86400_000);
    const p = require('./atencao').picos(db, ini.toISOString(), fim.toISOString());
    return { horasMaisMovimentadasNoBalcao: p.top.map((h) => `${h}h`), picoPorEmpresa: Object.fromEntries(Object.entries(p.porEmpresa).map(([k, h]) => [k, h === null ? null : `${h}h`])),
      picoDasRetiradas: p.retiradas === null ? null : `${p.retiradas}h`, diaDaSemanaMaisForte: p.diaMaisForte,
      porHora: p.horas.filter((x) => x.total || x.retiradas).map((x) => ({ hora: `${x.h}h`, chegaram: x.total, shopee: x.shopee, mercadoLivre: x.ml, correios: x.correios, retiradas: x.retiradas })),
      mediaPorDiaDaSemana: p.semana.map((w) => ({ dia: w.nome, chegam: w.mediaEntraram, retiradas: w.mediaRetiradas })) };
  });
  tentar('pacotesNaAgencia', () => Object.fromEntries(db.prepare('SELECT source, COUNT(*) n FROM packages WHERE active = 1 GROUP BY source').all().map((r) => [r.source, r.n])));
  tentar('portais', () => (fontes ? fontes() : []).map((f) => ({ nome: f.name, situacao: f.state, ultimaLeitura: f.lastSuccessAt })));
  tentar('sacasHoje', () => {
    const s = require('./sacas').resumo(db);
    return { envios: s.envios.length, avisos: s.avisos.map((a) => ({ situacao: a.situacao, criadoEm: a.criadoEm })), envioDeMensagensLigado: Boolean(s.config.ativo) };
  });
  tentar('notasFiscaisMesPassado', () => {
    const c = require('./contabilidade');
    const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1);
    return c.totaisMes(db, d.toISOString().slice(0, 7));
  });
  return partes;
}

// ---------- conversa ----------
const INSTRUCOES = `Você é o assistente pessoal do Geysson, dono da GoBox (agência de pacotes em Tobias Barreto/SE: ponto Shopee SPX, Mercado Livre Places/Delivery e Correios).
Responda sempre em português do Brasil, curto e direto, como numa conversa por voz: frases simples, sem tabelas e sem markdown, valores em reais por extenso quando ajudar (ex.: "mil e duzentos reais").
Use SOMENTE os dados do bloco DADOS e a MEMÓRIA abaixo para falar da empresa. Se um dado não estiver lá, diga que ainda não tem essa informação; nunca invente números.
Projeções são estimativas: deixe claro quando for projeção.
Se ele pedir para você lembrar de algo (ex.: "lembra que...", "anota que..."), confirme e escreva no fim da resposta uma linha exatamente assim: [[LEMBRAR: o fato, em uma frase]].
Para perguntas que não são da empresa, responda normalmente com seu conhecimento geral.`;

let modeloQueFunciona = null;
async function perguntar(db, { pergunta, historico }, opcoes = {}) {
  const q = texto(pergunta, 2000);
  if (!q) throw Object.assign(new Error('Faça uma pergunta.'), { status: 400 });
  const chave = process.env.GEMINI_API_KEY;
  if (!chave) throw Object.assign(new Error('O assistente ainda não tem a chave do Gemini. Rode no celular: bash scripts/configurar-assistente-s23.sh'), { status: 503 });
  // Modelos em ordem: o do .env, o atual recomendado e reservas. Se o Google desligar um
  // (erro 404), tenta o próximo e passa a usar o que funcionou.
  const modelos = [...new Set([process.env.GEMINI_MODELO, modeloQueFunciona, 'gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-lite-latest', 'gemini-flash-latest'].filter(Boolean))];
  const base = process.env.GEMINI_URL || 'https://generativelanguage.googleapis.com';
  const mem = memoria(db).map((m) => `- ${m.texto} (${quando(m.em)})`).join('\n') || '(vazia)';
  const dia = diario(db).slice(-80).map((d) => `- ${quando(d.em)}: ${d.texto}${d.vezes ? ` (${d.vezes}x)` : ''}`).join('\n') || '(vazio)';
  const dados = JSON.stringify(contexto(db, opcoes.fontes));
  const sistema = `${INSTRUCOES}\n\nMEMÓRIA (o que o Geysson pediu para lembrar):\n${mem}\n\nDIÁRIO (alterações recentes no painel):\n${dia}\n\nDADOS (atualizados agora, valores em R$):\n${dados}`;
  const hist = (Array.isArray(historico) ? historico : []).slice(-12)
    .map((h) => ({ role: h.de === 'assistente' ? 'model' : 'user', parts: [{ text: texto(h.texto, 2000) }] }))
    .filter((h) => h.parts[0].text);
  const corpo = { systemInstruction: { parts: [{ text: sistema }] }, contents: [...hist, { role: 'user', parts: [{ text: q }] }], generationConfig: { temperature: 0.4, maxOutputTokens: 1024 } };
  let r; let d = {};
  for (const modelo of modelos) {
    r = await (opcoes.fetch || fetch)(`${base}/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': chave }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(45_000)
    });
    d = await r.json().catch(() => ({}));
    if (r.status !== 404) { if (r.ok) modeloQueFunciona = modelo; break; }
  }
  if (!r.ok) throw Object.assign(new Error(`O Gemini recusou a pergunta (${r.status}${d.error && d.error.message ? `: ${String(d.error.message).slice(0, 120)}` : ''}).`), { status: 502 });
  let resposta = ((d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || []).map((p) => p.text || '').join('').trim();
  if (!resposta) throw Object.assign(new Error('O Gemini não respondeu. Tente de novo.'), { status: 502 });
  const lembrados = [];
  resposta = resposta.replace(/\[\[LEMBRAR:\s*([^\]]+)\]\]/g, (_, fato) => { lembrados.push(fato.trim()); return ''; }).trim();
  for (const f of lembrados) { try { lembrar(db, f, 'conversa'); } catch { /* fato vazio */ } }
  return { resposta, lembrados };
}

// ---------- voz (Gemini TTS) ----------
// Gera a fala da resposta com uma voz neural do Gemini. O áudio volta como PCM 16 bits;
// aqui vira WAV e fica guardado por 5 minutos para o navegador tocar pelo próprio site.
const VOZES = ['Kore', 'Aoede', 'Leda', 'Zephyr', 'Puck', 'Charon', 'Fenrir', 'Orus'];
const audios = new Map();
// Tira o chiado do fim (e do começo) da fala: corta o trecho final só com ruído baixo e faz
// um fade-out curto, para o áudio terminar em silêncio.
function limparPcm(pcm, taxa = 24000) {
  let b = pcm.length % 2 ? pcm.subarray(0, pcm.length - 1) : pcm;
  const n = b.length / 2;
  const amostra = (i) => b.readInt16LE(i * 2);
  const janela = Math.round(taxa * 0.02); // 20 ms
  const forte = (ini) => { let m = 0; for (let i = ini; i < Math.min(n, ini + janela); i += 1) m = Math.max(m, Math.abs(amostra(i))); return m > 900; };
  let fim = n; while (fim > janela && !forte(fim - janela)) fim -= janela;
  let ini = 0; while (ini < fim - janela && !forte(ini)) ini += janela;
  fim = Math.min(n, fim + Math.round(taxa * 0.08)); // mantém 80 ms depois da última sílaba
  const out = Buffer.from(b.subarray(ini * 2, fim * 2));
  const m = out.length / 2;
  const fade = Math.min(m, Math.round(taxa * 0.06));
  for (let i = 0; i < fade; i += 1) {
    const k = m - fade + i;
    out.writeInt16LE(Math.round(out.readInt16LE(k * 2) * (1 - (i + 1) / fade)), k * 2);
  }
  const entrada = Math.min(m, Math.round(taxa * 0.01));
  for (let i = 0; i < entrada; i += 1) out.writeInt16LE(Math.round(out.readInt16LE(i * 2) * (i / entrada)), i * 2);
  return out;
}

// O Gemini manda PCM puro ou um WAV completo. No WAV, só o bloco "data" é som: o que vem depois
// (marca d'água e outros dados) tocado como som vira um chiado forte no fim da fala.
function somente(b, taxa) {
  if (b.length < 12 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return { pcm: b, taxa };
  let canais = 1; let bits = 16;
  for (let i = 12; i + 8 <= b.length;) {
    const nome = b.toString('latin1', i, i + 4); const tam = b.readUInt32LE(i + 4); const ini = i + 8;
    if (nome === 'fmt ' && ini + 16 <= b.length) { canais = b.readUInt16LE(ini + 2) || 1; taxa = b.readUInt32LE(ini + 4) || taxa; bits = b.readUInt16LE(ini + 14); }
    if (nome === 'data') {
      let pcm = b.subarray(ini, Math.min(b.length, ini + tam));
      if (bits !== 16) throw Object.assign(new Error('A voz do Gemini veio em um formato que não conheço.'), { status: 502 });
      if (canais > 1) { const n = Math.floor(pcm.length / (2 * canais)); const um = Buffer.alloc(n * 2); for (let k = 0; k < n; k += 1) pcm.copy(um, k * 2, k * 2 * canais, k * 2 * canais + 2); pcm = um; }
      return { pcm, taxa };
    }
    i = ini + tam + (tam % 2);
  }
  return { pcm: b.subarray(44), taxa };
}

function wav(pcm, taxa = 24000) {
  ({ pcm, taxa } = somente(pcm, taxa)); pcm = limparPcm(pcm, taxa);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(taxa, 24);
  h.writeUInt32LE(taxa * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
async function falar({ texto: t, voz }, opcoes = {}) {
  const frase = texto(t, 1500).replace(/[*_#`]/g, '');
  if (!frase) throw Object.assign(new Error('Nada para falar.'), { status: 400 });
  const chave = process.env.GEMINI_API_KEY;
  if (!chave) throw Object.assign(new Error('Sem chave do Gemini.'), { status: 503 });
  const nomeVoz = VOZES.includes(voz) ? voz : 'Kore';
  const base = process.env.GEMINI_URL || 'https://generativelanguage.googleapis.com';
  const modelos = [...new Set([process.env.GEMINI_MODELO_VOZ, 'gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts'].filter(Boolean))];
  const corpo = {
    contents: [{ parts: [{ text: frase }] }],
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: nomeVoz } } } }
  };
  let r; let d = {};
  for (const modelo of modelos) {
    r = await (opcoes.fetch || fetch)(`${base}/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': chave }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(40_000)
    });
    d = await r.json().catch(() => ({}));
    if (r.status !== 404 && r.status !== 400) break;
  }
  if (!r.ok) throw Object.assign(new Error(`A voz do Gemini não respondeu (${r.status}).`), { status: 502 });
  const parte = ((d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || []).find((p) => p.inlineData);
  if (!parte) throw Object.assign(new Error('O Gemini não devolveu áudio.'), { status: 502 });
  const taxa = Number((/rate=(\d+)/.exec(parte.inlineData.mimeType || '') || [])[1]) || 24000;
  const id = crypto.randomBytes(9).toString('hex');
  audios.set(id, { buf: wav(Buffer.from(parte.inlineData.data, 'base64'), taxa), em: Date.now() });
  for (const [k, v] of audios) if (Date.now() - v.em > 5 * 60_000) audios.delete(k);
  return { id, voz: nomeVoz };
}
// ---------- ouvido (Gemini) ----------
// A tela grava a fala no próprio S23 e manda em WAV; volta só o texto. O áudio não fica guardado.
async function transcrever(som, opcoes = {}) {
  // A página de voz manda WAV; o áudio de cliente vem do WhatsApp (ogg, às vezes m4a ou mp3).
  const tipo = opcoes.cliente ? (['audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/wav'].includes(opcoes.tipo) ? opcoes.tipo : 'audio/ogg') : 'audio/wav';
  if (!Buffer.isBuffer(som) || som.length < (opcoes.cliente ? 400 : 2000) || (!opcoes.cliente && som.toString('latin1', 0, 4) !== 'RIFF')) throw Object.assign(new Error('Não chegou som. Tente de novo.'), { status: 400 });
  const chave = process.env.GEMINI_API_KEY; if (!chave) throw Object.assign(new Error('Sem chave do Gemini.'), { status: 503 });
  const base = process.env.GEMINI_URL || 'https://generativelanguage.googleapis.com';
  const modelos = [...new Set([process.env.GEMINI_MODELO, modeloQueFunciona, 'gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-lite-latest', 'gemini-flash-latest'].filter(Boolean))];
  const corpo = { contents: [{ role: 'user', parts: [
    { text: `Transcreva a fala deste áudio em português do Brasil, exatamente como foi dita, sem comentar nem responder. ${opcoes.cliente ? 'É um cliente falando com uma agência de pacotes. Escreva códigos de rastreio só com letras e números, sem espaço.' : 'É uma pergunta ou ordem para o assistente de uma agência de pacotes.'} Palavras comuns: GoBox, Shopee, SPX, Mercado Livre, Correios, saca, retirada, devolução, faturamento, Dani, Yago, Edson. Se não houver fala clara, responda só: SEM FALA` },
    { inlineData: { mimeType: tipo, data: som.toString('base64') } }] }], generationConfig: { temperature: 0, maxOutputTokens: opcoes.cliente ? 600 : 200 } };
  let r; let d = {};
  for (const modelo of modelos) {
    r = await (opcoes.fetch || fetch)(`${base}/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': chave }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(opcoes.cliente ? 45_000 : 20_000) });
    d = await r.json().catch(() => ({})); if (r.status !== 404) { if (r.ok) modeloQueFunciona = modelo; break; }
  }
  if (!r.ok) throw Object.assign(new Error(`O Gemini não ouviu agora (${r.status}). Tente de novo.`), { status: 502 });
  const t = ((d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || []).map((x) => x.text || '').join('').trim().replace(/^["“]|["”]$/g, '');
  return { texto: /^\W*sem fala\W*$/i.test(t) ? '' : t.slice(0, opcoes.cliente ? 1400 : 600) };
}
function audio(id) { const a = audios.get(String(id)); return a ? a.buf : null; }

module.exports = { VOZES, falar, transcrever, audio, memoria, lembrar, esquecer, diario, registrar, descrever, middlewareDiario, contexto, perguntar };
