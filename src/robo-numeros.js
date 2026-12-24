'use strict';
// Quais números de WhatsApp o robô usa e o que cada um faz.
//   servidor: o número do chip do S23 (é ele que deve ficar com tudo)
//   pessoal:  o número do dono, que segura cada função até o do servidor assumir
// O robô (robo-whatsapp/robo.mjs) e o painel leem e gravam o mesmo arquivo na pasta de dados.
const fs = require('node:fs');
const path = require('node:path');

const ARQ = 'robo-whatsapp-numeros.json';
const NUMEROS = ['servidor', 'pessoal'];
const FUNCOES = {
  achadinhos: 'Ofertas no grupo dos Achadinhos',
  sacas: 'Avisos das sacas (Delivery e Entregadores)',
  equipe: 'Resumo dos colaboradores',
  atendimento: 'Responder os clientes'
};
const PADRAO = { numeroServidor: '', pessoalAtivo: true, achadinhosSoServidor: false, aquecerAte: 0, recargaEm: 0, funcoes: { achadinhos: 'pessoal', sacas: 'pessoal', equipe: 'pessoal', atendimento: 'pessoal' } };
// Número novo que já começa mandando muita propaganda é bloqueado mais fácil: na primeira semana ele
// faz 1 de cada 3 postagens dos Achadinhos e o pessoal faz as outras. Se o pessoal já não é administrador
// (só o do servidor pode postar), as ofertas saem três vezes mais espaçadas nessa semana.
const AQUECER_MS = 7 * 86400_000;
const RECARGA_AVISO_MS = 75 * 86400_000; // a Claro cancela a linha 90 dias depois da última recarga

const PASTAS = {
  pessoal: { sessao: 'robo-whatsapp-sessao', status: 'robo-whatsapp-status.json', qr: 'robo-whatsapp-qr.txt', contatos: 'robo-whatsapp-contatos.json' },
  servidor: { sessao: 'robo-whatsapp-servidor-sessao', status: 'robo-whatsapp-servidor-status.json', qr: 'robo-whatsapp-servidor-qr.txt', contatos: 'robo-whatsapp-servidor-contatos.json', pedido: 'robo-whatsapp-servidor-pedido' }
};
const lerJson = (dir, nome) => { try { return JSON.parse(fs.readFileSync(path.join(dir, nome), 'utf8')); } catch { return null; } };

const soDigitos = (x) => String(x || '').split(/[:@]/)[0].replace(/\D/g, '');
// O WhatsApp guarda muitos números do Brasil sem o 9 da frente: compara o DDD e os 8 últimos.
const chave = (x) => { const d = soDigitos(x).replace(/^55(?=\d{10,11}$)/, ''); return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : ''; };
const mesmoNumero = (a, b) => Boolean(chave(a)) && chave(a) === chave(b);
const mostrar = (n) => { const d = soDigitos(n).replace(/^55(?=\d{10,11}$)/, ''); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : ''; };

function ler(dir) { const s = lerJson(dir, ARQ) || {}; return { ...PADRAO, ...s, funcoes: { ...PADRAO.funcoes, ...(s.funcoes || {}) } }; }
function gravar(dir, c) { const f = path.join(dir, ARQ); fs.writeFileSync(`${f}.tmp`, JSON.stringify(c), { mode: 0o600 }); fs.renameSync(`${f}.tmp`, f); return c; }
function salvar(dir, m = {}, agora = Date.now()) {
  const c = ler(dir);
  if (m.numeroServidor !== undefined) {
    const d = soDigitos(m.numeroServidor).replace(/^55(?=\d{10,11}$)/, '');
    if (d.length < 10 || d.length > 11) throw Object.assign(new Error('Número incompleto: use DDD e número.'), { status: 400 });
    c.numeroServidor = `55${d}`;
  }
  for (const [f, n] of Object.entries(m.funcoes || {})) {
    if (!FUNCOES[f] || !NUMEROS.includes(n)) continue;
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

function status(dir, numero) { return lerJson(dir, PASTAS[numero].status) || {}; }
const temSessao = (dir, n) => Boolean((lerJson(path.join(dir, PASTAS[n].sessao), 'creds.json') || {}).me);
// Situação para o painel e o Deck: só cobra os números que fazem alguma coisa.
function situacao(dir) {
  const c = ler(dir); const emUso = NUMEROS.filter((n) => (n === 'pessoal' ? c.pessoalAtivo : Object.values(c.funcoes).includes('servidor')));
  const st = emUso.map((n) => ({ ...status(dir, n), nome: n })); if (!st.length || !st.some((s) => s.em)) return null;
  // Sem sessão gravada, religar o robô não adianta: só lendo o QR.
  const falta = st.filter((s) => !s.conectado && (s.precisaQr || !temSessao(dir, s.nome))).map((s) => s.nome);
  return { conectado: st.every((s) => s.conectado), em: st[0].em || null, precisaQr: falta.length > 0, falta };
}
function painel(dir, agora = Date.now()) {
  const c = ler(dir); const sv = status(dir, 'servidor'); const ps = status(dir, 'pessoal');
  return {
    numeroServidor: mostrar(c.numeroServidor), servidor: { conectado: !!sv.conectado, erro: sv.erro || null, final: sv.final || null },
    pessoal: { ativo: c.pessoalAtivo, conectado: c.pessoalAtivo && !!ps.conectado, final: ps.final || null },
    funcoes: Object.entries(FUNCOES).map(([id, nome]) => ({ id, nome, numero: c.funcoes[id] })),
    aquecendoAte: aquecendo(c, agora) ? c.aquecerAte : null, devagarAte: devagar(c, agora) ? c.aquecerAte : null, achadinhosSoServidor: c.achadinhosSoServidor,
    recargaAte: c.recargaEm ? c.recargaEm + 90 * 86400_000 : null,
    podeTirarPessoal: c.pessoalAtivo && !!sv.conectado && Object.values(c.funcoes).every((n) => n === 'servidor') && !aquecendo(c, agora)
  };
}
// O QR do número do servidor só é pedido enquanto a tela está aberta (não fica gerando à toa).
function pedirQr(dir) { fs.writeFileSync(path.join(dir, PASTAS.servidor.pedido), String(Date.now())); }
function qrPedido(dir, agora = Date.now()) { try { return agora - Number(fs.readFileSync(path.join(dir, PASTAS.servidor.pedido), 'utf8')) < 60_000; } catch { return false; } }

module.exports = { NUMEROS, FUNCOES, PASTAS, ler, salvar, ordem, aquecendo, ritmo, recargaVencendo, situacao, temSessao, status, painel, pedirQr, qrPedido, mesmoNumero, soDigitos, mostrar };
