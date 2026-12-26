'use strict';
// Atendimento automático aos clientes (WhatsApp da GoBox).
//
// Diferente do assistente pessoal: aqui o Gemini só vê informação PÚBLICA — horário,
// endereço, aviso do site, links das páginas e a situação do pacote cujo código o
// próprio cliente mandou (a mesma resposta da página de consulta). Nunca faturamento,
// funcionários, entregadores ou outros pacotes.

const site = require('./site');
const fechados = require('./dias-fechados');

const RE_CODIGO = /\b(?:BR[A-Z0-9]{8,20}|[A-Z]{2}\d{9}[A-Z]{2}|\d{10,16}|[A-Z0-9]{12,24})\b/g;
const texto = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);

function codigosDo(t) {
  const limpo = String(t || '').toUpperCase().replace(/[\s.\-/]+(?=\d)/g, '');
  return [...new Set((limpo.match(RE_CODIGO) || []).filter((c) => /\d/.test(c)))].slice(0, 5);
}

function situacaoPacote(db, codigo) {
  const p = db.prepare(`SELECT situacao, rotulo, tipo, active, recebido_em, first_seen_at, saida_em, source FROM packages
    WHERE code = ? OR external_id = ? ORDER BY active DESC LIMIT 1`).get(codigo, codigo);
  if (!p) return { codigo, encontrado: false };
  const situacao = p.situacao || (p.active ? 'na_agencia' : 'saiu');
  const fmt = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Bahia', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : null);
  return {
    codigo, encontrado: true,
    naAgencia: situacao === 'na_agencia',
    situacao: p.rotulo || (situacao === 'na_agencia' ? 'Na agência' : 'Já saiu da agência'),
    paraRetirar: p.tipo === 'retirada',
    chegouEm: fmt(p.recebido_em || p.first_seen_at),
    saiuEm: situacao === 'na_agencia' ? null : fmt(p.saida_em)
  };
}

const INSTRUCOES = `Você é o atendente virtual da GoBox, agência de pacotes em Tobias Barreto/SE (ponto de coleta e retirada da Shopee, Mercado Livre e Correios).
Responda em português do Brasil, curto (no máximo 4 frases), educado e direto, no estilo WhatsApp. Pode usar 1 emoji quando combinar.
Use SOMENTE as informações do bloco INFORMAÇÕES. Nunca invente horário, preço, prazo ou situação de pacote.
Antes de dizer se a GoBox abre num dia, confira o CALENDÁRIO (próximos 14 dias) e DIAS FECHADOS: dia FECHADO nunca abre, mesmo que o horário normal diga o contrário. Se a pessoa perguntar de um dia fechado, ou até quando pode vir, diga que fecha e quando volta.
Se o cliente perguntar de um pacote sem mandar o código, peça o código de rastreio (aparece no app da loja ou na etiqueta).
Se a situação do pacote estiver em INFORMAÇÕES, explique de forma simples (se está na agência e pode retirar, se já saiu e quando chegou).
Se o pacote não foi encontrado, diga que ainda não aparece no sistema e que pode levar algumas horas para atualizar depois da entrega na agência.
Para cotar frete, mande o link da cotação. Para trabalhar como entregador, mande o link de cadastro.
Se for reclamação, problema que você não resolve, pedido para falar com pessoa, ou assunto que não é da GoBox, diga que vai chamar um atendente e escreva no fim exatamente: [[HUMANO]].
Nunca fale de faturamento, funcionários, valores internos ou dados de outros clientes.`;

async function responder(db, { mensagem, historico, nome }, opcoes = {}) {
  const msg = texto(mensagem, 1500);
  if (!msg) throw Object.assign(new Error('Mensagem vazia.'), { status: 400 });
  const chave = process.env.GEMINI_API_KEY;
  if (!chave) throw Object.assign(new Error('Sem chave do Gemini.'), { status: 503 });
  const pub = site.publico(db); const aj = site.ajustes(db);
  const baseUrl = String(process.env.SITE_FIXO || process.env.SITE_PUBLICO || 'https://goboxtobias.com.br').replace(/\/$/, '');
  const codigos = codigosDo([msg, ...(Array.isArray(historico) ? historico.slice(-4).map((h) => h.texto) : [])].join(' '));
  const info = {
    agora: new Date().toLocaleString('pt-BR', { timeZone: 'America/Bahia', weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
    horario: pub.horario ? pub.horario.linhas : null,
    endereco: pub.horario ? pub.horario.endereco : null,
    mapa: pub.horario ? pub.horario.mapa : null,
    avisoDoSite: pub.aviso,
    calendario: fechados.calendario(aj.fechados, aj.horario.linhas),
    diasFechados: fechados.proximos(aj.fechados, aj.horario.linhas, { dias: 60 }).map((p) => `${fechados.frase(p)} (${p.motivo})`),
    links: baseUrl ? { consultarPacote: `${baseUrl}/`, cotarFrete: `${baseUrl}/frete`, serEntregador: `${baseUrl}/entregador` } : null,
    pacotes: codigos.map((c) => situacaoPacote(db, c)),
    nomeDoCliente: texto(nome, 40) || null
  };
  const modelos = [...new Set([process.env.GEMINI_MODELO_ATENDIMENTO, process.env.GEMINI_MODELO, 'gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-lite-latest'].filter(Boolean))];
  const hist = (Array.isArray(historico) ? historico : []).slice(-8)
    .map((h) => ({ role: h.de === 'robo' ? 'model' : 'user', parts: [{ text: texto(h.texto, 1000) }] }))
    .filter((h) => h.parts[0].text);
  const corpo = {
    systemInstruction: { parts: [{ text: `${INSTRUCOES}\n\nINFORMAÇÕES:\n${JSON.stringify(info)}` }] },
    contents: [...hist, { role: 'user', parts: [{ text: msg }] }],
    generationConfig: { temperature: 0.3, maxOutputTokens: 400 }
  };
  const base = process.env.GEMINI_URL || 'https://generativelanguage.googleapis.com';
  let r; let d = {};
  for (const modelo of modelos) {
    r = await (opcoes.fetch || fetch)(`${base}/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': chave }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(40_000)
    });
    d = await r.json().catch(() => ({}));
    if (r.status !== 404) break;
  }
  if (!r.ok) throw Object.assign(new Error(`Gemini ${r.status}`), { status: 502 });
  let resposta = ((d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || []).map((p) => p.text || '').join('').trim();
  const humano = /\[\[HUMANO\]\]/.test(resposta);
  resposta = resposta.replace(/\[\[HUMANO\]\]/g, '').trim();
  if (!resposta) resposta = 'Oi! Já vou te atender. Um momento, por favor.';
  return { resposta, humano, codigos };
}

module.exports = { responder, codigosDo, situacaoPacote };
