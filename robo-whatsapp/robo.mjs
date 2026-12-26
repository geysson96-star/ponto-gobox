// Robô do WhatsApp da GoBox (roda no S23, ao lado do site).
//
// 1) Avisos das sacas: pega na fila do site (a mesma que o n8n usava) e manda no grupo
//    certo — Delivery no "Delivery - GoBox", Next no "Gobox_Entregadores" — e confirma.
// 2) Atendimento: responde mensagens de clientes no privado com o atendente do site
//    (só dados públicos: horário, endereço, situação do pacote pelo código).
//    Fica quieto numa conversa quando alguém da GoBox responde à mão (60 min) ou quando
//    o cliente pede uma pessoa (12 h). Nunca responde em grupos.
//
// Usa até três números ao mesmo tempo (src/robo-numeros.js): o do chip do servidor, o da empresa e o pessoal do dono.
// Cada função sai pelo número escolhido no painel; se ele cair ou não estiver no grupo, o outro assume.
// Conecta pelo WhatsApp Web: o QR Code aparece no painel (/admin/whatsapp.html).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, Browsers, ALL_WA_PATCH_NAMES } from 'baileys';
import pino from 'pino';

const require = createRequire(import.meta.url);
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const config = require('../src/config'); // carrega o .env do site
const nums = require('../src/robo-numeros');
const SITE = `http://127.0.0.1:${config.PORT}`;
const CHAVE = process.env.EXTENSAO_CHAVE || '';
const ESTADO_ARQ = path.join(config.DATA_DIR, 'robo-whatsapp.json');
const MIN_CONTATOS = 20; // no número pessoal, abaixo disso a agenda não carregou: o atendimento fica calado
const GRUPOS = {
  delivery: process.env.ROBO_GRUPO_DELIVERY || 'Delivery - GoBox',
  nex: process.env.ROBO_GRUPO_NEX || 'Gobox_Entregadores'
};
const EQUIPE = process.env.ROBO_GRUPO_EQUIPE || 'GoBox_Colaboradores';
const ACHADINHOS = '120363431704608762@g.us';
const ATENDER = !['0', 'false', 'nao', 'não'].includes(String(process.env.ROBO_ATENDER || '1').toLowerCase());
const SILENCIO_HUMANO_MS = 60 * 60_000;
const SILENCIO_PEDIU_PESSOA_MS = 12 * 3600_000;
const JUNTAR_MS = 7000; // espera o cliente terminar de digitar várias mensagens

