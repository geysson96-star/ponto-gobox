'use strict';
// Repassa /filmes/* para o Jellyfin do S23 (127.0.0.1:8096), inclusive WebSocket.
// O Jellyfin fica com "URL base" = /filmes, então o caminho vai inteiro, sem cortar.
const http = require('node:http');
const net = require('node:net');

const ALVO_HOST = '127.0.0.1';
const ALVO_PORTA = Number(process.env.JELLYFIN_PORTA || 8096);

// Pela internet não passa vídeo: o ngrok grátis tem 1 GB por mês (um filme derrubaria o site) e a Cloudflare
// grátis não permite vídeo pelo túnel. Todo acesso de fora chega com x-forwarded-for; no Wi-Fi é direto na 8096.
const PELA_INTERNET = (req) => Boolean(req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip']) && process.env.FILMES_PELA_INTERNET !== '1';
function httpProxy(req, res) {
  if (PELA_INTERNET(req)) return res.status(403).type('text').send('Filmes e músicas não passam por este endereço: os serviços gratuitos que levam o site à internet não aceitam vídeo.\n\nNo Wi-Fi da loja, abra o endereço que aparece em Servidor > Filmes e músicas.');
  // A configuração inicial (criar o administrador) só pela rede de casa: http://IP-DO-S23:8096/filmes
  if (/\/startup/i.test(req.originalUrl) && req.headers['x-forwarded-for']) {
    return res.status(403).type('text').send('A primeira configuração do servidor de filmes só pode ser feita pelo Wi-Fi de casa.');
  }
  const cabecalhos = { ...req.headers, host: `${ALVO_HOST}:${ALVO_PORTA}`, 'x-forwarded-proto': req.headers['x-forwarded-proto'] || req.protocol || 'http', 'x-forwarded-host': req.headers.host || '' };
  const p = http.request({ host: ALVO_HOST, port: ALVO_PORTA, method: req.method, path: req.originalUrl, headers: cabecalhos }, (r) => {
    res.writeHead(r.statusCode || 502, r.headers);
    r.pipe(res);
  });
  p.on('error', () => { if (!res.headersSent) res.status(502).type('text').send('Servidor de filmes fora do ar.'); else res.end(); });
  req.pipe(p);
}

function upgrade(req, socket, head) {
  if (PELA_INTERNET(req)) { socket.destroy(); return; }
  const alvo = net.connect(ALVO_PORTA, ALVO_HOST, () => {
    const linhas = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i];
      linhas.push(`${k}: ${k.toLowerCase() === 'host' ? `${ALVO_HOST}:${ALVO_PORTA}` : req.rawHeaders[i + 1]}`);
    }
    alvo.write(linhas.join('\r\n') + '\r\n\r\n');
    if (head && head.length) alvo.write(head);
    socket.pipe(alvo).pipe(socket);
  });
  alvo.on('error', () => socket.destroy());
  socket.on('error', () => alvo.destroy());
}

module.exports = { http: httpProxy, upgrade };
