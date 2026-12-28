'use strict';
// O que o robô do WhatsApp faz com cada mensagem que chega (só regras, sem conexão nenhuma).

const AUTOMATICA_MS = 6000; // resposta que sai do celular logo depois da mensagem do cliente é a saudação automática do WhatsApp Business
const ATRASADA_MAX_MS = 6 * 3600_000; // mensagem que chegou com o robô fora do ar: ainda vale responder até aqui
const LIMITE = { respostas: 15, em: 30 * 60_000 }; // trava contra dois robôs conversando sem parar

const campo = (x, ...nomes) => { for (const n of nomes) if (x && x[n]) return x[n]; return null; };
// `x` é o conteúdo já desembrulhado (sem mensagem temporária, visualização única etc.).
function ler(x) {
  if (!x) return { tipo: null, texto: '' };
  const texto = x.conversation || (x.extendedTextMessage && x.extendedTextMessage.text)
    || (campo(x, 'imageMessage', 'videoMessage', 'documentMessage') || {}).caption
    || (x.buttonsResponseMessage && x.buttonsResponseMessage.selectedDisplayText)
    || (x.templateButtonReplyMessage && x.templateButtonReplyMessage.selectedDisplayText)
    || (x.listResponseMessage && x.listResponseMessage.title) || '';
  if (String(texto).trim()) return { tipo: 'texto', texto: String(texto).trim() };
  if (x.audioMessage) return { tipo: 'audio', texto: '', segundos: Number(x.audioMessage.seconds) || 0 };
  if (x.imageMessage || x.videoMessage) return { tipo: 'foto', texto: '' };
  if (x.documentMessage) return { tipo: 'arquivo', texto: '' };
  if (x.locationMessage || x.contactMessage || x.contactsArrayMessage) return { tipo: 'arquivo', texto: '' };
  return { tipo: null, texto: '' }; // figurinha, reação, aviso do próprio WhatsApp
}
const SEM_TEXTO = {
  audio: 'Oi! Não consegui ouvir o seu áudio. Pode me escrever o que você precisa? Se for sobre um pacote, mande também o código de rastreio.',
  foto: 'Oi! Recebi a sua foto, mas ainda não consigo ler imagem. Pode me escrever o que você precisa? Se for sobre um pacote, mande o código de rastreio.',
  arquivo: 'Oi! Recebi, mas ainda não consigo abrir esse tipo de mensagem. Pode me escrever o que você precisa? Se for sobre um pacote, mande o código de rastreio.'
};
// Nos robôs criados no painel não há pacote nem rastreio.
const SEM_TEXTO_OUTRO = {
  audio: 'Oi! Não consegui ouvir o seu áudio. Pode me escrever o que você precisa?',
  foto: 'Oi! Recebi a sua foto, mas ainda não consigo ler imagem. Pode me escrever o que você precisa?',
  arquivo: 'Oi! Recebi, mas ainda não consigo abrir esse tipo de mensagem. Pode me escrever o que você precisa?'
};
const horaDa = (m, agora = Date.now()) => { const t = m && m.messageTimestamp; const s = Number(t && typeof t === 'object' && 'low' in t ? t.low : t); return s > 0 ? s * 1000 : agora; };

// Saiu do celular da GoBox: foi gente ou a saudação automática do WhatsApp Business?
// A saudação sai em segundos; o texto dela fica guardado para ser reconhecido depois, mesmo se atrasar.
function automatica(textos, { texto, entrouEm, em }) {
  const t = String(texto || '').trim();
  if (t && textos.includes(t)) return true;
  const passou = em - (entrouEm || 0);
  if (!entrouEm || passou < -2000 || passou > AUTOMATICA_MS) return false;
  if (t.length >= 15) { textos.push(t); if (textos.length > 6) textos.shift(); }
  return true;
}
// Conversa que passou do limite de respostas: provavelmente é outro robô do outro lado.
function passouDoLimite(respostas, agora = Date.now()) {
  while (respostas.length && agora - respostas[0] > LIMITE.em) respostas.shift();
  return respostas.length >= LIMITE.respostas;
}

module.exports = { ler, automatica, passouDoLimite, horaDa, SEM_TEXTO, SEM_TEXTO_OUTRO, LIMITE, AUTOMATICA_MS, ATRASADA_MAX_MS };