const log = (...a) => console.log(new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Bahia' }), ...a);
let estado = { conversas: {} };
try { estado = { conversas: {}, ...JSON.parse(fs.readFileSync(ESTADO_ARQ, 'utf8')) }; } catch { /* primeira vez */ }
let gravarT = null;
function gravar() { clearTimeout(gravarT); gravarT = setTimeout(() => fs.writeFile(ESTADO_ARQ, JSON.stringify(estado), () => {}), 2000); }
function conversa(jid) {
  const c = estado.conversas[jid] || (estado.conversas[jid] = { historico: [], humanoAte: 0 });
  return c;
}

async function site(caminho, corpo) {
  const r = await fetch(SITE + caminho, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${CHAVE}` },
    body: JSON.stringify(corpo || {}), signal: AbortSignal.timeout(60_000)
  });
  if (r.status === 204) return null;
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || `site respondeu ${r.status}`);
  return d;
}
async function avisarCelular(titulo, texto) {
  try {
    const t = JSON.parse(fs.readFileSync(path.join(config.DATA_DIR, 'monitor.json'), 'utf8')).topico;
    if (t) await fetch(`https://ntfy.sh/${t}`, { method: 'POST', headers: { Title: `=?UTF-8?B?${Buffer.from(titulo).toString('base64')}?=` }, body: texto });
  } catch { /* sem aviso */ }
}

// ---------- os números ----------
const naPasta = (nome) => path.join(config.DATA_DIR, nome);
function criarNumero(id) {
  const arq = nums.PASTAS[id];
  const n = { id, arq, sock: null, conectado: false, rodando: false, state: null, contatos: new Set(), grupos: { em: 0, porNome: new Map() }, avisouQr: 0, gravarT: null };
  // Contatos salvos na agenda do WhatsApp: o atendimento NUNCA responde quem está aqui.
  try { n.contatos = new Set(JSON.parse(fs.readFileSync(naPasta(arq.contatos), 'utf8'))); } catch { /* ainda não carregou */ }
  return n;
}
const numeros = { pessoal: criarNumero('pessoal'), servidor: criarNumero('servidor'), empresa: criarNumero('empresa') };
const cfg = () => nums.ler(config.DATA_DIR);
const nome = (n) => ({ servidor: 'número do servidor', empresa: 'número da empresa', pessoal: 'número pessoal' }[n.id]);
const temSessao = (n) => { try { return Boolean(JSON.parse(fs.readFileSync(path.join(naPasta(n.arq.sessao), 'creds.json'), 'utf8')).me); } catch { return false; } };
const meuId = (n) => (n.sock && n.sock.user) || {};
const algumConectado = () => Object.values(numeros).some((n) => n.conectado);

function guardarContatos(n, lista) {
  let novos = 0;
  for (const c of lista || []) {
    if (!c || !c.name) continue; // só quem tem nome salvo na agenda
    for (const j of [c.id, c.lid, c.phoneNumber, c.jid]) if (j && !n.contatos.has(j)) { n.contatos.add(j); novos += 1; }
  }
  if (novos) { clearTimeout(n.gravarT); n.gravarT = setTimeout(() => { fs.writeFile(naPasta(n.arq.contatos), JSON.stringify([...n.contatos]), () => {}); log(`[contatos] agenda do ${nome(n)}: ${n.contatos.size} números/ids salvos`); }, 3000); }
}
// Situação da conexão e QR, lidos pelo site (Deck e tela Conectar o WhatsApp).
function gravarQr(n, qr) { try { if (qr) fs.writeFileSync(naPasta(n.arq.qr), qr, { mode: 0o600 }); else fs.rmSync(naPasta(n.arq.qr), { force: true }); } catch { /* sem disco */ } }
function gravarStatus(n, extra) { try { fs.writeFileSync(naPasta(n.arq.status), JSON.stringify({ conectado: n.conectado, em: new Date().toISOString(), contatos: n.contatos.size, final: nums.soDigitos(meuId(n).id).slice(-4) || null, ...extra })); } catch { /* sem disco */ } }
async function jidDoGrupo(n, qual) {
  if (/@g\.us$/.test(qual)) return qual;
  if (Date.now() - n.grupos.em > 10 * 60_000 || !n.grupos.porNome.size) {
    const g = await n.sock.groupFetchAllParticipating();
    n.grupos = { em: Date.now(), porNome: new Map(Object.values(g).map((x) => [String(x.subject || '').trim().toLowerCase(), x.id])) };
  }
  const limpar = (t) => String(t).toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
  const alvo = limpar(qual);
  const exato = n.grupos.porNome.get(String(qual).trim().toLowerCase());
  if (exato) return exato;
  for (const [t, id] of n.grupos.porNome) if (limpar(t) === alvo) return id; // ignora emoji, espaço, acento
  return null;
}
const ehPessoa = (p, alvo) => [p.id, p.lid, p.phoneNumber, p.jid].some((j) => j && (j === alvo.jid || j === alvo.lid || (!String(j).endsWith('@lid') && nums.mesmoNumero(j, alvo.jid))));
const euNoGrupo = (n, m) => { const u = meuId(n); return m.participants.find((x) => ehPessoa(x, { jid: u.id, lid: u.lid && u.lid.replace(/:\d+@/, '@') })); };
// Escolhe o número que vai mandar no grupo: o da função, ou o outro se este não puder postar lá.
async function paraGrupo(funcao, qual, opcoes) {
  let motivo = 'WhatsApp desconectado';
  for (const id of nums.ordem(cfg(), funcao, opcoes)) {
    const n = numeros[id]; if (!n.conectado) continue;
    try {
      const jid = await jidDoGrupo(n, qual); if (!jid) { motivo = `Grupo "${qual}" não encontrado neste WhatsApp.`; continue; }
      const m = await n.sock.groupMetadata(jid); const eu = euNoGrupo(n, m);
      if (!eu) { motivo = `O ${nome(n)} não está no grupo "${m.subject}".`; continue; }
      if (m.announce && !eu.admin) { motivo = `O ${nome(n)} não é administrador do grupo "${m.subject}".`; continue; }
      return { n, jid };
    } catch (e) { motivo = e.message; }
  }
  throw new Error(motivo);
}

// ---------- 1) avisos das sacas ----------
let enviandoSacas = false;
async function cicloSacas() {
  if (!algumConectado() || enviandoSacas) return;
  enviandoSacas = true;
  try {
    for (let i = 0; i < 5; i += 1) {
      const a = await site('/api/sacas/proximo');
      if (!a) break;
      const grupo = GRUPOS[a.grupo] || GRUPOS.delivery;
      try {
        const { n, jid } = await paraGrupo('sacas', grupo);
        await n.sock.sendMessage(jid, { text: a.texto });
        await site(`/api/sacas/avisos/${encodeURIComponent(a.id)}/resultado`, { ok: true });
        log(`[sacas] aviso ${a.grupoRotulo || a.grupo} enviado para "${grupo}" pelo ${nome(n)}`);
      } catch (e) {
        await site(`/api/sacas/avisos/${encodeURIComponent(a.id)}/resultado`, { ok: false, erro: e.message }).catch(() => {});
        log('[sacas] falhou:', e.message);
        avisarCelular('Aviso de saca falhou', e.message);
      }
    }
  } catch (e) { log('[sacas] fila:', e.message); }
  finally { enviandoSacas = false; }
}

// ---------- 2) atendimento ----------
const pendentes = new Map(); // número e jid -> { textos, timer, nome }
// A conversa do número pessoal continua com a chave antiga (só o jid).
const chaveConversa = (n, jid) => (n.id === 'pessoal' ? jid : `${n.id}:${jid}`);
const enviadasPeloRobo = new Set(); // para não confundir a resposta do robô com alguém da GoBox digitando
function textoDa(m) {
  const x = m.message || {};
  return x.conversation || (x.extendedTextMessage && x.extendedTextMessage.text) || (x.imageMessage && x.imageMessage.caption) || '';
}
async function responder(n, jid) {
  const ch = chaveConversa(n, jid); const sock = n.sock;
  const p = pendentes.get(ch); pendentes.delete(ch);
  if (!p || !p.textos.length) return;
  const c = conversa(ch);
  const mensagem = p.textos.join('\n');
  if (Date.now() < c.humanoAte) { c.historico.push({ de: 'cliente', texto: mensagem }); gravar(); return; }
  try {
    await sock.sendPresenceUpdate('composing', jid);
    const r = await site('/api/robo/responder', { mensagem, historico: c.historico.slice(-8), nome: p.nome });
    const env = await sock.sendMessage(jid, { text: r.resposta });
    if (env && env.key && env.key.id) { enviadasPeloRobo.add(env.key.id); if (enviadasPeloRobo.size > 500) enviadasPeloRobo.clear(); }
    c.historico.push({ de: 'cliente', texto: mensagem }, { de: 'robo', texto: r.resposta });
    c.historico = c.historico.slice(-20);
    if (r.humano) {
      c.humanoAte = Date.now() + SILENCIO_PEDIU_PESSOA_MS;
      avisarCelular('Cliente quer falar com alguém', `${p.nome || jid.split('@')[0]}: ${mensagem.slice(0, 200)}`);
    }
    gravar();
    log(`[atendimento] respondi ${p.nome || 'cliente'}${r.humano ? ' (pediu atendente)' : ''}`);
  } catch (e) { log('[atendimento] erro:', e.message); }
  finally { sock.sendPresenceUpdate('paused', jid).catch(() => {}); }
}

async function iniciar(n) {
  n.rodando = true;
  const SESSAO = naPasta(n.arq.sessao);
  fs.mkdirSync(SESSAO, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(SESSAO);
  let version;
  try { ({ version } = await fetchLatestBaileysVersion()); } catch { /* usa a padrão */ }
  const sock = makeWASocket({ auth: state, version, logger: pino({ level: 'silent' }), browser: Browsers.ubuntu('GoBox Robô'), markOnlineOnConnect: false, syncFullHistory: false });
  n.sock = sock; n.state = state;
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      gravarStatus(n, { precisaQr: true }); gravarQr(n, qr);
      // O QR muda a cada poucos segundos: um aviso a cada 6 horas basta. O do servidor só é gerado com a tela aberta.
      if (n.id === 'pessoal' && Date.now() - n.avisouQr > 6 * 3600_000) { n.avisouQr = Date.now(); log('Precisa do QR: painel > Servidor > Conectar o WhatsApp'); avisarCelular('Robô do WhatsApp', 'Precisa conectar de novo. Abra o painel › Servidor › Conectar o WhatsApp e leia o QR.'); }
    }
    if (connection === 'open') aoConectar(n).catch((e) => log(`[${nome(n)}]`, e.message));
    if (connection === 'close') {
      n.conectado = false;
      const cod = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output ? lastDisconnect.error.output.statusCode : 0;
      if (n.recusado) { fs.rmSync(SESSAO, { recursive: true, force: true }); gravarQr(n, null); gravarStatus(n, { final: null, ...n.recusado }); n.recusado = null; n.rodando = false; return; }
      gravarStatus(n);
      if (n.id === 'pessoal' && !cfg().pessoalAtivo) { fs.rmSync(SESSAO, { recursive: true, force: true }); gravarQr(n, null); n.rodando = false; log('O número pessoal saiu do robô.'); return; }
      if (cod === DisconnectReason.loggedOut) {
        log(`O WhatsApp desconectou o ${nome(n)}. Apagando a sessão; vai pedir QR de novo.`);
        fs.rmSync(SESSAO, { recursive: true, force: true });
        avisarCelular('Robô do WhatsApp desconectado', `O ${nome(n)} foi desconectado. Abra o painel › Servidor › Conectar o WhatsApp e leia o QR.`);
      } else log(`Conexão do ${nome(n)} caiu (código`, cod, '). Reconectando…');
      // Sem sessão, o servidor e a empresa só voltam a pedir o QR quando a tela for aberta de novo.
      if (n.id !== 'pessoal' && !temSessao(n) && !nums.qrPedido(config.DATA_DIR, Date.now(), n.id)) { gravarQr(n, null); n.rodando = false; return; }
      setTimeout(() => iniciar(n).catch((e) => { n.rodando = false; log(`[${nome(n)}] não consegui iniciar:`, e.message); }), 5000);
    }
  });
  sock.ev.on('contacts.upsert', (l) => guardarContatos(n, l));
  sock.ev.on('contacts.update', (l) => guardarContatos(n, l));
  sock.ev.on('messaging-history.set', ({ contacts: cs }) => guardarContatos(n, cs));
  sock.ev.on('messages.upsert', ({ messages, type }) => { if (type === 'notify') for (const m of messages) aoReceber(n, m); });
}

