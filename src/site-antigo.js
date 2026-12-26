'use strict';
// Site antigo no Render: manda qualquer visita para a mesma página no endereço novo.
const http = require('node:http');
const NOVO = 'https://goboxtobias.com.br';

function destino(url) {
  let u; try { u = new URL(String(url || '/'), NOVO); } catch { return `${NOVO}/`; }
  return u.origin === NOVO ? NOVO + u.pathname + u.search : `${NOVO}/`; // nunca para fora do site
}
function criar() {
  return http.createServer((req, res) => {
    if (req.url === '/saude') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"ok":true,"antigo":true}'); }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(410, { 'Content-Type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify({ erro: `Este endereço foi desativado. Use ${NOVO}` })); }
    res.writeHead(302, { Location: destino(req.url), 'Cache-Control': 'no-store' }); return res.end();
  });
}
function ligar(porta) { return criar().listen(porta, () => console.log(`Site antigo: só leva para ${NOVO}`)); }

module.exports = { ligar, criar, destino };
