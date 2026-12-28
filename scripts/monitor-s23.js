'use strict';
// Monitor do celular-servidor: avisa no seu celular (app ntfy) quando
// - um portal falha (ex.: login expirou) ou fica atrasado, e quando volta;
// - um serviço (site, túnel, navegador, tela) cai;
// - o endereço público do túnel muda;
// - uma aba de portal fica presa na página "sem internet" (ele mesmo recupera);
// - o link público para de responder (religa o ngrok);
// - o próprio celular congela ou fica sem internet (alarme agendado no ntfy, ver "batimento");
// - a bateria fica baixa fora da tomada ou o celular esquenta.
// Uso: pm2 start scripts/monitor-s23.js --name monitor
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const config = require('../src/config');
const servidor = require('../src/servidor');
const abas = require('../src/abas-portais');

const ARQ = path.join(config.DATA_DIR, 'monitor.json');
const INTERVALO = 2 * 60_000;
const PORTA = config.PORT || 3000;

function lerEstado() { try { return JSON.parse(fs.readFileSync(ARQ, 'utf8')); } catch { return {}; } }
function gravarEstado(e) { const t = lerEstado().topico; if (t) e.topico = t; fs.mkdirSync(path.dirname(ARQ), { recursive: true }); fs.writeFileSync(ARQ, JSON.stringify(e, null, 2)); }

const estado = lerEstado();
if (!estado.topico) { estado.topico = 'gobox-' + crypto.randomBytes(9).toString('hex'); gravarEstado(estado); }
// O canal pode ser trocado pelo painel (Contas conectadas): vale sempre o que está no arquivo.
const topico = () => process.env.NTFY_TOPICO || lerEstado().topico || estado.topico;
estado.alertas = estado.alertas || {};
console.log(`[monitor] alertas no app ntfy, tópico: ${topico()}`);

const PAINEL = process.env.SERVIDOR_SITE ? `${process.env.SERVIDOR_SITE.replace(/\/$/, '')}/admin/servidor.html` : process.env.SITE_FIXO ? `${process.env.SITE_FIXO.replace(/\/$/, '')}/admin/servidor.html` : '';
async function avisar(titulo, texto, prioridade = 'default', tags = '', abrir = '') {
  estado.historico = [...(estado.historico || []), { em: new Date().toISOString(), titulo, texto, ruim: tags === 'warning' }].slice(-40);
  gravarEstado(estado);
  try {
    await fetch(`https://ntfy.sh/${topico()}`, {
      method: 'POST',
      headers: { Title: `=?UTF-8?B?${Buffer.from(titulo).toString('base64')}?=`, Priority: prioridade, Tags: tags, ...(PAINEL ? { Click: PAINEL + abrir } : {}) },
      body: texto
    });
    console.log(`[monitor] aviso: ${titulo} — ${texto}`);
  } catch (e) { console.warn('[monitor] não consegui avisar:', e.message); }
}

// Avisa só quando a situação muda (não repete o mesmo alerta).
async function mudou(chave, ruim, tituloRuim, textoRuim, tituloBom, textoBom, prioridade = 'high', abrir = '') {
  const antes = Boolean(estado.alertas[chave]);
  if (ruim === antes) return;
  estado.alertas[chave] = ruim;
  gravarEstado(estado);
  if (ruim) await avisar(tituloRuim, textoRuim, prioridade, 'warning', abrir);
  else if (tituloBom) await avisar(tituloBom, textoBom, 'low', 'white_check_mark');
}

// Só avisa se o problema durar algumas passadas (soluço de internet se resolve sozinho).
const seguidas = {};
function persistente(chave, ruim, vezes) {
  seguidas[chave] = ruim ? (seguidas[chave] || 0) + 1 : 0;
  return seguidas[chave] >= vezes || (ruim && Boolean(estado.alertas[chave]));
}

// Alarme de "S23 parou": fica agendado no ntfy para daqui a 25 min e é empurrado para a frente
// enquanto o monitor roda. Se o celular congelar ou ficar sem internet, ninguém empurra e o aviso chega.
const BATIMENTO_CADA = 10 * 60_000;
let batimentoEm = 0;
async function batimento() {
  if (Date.now() - batimentoEm < BATIMENTO_CADA) return;
  const r = await fetch(`https://ntfy.sh/${topico()}/s23-parado`, {
    method: 'POST',
    headers: { Title: `=?UTF-8?B?${Buffer.from('S23 parou de responder').toString('base64')}?=`, Priority: 'urgent', Tags: 'rotating_light', In: '25m' },
    body: 'O servidor está sem dar sinal há uns 25 minutos: congelado, desligado ou sem internet. Site, robôs e Achadinhos param. Veja se está na tomada e no Wi-Fi e acenda a tela.',
    signal: AbortSignal.timeout(15_000)
  });
  if (!r.ok) throw new Error(`ntfy respondeu ${r.status}`);
  batimentoEm = Date.now();
}

