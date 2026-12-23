'use strict';
// Domínio próprio da GoBox pelo túnel grátis da Cloudflare, ligado pela central do servidor (sem Termux).
//
// O dono compra o domínio, põe na Cloudflare e toca em "Autorizar": o próprio cloudflared abre a página de
// permissão dela e, com o sim, este arquivo cria o túnel, aponta o domínio (com e sem www) e liga tudo.
// Reserva: quem já criou o túnel à mão pode colar o código dele.
// Permissão e código valem como senha: ficam em arquivos só do S23, nunca no GitHub, no banco, nos registros ou na tela. O endereço do ngrok continua no ar ao lado: o Instagram e os links antigos usam ele.
// O site só passa a usar o domínio novo depois de responder por ele.
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const { execFile, spawn } = require('node:child_process');
const erro = (m, status = 400) => Object.assign(new Error(m), { status });
const casa = () => process.env.DOMINIO_CASA || os.homedir();
const arqToken = () => path.join(casa(), '.gobox-tunel-token');
const arqEnv = () => process.env.DOMINIO_ENV || path.join(__dirname, '..', '.env');
const noCelular = () => String(process.env.PREFIX || '').includes('com.termux') || Boolean(process.env.DOMINIO_CASA);

function normalizar(v) {
  const d = String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/\.$/, '');
  if (d.length > 100 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(d)) throw erro('Escreva só o domínio, como goboxtobias.com.br.');
  if (/(^|\.)(ngrok(-free)?|trycloudflare|onrender|github)\./.test(d)) throw erro('Esse não é um domínio seu. Use o que você comprou.');
  return d;
}
// Aceita o código sozinho ou o comando inteiro que a Cloudflare mostra ("cloudflared … --token eyJ…").
function acharToken(texto) {
  const m = String(texto || '').match(/eyJ[A-Za-z0-9+/_=-]{40,2000}/); if (!m) throw erro('Não achei o código do túnel. Na Cloudflare, copie o comando inteiro que aparece e cole aqui.');
  try { const j = JSON.parse(Buffer.from(m[0], 'base64').toString('utf8')); if (j.a && j.t && j.s) return m[0]; } catch { /* cortado */ }
  throw erro('O código do túnel veio cortado. Copie de novo, inteiro.');
}
const lerEnv = () => { try { return fs.readFileSync(arqEnv(), 'utf8'); } catch { return ''; } };
const valor = (t, k) => { const m = t.match(new RegExp(`^${k}=(.*)$`, 'm')); return m ? m[1].trim() : ''; };
function gravarEnv(mudar) {
  let t = lerEnv(); if (!t) throw erro('Não achei a configuração do servidor.', 500);
  for (const [k, v] of Object.entries(mudar)) { const re = new RegExp(`^${k}=.*$`, 'm'); if (re.test(t)) t = t.replace(re, () => `${k}=${v}`); else t = `${t.replace(/\n*$/, '\n')}${k}=${v}\n`; }
  const tmp = `${arqEnv()}.novo`; fs.writeFileSync(tmp, t, { mode: 0o600 }); fs.renameSync(tmp, arqEnv());
}
// ---------- permissão da Cloudflare ----------
const pastaCf = () => path.join(casa(), '.cloudflared'); const arqCert = () => path.join(pastaCf(), 'cert.pem'); const arqConf = () => path.join(pastaCf(), 'gobox.yml');
const cf = (...a) => new Promise((ok, falha) => execFile('cloudflared', a, { timeout: 60_000, env: { ...process.env, HOME: casa() } }, (e, out, err) => (e ? falha(new Error(String(err || e.message).split('\n').filter((l) => /ERR|rror|ailed/.test(l)).pop() || 'cloudflared falhou')) : ok(String(out)))));
let pedido = null; // login em andamento: { link, filho }
async function autorizar() {
  if (!noCelular()) throw erro('Só funciona no servidor do S23.', 409);
  if (fs.existsSync(arqCert())) return { autorizado: true };
  if (pedido && pedido.filho.exitCode === null && pedido.link) return { link: pedido.link };
  const filho = spawn('cloudflared', ['tunnel', 'login'], { env: { ...process.env, HOME: casa() }, stdio: ['ignore', 'pipe', 'pipe'] }); const este = pedido = { filho, link: null };
  let txt = ''; const ler = (b) => { txt = (txt + b).slice(-8000); const m = txt.match(/https:\/\/dash\.cloudflare\.com\/argotunnel\?\S+/); if (m) este.link = m[0]; };
  filho.stdout.on('data', ler); filho.stderr.on('data', ler); filho.on('error', () => {}); filho.on('exit', () => { este.link = null; });
  setTimeout(() => filho.kill(), 15 * 60_000).unref();
  for (let i = 0; i < 40 && !este.link && filho.exitCode === null; i += 1) await new Promise((ok) => setTimeout(ok, 250));
  if (!este.link) throw erro('A Cloudflare não respondeu agora. Tente de novo em um minuto.', 502);
  return { link: este.link };
}
// Com a permissão: cria o túnel (ou usa o que já criou), aponta o domínio e escreve a configuração.
async function montarTunel(d) {
  let id = null;
  try { const c = fs.readFileSync(arqConf(), 'utf8').match(/^tunnel: ([0-9a-f-]{36})$/m); if (c && fs.existsSync(path.join(pastaCf(), `${c[1]}.json`))) id = c[1]; } catch { /* primeira vez */ }
  try {
    if (!id) { const nome = `gobox-${Date.now().toString(36)}`; const o = await cf('tunnel', 'create', nome); const m = o.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/); if (!m) throw new Error('túnel sem número'); id = m[0]; }
    for (const h of [d, `www.${d}`]) await cf('tunnel', 'route', 'dns', '--overwrite-dns', id, h);
  } catch (e) { console.warn('[domínio]', e.message.slice(0, 200)); throw erro('A Cloudflare não deixou apontar o domínio. Confira se ele aparece como ativo lá e se você escolheu esse domínio ao autorizar.', 502); }
  fs.writeFileSync(arqConf(), `tunnel: ${id}\ncredentials-file: ${path.join(pastaCf(), `${id}.json`)}\ningress:\n${[d, `www.${d}`].map((h) => `  - hostname: ${h}\n    service: http://localhost:3000\n`).join('')}  - service: http_status:404\n`, { mode: 0o600 });
  return ['tunnel', '--no-autoupdate', '--config', arqConf(), 'run'];
}
function esquecer() { if (pedido) pedido.filho.kill(); pedido = null; fs.rmSync(arqCert(), { force: true }); fs.rmSync(arqConf(), { force: true }); }
const pm2 = (...a) => new Promise((ok) => execFile('pm2', a, { timeout: 60_000 }, (e, out) => ok({ ok: !e, out: String(out || '') })));