async function aoConectar(n) {
  // Leram o QR com outro WhatsApp (o iPhone, por exemplo): desfaz, para não trocar o número sem querer.
  const outro = n.id === 'servidor' ? !nums.mesmoNumero(meuId(n).id, cfg().numeroServidor)
    : n.id === 'empresa' && (nums.mesmoNumero(meuId(n).id, cfg().numeroServidor) || nums.mesmoNumero(meuId(n).id, meuId(numeros.pessoal).id));
  if (outro) {
    const final = nums.soDigitos(meuId(n).id).slice(-4);
    n.recusado = { erro: 'outro-numero', outro: final };
    log(`[${nome(n)}] o QR foi lido por outro WhatsApp (final ${final}). Desfazendo.`);
    try { await n.sock.logout(); } catch { n.sock.end(new Error('outro número')); }
    return;
  }
  if (n.id === 'servidor' && !estado.servidorEstreou) { estado.servidorEstreou = true; estado.vezAchadinhos = 0; gravar(); } // a próxima oferta já sai por ele
  n.conectado = true; gravarQr(n, null); n.avisouQr = 0; n.grupos.em = 0; gravarStatus(n);
  log(`Conectado ao WhatsApp: ${nome(n)}, final ${nums.soDigitos(meuId(n).id).slice(-4)}.`);
  if (n.id === 'empresa') {
    nums.salvar(config.DATA_DIR, { numeroEmpresa: meuId(n).id });
    // Os clientes passam a escrever para a empresa: o botão de WhatsApp do site acompanha quem responde.
    if (cfg().funcoes.atendimento === 'empresa') site('/api/robo/numero-do-site', { numero: cfg().numeroEmpresa }).then((r) => { if (r && r.mudou) log('[numeros] o botão de WhatsApp do site agora é o da empresa'); }).catch((e) => log('[numeros] botão do site:', e.message));
  }
  if (n.id === 'pessoal' && n.contatos.size < MIN_CONTATOS) {
    // A agenda só vem inteira no primeiro pareamento: pede de novo, do zero.
    setTimeout(async () => {
      try {
        await n.state.keys.set({ 'app-state-sync-version': Object.fromEntries(ALL_WA_PATCH_NAMES.map((x) => [x, null])) });
        await n.sock.resyncAppState(ALL_WA_PATCH_NAMES, true);
        log(`[contatos] agenda recarregada: ${n.contatos.size} números/ids`);
      } catch (e) { log('[contatos] não consegui recarregar a agenda:', e.message); }
    }, 5000);
  } else log(`[contatos] agenda do ${nome(n)}: ${n.contatos.size} números/ids salvos`);
  // Confere por qual número cada grupo vai sair (sem mandar nada).
  setTimeout(async () => {
    for (const [funcao, qual] of [['achadinhos', ACHADINHOS], ['sacas', GRUPOS.delivery], ['sacas', GRUPOS.nex], ['equipe', EQUIPE]]) {
      try { const r = await paraGrupo(funcao, qual); log(`[grupos] ${funcao}: "${qual}" sai pelo ${nome(r.n)}`); }
      catch (e) { log(`[grupos] ${funcao}:`, e.message); }
    }
  }, 6000);
}