// Link público: pergunta ao próprio ngrok (porta local 4040) se o endereço está de pé.
// Não testa pela internet porque o plano grátis tem limite de 20 mil acessos por mês.
let ngrokReligadoEm = 0; let dominioReligadoEm = 0;
async function linkPublico() {
  if (!process.env.SITE_FIXO) return;
  const internet = await fetch('https://ntfy.sh/v1/health', { signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false);
  if (!internet) return;
  const ok = await fetch('http://127.0.0.1:4040/api/tunnels', { signal: AbortSignal.timeout(8_000) }).then((r) => r.json()).then((j) => (j.tunnels || []).length > 0, () => false);
  const ruim = persistente('link', !ok, 3);
  if (ruim && Date.now() - ngrokReligadoEm > 20 * 60_000) {
    ngrokReligadoEm = Date.now();
    execFile('pm2', ['restart', 'ngrok'], { timeout: 30_000 }, () => console.log('[monitor] link público fora: ngrok religado'));
  }
  // Domínio próprio: confere de verdade pela internet (a Cloudflare não cobra por acesso).
  if (!/ngrok/.test(process.env.SITE_FIXO)) {
    const dOk = await fetch(`${process.env.SITE_FIXO.replace(/\/$/, '')}/saude`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.ok, () => false);
    const dRuim = persistente('dominio', !dOk, 3);
    if (dRuim && Date.now() - dominioReligadoEm > 20 * 60_000) { dominioReligadoEm = Date.now(); execFile('pm2', ['restart', 'dominio'], { timeout: 30_000 }, () => console.log('[monitor] domínio fora: túnel religado')); }
    await mudou('dominio', dRuim, 'Domínio fora do ar', 'O site está no ar no S23, mas o seu domínio não responde. Religuei o túnel. Se não voltar em 15 minutos, o site volta sozinho para o endereço anterior.', 'Domínio: voltou', 'O seu domínio respondeu de novo.');
  }
  await mudou('link', ruim, 'Link público fora do ar', 'O site está no ar no S23, mas o endereço da internet não responde. Religuei o ngrok.', 'Link público: voltou', 'O endereço da internet respondeu de novo.');
}

// "Não durma": segura o processador do celular acordado com a tela apagada, mesmo fora da tomada.
// Sem isso o Android congela tudo (22/12, 11:15–14:15: a trava tinha se perdido numa partida manual).
// Pedir de novo não faz mal: se já estiver ligada, o Termux ignora.
let acordadoEm = 0;
async function naoDormir() {
  if (!String(process.env.PREFIX || '').includes('com.termux') || Date.now() - acordadoEm < 10 * 60_000) return;
  acordadoEm = Date.now();
  await new Promise((ok) => execFile('termux-wake-lock', [], { timeout: 15_000 }, (e) => { if (e) console.warn('[monitor] termux-wake-lock:', e.message); ok(); }));
}

async function passada() {
  // Abas dos portais: recupera as que caíram e descobre o motivo.
  let motivo = {};
  try {
    const d = await abas.vigiar();
    motivo = d.situacao;
    if (JSON.stringify(motivo) !== JSON.stringify(estado.portais)) { estado.portais = motivo; gravarEstado(estado); }
    for (const a of d.acoes) console.log(`[monitor] aba ${a.portal}: ${a.tipo} ${a.ok ? 'ok' : 'falhou (' + a.erro + ')'}`);
  } catch (e) { console.warn('[monitor] abas:', e.message); }

  // Portais (situação pública do próprio site)
  try {
    const r = await fetch(`http://127.0.0.1:${PORTA}/api/status`);
    const { fontes = [] } = await r.json();
    for (const f of fontes) {
      const chave = `fonte:${f.id}`;
      const login = motivo[f.id] === 'login';
      const parado = f.situacao === 'falhou' || f.situacao === 'desatualizado';
      const ruim = persistente(chave, parado || login, login ? 2 : 5);
      await mudou(chave, ruim,
        login ? `${f.nome}: login venceu` : `${f.nome}: sem leitura`,
        login ? 'O portal pediu login de novo. Toque aqui para abrir a aba e entrar pelo celular; o resto volta sozinho.' : 'Há uns 10 minutos sem ler. O S23 está tentando recuperar sozinho; toque para ver a aba.',
        `${f.nome}: voltou ao normal`, 'Leitura em dia de novo.', 'high', `#ver=${f.id}`);
    }
    persistente('site', false, 2);
    await mudou('site', false, '', '', 'Site: voltou', 'O site respondeu de novo.');
  } catch {
    await mudou('site', persistente('site', true, 2), 'Site fora do ar', 'O site do celular não está respondendo.', 'Site: voltou', 'O site respondeu de novo.', 'urgent');
  }

  // Serviços do pm2
  for (const s of await servidor.servicos()) {
    if (s.nome === 'monitor') continue;
    await mudou(`svc:${s.nome}`, persistente(`svc:${s.nome}`, !s.online, 2), `Serviço parado: ${s.nome}`, `Situação: ${s.situacao}. O pm2 tenta religar sozinho.`, `Serviço voltou: ${s.nome}`, 'Online de novo.');
  }

  // Endereço público
  const end = servidor.enderecoPublico();
  if (end && end !== estado.endereco) {
    if (estado.endereco) await avisar('Endereço do site mudou', end, 'high', 'link');
    estado.endereco = end; gravarEstado(estado);
  }

  // Bateria e temperatura (precisa do app Termux:API)
  const b = await servidor.bateria();
  if (b) {
    await mudou('tomada', !b.carregando, 'S23 fora da tomada', `Bateria em ${b.nivel}%. O servidor continua rodando na bateria; ligue o carregador quando puder.`, 'S23 na tomada', 'Carregando de novo.', 'default');
    await mudou('bateria', b.nivel < 25 && !b.carregando, `Bateria em ${b.nivel}%: ligue o carregador`, 'O S23 está fora da tomada e vai desligar quando a bateria acabar. Aí tudo para.', 'Bateria: ok', 'Na tomada de novo.', 'urgent');
    await mudou('calor', b.temperatura >= 45, `Celular quente: ${Math.round(b.temperatura)} °C`, 'Deixe em lugar ventilado, longe do sol.', 'Temperatura: ok', 'Esfriou.');
  }
}

// HD do servidor de filmes: ligou ou tirou, religa o Jellyfin com a pasta certa e avisa.
async function hdDosFilmes() {
  const casa = require('node:os').homedir(); const sh = path.join(__dirname, 'jellyfin-s23.sh'); const arq = path.join(casa, '.hd-atual');
  if (!fs.existsSync(path.join(casa, '.adb-alvo')) || !fs.existsSync(arq)) return;
  const hd = await new Promise((ok) => execFile('bash', [sh, 'hd'], { timeout: 20_000 }, (e, out) => ok(e ? null : String(out).trim())));
  if (hd === null) return; // sem resposta do Android: não conclui nada
  const antes = fs.readFileSync(arq, 'utf8').trim(); if (hd === antes) { hdMudou = 0; return; }
  if ((hdMudou += 1) < 2) return; // confirma na leitura seguinte
  hdMudou = 0; await new Promise((ok) => execFile('pm2', ['restart', 'jellyfin'], { timeout: 60_000 }, ok));
  await avisar(hd ? 'HD ligado' : 'HD desligado', hd ? 'As pastas Filmes, Series e Musicas do HD já aparecem no servidor de filmes.' : 'O HD saiu ou perdeu energia. Os filmes dele somem até ligar de novo. Confira o cabo e o hub.', hd ? 'default' : 'high', hd ? 'floppy_disk' : 'warning');
}
let hdMudou = 0;

// Registros do pm2 não passam de 15 MB cada (o pm2 só acrescenta; aqui o arquivo é esvaziado).
let faxinaEm = 0;
async function faxina() {
  if (Date.now() - faxinaEm < 6 * 3600_000) return;
  faxinaEm = Date.now();
  const pasta = path.join(require('node:os').homedir(), '.pm2', 'logs');
  for (const f of fs.readdirSync(pasta)) { const a = path.join(pasta, f); if (f.endsWith('.log') && fs.statSync(a).size > 15e6) { fs.truncateSync(a, 0); console.log('[monitor] registro esvaziado:', f); } }
}

let rodando = false;
async function ciclo() {
  if (rodando) return;
  rodando = true;
  for (const f of [naoDormir, batimento, passada, linkPublico, hdDosFilmes, faxina]) { try { await f(); } catch (e) { console.warn(`[monitor] ${f.name}:`, e.message); } }
  rodando = false;
}
setTimeout(ciclo, 30_000);
setInterval(ciclo, INTERVALO);
if (Date.now() - (estado.ligadoEm || 0) > 12 * 3600_000) avisar('Monitor do servidor ligado', 'Você vai receber aqui os avisos do celular-servidor da GoBox.', 'low', 'robot');
estado.ligadoEm = Date.now(); gravarEstado(estado);
