'use strict';
// Quais números de WhatsApp o robô usa e o que cada um faz.
//   servidor: o número do chip do S23 (Achadinhos e avisos nos grupos)
//   empresa:  o número da GoBox (respostas aos clientes); ao ler o QR, assume sozinho o atendimento
//   pessoal:  o número do dono, que segura cada função até outro assumir
// O robô (robo-whatsapp/robo.mjs) e o painel leem e gravam o mesmo arquivo na pasta de dados.
const fs = require('node:fs');
const path = require('node:path');

const ARQ = 'robo-whatsapp-numeros.json';
const NUMEROS = ['servidor', 'empresa', 'pessoal'];
const FUNCOES = {
  achadinhos: 'Ofertas no grupo dos Achadinhos',
  sacas: 'Avisos das sacas (Delivery e Entregadores)',
  equipe: 'Resumo dos colaboradores',
  atendimento: 'Responder os clientes'
};
// Quem pode fazer cada função: os grupos são do servidor; os clientes, da empresa.
const OPCOES = { achadinhos: ['servidor', 'pessoal'], sacas: ['servidor', 'pessoal'], equipe: ['servidor', 'pessoal'], atendimento: ['empresa', 'servidor', 'pessoal'] };
const PADRAO = { numeroServidor: '', numeroEmpresa: '', responderSalvos: false, pessoalAtivo: true, achadinhosSoServidor: false, aquecerAte: 0, recargaEm: 0, funcoes: { achadinhos: 'pessoal', sacas: 'pessoal', equipe: 'pessoal', atendimento: 'pessoal' } };
// Número novo que já começa mandando muita propaganda é bloqueado mais fácil: na primeira semana ele
// faz 1 de cada 3 postagens dos Achadinhos e o pessoal faz as outras. Se o pessoal já não é administrador
// (só o do servidor pode postar), as ofertas saem três vezes mais espaçadas nessa semana.
const AQUECER_MS = 7 * 86400_000;
const RECARGA_AVISO_MS = 75 * 86400_000; // a Claro cancela a linha 90 dias depois da última recarga

const PASTAS = {
  pessoal: { sessao: 'robo-whatsapp-sessao', status: 'robo-whatsapp-status.json', qr: 'robo-whatsapp-qr.txt', contatos: 'robo-whatsapp-contatos.json' },
  servidor: { sessao: 'robo-whatsapp-servidor-sessao', status: 'robo-whatsapp-servidor-status.json', qr: 'robo-whatsapp-servidor-qr.txt', contatos: 'robo-whatsapp-servidor-contatos.json', pedido: 'robo-whatsapp-servidor-pedido' },
  empresa: { sessao: 'robo-whatsapp-empresa-sessao', status: 'robo-whatsapp-empresa-status.json', qr: 'robo-whatsapp-empresa-qr.txt', contatos: 'robo-whatsapp-empresa-contatos.json', pedido: 'robo-whatsapp-empresa-pedido' }
};
const robos = require('./robos');
const arquivos = (n) => PASTAS[n] || robos.pastas(n); // os três da casa e os robôs criados no painel
const lerJson = (dir, nome) => { try { return JSON.parse(fs.readFileSync(path.join(dir, nome), 'utf8')); } catch { return null; } };

const soDigitos = (x) => String(x || '').split(/[:@]/)[0].replace(/\D/g, '');
// O WhatsApp guarda muitos números do Brasil sem o 9 da frente: compara o DDD e os 8 últimos.
const chave = (x) => { const d = soDigitos(x).replace(/^55(?=\d{10,11}$)/, ''); return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : ''; };
const mesmoNumero = (a, b) => Boolean(chave(a)) && chave(a) === chave(b);
const mostrar = (n) => { const d = soDigitos(n).replace(/^55(?=\d{10,11}$)/, ''); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : ''; };

// Número completo com o 9 da frente, para links (wa.me) e para mostrar.
const completo = (n) => { const d = soDigitos(n).replace(/^55(?=\d{10,11}$)/, ''); return d.length === 10 && /[6-9]/.test(d[2]) ? `55${d.slice(0, 2)}9${d.slice(2)}` : d.length >= 10 ? `55${d}` : ''; };

