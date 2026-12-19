'use strict';
// Navegador invisível do celular-servidor (Galaxy S23 + Termux).
// Abre os portais (Shopee SPX, Mercado Livre Places, Sacas do ML Envios e Correios
// Atende) com a extensão "GoBox Sincronizador" carregada, igual ao Edge do PC.
// A extensão lê os pacotes sozinha a cada poucos minutos e envia para o site
// que roda neste mesmo celular (http://localhost:PORT). Não depende mais do PC.
//
// Login nos portais (só na primeira vez e quando a sessão expirar):
//   no PC: ssh -p 8022 -L 9222:localhost:9222 USUARIO@IP-DO-CELULAR
//   no Edge do PC: edge://inspect  >  Configure  >  localhost:9222  >  "inspect" em cada aba
//
// Uso: pm2 start scripts/navegador-s23.js --name navegador
const fs = require('node:fs');
const path = require('node:path');
// O Playwright não reconhece o Android (Termux): dizemos que é um Linux ARM
// e que não há navegador baixado por ele (usamos o Chromium do Termux).
process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || '0';
process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE || 'ubuntu24.04-arm64';
process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
const { chromium } = require('playwright-core');
const config = require('../src/config'); // carrega o .env

const ROOT = path.resolve(__dirname, '..');
const EXTENSAO = path.join(ROOT, 'extensao-edge');
const PERFIL = path.join(config.DATA_DIR, 'navegador-perfil');
const PORTA_DEPURACAO = Number(process.env.NAVEGADOR_PORTA_DEPURACAO || 9222);

const ABAS = String(process.env.NAVEGADOR_ABAS || [
  'https://sp.spx.shopee.com.br/order-management/drop-off',
  'https://places.mercadolivre.com.br/',
  'https://envios.mercadolivre.com.br/logistics/dist-ops/reports/inbound',
  'https://correiosatende.correios.com.br/app/'
].join(',')).split(',').map((s) => s.trim()).filter(Boolean);

function acharChromium() {
  const candidatos = [
    process.env.NAVEGADOR_EXECUTAVEL,
    process.env.PREFIX && path.join(process.env.PREFIX, 'bin', 'chromium-browser'),
    process.env.PREFIX && path.join(process.env.PREFIX, 'bin', 'chromium'),
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);
  const achado = candidatos.find((c) => fs.existsSync(c));
  if (!achado) {
    console.error('Chromium não encontrado. No Termux: pkg install -y tur-repo x11-repo && pkg install -y chromium');
    process.exit(1);
  }
  return achado;
}

// A extensão se configura sozinha lendo este arquivo (servidor + chave).
function configurarExtensao() {
  const chave = process.env.EXTENSAO_CHAVE || '';
  if (!chave) {
    console.error('Falta EXTENSAO_CHAVE no .env: sem ela o site recusa os dados da extensão.');
    process.exit(1);
  }
  const arquivo = path.join(EXTENSAO, 'config-local.json');
  const conteudo = { servidor: `http://localhost:${config.PORT}`, chave, atualizadoEm: new Date().toISOString() };
  fs.writeFileSync(arquivo, JSON.stringify(conteudo, null, 2));
}

async function main() {
  configurarExtensao();
  fs.mkdirSync(PERFIL, { recursive: true });
  const contexto = await chromium.launchPersistentContext(PERFIL, {
    executablePath: acharChromium(),
    headless: true,
    viewport: { width: 1366, height: 900 },
    locale: 'pt-BR',
    timezoneId: 'America/Bahia',
    ignoreDefaultArgs: ['--disable-extensions', '--enable-automation'],
    args: [
      '--no-sandbox',
      '--no-zygote',
      // O Termux da Play Store não deixa o Chromium abrir processos filhos:
      // NAVEGADOR_PROCESSO_UNICO=1 roda tudo num processo só (menos estável).
      ...(process.env.NAVEGADOR_PROCESSO_UNICO === '1' ? ['--single-process', '--in-process-gpu'] : []),
      '--disable-gpu',
      '--disable-features=DBus,Vulkan',
      '--disable-software-rasterizer',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${PORTA_DEPURACAO}`,
      '--remote-debugging-address=127.0.0.1',
      `--disable-extensions-except=${EXTENSAO}`,
      `--load-extension=${EXTENSAO}`
    ]
  });

  contexto.on('close', () => { console.error('[navegador] fechou; o pm2 reinicia.'); process.exit(1); });
  const vigiar = (p) => {
    p.on('crash', () => console.error(`[navegador] a aba travou: ${p.url()}`));
    p.on('close', () => console.warn(`[navegador] aba fechada: ${p.url()}`));
  };
  contexto.pages().forEach(vigiar);
  contexto.on('page', vigiar);

  // Reaproveita as abas que já estavam abertas no perfil; abre as que faltam.
  const abertas = () => contexto.pages().map((p) => p.url());
  for (const url of ABAS) {
    const host = new URL(url).host;
    if (abertas().some((u) => u.includes(host) && (host !== 'envios.mercadolivre.com.br' || u.includes('/logistics/')))) continue;
    const pagina = contexto.pages().find((p) => p.url() === 'about:blank') || await contexto.newPage();
    await pagina.goto(url, { waitUntil: 'commit', timeout: 90_000 }).catch((e) => console.warn(`[navegador] ${url}: ${e.message.split('\n')[0]}`));
  }
  console.log(`[navegador] rodando com ${contexto.pages().length} aba(s). Login remoto: porta ${PORTA_DEPURACAO}.`);

  // A extensão já relê e recarrega as páginas sozinha. Aqui só registro o estado
  // e reabro alguma aba que tenha sido fechada.
  setInterval(async () => {
    for (const url of ABAS) {
      const host = new URL(url).host;
      if (!abertas().some((u) => u.includes(host))) {
        const p = await contexto.newPage();
        await p.goto(url, { waitUntil: 'commit', timeout: 90_000 }).catch(() => {});
      }
    }
    console.log(`[navegador] ${new Date().toLocaleString('pt-BR')} · abas: ${abertas().map((u) => new URL(u).host).join(', ')}`);
  }, 3 * 60_000);
}

main().catch((e) => { console.error('[navegador] falhou ao abrir:', e.message); process.exit(1); });
