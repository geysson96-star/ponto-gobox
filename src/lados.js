'use strict';
// Dois sites no mesmo S23, cada um com o seu login:
// - site da GoBox (src/server.js, porta 3000, goboxtobias.com.br): só a empresa;
// - site do servidor (src/servidor-site.js, porta 3010, servidor-geysson.goboxtobias.com.br): o S23, a IA, os Achadinhos, as lojas, o assistente e os widgets.
// O site do servidor pede dados ao da GoBox por dentro do celular, com uma chave que só existe em data/servidor-chave.
const fs = require('node:fs'); const path = require('node:path'); const crypto = require('node:crypto');

// O que é do servidor: nem quem tem a senha do painel da GoBox usa por lá.
const API_SERVIDOR = /^\/(servidor|tecnico|cameras|navegador|seguranca|dominio|avisos|lojas|midia|pedidos|assistente|achadinhos|conferencia)(\/|$)/;
// Dos dois lados, cada um vê a sua parte.
const API_DOS_DOIS = /^\/(contas|senhas|whatsapp)(\/|$)/;
const TELAS_SERVIDOR = ['servidor', 'tecnico', 'cameras', 'achadinhos', 'lojas', 'avisos', 'assistente', 'manual'];

let chave = null; let arquivo = null;
function iniciar(dataDir) { arquivo = dataDir ? path.join(dataDir, 'servidor-chave') : null; chave = null; }
function minhaChave() {
  if (chave) return chave; if (!arquivo) return null;
  try { chave = fs.readFileSync(arquivo, 'utf8').trim() || null; } catch { /* primeira vez */ }
  if (!chave) { chave = crypto.randomBytes(32).toString('base64url'); fs.mkdirSync(path.dirname(arquivo), { recursive: true }); try { fs.writeFileSync(arquivo, chave, { mode: 0o600, flag: 'wx' }); } catch { chave = fs.readFileSync(arquivo, 'utf8').trim(); } }
  return chave;
}
// O pedido veio do site do servidor, de dentro do celular?
function doServidor(req) {
  const c = req && req.headers && req.headers['x-servidor-chave']; if (!c || !minhaChave()) return false;
  const a = Buffer.from(String(c)); const b = Buffer.from(minhaChave()); return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// Só separa de verdade quando o endereço do site do servidor estiver configurado (SERVIDOR_SITE no .env).
const endereco = () => String(process.env.SERVIDOR_SITE || '').replace(/\/$/, '');
const separado = () => Boolean(endereco());
const gobox = () => String(process.env.SITE_FIXO || process.env.SITE_PUBLICO || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/$/, '');

module.exports = { API_SERVIDOR, API_DOS_DOIS, TELAS_SERVIDOR, iniciar, minhaChave, doServidor, endereco, separado, gobox };
