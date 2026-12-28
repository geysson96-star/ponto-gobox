'use strict';
// Robôs de WhatsApp que o dono cria e treina: cada um com o próprio número. O número da empresa também pode ser
// treinado (id "gobox"): o que o dono ensina soma ao que ele já sabe da agência.
// Tudo fica em DATA_DIR/robos.json, só neste celular. O robô (robo-whatsapp/robo.mjs) e o painel leem o mesmo arquivo.
const fs = require('node:fs'); const path = require('node:path'); const crypto = require('node:crypto');
const ARQ = 'robos.json'; const MAX_ROBOS = 5; // cada número ligado ocupa memória do celular
const LIMITES = { quem: 600, sabe: 12_000, jeito: 500, nunca: 1000 }; const MAX_PERGUNTAS = 80;
const erro = (m, status = 400) => Object.assign(new Error(m), { status });
const limpo = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);
const idValido = (id) => /^r[a-f0-9]{6}$/.test(String(id));

function ler(dir) { let d = {}; try { d = JSON.parse(fs.readFileSync(path.join(dir, ARQ), 'utf8')); } catch { /* primeiro uso */ } return { lista: Array.isArray(d.lista) ? d.lista : [], gobox: d.gobox || {} }; }
function gravar(dir, d) { const f = path.join(dir, ARQ); fs.writeFileSync(`${f}.tmp`, JSON.stringify(d), { mode: 0o600 }); fs.renameSync(`${f}.tmp`, f); }
const pastas = (id) => { if (!idValido(id)) throw erro('Robô desconhecido.', 404); const b = `robo-whatsapp-${id}`; return { sessao: `${b}-sessao`, status: `${b}-status.json`, qr: `${b}-qr.txt`, contatos: `${b}-contatos.json`, pedido: `${b}-pedido` }; };

function treinoLimpo(t = {}) {
  const r = {}; for (const [k, max] of Object.entries(LIMITES)) r[k] = limpo(t[k], max);
  r.gobox = t.gobox === true;
  r.perguntas = (Array.isArray(t.perguntas) ? t.perguntas : []).map((x) => ({ p: limpo(x && x.p, 300), r: limpo(x && x.r, 1000) })).filter((x) => x.p && x.r).slice(-MAX_PERGUNTAS);
  return r;
}
const treinado = (t = {}) => Boolean(t.quem || t.sabe || t.gobox || (t.perguntas || []).length);
const um = (dir, id) => (id === 'gobox' ? { id: 'gobox', nome: 'GoBox', treino: treinoLimpo(ler(dir).gobox.treino) } : ler(dir).lista.find((x) => x.id === id) || null);

function criar(dir, { nome } = {}) {
  const d = ler(dir); const n = limpo(nome, 40); if (!n) throw erro('Dê um nome ao robô, como o nome da loja.');
  if (d.lista.length >= MAX_ROBOS) throw erro(`Cabem ${MAX_ROBOS} números extras neste celular. Apague um para criar outro.`, 409);
  const r = { id: `r${crypto.randomBytes(3).toString('hex')}`, nome: n, ativo: false, todos: true, numero: '', treino: treinoLimpo({}), criadoEm: new Date().toISOString() };
  d.lista.push(r); gravar(dir, d); return r;
}
function salvar(dir, id, m = {}) {
  const d = ler(dir);
  if (id === 'gobox') { if (m.treino) d.gobox.treino = treinoLimpo(m.treino); gravar(dir, d); return um(dir, 'gobox'); }
  const r = d.lista.find((x) => x.id === id); if (!r) throw erro('Esse robô não existe mais.', 404);
  if (m.nome !== undefined) { const n = limpo(m.nome, 40); if (!n) throw erro('O robô precisa de um nome.'); r.nome = n; }
  if (m.treino) r.treino = treinoLimpo(m.treino);
  if (typeof m.todos === 'boolean') r.todos = m.todos;
  if (m.numero !== undefined) r.numero = String(m.numero || '').replace(/\D/g, '').slice(0, 15);
  if (typeof m.ativo === 'boolean') { if (m.ativo && !treinado(r.treino)) throw erro('Treine o robô primeiro: ele ainda não sabe o que responder.', 409); r.ativo = m.ativo; }
  if (!treinado(r.treino)) r.ativo = false;
  gravar(dir, d); return r;
}
function apagar(dir, id) {
  const d = ler(dir); d.lista = d.lista.filter((x) => x.id !== id); gravar(dir, d);
  for (const n of Object.values(pastas(id))) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
}

// O treino em texto, para o Gemini.
function emTexto(t = {}) {
  const l = [];
  if (t.quem) l.push(`QUEM VOCÊ É E O QUE FAZ:\n${t.quem}`);
  if (t.jeito) l.push(`JEITO DE FALAR:\n${t.jeito}`);
  if (t.sabe) l.push(`O QUE VOCÊ SABE:\n${t.sabe}`);
  if (t.nunca) l.push(`O QUE NUNCA FAZER, E QUANDO CHAMAR UMA PESSOA:\n${t.nunca}`);
  if ((t.perguntas || []).length) l.push(`RESPOSTAS QUE O DONO ENSINOU (se a pergunta for parecida, responda isto, com as suas palavras):\n${t.perguntas.map((x) => `- Pergunta: ${x.p}\n  Resposta certa: ${x.r}`).join('\n')}`);
  return l.join('\n\n');
}
module.exports = { ler, um, criar, salvar, apagar, pastas, idValido, treinoLimpo, treinado, emTexto, MAX_ROBOS, LIMITES, MAX_PERGUNTAS };
