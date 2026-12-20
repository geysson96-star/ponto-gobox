'use strict';
// Repassa /filmes para o Jellyfin do S23 (porta 8096, BaseUrl "/filmes"), assim filmes e músicas
// ficam no mesmo endereço fixo do site. Inclui WebSocket (o Jellyfin usa para o controle remoto).
const http = require('node:http');
const net = require('node:net');

const ALVO = { host: '127.0.0.1', port: Number(process.env.JELLYFIN_PORTA || 8096) };

function httpProxy(req, res) {
  const caminho = '/filmes' + (req.url === '/' ? '/' : req.url);
  const cab = { ...req.headers, host: `${ALVO.host}:${ALVO.port}`, 'x-forwarded-proto': req.headers['x-forwarded-proto'] || req.protocol || 'https' };
  const p = http.request({ ...ALVO, method: req.method, path: caminho, headers: cab }, (r) => {
    res.writeHead(r.statusCode || 502, r.headers);
    r.pipe(res);
  });
  p.on('error', () => { if (!res.headersSent) res.status(502).type('text').send('Filmes e músicas fora do ar no momento.'); else res.end(); });
  req.pipe(p);
}

function upgrade(req, socket, cabeca) {
  if (!req.url.startsWith('/filmes')) return false;
  const s = net.connect(ALVO.port, ALVO.host, () => {
    const linhas = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) linhas.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    s.write(linhas.join('\r\n') + '\r\n\r\n');
    if (cabeca && cabeca.length) s.write(cabeca);
    s.pipe(socket); socket.pipe(s);
  });
  s.on('error', () => socket.destroy()); socket.on('error', () => s.destroy());
  return true;
}

module.exports = { http: httpProxy, upgrade };
