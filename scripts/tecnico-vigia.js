'use strict';
// Vigia de uma mudança publicada pelo Técnico (src/tecnico.js). Roda separado do site, que reinicia no meio:
// 1. aplica a atualização; 2. confere se o site e os programas voltaram bem; 3. se não, desfaz no GitHub e aplica de novo.
// Uso: node tecnico-vigia.js <pasta do sistema> <pasta do técnico> <id> <versão nova> <versão anterior>
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const [raiz, base, id, commit, anterior] = process.argv.slice(2);
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
const rodar = (cmd, args, o = {}) => new Promise((ok) => execFile(cmd, args, { timeout: 300_000, maxBuffer: 8e6, ...o }, (e, out, err) => ok({ ok: !e, saida: String(out || ''), erro: String(err || '') })));
const diz = (t) => console.log(`${new Date().toISOString()} [${id}] ${t}`);
const porta = Number(process.env.PORT) || 3000;
const portaServidor = Number(process.env.SERVIDOR_PORTA) || 3010;
const atualizar = process.env.TECNICO_ATUALIZAR || path.join(os.homedir(), 'atualizar.sh');

async function programas() {
  const r = await rodar('pm2', ['jlist'], { timeout: 30_000 }); if (!r.ok) return null;
  try { return Object.fromEntries(JSON.parse(r.saida.slice(r.saida.indexOf('['))).map((p) => [p.name, { online: p.pm2_env.status === 'online', voltas: p.pm2_env.restart_time }])); } catch { return null; }
}
async function responde() {
  for (const c of ['/saude', '/', '/admin/']) { try { const r = await fetch(`http://127.0.0.1:${porta}${c}`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) }); if (r.status >= 500) return false; await r.arrayBuffer(); } catch { return false; } }
  // O SERVIDOR_GEYSSON também precisa ter voltado: é por ele que o dono conserta o resto.
  if (comServidor) try { const r = await fetch(`http://127.0.0.1:${portaServidor}/saude`, { signal: AbortSignal.timeout(10_000) }); if (!r.ok) return false; } catch { return false; }
  return true;
}
let comServidor = false;
const versao = async () => (await rodar('git', ['rev-parse', 'HEAD'], { cwd: raiz })).saida.trim();
const contem = async (v) => (await rodar('git', ['merge-base', '--is-ancestor', v, 'HEAD'], { cwd: raiz })).ok;

async function aplicar(v) {
  for (let i = 0; i < 6; i += 1) { await rodar('bash', [atualizar], { timeout: 420_000 }); if (await contem(v)) return true; await espera(15_000); } return false;
}
// Bem = 4 respostas boas seguidas e nenhum programa que estava no ar caiu ou ficou reiniciando.
async function conferir(antes) {
  const limite = Date.now() + (Number(process.env.TECNICO_ESPERA_MS) || 180_000); const passo = Number(process.env.TECNICO_PASSO_MS) || 8000; let boas = 0;
  const comeco = await programas();
  while (Date.now() < limite) {
    await espera(passo); boas = (await responde()) ? boas + 1 : 0; if (boas < 4) continue;
    const agora = await programas(); if (!agora || !antes) return { ok: true };
    const caidos = Object.keys(antes).filter((n) => antes[n].online && agora[n] && (!agora[n].online || (comeco && comeco[n] && agora[n].voltas - comeco[n].voltas >= 2)));
    if (!caidos.length) return { ok: true }; return { ok: false, porque: `${caidos.join(' e ')} não voltou` };
  }
  return { ok: false, porque: 'o site não voltou a responder' };
}
async function desfazer() {
  const copia = path.join(base, 'volta');
  for (let i = 0; i < 8; i += 1) {
    await rodar('git', ['fetch', '-q', 'origin', 'consulta'], { cwd: raiz }); await rodar('git', ['worktree', 'remove', '--force', copia], { cwd: raiz }); fs.rmSync(copia, { recursive: true, force: true }); await rodar('git', ['worktree', 'prune'], { cwd: raiz });
    const a = await rodar('git', ['worktree', 'add', '-f', '--detach', copia, 'origin/consulta'], { cwd: raiz });
    if (a.ok) {
      const r = await rodar('git', ['-c', 'user.name=Técnico GoBox', '-c', 'user.email=tecnico@goboxtobias.com.br', 'revert', '--no-edit', commit], { cwd: copia });
      if (r.ok) { const p = await rodar('git', ['push', '-q', 'origin', 'HEAD:consulta'], { cwd: copia }); const v = (await rodar('git', ['rev-parse', 'HEAD'], { cwd: copia })).saida.trim(); await rodar('git', ['worktree', 'remove', '--force', copia], { cwd: raiz }); if (p.ok) return v; }
      else diz(`não consegui desfazer: ${r.erro.split('\n')[0]}`);
    }
    await espera(20_000);
  }
  return null;
}
async function avisar(titulo, texto, ok) { try { await require(path.join(raiz, 'src', 'avisar.js')).avisar(path.dirname(base), titulo, texto, { prioridade: ok ? 'default' : 'high', tags: ok ? 'white_check_mark' : 'warning', pagina: '/admin/tecnico.html' }); } catch { /* aviso é extra */ } }

(async () => {
  const antes = await programas(); comServidor = Boolean(antes && antes['servidor-site'] && antes['servidor-site'].online); diz(`aplicando ${commit.slice(0, 7)}`);
  const aplicou = await aplicar(commit); let r = aplicou ? await conferir(antes) : { ok: false, porque: 'a atualização não entrou no servidor' };
  if (r.ok) { r.texto = 'O site voltou bem.'; await avisar('Mudança publicada', `${/^manual/.test(id) ? 'A mudança entrou' : 'O Técnico publicou a mudança'} e o servidor voltou bem.`, true); }
  else {
    diz(`ruim: ${r.porque}`); const v = await desfazer(); const voltou = Boolean(v) && await aplicar(v) && (await conferir(null)).ok;
    r.texto = voltou ? `Depois da mudança, ${r.porque}. Voltei para a versão anterior e está tudo no ar.` : `Depois da mudança, ${r.porque}, e não consegui voltar sozinho. Abra Servidor › Resolver um problema.`; await avisar(voltou ? 'Mudança desfeita' : 'Servidor precisa de você', r.texto, false);
  }
  fs.writeFileSync(path.join(base, `vigia-${id}.json`), JSON.stringify({ ok: r.ok, texto: r.texto, em: new Date().toISOString(), anterior, versao: await versao() })); diz(r.texto);
})().catch((e) => { diz(`erro: ${e.message}`); process.exit(1); });