function aoReceber(n, m) {
  const jid = m.key.remoteJid || '';
  if (!jid.endsWith('@s.whatsapp.net') && !jid.endsWith('@lid')) return; // só conversas privadas
  if (m.key.fromMe && enviadasPeloRobo.has(m.key.id)) return;
  const ch = chaveConversa(n, jid);
  if (m.key.fromMe) { conversa(ch).humanoAte = Math.max(conversa(ch).humanoAte, Date.now() + SILENCIO_HUMANO_MS); gravar(); return; }
  if (!ATENDER || nums.quemAtende(config.DATA_DIR) !== n.id) return;
  if (n.id === 'pessoal' && n.contatos.size < MIN_CONTATOS) return; // agenda não carregada: não arrisca responder conhecidos
  // Contato salvo na agenda: quem responde é gente (na empresa dá para mudar isso no painel).
  if (!(n.id === 'empresa' && cfg().responderSalvos) && [jid, m.key.remoteJidAlt, m.key.senderPn, m.key.participantAlt].some((j) => j && n.contatos.has(j))) return;
  const t = textoDa(m).trim();
  if (!t) return;
  const p = pendentes.get(ch) || { textos: [], nome: m.pushName || '' };
  p.textos.push(t); clearTimeout(p.timer);
  p.timer = setTimeout(() => responder(n, jid), JUNTAR_MS);
  pendentes.set(ch, p);
}

