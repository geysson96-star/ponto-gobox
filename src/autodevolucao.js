'use strict';
// Autoatendimento de devolução: um link só, para qualquer celular com câmera. O entregador mostra o
// QR do aplicativo do Mercado Livre (no celular dele), a página lê, e depois ele lê os pacotes.
//
// Sem login, então pode pouco: só começa com o QR de um entregador conhecido e gerado há pouco, só
// mexe nas leituras dele, não mostra outros nomes nem nada do painel, e o que ele lê fica "falta
// conferir" até o Mercado Livre mostrar a volta ou a equipe ler.
const crypto = require('node:crypto');
const dv = require('./devolucoes'); const ponte = require('./ponte-ml');
const CHAVE = 'autodevolucao'; const VALE_MS = 20 * 60_000; const QR_MAX_MS = 60 * 60_000;
const erro = (m, status = 400) => Object.assign(new Error(m), { status });
const novoToken = () => crypto.randomBytes(18).toString('base64url');
const fin = () => require('./financeiro');

function config(db) { let c = fin().ler(db, CHAVE, null); if (!c || !c.token) { c = { token: novoToken(), ativo: true }; fin().gravar(db, CHAVE, c); } return c; }
function trocarLink(db) { const c = { ...config(db), token: novoToken() }; fin().gravar(db, CHAVE, c); sessoes.clear(); return c; }
function ligar(db, ativo) { const c = { ...config(db), ativo: Boolean(ativo) }; fin().gravar(db, CHAVE, c); if (!c.ativo) sessoes.clear(); return c; }
function exigirToken(db, token) {
  const c = config(db); const t = String(token || '');
  if (t.length !== c.token.length || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(c.token))) throw erro('Este link não vale mais. Peça o novo na GoBox.', 404);
  if (!c.ativo) throw erro('A devolução pelo link está desligada agora. Fale com a equipe da GoBox.', 403);
}
const sessoes = new Map(); // só na memória: sessão -> { motorista, ate }
function daSessao(id, agora = Date.now()) {
  for (const [k, s] of sessoes) if (s.ate < agora) sessoes.delete(k);
  const s = sessoes.get(String(id || '')); if (!s) throw erro('Leia o QR do entregador de novo.', 401);
  s.ate = agora + VALE_MS; return s;
}
const comMl = (d) => ({ ...d, ml: enxuto(ponte.situacao(d.motorista)) });
// O entregador não vê a tela do ML nem os botões dela: só se deu certo.
const enxuto = (m) => (m ? { estado: m.estado, mensagem: m.mensagem, pacotes: m.pacotes } : null);

function entrar(db, texto, agora = Date.now()) {
  const t = String(texto || '').slice(0, 2000); const ha = ponte.geradoHa(t, agora);
  const i = dv.identificar(db, t, agora);
  if (!i.motorista) throw erro('Não reconheci este QR. Chame a equipe da GoBox para ler a primeira vez.', 409);
  if (ha !== null && (ha > QR_MAX_MS || ha < -10 * 60_000)) throw erro('Este QR é antigo. Abra de novo o QR no aplicativo do Mercado Livre e leia outra vez.', 409);
  const sessao = novoToken(); sessoes.set(sessao, { motorista: i.motorista, ate: agora + VALE_MS });
  const d = { sessao, ...dv.doMotorista(db, i.motorista, agora), ml: null };
  if (ponte.ligadaPara(db, 'todos')) d.ml = ponte.eQrDoMl(t) ? enxuto(ponte.iniciar(i.motorista, t)) : { estado: 'sem_qr', mensagem: 'Para dar entrada também no Mercado Livre, leia o QR do aplicativo do Mercado Livre.', pacotes: {} };
  return d;
}
function pacote(db, id, texto) {
  const s = daSessao(id); const r = dv.lerPacote(db, { motorista: s.motorista, texto: String(texto || '').slice(0, 2000), origem: 'link', por: 'autoatendimento' });
  if (r.situacao !== 'com_outro' && ponte.ligadaPara(db, 'todos')) ponte.pacote(s.motorista, r.codigo);
  return comMl(r);
}
const desfazer = (db, id, dev) => comMl(dv.desfazer(db, dev, { motorista: daSessao(id).motorista }));
const estado = (db, id) => comMl(dv.doMotorista(db, daSessao(id).motorista));
async function terminar(db, id) {
  const { motorista } = daSessao(id); sessoes.delete(String(id)); const d = dv.doMotorista(db, motorista);
  const m = await ponte.terminar(db, motorista).catch((e) => ({ estado: 'falhou', mensagem: e.message, pacotes: {} }));
  const erros = m ? Object.values(m.pacotes || {}).filter((p) => p.situacao === 'erro').length : 0;
  // Só chama o dono se ficou algo por fazer no Mercado Livre.
  if (m && (m.faltaTerminar || m.estado === 'falhou' || erros)) {
    require('./avisar').avisar(require('./config').DATA_DIR || 'data', `Devolução de ${motorista}: falta terminar no ML`,
      `${d.itens.length} pacote(s) lido(s).${erros ? ` ${erros} o Mercado Livre não aceitou.` : ''} ${m.faltaTerminar ? 'Abra a tela de devolução para tocar no botão final.' : m.mensagem || ''}`).catch(() => {});
  }
  return { ...comMl(d), terminou: true };
}
module.exports = { config, trocarLink, ligar, exigirToken, entrar, pacote, desfazer, estado, terminar, _: { sessoes } };
