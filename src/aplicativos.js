'use strict';
// Aba Aplicativos do painel: todos os apps da GoBox num lugar só, com a versão de agora, o link e o
// QR para instalar no celular, e as telas que abrem direto no navegador.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const PONTO = 'https://geysson96-star.github.io/ponto-gobox/ponto-gobox.apk';
const PONTO_2 = 'https://raw.githubusercontent.com/geysson96-star/ponto-gobox/apk/ponto-gobox.apk'; // cópia, se o primeiro endereço falhar
const HORA = 3600_000;

// Lê a versão de dentro do APK (texto "1.0.18" no AndroidManifest). Sem isso, a tela só não mostra a versão.
function versaoDoApk(b) {
  try {
    const fim = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])); if (fim < 0) return null;
    let p = b.readUInt32LE(fim + 16);
    for (let n = b.readUInt16LE(fim + 10); n > 0; n -= 1) {
      const tam = b.readUInt32LE(p + 20); const ln = b.readUInt16LE(p + 28); const nome = b.toString('utf8', p + 46, p + 46 + ln);
      if (nome === 'AndroidManifest.xml') {
        const l = b.readUInt32LE(p + 42); const ini = l + 30 + b.readUInt16LE(l + 26) + b.readUInt16LE(l + 28); const cru = b.subarray(ini, ini + tam);
        const m = (b.readUInt16LE(p + 10) === 8 ? zlib.inflateRawSync(cru) : cru).toString('utf16le').match(/(?<![\d.])\d+\.\d+(?:\.\d+)?(?![\d.])/);
        return m ? m[0] : null;
      }
      p += 46 + ln + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
    }
  } catch { /* arquivo incompleto */ }
  return null;
}
const doArquivo = (f) => { try { return versaoDoApk(fs.readFileSync(f)); } catch { return null; } };

let ponto = { em: 0, versao: null };
async function versaoPonto(buscar = fetch, agora = Date.now()) {
  if (agora - ponto.em < (ponto.versao ? 6 * HORA : HORA / 6)) return ponto.versao;
  try {
    const r = await buscar(PONTO, { signal: AbortSignal.timeout(6000) });
    if (r.ok) ponto = { em: agora, versao: versaoDoApk(Buffer.from(await r.arrayBuffer())) || ponto.versao }; else ponto.em = agora;
  } catch { ponto.em = agora; }
  if (!ponto.versao) try { const r = await buscar(PONTO_2, { signal: AbortSignal.timeout(6000) }); if (r.ok) ponto = { em: agora, versao: versaoDoApk(Buffer.from(await r.arrayBuffer())), url: PONTO_2 }; } catch { /* tenta depois */ }
  return ponto.versao;
}

async function lista({ base, publicDir, buscar }) {
  const qr = (t) => require('qrcode').toString(t, { type: 'svg', margin: 1 });
  let rota = null; try { rota = JSON.parse(fs.readFileSync(path.join(publicDir, 'rota-inteligente', 'versao.json'), 'utf8')); } catch { /* ainda sem versão publicada */ }
  const apps = [
    { id: 'ponto', nome: 'Ponto GoBox', icone: '/assets/apps/ponto-2.webp', texto: 'Os funcionários batem o ponto com o código de 4 números.', onde: 'Celular da agência', versao: await versaoPonto(buscar), baixar: PONTO, link: PONTO,
      nota: 'Se já estiver instalado, instale por cima, sem apagar o antigo.' },
    { id: 'entregador', nome: 'GoBox Entregador', icone: '/assets/apps/entregador-2.webp', texto: 'Rota no mapa, devolução dos pacotes e a semana de cada entregador.', onde: 'Celular dos entregadores', versao: doArquivo(path.join(publicDir, 'app', 'GoBox-Entregador.apk')), baixar: '/app/GoBox-Entregador.apk', link: `${base}/app`,
      nota: 'Depois de instalar, digite o código que aparece em Rastreamento › Aparelhos.' },
    ...(rota ? [{ id: 'rota', nome: 'GoBox Rota Inteligente', icone: '/assets/icone-rota.png', texto: 'Lê o manifesto ou os prints das entregas e organiza a melhor rota no mapa.', onde: 'Celular dos entregadores', versao: rota.nome, baixar: rota.apk, link: `${base}/rota-inteligente/`,
      nota: 'As próximas versões avisam dentro do próprio aplicativo.' }] : []),
    { id: 'adm', nome: 'GoBox ADM', icone: '/assets/apps/adm-1.webp', texto: 'O painel completo, só para o administrador. Entra uma vez com o seu login e fica conectado.', onde: 'Seu celular', versao: doArquivo(path.join(publicDir, 'app', 'GoBox-ADM.apk')), baixar: '/app/GoBox-ADM.apk', link: `${base}/app/adm.html`,
      nota: 'Instale só no seu celular. No iPhone, abra o link no Safari e siga os passos.' },
    { id: 'celular', nome: 'GoBox Celular', icone: '/assets/apps/celular-2.webp', texto: 'Vira a tela inicial dos celulares da agência, só com os aplicativos liberados.', onde: 'Celulares da agência', versao: doArquivo(path.join(publicDir, 'app', 'GoBox-Celular.apk')), baixar: '/app/GoBox-Celular.apk', link: `${base}/app/GoBox-Celular.apk`,
      nota: 'Escolha os aplicativos e gere o código em Celulares da agência.' }
  ];
  for (const a of apps) if (a.link) a.qr = await qr(a.link);
  return apps;
}

const enderecoPonto = () => ponto.url || PONTO;
module.exports = { enderecoPonto, lista, versaoDoApk, versaoPonto, PONTO };