function situacao() {
  const t = lerEnv(); const atual = valor(t, 'SITE_FIXO').replace(/\/$/, ''); const pedido = valor(t, 'DOMINIO_PROPRIO');
  return { dominio: pedido || null, emUso: Boolean(pedido) && atual === `https://${pedido}`, temCodigo: fs.existsSync(arqToken()), autorizado: fs.existsSync(arqCert()), atual: atual || null };
}
async function responde(dominio) {
  try {
    const r = await fetch(`https://${dominio}/saude`, { signal: AbortSignal.timeout(12_000), redirect: 'manual' });
    const j = await r.json().catch(() => null); if (r.ok && j && j.ok) return { ok: true };
    if (r.status === 404) return { ok: false, motivo: 'O domínio chegou na Cloudflare, mas falta a rota até o servidor. Toque em Ligar de novo; se você criou o túnel à mão, confira a rota: http://localhost:3000.' };
    if (r.status === 502) return { ok: false, motivo: 'A rota do túnel está com o endereço errado. Tem que ser http://localhost:3000.' };
    if (r.status >= 530 || r.status === 1033) return { ok: false, motivo: 'O túnel ainda não conectou. Espere 1 minuto e confira de novo; se continuar, copie o código do túnel outra vez.' };
    return { ok: false, motivo: `O domínio respondeu outra coisa (código ${r.status}). Confira se a rota aponta para http://localhost:3000.` };
  } catch (e) {
    const c = String((e.cause && e.cause.code) || e.name || '');
    if (/ENOTFOUND|EAI_AGAIN|ENODATA/.test(c)) return { ok: false, motivo: 'O domínio ainda não aponta para a Cloudflare. Depois de trocar os servidores DNS no Registro.br, pode levar algumas horas. O servidor confere sozinho e avisa quando estiver no ar.' };
    if (/CERT|SSL|TLS/i.test(c)) return { ok: false, motivo: 'O cadeado de segurança do domínio ainda está sendo criado. Costuma levar alguns minutos.' };
    return { ok: false, motivo: 'O domínio ainda não respondeu. O servidor confere sozinho a cada 5 minutos e avisa quando estiver no ar.' };
  }
}
async function ligar({ dominio, codigo }) {
  if (!noCelular()) throw erro('Só funciona no servidor do S23.', 409);
  const d = normalizar(dominio);
  if (codigo) { const t = acharToken(codigo); fs.writeFileSync(arqToken(), t, { mode: 0o600 }); fs.chmodSync(arqToken(), 0o600); } else if (!fs.existsSync(arqCert()) && !fs.existsSync(arqToken())) throw erro('Toque antes em Autorizar na Cloudflare.');
  const args = !codigo && fs.existsSync(arqCert()) ? await montarTunel(d) : ['tunnel', '--no-autoupdate', 'run', '--token-file', arqToken()];
  gravarEnv({ DOMINIO_PROPRIO: d });
  await pm2('delete', 'dominio');
  const r = await pm2('start', 'cloudflared', '--name', 'dominio', '--', ...args);
  if (!r.ok) throw erro('Não consegui ligar o túnel no S23. Tente de novo.', 502);
  await pm2('save'); console.log(`[domínio] túnel ligado para ${d}`);
  return conferir(4);
}
// Responde pelo domínio? Então ele vira o endereço oficial (avisos, robô, links) e o site reinicia.
async function conferir(vezes = 1) {
  const s = situacao(); if (!s.dominio) throw erro('Nenhum domínio configurado ainda.', 409);
  let r; for (let i = 0; i < vezes; i += 1) { if (i) await new Promise((ok) => setTimeout(ok, Number(process.env.DOMINIO_ESPERA || 6000))); r = await responde(s.dominio); if (r.ok) break; }
  if (!r.ok) return { ...s, ok: false, motivo: r.motivo };
  if (!s.emUso) {
    const antes = s.atual; gravarEnv({ ...(antes && /ngrok/.test(antes) ? { SITE_RESERVA: antes } : {}), SITE_FIXO: `https://${s.dominio}` });
    console.log(`[domínio] https://${s.dominio} virou o endereço do site`); reiniciar();
  }
  return { ...situacao(), ok: true };
}
function voltar() {
  const t = lerEnv(); const reserva = valor(t, 'SITE_RESERVA'); if (!reserva) throw erro('Não há endereço anterior guardado.', 409);
  gravarEnv({ SITE_FIXO: reserva, DOMINIO_PROPRIO: '' }); pm2('delete', 'dominio').then(() => pm2('save')).then(reiniciar); return { ...situacao(), ok: true };
}
function reiniciar() { if (process.env.DOMINIO_CASA) return; setTimeout(() => spawn('pm2', ['restart', 'monitor', 'robo', 'gobox-site'], { detached: true, stdio: 'ignore' }).unref(), 1500); }
// O domínio pode levar horas para valer: o servidor confere sozinho a cada 5 minutos e avisa quando trocar.
async function vigiar() {
  const s = situacao(); if (!s.dominio || s.emUso) return false; const r = await conferir().catch(() => null); if (!r || !r.ok) return false;
  await require('./avisar').avisar(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'Domínio no ar', `O site da GoBox agora abre em https://${s.dominio}. O endereço antigo continua funcionando.`, { prioridade: 'default', tags: 'globe_with_meridians' }).catch(() => {});
  return true;
}
module.exports = { vigiar, autorizar, esquecer, situacao, ligar, conferir, voltar, normalizar, acharToken };
