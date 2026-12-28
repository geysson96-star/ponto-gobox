'use strict';
// Botões prontos da central do servidor. Cada ação é um comando fixo: a tela só manda o nome dela.
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { execFile } = require('node:child_process');

const casa = os.homedir();
const pm2 = (...a) => ['pm2', a, 60_000];
const ACOES = {
  'recuperar-portais': { nome: 'Recuperar os portais', texto: 'Volta as abas que ficaram na tela “sem internet” ou fecharam.', rodar: async () => {
    const d = await require('./abas-portais').vigiar();
    return d.acoes.length ? d.acoes.map((a) => `${a.portal}: ${a.ok ? 'recuperado' : 'não deu'}`).join(' · ') : 'As abas já estavam certas.';
  } },
  'religar-navegador': { nome: 'Religar o navegador', texto: 'Fecha e abre o navegador dos portais. Os logins continuam. Leva 1 minuto.', cmd: pm2('restart', 'navegador') },
  'religar-robo': { nome: 'Religar o robô do WhatsApp', texto: 'Use se o robô parou de mandar mensagens.', cmd: pm2('restart', 'robo') },
  'religar-filmes': { nome: 'Religar filmes e músicas', texto: 'Reinicia o Jellyfin.', cmd: pm2('restart', 'jellyfin') },
  acordar: { nome: 'Manter o celular acordado', texto: 'Liga de novo a trava que impede o Android de congelar o servidor.', cmd: ['termux-wake-lock', [], 15_000] },
  atualizar: { nome: 'Buscar atualização agora', texto: 'Pega a versão nova do GitHub sem esperar os 5 minutos.', depois: true, cmd: ['bash', [path.join(casa, 'atualizar.sh')], 300_000] },
  'religar-site': { nome: 'Religar o site da GoBox', texto: 'O site da GoBox some por uns 10 segundos e volta. Este aqui continua aberto.', depois: true, cmd: pm2('restart', 'gobox-site') },
  'religar-tudo': { nome: 'Religar tudo', texto: 'Reinicia todos os serviços. Fica fora por cerca de 1 minuto.', depois: true, cmd: pm2('restart', 'all') }
};
const lista = () => Object.entries(ACOES).map(([id, a]) => ({ id, nome: a.nome, texto: a.texto }));
const noCelular = () => String(process.env.PREFIX || '').includes('com.termux');

async function executar(id) {
  const a = Object.hasOwn(ACOES, id) ? ACOES[id] : null;
  if (!a) throw Object.assign(new Error('Ação desconhecida.'), { status: 400 });
  if (!noCelular()) throw Object.assign(new Error('Só funciona no servidor do S23.'), { status: 409 });
  console.log(`[servidor] ação pelo painel: ${id}`);
  if (a.rodar) return { ok: true, msg: await a.rodar() };
  const [cmd, args, ms] = a.cmd;
  // As que derrubam o próprio site respondem antes e rodam separadas dele.
  if (a.depois) {
    setTimeout(() => { require('node:child_process').spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref(); }, 700);
    return { ok: true, msg: 'Começou. Espere cerca de 1 minuto e atualize a tela.' };
  }
  await new Promise((ok, falha) => execFile(cmd, args, { timeout: ms }, (e) => (e ? falha(Object.assign(new Error('Não deu certo: ' + String(e.message).split('\n')[0].slice(0, 120)), { status: 502 })) : ok())));
  return { ok: true, msg: 'Pronto.' };
}

// Últimas linhas do registro de um serviço, sem chaves nem telefones.
const SERVICOS = ['gobox-site', 'servidor-site', 'robo', 'navegador', 'monitor', 'ngrok', 'dominio', 'jellyfin', 'vigia-van', 'controle'];
const limpar = (t) => t.replace(/\x1b\[[0-9;]*m/g, '').replace(/gobox-[0-9a-f]{18}/g, '•••').replace(/[A-Za-z0-9_-]{32,}/g, '•••').replace(/\b(?:55)?\d{10,11}\b(?=@|\b)/g, (n) => n.slice(0, 4) + '•••');
function registros(nome) {
  if (!SERVICOS.includes(nome)) throw Object.assign(new Error('Serviço desconhecido.'), { status: 400 });
  const pasta = path.join(casa, '.pm2', 'logs'); const saida = {};
  for (const tipo of ['out', 'error']) {
    try {
      const arq = path.join(pasta, `${nome}-${tipo}.log`); const st = fs.statSync(arq); const n = Math.min(st.size, 24_000);
      const fd = fs.openSync(arq, 'r'); const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, st.size - n); fs.closeSync(fd);
      saida[tipo] = limpar(b.toString()).split('\n').filter((l) => l.trim() && !/WebGL1 blocklisted/.test(l)).slice(-40).map((l) => l.slice(0, 240));
    } catch { saida[tipo] = []; }
  }
  return saida;
}
module.exports = { lista, executar, registros, SERVICOS, limpar };