// Um erro solto do WhatsApp num número não pode derrubar o outro.
process.on('unhandledRejection', (e) => log('[erro]', (e && e.message) || e));

if (!CHAVE) { console.error('Falta EXTENSAO_CHAVE no .env do site.'); process.exit(1); }

// ---------- comandos do próprio site (só de dentro do celular, com a chave do site) ----------
// O número pessoal põe o do servidor num grupo e, quando precisa, o torna administrador.
async function colocarNoGrupo(grupo, administrador) {
  const dono = numeros.pessoal; const novo = numeros.servidor;
  if (!novo.conectado) throw new Error('Conecte primeiro o número do servidor.');
  if (!dono.conectado) throw new Error('O número pessoal está desconectado: é ele que coloca o novo nos grupos.');
  const u = meuId(novo); const alvo = { jid: `${nums.soDigitos(u.id)}@s.whatsapp.net`, lid: u.lid && u.lid.replace(/:\d+@/, '@') };
  const jid = await jidDoGrupo(dono, grupo);
  if (!jid) throw new Error(`Grupo "${grupo}" não encontrado no número pessoal.`);
  const olhar = async () => { const m = await dono.sock.groupMetadata(jid); return { m, p: m.participants.find((x) => ehPessoa(x, alvo)) }; };
  const espera = () => new Promise((ok) => setTimeout(ok, 3000));
  let { m, p } = await olhar(); const passos = [];
  if (!p) {
    const [r] = await dono.sock.groupParticipantsUpdate(jid, [alvo.jid], 'add');
    if (r && r.status === '403') await novo.sock.groupAcceptInvite(await dono.sock.groupInviteCode(jid)); // a privacidade não deixa pôr direto: entra pelo convite
    else if (r && r.status !== '200' && r.status !== '409') throw new Error(`O WhatsApp recusou (código ${r.status}).`);
    passos.push('entrou'); await espera(); ({ m, p } = await olhar());
    if (!p) throw new Error(`O número do servidor ainda não aparece em "${m.subject}".`);
  }
  if ((administrador || m.announce) && !p.admin) {
    await dono.sock.groupParticipantsUpdate(jid, [p.id], 'promote');
    passos.push('virou administrador'); await espera(); ({ m, p } = await olhar());
    if (!p.admin) throw new Error(`Não consegui tornar o número do servidor administrador de "${m.subject}".`);
  }
  novo.grupos.em = 0;
  log(`[numeros] "${m.subject}": ${passos.join(' e ') || 'já estava certo'}`);
  return { grupo: m.subject, administrador: Boolean(p.admin), passos };
}
async function passarFuncao(funcao, para = 'servidor') {
  if (funcao === 'atendimento') {
    if (!numeros[para] || !numeros[para].conectado) throw new Error(`Conecte primeiro o ${para === 'empresa' ? 'número da empresa' : 'número do servidor'}.`);
    const c = nums.salvar(config.DATA_DIR, { funcoes: { atendimento: para } });
    if (para !== 'pessoal') await site('/api/robo/numero-do-site', { numero: para === 'empresa' ? c.numeroEmpresa : c.numeroServidor }).catch((e) => log('[numeros] botão do site:', e.message));
    log(`[numeros] atendimento agora sai pelo ${nome(numeros[para])}`);
    return { ok: true, grupos: [] };
  }
  const grupos = { achadinhos: [[ACHADINHOS, true]], sacas: [[GRUPOS.delivery, false], [GRUPOS.nex, false]], equipe: [[EQUIPE, false]] }[funcao];
  if (!grupos) throw new Error('Função desconhecida.');
  if (!numeros.servidor.conectado) throw new Error('Conecte primeiro o número do servidor.');
  const feitos = []; for (const [g, adm] of grupos) feitos.push(await colocarNoGrupo(g, adm));
  nums.salvar(config.DATA_DIR, { funcoes: { [funcao]: 'servidor' } });
  log(`[numeros] ${funcao} agora sai pelo número do servidor`);
  return { ok: true, grupos: feitos };
}
// Tira o número pessoal da administração dos Achadinhos (ele continua participante). O do servidor fica sozinho.
async function pessoalDeixaAdministrador() {
  const dono = numeros.pessoal; const novo = numeros.servidor;
  if (!dono.conectado || !novo.conectado) throw new Error('Os dois números precisam estar conectados.');
  const olhar = async () => { const m = await novo.sock.groupMetadata(ACHADINHOS); return { m, eu: euNoGrupo(novo, m), ele: euNoGrupo(dono, m) }; };
  let v = await olhar();
  if (!v.eu || !v.eu.admin) throw new Error('O número do servidor ainda não é administrador dos Achadinhos.');
  const tentativas = [];
  for (const n of [dono, novo]) {
    if (!v.ele || !v.ele.admin) break;
    try { const [r] = await n.sock.groupParticipantsUpdate(ACHADINHOS, [v.ele.id], 'demote'); tentativas.push(`${n.id}: ${r && r.status}`); } catch (e) { tentativas.push(`${n.id}: ${e.message}`); }
    await new Promise((ok) => setTimeout(ok, 3000)); v = await olhar();
  }
  const saiu = !v.ele || !v.ele.admin;
  if (saiu) nums.salvar(config.DATA_DIR, { funcoes: { achadinhos: 'servidor' }, achadinhosSoServidor: true });
  log(`[numeros] número pessoal ${saiu ? 'não é mais administrador' : 'continua administrador'} dos Achadinhos (${tentativas.join(' · ')})`);
  return { ok: saiu, papel: v.ele ? v.ele.admin || 'participante' : 'fora do grupo', servidor: v.eu.admin, tentativas, administradores: v.m.participants.filter((x) => x.admin).length, participantes: v.m.participants.length };
}
// Só olha: o número do servidor ainda existe no WhatsApp? Quem ainda está no grupo dos Achadinhos?
async function verNumeros() {
  const r = {};
  for (const n of Object.values(numeros)) {
    const x = r[n.id] = { conectado: n.conectado }; if (!n.conectado) continue;
    try { const g = await n.sock.groupFetchAllParticipating(); x.grupos = Object.keys(g).length; const a = g[ACHADINHOS]; x.achadinhos = a ? { nome: a.subject, participantes: a.participants.length, papel: (euNoGrupo(n, a) || {}).admin || 'participante', administradores: a.participants.filter((p) => p.admin).length, soAdministradorPosta: !!a.announce } : 'fora do grupo'; x.parecidos = Object.values(g).filter((y) => /achad/i.test(y.subject || '')).map((y) => ({ nome: y.subject, mesmo: y.id === ACHADINHOS, participantes: y.participants.length })); } catch (e) { x.erro = e.message; }
    try { const [w] = (await n.sock.onWhatsApp(cfg().numeroServidor)) || []; x.numeroDoServidorTemWhatsApp = !!(w && w.exists); } catch (e) { x.consulta = e.message; }
  }
  return r;
}
async function tirarPessoal() {
  if (!nums.painel(config.DATA_DIR).podeTirarPessoal) throw new Error('Antes, passe todas as funções para os outros números.');
  nums.salvar(config.DATA_DIR, { pessoalAtivo: false });
  if (numeros.pessoal.sock) { try { await numeros.pessoal.sock.logout(); } catch { /* já estava fora */ } }
  return { ok: true };
}