function ler(dir) { const s = lerJson(dir, ARQ) || {}; return { ...PADRAO, ...s, funcoes: { ...PADRAO.funcoes, ...(s.funcoes || {}) } }; }
function gravar(dir, c) { const f = path.join(dir, ARQ); fs.writeFileSync(`${f}.tmp`, JSON.stringify(c), { mode: 0o600 }); fs.renameSync(`${f}.tmp`, f); return c; }
function salvar(dir, m = {}, agora = Date.now()) {
  const c = ler(dir);
  if (m.numeroServidor !== undefined) {
    const d = soDigitos(m.numeroServidor).replace(/^55(?=\d{10,11}$)/, '');
    if (d.length < 10 || d.length > 11) throw Object.assign(new Error('Número incompleto: use DDD e número.'), { status: 400 });
    c.numeroServidor = `55${d}`;
  }
  if (m.numeroEmpresa !== undefined) c.numeroEmpresa = completo(m.numeroEmpresa);
  if (typeof m.responderSalvos === 'boolean') c.responderSalvos = m.responderSalvos;
  for (const [f, n] of Object.entries(m.funcoes || {})) {
    if (!FUNCOES[f] || !OPCOES[f].includes(n)) continue;
    if (n === 'pessoal' && !c.pessoalAtivo) throw Object.assign(new Error('Seu número já saiu do robô.'), { status: 409 });
    if (f === 'achadinhos' && n === 'pessoal' && c.achadinhosSoServidor) throw Object.assign(new Error('Seu número não é mais administrador dos Achadinhos: só o do servidor pode postar.'), { status: 409 });
    if (f === 'achadinhos' && n === 'servidor' && c.funcoes[f] !== 'servidor' && !c.aquecerAte) c.aquecerAte = agora + AQUECER_MS;
    c.funcoes[f] = n;
  }
  if (m.aquecer === false) c.aquecerAte = 1; // 1 = dispensado
  if (typeof m.pessoalAtivo === 'boolean') c.pessoalAtivo = m.pessoalAtivo;
  if (typeof m.achadinhosSoServidor === 'boolean') c.achadinhosSoServidor = m.achadinhosSoServidor;
  if (m.recarga === true) c.recargaEm = agora;
  return gravar(dir, c);
}

const novato = (c, agora) => c.funcoes.achadinhos === 'servidor' && c.aquecerAte > agora;
const aquecendo = (c, agora = Date.now()) => novato(c, agora) && c.pessoalAtivo && !c.achadinhosSoServidor;
const devagar = (c, agora = Date.now()) => novato(c, agora) && !aquecendo(c, agora);
const ritmo = (dir, agora = Date.now()) => (devagar(ler(dir), agora) ? 3 : 1);
// Ordem dos números para uma função. O segundo só entra se o primeiro estiver fora do ar ou fora do
// grupo, para nada parar durante a troca. `vez` conta as postagens dos Achadinhos (aquecimento).
function ordem(c, funcao, { vez = 0, agora = Date.now() } = {}) {
  const usa = (l) => l.filter((n) => n !== 'pessoal' || c.pessoalAtivo);
  if (c.funcoes[funcao] !== 'servidor') return usa(['pessoal', 'servidor']);
  if (funcao === 'achadinhos' && c.achadinhosSoServidor) return ['servidor'];
  if (funcao === 'achadinhos' && aquecendo(c, agora) && vez % 3 !== 0) return usa(['pessoal', 'servidor']);
  return usa(['servidor', 'pessoal']);
}
const recargaVencendo = (c, agora = Date.now()) => c.recargaEm > 0 && agora - c.recargaEm > RECARGA_AVISO_MS;

