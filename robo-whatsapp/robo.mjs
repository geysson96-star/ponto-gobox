// Robô do WhatsApp da GoBox (roda no S23, ao lado do site).
//
// 1) Avisos das sacas: pega na fila do site (a mesma que o n8n usava) e manda no grupo
//    certo — Delivery no "Delivery - GoBox", Next no "Gobox_Entregadores" — e confirma.
// 2) Atendimento: responde mensagens de clientes no privado com o atendente do site
//    (só dados públicos: horário, endereço, situação do pacote pelo código).
//    Fica quieto numa conversa quando alguém da GoBox responde à mão (60 min) ou quando
//    o cliente pede uma pessoa (12 h). Nunca responde em grupos.
//
// Conecta pelo WhatsApp Web: na primeira vez mostra um QR Code (pm2 logs robo).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, Browsers, ALL_WA_PATCH_NAMES } from 'baileys';
import qrcode from 'qrcode-terminal';
import pino from 'pino';

const require = createRequire(import.meta.url);
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const config = require('../src/config'); // carrega o .env do site
const SITE = `http://127.0.0.1:${config.PORT}`;
const CHAVE = process.env.EXTENSAO_CHAVE || '';
const SESSAO = path.join(config.DATA_DIR, 'robo-whatsapp-sessao');
const ESTADO_ARQ = path.join(config.DATA_DIR, 'robo-whatsapp.json');
// Contatos salvos na agenda do WhatsApp: o atendimento NUNCA responde quem está aqui.
const CONTATOS_ARQ = path.join(config.DATA_DIR, 'robo-whatsapp-contatos.json');
const MIN_CONTATOS = 20; // abaixo disso a agenda não carregou: o atendimento fica calado
const GRUPOS = {
  delivery: process.env.ROBO_GRUPO_DELIVERY || 'Delivery - GoBox',
  nex: process.env.ROBO_GRUPO_NEX || 'Gobox_Entregadores'
};
const ATENDER = !['0', 'false', 'nao', 'não'].includes(String(process.env.ROBO_ATENDER || '1').toLowerCase());
const SILENCIO_HUMANO_MS = 60 * 60_000;
const SILENCIO_PEDIU_PESSOA_MS = 12 * 3600_000;
const JUNTAR_MS = 7000; // espera o cliente terminar de digitar várias mensagens