// POST /enviar {"grupo":"delivery"|"nex"|"<nome do grupo>","texto":"..."} · /numeros/passar {"funcao"} · /numeros/tirar-pessoal
const ROTAS = {
  '/enviar': async ({ grupo, texto }) => {
    if (!String(texto || '').trim()) throw new Error('Texto vazio.');
    const qual = GRUPOS[grupo] || grupo; const { n, jid } = await paraGrupo(qual === EQUIPE ? 'equipe' : 'sacas', qual);
    await n.sock.sendMessage(jid, { text: String(texto).slice(0, 2000) });
    log(`[manual] mensagem enviada para "${qual}" pelo ${nome(n)}`);
    return { ok: true, grupo: qual, numero: n.id };
  },
  '/numeros/passar': ({ funcao, para }) => passarFuncao(funcao, para),
  '/numeros/ver': () => verNumeros(),
  // Link de convite do grupo dos Achadinhos (só administrador consegue pegar).
  '/achadinhos/convite': async () => { const { n } = await paraGrupo('achadinhos', ACHADINHOS); return { link: `https://chat.whatsapp.com/${await n.sock.groupInviteCode(ACHADINHOS)}` }; },
  '/numeros/deixar-administrador': () => pessoalDeixaAdministrador(),
  '/numeros/tirar-pessoal': () => tirarPessoal()
};
http.createServer((req, res) => {
  const responder = (st, obj) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (req.method !== 'POST' || !Object.hasOwn(ROTAS, req.url) || req.headers.authorization !== `Bearer ${CHAVE}`) return responder(404, { erro: 'não encontrado' });
  let b = '';
  req.on('data', (c) => { b += c; if (b.length > 5000) req.destroy(); });
  req.on('end', async () => {
    try {
      if (!algumConectado()) return responder(503, { erro: 'WhatsApp desconectado' });
      responder(200, await ROTAS[req.url](JSON.parse(b || '{}')));
    } catch (e) { responder(500, { erro: e.message }); }
  });
}).listen(Number(process.env.ROBO_PORTA || 3901), '127.0.0.1');
// ---------- 3) Achadinhos do Dia: posta a oferta que o site mandar, no grupo pelo endereço (jid) ----------
let enviandoAch = false;
async function cicloAchadinhos() {
  if (!algumConectado() || enviandoAch) return;
  enviandoAch = true;
  let a = null;
  try {
    a = await site('/api/achadinhos/proximo');
    if (!a) return;
    const { n, jid } = await paraGrupo('achadinhos', a.grupo, { vez: estado.vezAchadinhos || 0 });
    let enviado = false;
    if (a.imagem) {
      try { await n.sock.sendMessage(jid, { image: { url: a.imagem }, caption: a.texto }); enviado = true; }
      catch (e) { log('[achadinhos] imagem falhou, vai só o texto:', e.message); }
    }
    if (!enviado) await n.sock.sendMessage(jid, { text: a.texto });
    await site('/api/achadinhos/resultado', { chave: a.chave, ok: true });
    estado.vezAchadinhos = ((estado.vezAchadinhos || 0) + 1) % 3; gravar();
    log(`[achadinhos] oferta postada (${a.loja}) pelo ${nome(n)}`);
  } catch (e) {
    log('[achadinhos] falhou:', e.message);
    if (a) await site('/api/achadinhos/resultado', { chave: a.chave, ok: false, erro: e.message }).catch(() => {});
  } finally { enviandoAch = false; }
}

