'use strict';
// Leva o login de um portal do Edge do PC para o navegador invisível do celular.
// Útil quando o login é "Entrar com o Google" (o Google bloqueia login em navegador controlado).
//
// No Edge do PC, com o portal já logado: extensão Cookie-Editor > Export > JSON (copia).
// No celular (pelo SSH):
//   cat > ~/cookies.json      (cole, Enter, Ctrl+D)
//   node ~/gobox-consulta/scripts/importar-cookies.js ~/cookies.json
// O arquivo é apagado depois de importar (ele contém a sua sessão).
process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE || 'ubuntu24.04-arm64';
const fs = require('node:fs');
const { chromium } = require('playwright-core');

const PORTA = Number(process.env.NAVEGADOR_PORTA_DEPURACAO || 9222);
const MESMO_SITE = { no_restriction: 'None', lax: 'Lax', strict: 'Strict', unspecified: 'Lax' };

function converter(c) {
  const sameSite = MESMO_SITE[String(c.sameSite || 'unspecified').toLowerCase()] || 'Lax';
  const ck = {
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path || '/',
    httpOnly: Boolean(c.httpOnly),
    secure: Boolean(c.secure) || sameSite === 'None',
    sameSite
  };
  // Cookies "de sessão" sumiriam quando o navegador do servidor reinicia:
  // guardamos por 30 dias (o próprio portal invalida quando quiser).
  const trintaDias = Math.floor(Date.now() / 1000) + 30 * 86400;
  ck.expires = (!c.session && c.expirationDate) ? Math.floor(Number(c.expirationDate)) : trintaDias;
  return ck;
}

async function main() {
  const arquivo = process.argv[2];
  if (!arquivo || !fs.existsSync(arquivo)) {
    console.error('Uso: node scripts/importar-cookies.js ~/cookies.json');
    process.exit(1);
  }
  let lista;
  try {
    lista = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  } catch {
    console.error('O arquivo não é um JSON válido. No Cookie-Editor use Export > JSON.');
    process.exit(1);
  }
  if (!Array.isArray(lista) || !lista.length) {
    console.error('Nenhum cookie no arquivo.');
    process.exit(1);
  }
  const cookies = lista.filter((c) => c && c.name && c.domain).map(converter);
  const dominios = [...new Set(cookies.map((c) => c.domain.replace(/^\./, '')))];

  const navegador = await chromium.connectOverCDP(`http://127.0.0.1:${PORTA}`);
  const contexto = navegador.contexts()[0];
  if (!contexto) throw new Error('O navegador do servidor não está aberto (pm2 status).');
  await contexto.addCookies(cookies);

  // Recarrega as abas desses sites para já entrarem logadas.
  let recarregadas = 0;
  for (const p of contexto.pages()) {
    let host = '';
    try { host = new URL(p.url()).host; } catch { continue; }
    if (dominios.some((d) => host === d || host.endsWith(`.${d}`) || d.endsWith(`.${host}`))) {
      await p.reload({ waitUntil: 'commit', timeout: 60_000 }).catch(() => {});
      recarregadas += 1;
    }
  }
  fs.unlinkSync(arquivo);
  console.log(`OK: ${cookies.length} cookie(s) de ${dominios.join(', ')} importado(s); ${recarregadas} aba(s) recarregada(s).`);
  console.log('O arquivo com a sessão foi apagado.');
  process.exit(0);
}

main().catch((e) => { console.error('Falhou:', e.message); process.exit(1); });
