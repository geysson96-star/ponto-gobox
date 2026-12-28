'use strict';
// Robô do Direct do Instagram (@goboxtobias), rodando no S23 (antes era um fluxo do n8n no PC).
// A Meta manda as mensagens para /webhook/gobox-instagram (pelo ngrok, endereço fixo); o robô responde
// com o mesmo atendimento do WhatsApp (só dados públicos: horário, endereço, situação do pacote).
// - Se você responder pelo app do Instagram, o robô fica quieto naquela conversa por 2 h.
// - Se o cliente pedir uma pessoa, o robô para por 2 h e avisa no celular (ntfy).
// - O token do Instagram vale 60 dias: o robô renova sozinho uma vez por dia.
// Segredos (IG_TOKEN, IG_VERIFY_TOKEN, IG_APP_SECRET) ficam só no .env do S23.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PAUSA_MS = 2 * 3600_000;
const CONTA_PADRAO = '17841439473585998'; // id da conta @goboxtobias na API (não é segredo)

function criar({ db, dataDir, atendimento = require('./atendimento'), fetchFn = fetch, agora = () => Date.now() }) {
  const arq = dataDir ? path.join(dataDir, 'instagram.json') : null;
  let est = { pausa: {}, bot: {}, hist: {}, token: null, renovadoEm: 0, ultima: null, erro: null, respondidas: 0 };
  try { if (arq) est = { ...est, ...JSON.parse(fs.readFileSync(arq, 'utf8')) }; } catch { /* primeiro uso */ }
  const gravar = () => { if (!arq) return; try { fs.writeFileSync(arq + '.tmp', JSON.stringify(est)); fs.renameSync(arq + '.tmp', arq); } catch (e) { console.error('[instagram] gravar', e.message); } };
  const token = () => (est.desligado ? '' : est.token || process.env.IG_TOKEN || '');
  const conta = () => est.conta || process.env.IG_CONTA || CONTA_PADRAO;
  const configurado = () => Boolean(token());

  function avisarDono(texto) {
    let topico = '';
    try { topico = dataDir ? JSON.parse(fs.readFileSync(path.join(dataDir, 'monitor.json'), 'utf8')).topico || '' : ''; } catch { /* sem monitor */ }
    if (!topico) return;
    fetchFn(`https://ntfy.sh/${encodeURIComponent(topico)}`, { method: 'POST', headers: { Title: 'Instagram da GoBox' }, body: texto }).catch(() => {});
  }

  async function enviar(cliente, texto) {
    const corpo = JSON.stringify({ recipient: { id: cliente }, message: { text: texto.slice(0, 990) } });
    // Token do Facebook ("EAA…", login unificado) vai pelo graph.facebook.com; token do Instagram ("IG…") pelo graph.instagram.com.
    const fb = [`https://graph.facebook.com/v23.0/${conta()}/messages`, 'https://graph.facebook.com/v23.0/me/messages'];
    const ig = [`https://graph.instagram.com/v23.0/${conta()}/messages`];
    const urls = /^EAA/.test(token()) ? [...fb, ...ig] : [...ig, ...fb];
    let ultimoErro = '';
    for (const u of urls) {
      const r = await fetchFn(u, { method: 'POST', headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' }, body: corpo, signal: AbortSignal.timeout(20_000) });
      if (r.ok) return true;
      const j = await r.json().catch(() => ({}));
      ultimoErro = `${r.status} ${(j.error && j.error.message) || ''}`.trim();
    }
    throw new Error(`Instagram recusou o envio: ${ultimoErro}`);
  }

  function descrever(msg) {
    if (msg.text) return msg.text;
    const a = (msg.attachments || [])[0];
    if (!a) return '';
    if (a.type === 'audio') return '[O cliente enviou um áudio]';
    if (a.type === 'image' || a.type === 'video') return '[O cliente enviou uma imagem ou vídeo sem texto]';
    if (a.type === 'story_mention') return '[O cliente marcou a GoBox em um story]';
    return '[O cliente enviou um anexo]';
  }

  async function atender(cliente, texto) {
    const hist = est.hist[cliente] || [];
    let r;
    try {
      r = await atendimento.responder(db, { mensagem: texto, historico: hist });
    } catch (e) {
      r = { resposta: 'Oi! Recebemos sua mensagem e já vamos te responder. 😊', humano: true };
      est.erro = `IA: ${e.message}`;
    }
    est.bot[cliente] = agora();
    await enviar(cliente, r.resposta);
    est.hist[cliente] = [...hist, { de: 'cliente', texto }, { de: 'robo', texto: r.resposta }].slice(-8);
    est.respondidas += 1;
    est.ultima = new Date(agora()).toISOString();
    if (r.humano) {
      est.pausa[cliente] = agora() + PAUSA_MS;
      avisarDono(`Cliente pediu atendente no Direct do @goboxtobias. Última mensagem: ${texto.slice(0, 200)}`);
    }
  }

  // Corpo do webhook da Meta. Devolve quantas mensagens foram para o atendimento.
  async function receber(body) {
    if (!body || body.object !== 'instagram' || !configurado()) return 0;
    const fila = [];
    for (const entry of body.entry || []) {
      const minha = String(entry.id || '');
      for (const ev of entry.messaging || []) {
        const msg = ev.message;
        if (!msg) continue;
        if (msg.is_echo) {
          const cliente = String((ev.recipient && ev.recipient.id) || '');
          if (agora() - (est.bot[cliente] || 0) < 30_000) continue; // resposta do próprio robô
          est.pausa[cliente] = agora() + PAUSA_MS; // foi você respondendo pelo app
          continue;
        }
        const cliente = String((ev.sender && ev.sender.id) || '');
        if (!cliente || cliente === minha) continue;
        if ((est.pausa[cliente] || 0) > agora()) continue;
        const texto = descrever(msg);
        if (texto) fila.push({ cliente, texto });
      }
    }
    for (const { cliente, texto } of fila.slice(0, 5)) {
      try { await atender(cliente, texto); est.erro = null; } catch (e) { est.erro = e.message; console.error('[instagram]', e.message); }
    }
    gravar();
    return fila.length;
  }

  // Renova o token (vale 60 dias) uma vez por dia.
  async function renovar() {
    // Só o token do Instagram ("IG…") vence em 60 dias e se renova assim; o do Facebook ("EAA…") de página não vence.
    if (!configurado() || !/^IG/.test(token()) || agora() - est.renovadoEm < 23 * 3600_000) return false;
    try {
      const r = await fetchFn(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token())}`, { signal: AbortSignal.timeout(20_000) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.access_token) { est.token = j.access_token; est.renovadoEm = agora(); gravar(); return true; }
      est.erro = `renovar token: ${r.status} ${(j.error && j.error.message) || ''}`.trim();
    } catch (e) { est.erro = `renovar token: ${e.message}`; }
    est.renovadoEm = agora() - 22 * 3600_000; // tenta de novo em ~1 h
    gravar();
    return false;
  }

  function verificar(query) {
    const v = process.env.IG_VERIFY_TOKEN;
    if (v && query['hub.mode'] === 'subscribe' && query['hub.verify_token'] === v) return String(query['hub.challenge'] || '');
    return null;
  }

  function assinaturaOk(raw, header) {
    const segredo = process.env.IG_APP_SECRET;
    if (!segredo) return true;
    if (!header || !raw) return false;
    const esperado = 'sha256=' + crypto.createHmac('sha256', segredo).update(raw).digest('hex');
    try { return crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(String(header))); } catch { return false; }
  }

  // Troca de conta pelo painel: confere a chave no Instagram antes de guardar.
  async function trocar(chave) {
    const t = String(chave || '').trim(); const e = (m, status = 400) => Object.assign(new Error(m), { status });
    if (!/^(IG|EAA)[\w.-]{30,600}$/.test(t)) throw e('Essa chave não parece completa. Ela começa com IG ou EAA.');
    const urls = /^EAA/.test(t) ? ['https://graph.facebook.com/v23.0/me?fields=instagram_business_account{id,username}'] : ['https://graph.instagram.com/v23.0/me?fields=user_id,username'];
    let r; try { r = await fetchFn(urls[0], { headers: { Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(20_000) }); } catch { throw e('Não consegui falar com o Instagram agora. Nada mudou.', 502); }
    const j = await r.json().catch(() => ({})); const c = j.instagram_business_account || { id: j.user_id, username: j.username };
    if (!r.ok || !c.id) throw e('O Instagram recusou essa chave. Nada mudou.', 409);
    est.token = t; est.conta = String(c.id); est.usuario = c.username || ''; est.desligado = false; est.erro = null; est.renovadoEm = 0; gravar();
  }
  function sair() { est.desligado = true; est.token = null; est.usuario = ''; est.erro = null; gravar(); }

  function situacao() {
    return { usuario: est.usuario || '', configurado: configurado(), ultima: est.ultima, erro: est.erro, respondidas: est.respondidas, pausadas: Object.values(est.pausa).filter((t) => t > agora()).length };
  }

  return { trocar, sair, receber, renovar, verificar, assinaturaOk, situacao, _estado: () => est };
}

module.exports = { criar };
