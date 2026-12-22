'use strict';
// Monitor do celular-servidor: avisa no seu celular (app ntfy) quando
// - um portal falha (ex.: login expirou) ou fica atrasado, e quando volta;
// - um serviço (site, túnel, navegador, tela) cai;
// - o endereço público do túnel muda;
// - a bateria fica baixa fora da tomada ou o celular esquenta.
// Uso: pm2 start scripts/monitor-s23.js --name monitor
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('../src/config');
const servidor = require('../src/servidor');

const ARQ = path.join(config.DATA_DIR, 'monitor.json');
const INTERVALO = 2 * 60_000;
const PORTA = config.PORT || 3000;

function lerEstado() { try { return JSON.parse(fs.readFileSync(ARQ, 'utf8')); } catch { return {}; } }
function gravarEstado(e) { fs.mkdirSync(path.dirname(ARQ), { recursive: true }); fs.writeFileSync(ARQ, JSON.stringify(e, null, 2)); }

const estado = lerEstado();
if (!estado.topico) { estado.topico = 'gobox-' + crypto.randomBytes(9).toString('hex'); gravarEstado(estado); }
const TOPICO = process.env.NTFY_TOPICO || estado.topico;
estado.alertas = estado.alertas || {};
console.log(`[monitor] alertas no app ntfy, tópico: ${TOPICO}`);

async function avisar(titulo, texto, prioridade = 'default', tags = '') {
  try {
    await fetch(`https://ntfy.sh/${TOPICO}`, {
      method: 'POST',
      headers: { Title: `=?UTF-8?B?${Buffer.from(titulo).toString('base64')}?=`, Priority: prioridade, Tags: tags },
      body: texto
    });
    console.log(`[monitor] aviso: ${titulo} — ${texto}`);
  } catch (e) { console.warn('[monitor] não consegui avisar:', e.message); }
}

// Avisa só quando a situação muda (não repete o mesmo alerta).
async function mudou(chave, ruim, tituloRuim, textoRuim, tituloBom, textoBom, prioridade = 'high') {
  const antes = Boolean(estado.alertas[chave]);
  if (ruim === antes) return;
  estado.alertas[chave] = ruim;
  gravarEstado(estado);
  if (ruim) await avisar(tituloRuim, textoRuim, prioridade, 'warning');
  else if (tituloBom) await avisar(tituloBom, textoBom, 'low', 'white_check_mark');
}

async function passada() {
  // Portais (situação pública do próprio site)
  try {
    const r = await fetch(`http://127.0.0.1:${PORTA}/api/status`);
    const { fontes = [] } = await r.json();
    for (const f of fontes) {
      const ruim = f.situacao === 'falhou' || f.situacao === 'desatualizado';
      await mudou(`fonte:${f.id}`, ruim,
        `${f.nome}: ${f.situacao === 'falhou' ? 'falhou' : 'atrasado'}`,
        f.situacao === 'falhou' ? 'Provável login expirado. Entre pelo TigerVNC e faça login de novo.' : 'Sem leitura nova há algum tempo. Quase sempre é login vencido no portal: entre pelo TigerVNC e faça login de novo.',
        `${f.nome}: voltou ao normal`, 'Leitura em dia de novo.');
    }
    await mudou('site', false, '', '', 'Site: voltou', 'O site respondeu de novo.');
  } catch {
    await mudou('site', true, 'Site fora do ar', 'O site do celular não está respondendo.', 'Site: voltou', 'O site respondeu de novo.', 'urgent');
  }

  // Serviços do pm2
  for (const s of await servidor.servicos()) {
    if (s.nome === 'monitor') continue;
    await mudou(`svc:${s.nome}`, !s.online, `Serviço parado: ${s.nome}`, `Situação: ${s.situacao}. O pm2 tenta religar sozinho.`, `Serviço voltou: ${s.nome}`, 'Online de novo.');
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
    // Fora da tomada, com a tela apagada, o Android congela o Termux (foi o que parou tudo em 22/12, 11:15–14:15).
    await mudou('tomada', !b.carregando, 'S23 fora da tomada', `Bateria em ${b.nivel}%. Fora da tomada o Android pode congelar o servidor (site, robôs e Achadinhos param). Ligue o carregador.`, 'S23 na tomada', 'Carregando de novo.', 'urgent');
    await mudou('bateria', b.nivel < 25 && !b.carregando, `Bateria em ${b.nivel}%`, 'O celular-servidor está fora da tomada.', 'Bateria: ok', 'Na tomada de novo.');
    await mudou('calor', b.temperatura >= 45, `Celular quente: ${Math.round(b.temperatura)} °C`, 'Deixe em lugar ventilado, longe do sol.', 'Temperatura: ok', 'Esfriou.');
  }
}

async function ciclo() { try { await passada(); } catch (e) { console.warn('[monitor] erro:', e.message); } }
setTimeout(ciclo, 30_000);
setInterval(ciclo, INTERVALO);
avisar('Monitor do servidor ligado', 'Você vai receber aqui os avisos do celular-servidor da GoBox.', 'low', 'robot');