function status(dir, numero) { return lerJson(dir, arquivos(numero).status) || {}; }
const temSessao = (dir, n) => Boolean((lerJson(path.join(dir, arquivos(n).sessao), 'creds.json') || {}).me);
const emUso = (c, n) => (n === 'pessoal' ? c.pessoalAtivo : Object.values(c.funcoes).includes(n));
// Quem responde os clientes agora: o escolhido no painel; se ele ainda não leu o QR, o pessoal segura.
function quemAtende(dir) { const c = ler(dir); const n = c.funcoes.atendimento; return n !== 'pessoal' && !temSessao(dir, n) && c.pessoalAtivo ? 'pessoal' : n; }
// Situação para o painel e os widgets: só cobra os números que fazem alguma coisa.
function situacao(dir) {
  const c = ler(dir);
  // O pessoal que só está de reserva não derruba nada: fora do ar, as funções seguem pelos outros números.
  const cobra = (n) => emUso(c, n) && (n !== 'pessoal' || Object.values(c.funcoes).includes('pessoal') || quemAtende(dir) === 'pessoal');
  const st = NUMEROS.filter(cobra).map((n) => ({ ...status(dir, n), nome: n })); if (!st.length || !st.some((s) => s.em)) return null;
  // Sem sessão gravada, religar o robô não adianta: só lendo o QR.
  const falta = st.filter((s) => !s.conectado && (s.precisaQr || !temSessao(dir, s.nome))).map((s) => s.nome);
  return { conectado: st.every((s) => s.conectado), em: st[0].em || null, precisaQr: falta.length > 0, falta };
}
function painel(dir, agora = Date.now()) {
  const c = ler(dir); const sv = status(dir, 'servidor'); const em = status(dir, 'empresa'); const ps = status(dir, 'pessoal');
  return {
    numeroServidor: mostrar(c.numeroServidor), servidor: { conectado: !!sv.conectado, erro: sv.erro || null, final: sv.final || null },
    empresa: { usar: emUso(c, 'empresa'), conectado: !!em.conectado, numero: mostrar(c.numeroEmpresa), erro: em.erro || null, outro: em.outro || null, responderSalvos: c.responderSalvos },
    pessoal: { ativo: c.pessoalAtivo, conectado: c.pessoalAtivo && !!ps.conectado, final: ps.final || null },
    funcoes: Object.entries(FUNCOES).map(([id, nome]) => ({ id, nome, numero: c.funcoes[id], opcoes: OPCOES[id].filter((n) => (n !== 'pessoal' || c.pessoalAtivo) && !(id === 'achadinhos' && n === 'pessoal' && c.achadinhosSoServidor)) })), atende: quemAtende(dir),
    aquecendoAte: aquecendo(c, agora) ? c.aquecerAte : null, devagarAte: devagar(c, agora) ? c.aquecerAte : null, achadinhosSoServidor: c.achadinhosSoServidor,
    recargaAte: c.recargaEm ? c.recargaEm + 90 * 86400_000 : null,
    podeTirarPessoal: c.pessoalAtivo && Object.values(c.funcoes).every((n) => n !== 'pessoal' && (n === 'empresa' ? em : sv).conectado) && !aquecendo(c, agora)
  };
}
// Os números extras, para a tela: conexão, número e se já dá para ligar.
function extras(dir) {
  return robos.ler(dir).lista.map((r) => { const s = status(dir, r.id); return { id: r.id, nome: r.nome, ativo: r.ativo, todos: r.todos, treinado: robos.treinado(r.treino), respostas: r.treino.perguntas.length, numero: mostrar(r.numero), conectado: !!s.conectado, temSessao: temSessao(dir, r.id), erro: s.erro || null, outro: s.outro || null }; });
}
// Saiu pelo painel: com `trocar`, esquece também qual era o número, para aceitar outro.
function esquecer(dir, n, trocar = false) { if (robos.idValido(n)) { if (trocar && robos.um(dir, n)) robos.salvar(dir, n, { numero: '' }); return ler(dir); } const c = ler(dir); if (trocar && n === 'servidor') { c.numeroServidor = ''; c.recargaEm = 0; } if (trocar && n === 'empresa') c.numeroEmpresa = ''; return gravar(dir, c); }
// O QR do servidor e o da empresa só são pedidos enquanto a tela está aberta (não ficam gerando à toa).
function pedirQr(dir, n = 'servidor') { fs.writeFileSync(path.join(dir, arquivos(n).pedido), String(Date.now())); }
function qrPedido(dir, agora = Date.now(), n = 'servidor') { try { return agora - Number(fs.readFileSync(path.join(dir, arquivos(n).pedido), 'utf8')) < 60_000; } catch { return false; } }

module.exports = { esquecer, extras, arquivos, NUMEROS, FUNCOES, OPCOES, completo, emUso, quemAtende, PASTAS, ler, salvar, ordem, aquecendo, ritmo, recargaVencendo, situacao, temSessao, status, painel, pedirQr, qrPedido, mesmoNumero, soDigitos, mostrar };