// ---------- 4) resumo diário para o grupo dos colaboradores (aba Sacas do painel) ----------
let enviandoEquipe = false;
async function cicloEquipe() {
  if (!algumConectado() || enviandoEquipe) return;
  enviandoEquipe = true;
  let a = null;
  try {
    a = await site('/api/aviso-equipe/proximo');
    if (!a) return;
    const { n, jid } = await paraGrupo('equipe', a.grupo);
    for (const texto of a.mensagens || []) {
      await n.sock.sendMessage(jid, { text: texto });
      await new Promise((r) => setTimeout(r, 3000));
    }
    await site('/api/aviso-equipe/resultado', { id: a.id, ok: true });
    log(`[equipe] resumo do dia enviado para "${a.grupo}" pelo ${nome(n)}`);
  } catch (e) {
    log('[equipe] falhou:', e.message);
    if (a) {
      await site('/api/aviso-equipe/resultado', { id: a.id, ok: false, erro: e.message }).catch(() => {});
      avisarCelular('Resumo dos colaboradores falhou', e.message);
    }
  } finally { enviandoEquipe = false; }
}

// Liga cada número: o pessoal enquanto estiver em uso; os outros quando já têm sessão ou a tela do QR está aberta.
function ligarNumeros() {
  const c = cfg();
  for (const n of Object.values(numeros)) {
    if (n.rodando) continue;
    if (n.id === 'pessoal' ? !c.pessoalAtivo : !nums.emUso(c, n.id) || (n.id === 'servidor' && !c.numeroServidor) || !(temSessao(n) || nums.qrPedido(config.DATA_DIR, Date.now(), n.id))) continue;
    iniciar(n).catch((e) => { n.rodando = false; log(`[${nome(n)}] não consegui iniciar:`, e.message); });
  }
}
ligarNumeros();
setInterval(ligarNumeros, 3000);
// O chip é pré-pago: sem recarga a linha é cancelada e o número se perde. Avisa uma vez por semana.
setInterval(() => {
  if (!nums.recargaVencendo(cfg()) || Date.now() - (estado.avisouRecarga || 0) < 7 * 86400_000) return;
  estado.avisouRecarga = Date.now(); gravar();
  avisarCelular('Recarregue o chip do servidor', 'Faz mais de 75 dias da última recarga. Sem recarga em 90 dias a Claro cancela a linha e o número do robô se perde. Depois de recarregar, toque em "Recarreguei hoje" em Conectar o WhatsApp.');
}, 3600_000);
setInterval(cicloSacas, 15_000);
setInterval(cicloEquipe, 60_000);
setInterval(cicloAchadinhos, 60_000);
log(`Robô iniciado. Atendimento ${ATENDER ? 'LIGADO (só números fora da agenda)' : 'desligado'} · grupos: ${GRUPOS.delivery} / ${GRUPOS.nex}`);
