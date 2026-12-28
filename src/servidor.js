'use strict';
// Situação do servidor (celular S23 com Termux): serviços do pm2, bateria,
// memória, disco, endereço público do túnel. Fora do celular (ex.: Render),
// devolve só o que existir.
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

function rodar(cmd, args, ms = 4000) {
  return new Promise((ok) => {
    execFile(cmd, args, { timeout: ms, maxBuffer: 4 * 1024 * 1024 }, (err, out) => ok(err ? null : String(out)));
  });
}

// O pm2 às vezes demora (celular ocupado). Se a leitura falhar, vale a última boa por até
// 3 minutos, para os widgets não mostrarem "caiu" à toa.
let ultimaBoa = { em: 0, lista: [] };
async function servicos() {
  const txt = await rodar('pm2', ['jlist'], 12000);
  const lista = lerPm2(txt);
  if (lista.length) { ultimaBoa = { em: Date.now(), lista }; return lista; }
  return Date.now() - ultimaBoa.em < 180_000 ? ultimaBoa.lista : [];
}
function lerPm2(txt) {
  if (!txt) return [];
  try {
    return JSON.parse(txt.slice(txt.indexOf('['))).map((p) => ({
      nome: p.name,
      online: p.pm2_env && p.pm2_env.status === 'online',
      situacao: p.pm2_env ? p.pm2_env.status : '?',
      reinicios: p.pm2_env ? p.pm2_env.restart_time : 0,
      desde: p.pm2_env && p.pm2_env.pm_uptime ? new Date(p.pm2_env.pm_uptime).toISOString() : null,
      memoriaMb: p.monit ? Math.round(p.monit.memory / 1048576) : null
    }));
  } catch { return []; }
}

// O Android às vezes leva vários segundos para dizer a bateria. A tela não espera: usa a última leitura
// (vale 15 minutos) e a próxima é buscada por trás.
let ultimaBateria = null; let lendoBateria = null;
function lerBateria() {
  lendoBateria = lendoBateria || rodar('termux-battery-status', [], 20_000).then((txt) => {
    try {
      const b = JSON.parse(txt);
      ultimaBateria = { em: Date.now(), b: { nivel: b.percentage, carregando: b.plugged ? b.plugged !== 'UNPLUGGED' : /^(CHARGING|FULL)$/.test(String(b.status)), temperatura: b.temperature, saude: b.health } };
    } catch { /* sem resposta agora */ }
  }).finally(() => { lendoBateria = null; });
  return lendoBateria;
}
async function bateria() {
  const idade = ultimaBateria ? Date.now() - ultimaBateria.em : Infinity;
  if (idade > 60_000) { const l = lerBateria(); if (idade > 15 * 60_000) await Promise.race([l, new Promise((r) => { setTimeout(r, 1200).unref(); })]); }
  return ultimaBateria && Date.now() - ultimaBateria.em < 15 * 60_000 ? ultimaBateria.b : null;
}

function enderecoPublico() {
  // Endereço fixo (ngrok, domínio gratuito que não muda) tem prioridade sobre o trycloudflare.
  if (process.env.SITE_FIXO) return String(process.env.SITE_FIXO).replace(/\/$/, '');
  const pasta = path.join(os.homedir(), '.pm2', 'logs');
  let achado = null; let quando = 0;
  try {
    for (const f of fs.readdirSync(pasta)) {
      if (!f.startsWith('tunel-') || f.startsWith('tunel-midia')) continue; // só o túnel do site
      const arq = path.join(pasta, f);
      const st = fs.statSync(arq);
      const fim = Math.max(0, st.size - 200_000);
      const fd = fs.openSync(arq, 'r'); const buf = Buffer.alloc(st.size - fim);
      fs.readSync(fd, buf, 0, buf.length, fim); fs.closeSync(fd);
      const m = buf.toString().match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/g);
      if (m && st.mtimeMs > quando) { achado = m[m.length - 1]; quando = st.mtimeMs; }
    }
  } catch { /* sem pm2/túnel */ }
  return achado;
}

function disco() {
  try {
    const s = fs.statfsSync(os.homedir());
    return { totalGb: +(s.blocks * s.bsize / 1e9).toFixed(1), livreGb: +(s.bavail * s.bsize / 1e9).toFixed(1) };
  } catch { return null; }
}

// Filmes e músicas (Jellyfin): endereço no Wi-Fi, se já foi configurado, e o HD.
async function midia() {
  let endereco = null;
  try { const w = Object.entries(os.networkInterfaces()).filter(([n]) => /^(wlan|swlan|eth|en|rndis)/.test(n)).flatMap(([, l]) => l).find((x) => x.family === 'IPv4' && !x.internal); if (w) endereco = `http://${w.address}:8096/filmes/`; } catch { /* sem rede */ }
  let hd = null;
  try { const u = fs.readFileSync(path.join(os.homedir(), '.hd-atual'), 'utf8').trim(); if (u) { const s = fs.statfsSync(`/storage/${u}`); hd = { totalGb: Math.round(s.blocks * s.bsize / 1e9), livreGb: Math.round(s.bavail * s.bsize / 1e9) }; } } catch { /* sem HD */ }
  try { const r = await fetch('http://127.0.0.1:8096/filmes/System/Info/Public', { signal: AbortSignal.timeout(3000) }); const j = await r.json(); return { online: true, configurado: Boolean(j.StartupWizardCompleted), endereco, hd }; } catch { return { online: false, configurado: false, endereco, hd }; }
}

async function situacao() {
  const [svc, bat, mid] = await Promise.all([servicos(), bateria(), midia()]);
  return {
    noCelular: String(process.env.PREFIX || '').includes('com.termux'),
    agora: new Date().toISOString(),
    ligadoHaHoras: +(os.uptime() / 3600).toFixed(1),
    memoria: { totalMb: Math.round(os.totalmem() / 1048576), livreMb: Math.round(os.freemem() / 1048576) },
    disco: disco(),
    bateria: bat,
    servicos: svc,
    midia: mid,
    enderecoPublico: enderecoPublico()
  };
}

module.exports = { midia, situacao, servicos, bateria, enderecoPublico };