const log = (...a) => console.log(new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Bahia' }), ...a);
let estado = { conversas: {} };
try { estado = { conversas: {}, ...JSON.parse(fs.readFileSync(ESTADO_ARQ, 'utf8')) }; } catch { /* primeira vez */ }
let contatos = new Set();
try { contatos = new Set(JSON.parse(fs.readFileSync(CONTATOS_ARQ, 'utf8'))); } catch { /* ainda não carregou */ }
let gravarContatosT = null;
function guardarContatos(lista) {
  let novos = 0;
  for (const c of lista || []) {
    if (!c || !c.name) continue; // só quem tem nome salvo na agenda
    for (const j of [c.id, c.lid, c.phoneNumber, c.jid]) if (j && !contatos.has(j)) { contatos.add(j); novos += 1; }
  }
  if (novos) { clearTimeout(gravarContatosT); gravarContatosT = setTimeout(() => { fs.writeFile(CONTATOS_ARQ, JSON.stringify([...contatos]), () => {}); log(`[contatos] agenda: ${contatos.size} números/ids salvos`); }, 3000); }
}
const ehContato = (...ids) => ids.some((j) => j && contatos.has(j));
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

let sock = null;
let conectado = false;
// Situação da conexão, lida pelo site (tela Deck): conectado ou não, desde quando.
const STATUS_ARQ = path.join(config.DATA_DIR, 'robo-whatsapp-status.json');
// QR para conectar o WhatsApp, mostrado no painel (/admin/whatsapp.html). Vale segundos e some ao conectar.
const QR_ARQ = path.join(config.DATA_DIR, 'robo-whatsapp-qr.txt');
function gravarQr(qr) { try { if (qr) fs.writeFileSync(QR_ARQ, qr, { mode: 0o600 }); else fs.rmSync(QR_ARQ, { force: true }); } catch { /* sem disco */ } }
let avisouQr = 0;
function gravarStatus(extra) { try { fs.writeFileSync(STATUS_ARQ, JSON.stringify({ conectado, em: new Date().toISOString(), contatos: contatos.size, ...extra })); } catch { /* sem disco */ } }
let gruposCache = { em: 0, porNome: new Map() };
async function jidDoGrupo(nome) {
  if (Date.now() - gruposCache.em > 10 * 60_000 || !gruposCache.porNome.size) {
    const g = await sock.groupFetchAllParticipating();
    gruposCache = { em: Date.now(), porNome: new Map(Object.values(g).map((x) => [String(x.subject || '').trim().toLowerCase(), x.id])) };
  }
  const limpar = (t) => String(t).toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
  const alvo = limpar(nome);
  const exato = gruposCache.porNome.get(String(nome).trim().toLowerCase());
  if (exato) return exato;
  for (const [n, id] of gruposCache.porNome) if (limpar(n) === alvo) return id; // ignora emoji, espaço, acento
  return null;
}

// ---------- 1) avisos das sacas ----------
let enviandoSacas = false;
async function cicloSacas() {
  if (!conectado || enviandoSacas) return;
  enviandoSacas = true;
  try {
    for (let i = 0; i < 5; i += 1) {
      const a = await site('/api/sacas/proximo');
      if (!a) break;
      const nome = GRUPOS[a.grupo] || GRUPOS.delivery;
      try {
        const jid = await jidDoGrupo(nome);
        if (!jid) throw new Error(`Grupo "${nome}" não encontrado neste WhatsApp.`);
        await sock.sendMessage(jid, { text: a.texto });
        await site(`/api/sacas/avisos/${encodeURIComponent(a.id)}/resultado`, { ok: true });
        log(`[sacas] aviso ${a.grupoRotulo || a.grupo} enviado para "${nome}"`);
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
const pendentes = new Map(); // jid -> { textos, timer, nome }
const enviadasPeloRobo = new Set(); // para não confundir a resposta do robô com alguém da GoBox digitando
function textoDa(m) {
  const x = m.message || {};
  return x.conversation || (x.extendedTextMessage && x.extendedTextMessage.text) || (x.imageMessage && x.imageMessage.caption) || '';
}
async function responder(jid) {
  const p = pendentes.get(jid); pendentes.delete(jid);
  if (!p || !p.textos.length) return;
  const c = conversa(jid);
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

async function iniciar() {
  fs.mkdirSync(SESSAO, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(SESSAO);
  let version;
  try { ({ version } = await fetchLatestBaileysVersion()); } catch { /* usa a padrão */ }
  sock = makeWASocket({ auth: state, version, logger: pino({ level: 'silent' }), browser: Browsers.ubuntu('GoBox Robô'), markOnlineOnConnect: false, syncFullHistory: false });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      gravarStatus({ precisaQr: true }); gravarQr(qr);
      log('Precisa do QR: painel > Servidor > Conectar o WhatsApp (ou leia aqui: WhatsApp da GoBox > Aparelhos conectados > Conectar aparelho)');
      qrcode.generate(qr, { small: true });
      // O QR muda a cada poucos segundos: um aviso a cada 6 horas basta.
      if (Date.now() - avisouQr > 6 * 3600_000) { avisouQr = Date.now(); avisarCelular('Robô do WhatsApp', 'Precisa conectar de novo. Abra o painel › Servidor › Conectar o WhatsApp e leia o QR com o WhatsApp da GoBox.'); }
    }
    if (connection === 'open') {
      conectado = true; gravarQr(null); avisouQr = 0; log('Conectado ao WhatsApp.'); gruposCache.em = 0; gravarStatus();
      setTimeout(async () => { try { const g = await sock.groupMetadata('120363431704608762@g.us'); log(`[achadinhos] grupo encontrado: "${g.subject}" (${g.participants.length} participantes)`); } catch (e) { log('[achadinhos] grupo dos Achadinhos NÃO encontrado neste WhatsApp:', e.message); } }, 8000);
      // Confere se está no grupo dos colaboradores.
      setTimeout(async () => { try { const jid = await jidDoGrupo(process.env.ROBO_GRUPO_EQUIPE || 'GoBox_Colaboradores'); log(jid ? '[equipe] grupo dos colaboradores encontrado' : '[equipe] grupo dos colaboradores NÃO encontrado neste WhatsApp'); } catch (e) { log('[equipe] não consegui listar os grupos:', e.message); } }, 12000);
      if (contatos.size < MIN_CONTATOS) {
        // A agenda só vem inteira no primeiro pareamento: pede de novo, do zero.
        setTimeout(async () => {
          try {
            await state.keys.set({ 'app-state-sync-version': Object.fromEntries(ALL_WA_PATCH_NAMES.map((n) => [n, null])) });
            await sock.resyncAppState(ALL_WA_PATCH_NAMES, true);
            log(`[contatos] agenda recarregada: ${contatos.size} números/ids`);
          } catch (e) { log('[contatos] não consegui recarregar a agenda:', e.message); }
        }, 5000);
      } else log(`[contatos] agenda: ${contatos.size} números/ids salvos`);
      // Confere os grupos dos avisos (sem mandar nada).
      setTimeout(async () => {
        for (const [tipo, nome] of Object.entries(GRUPOS)) {
          try { log(`[grupos] ${tipo}: "${nome}" ${await jidDoGrupo(nome) ? 'encontrado' : 'NÃO encontrado neste WhatsApp'}`); }
          catch (e) { log('[grupos] erro ao listar:', e.message); }
        }
        try { log(`[grupos] ${gruposCache.porNome.size} grupos neste WhatsApp`); } catch { /* sem lista */ }
      }, 3000);
    }
    if (connection === 'close') {
      conectado = false; gravarStatus();
      const cod = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output ? lastDisconnect.error.output.statusCode : 0;
      if (cod === DisconnectReason.loggedOut) {
        log('O WhatsApp desconectou este aparelho. Apagando a sessão; vai pedir QR de novo.');
        fs.rmSync(SESSAO, { recursive: true, force: true });
        avisarCelular('Robô do WhatsApp desconectado', 'O aparelho foi desconectado. Abra o painel › Servidor › Conectar o WhatsApp e leia o QR com o WhatsApp da GoBox.');
      } else log('Conexão caiu (código', cod, '). Reconectando…');
      setTimeout(iniciar, 5000);
    }
  });
  sock.ev.on('contacts.upsert', guardarContatos);
  sock.ev.on('contacts.update', guardarContatos);
  sock.ev.on('messaging-history.set', ({ contacts: cs }) => guardarContatos(cs));
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) {
      const jid = m.key.remoteJid || '';
      if (!jid.endsWith('@s.whatsapp.net') && !jid.endsWith('@lid')) continue; // só conversas privadas
      if (m.key.fromMe && enviadasPeloRobo.has(m.key.id)) continue;
      if (m.key.fromMe) { conversa(jid).humanoAte = Math.max(conversa(jid).humanoAte, Date.now() + SILENCIO_HUMANO_MS); gravar(); continue; }
      if (!ATENDER) continue;
      if (contatos.size < MIN_CONTATOS) continue; // agenda não carregada: não arrisca responder conhecidos
      if (ehContato(jid, m.key.remoteJidAlt, m.key.senderPn, m.key.participantAlt)) continue; // contato salvo: é pessoal
      const t = textoDa(m).trim();
      if (!t) continue;
      const p = pendentes.get(jid) || { textos: [], nome: m.pushName || '' };
      p.textos.push(t); clearTimeout(p.timer);
      p.timer = setTimeout(() => responder(jid), JUNTAR_MS);
      pendentes.set(jid, p);
    }
  });
}

if (!CHAVE) { console.error('Falta EXTENSAO_CHAVE no .env do site.'); process.exit(1); }

// ---------- comandos do próprio site (só de dentro do celular, com a chave do site) ----------
const soDigitos = (x) => String(x || '').split(/[:@]/)[0].replace(/\D/g, '');
// O WhatsApp guarda muitos números do Brasil sem o 9 da frente: compara o DDD e os 8 últimos.
const mesmoNumero = (a, b) => { const n = (x) => { const d = soDigitos(x).replace(/^55(?=\d{10,11}$)/, ''); return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : ''; }; return !!n(a) && n(a) === n(b); };
const ehPessoa = (p, alvo) => [p.id, p.lid, p.phoneNumber, p.jid].some((j) => j && (j === alvo.jid || j === alvo.lid || (!String(j).endsWith('@lid') && mesmoNumero(j, alvo.jid))));

// Coloca um número num grupo em que este WhatsApp é administrador e, se pedido, o torna administrador.
async function colocarNoGrupo({ grupo, numero, administrador }) {
  const [achado] = (await sock.onWhatsApp(soDigitos(numero))) || [];
  if (!achado || !achado.exists) throw new Error('Esse número ainda não tem WhatsApp.');
  const alvo = { jid: achado.jid, lid: achado.lid };
  const jid = /@g\.us$/.test(grupo) ? grupo : await jidDoGrupo(GRUPOS[grupo] || grupo);
  if (!jid) throw new Error(`Grupo "${grupo}" não encontrado neste WhatsApp.`);
  const olhar = async () => { const m = await sock.groupMetadata(jid); return { m, p: m.participants.find((x) => ehPessoa(x, alvo)) }; };
  let { m, p } = await olhar();
  const eu = m.participants.find((x) => ehPessoa(x, { jid: sock.user.id, lid: sock.user.lid && sock.user.lid.replace(/:\d+@/, '@') }));
  if (!eu || !eu.admin) throw new Error(`O WhatsApp do robô não é administrador do grupo "${m.subject}".`);
  const passos = [];
  if (!p) {
    const [r] = await sock.groupParticipantsUpdate(jid, [alvo.jid], 'add');
    if (r && r.status !== '200' && r.status !== '409') throw new Error(r.status === '403' ? 'A privacidade desse número não deixa ser colocado em grupo: entre pelo link de convite.' : `O WhatsApp recusou (código ${r.status}).`);
    passos.push('entrou'); await new Promise((ok) => setTimeout(ok, 3000)); ({ m, p } = await olhar());
    if (!p) throw new Error('O WhatsApp aceitou, mas o número ainda não aparece no grupo.');
  }
  if (administrador && !p.admin) {
    await sock.groupParticipantsUpdate(jid, [p.id], 'promote');
    passos.push('virou administrador'); await new Promise((ok) => setTimeout(ok, 3000)); ({ m, p } = await olhar());
  }
  log(`[numeros] "${m.subject}": ${passos.join(' e ') || 'já estava certo'}`);
  return { grupo: m.subject, noGrupo: !!p, administrador: !!(p && p.admin), passos, soAdministradorPosta: !!m.announce, administradores: m.participants.filter((x) => x.admin).length };
}

// POST /enviar {"grupo":"delivery"|"nex"|"<nome do grupo>","texto":"..."} · POST /grupo {"grupo","numero","administrador"}
http.createServer((req, res) => {
  const responder = (st, obj) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (req.method !== 'POST' || !['/enviar', '/grupo'].includes(req.url) || req.headers.authorization !== `Bearer ${CHAVE}`) return responder(404, { erro: 'não encontrado' });
  let b = '';
  req.on('data', (c) => { b += c; if (b.length > 5000) req.destroy(); });
  req.on('end', async () => {
    try {
      const corpo = JSON.parse(b || '{}');
      if (!conectado) return responder(503, { erro: 'WhatsApp desconectado' });
      if (req.url === '/grupo') return responder(200, await colocarNoGrupo(corpo));
      const { grupo, texto } = corpo;
      const nome = GRUPOS[grupo] || grupo;
      const jid = await jidDoGrupo(nome);
      if (!jid || !String(texto || '').trim()) return responder(400, { erro: `grupo "${nome}" não encontrado ou texto vazio` });
      await sock.sendMessage(jid, { text: String(texto).slice(0, 2000) });
      log(`[manual] mensagem enviada para "${nome}"`);
      responder(200, { ok: true, grupo: nome });
    } catch (e) { responder(500, { erro: e.message }); }
  });
}).listen(Number(process.env.ROBO_PORTA || 3901), '127.0.0.1');
// ---------- 3) Achadinhos do Dia: posta a oferta que o site mandar, no grupo pelo endereço (jid) ----------
let enviandoAch = false;
async function cicloAchadinhos() {
  if (!conectado || enviandoAch) return;
  enviandoAch = true;
  let a = null;
  try {
    a = await site('/api/achadinhos/proximo');
    if (!a) return;
    try { await sock.groupMetadata(a.grupo); } catch { throw new Error('Este WhatsApp não está no grupo dos Achadinhos.'); }
    let enviado = false;
    if (a.imagem) {
      try { await sock.sendMessage(a.grupo, { image: { url: a.imagem }, caption: a.texto }); enviado = true; }
      catch (e) { log('[achadinhos] imagem falhou, vai só o texto:', e.message); }
    }
    if (!enviado) await sock.sendMessage(a.grupo, { text: a.texto });
    await site('/api/achadinhos/resultado', { chave: a.chave, ok: true });
    log(`[achadinhos] oferta postada (${a.loja})`);
  } catch (e) {
    log('[achadinhos] falhou:', e.message);
    if (a) await site('/api/achadinhos/resultado', { chave: a.chave, ok: false, erro: e.message }).catch(() => {});
  } finally { enviandoAch = false; }
}

// ---------- 4) resumo diário para o grupo dos colaboradores (aba Sacas do painel) ----------
let enviandoEquipe = false;
async function cicloEquipe() {
  if (!conectado || enviandoEquipe) return;
  enviandoEquipe = true;
  let a = null;
  try {
    a = await site('/api/aviso-equipe/proximo');
    if (!a) return;
    const jid = await jidDoGrupo(a.grupo);
    if (!jid) throw new Error(`Grupo "${a.grupo}" não encontrado neste WhatsApp.`);
    for (const texto of a.mensagens || []) {
      await sock.sendMessage(jid, { text: texto });
      await new Promise((r) => setTimeout(r, 3000));
    }
    await site('/api/aviso-equipe/resultado', { id: a.id, ok: true });
    log(`[equipe] resumo do dia enviado para "${a.grupo}"`);
  } catch (e) {
    log('[equipe] falhou:', e.message);
    if (a) {
      await site('/api/aviso-equipe/resultado', { id: a.id, ok: false, erro: e.message }).catch(() => {});
      avisarCelular('Resumo dos colaboradores falhou', e.message);
    }
  } finally { enviandoEquipe = false; }
}

iniciar();
setInterval(cicloSacas, 15_000);
setInterval(cicloEquipe, 60_000);
setInterval(cicloAchadinhos, 60_000);
log(`Robô iniciado. Atendimento ${ATENDER ? 'LIGADO (só números fora da agenda)' : 'desligado'} · grupos: ${GRUPOS.delivery} / ${GRUPOS.nex}`);
