'use strict';
// SERVIDOR_GEYSSON, o site do servidor (servidor-geysson.goboxtobias.com.br): programa separado do site da GoBox, com login próprio.
//
// Faz sozinho, sem depender do site da GoBox: login, situação do S23, religar serviços, registros, a IA (Técnico),
// as teclas e o download dos widgets. Assim dá para consertar o site da GoBox quando ele cai.
// O resto (Achadinhos, lojas, assistente, navegador ao vivo, cópias) mora no site da GoBox: este pede por dentro do
// celular, com a chave de data/servidor-chave, e só repassa o que está na lista de src/lados.js.
const path = require('node:path'); const fs = require('node:fs'); const http = require('node:http'); const net = require('node:net'); const crypto = require('node:crypto');
const express = require('express'); const helmet = require('helmet'); const compression = require('compression'); const bcrypt = require('bcryptjs'); const { rateLimit } = require('express-rate-limit');
const auth = require('./auth'); const lados = require('./lados');

const COOKIE = 'gobox_servidor'; const DIAS = 7;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const erro = (m, status = 400) => Object.assign(new Error(m), { status });
const lerCookie = (req, n) => { const m = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${n}=([^;]+)`)); return m ? m[1] : ''; };

// ---------- login próprio ----------
// Enquanto o dono não criar a senha daqui, vale a do painel da GoBox. A senha fica só como hash, em data/servidor-acesso.json.
function criarAcesso({ config, db }) {
  db.exec('CREATE TABLE IF NOT EXISTS sessoes (hash TEXT PRIMARY KEY, criada TEXT NOT NULL, ate TEXT NOT NULL)');
  const arq = path.join(config.DATA_DIR, 'servidor-acesso.json');
  const guardada = () => { try { const g = JSON.parse(fs.readFileSync(arq, 'utf8')); return /^\$2[aby]\$/.test(g.hash) ? g : null; } catch { return null; } };
  const daGobox = () => { const c = { DATA_DIR: config.DATA_DIR, ADMIN_USER: config.ADMIN_USER, ADMIN_PASSWORD_HASH: config.ADMIN_PASSWORD_HASH }; require('./senha-painel').criar({ config: c }); return c; }; // relê a cada vez: a senha do painel pode ter mudado
  async function confere(usuario, senha) {
    const g = guardada(); const base = daGobox(); return auth.checkCredentials(g ? { ...base, ADMIN_USER: base.ADMIN_USER || auth.PADRAO, ADMIN_PASSWORD_HASH: g.hash } : base, usuario, senha);
  }
  const confereSenha = (senha) => confere(auth.PADRAO, senha);
  async function trocar({ atual, nova, repetida } = {}) {
    if (!await confereSenha(atual)) throw erro('A senha atual está errada.', 403); const s = String(nova || '');
    if (s.length < 10) throw erro('A senha do servidor precisa ter pelo menos 10 caracteres.'); if (Buffer.byteLength(s) > 72) throw erro('A senha nova é longa demais (máximo 72 caracteres).');
    if (s !== s.trim()) throw erro('A senha não pode começar nem terminar com espaço.'); if (s !== String(repetida || '')) throw erro('As duas senhas novas não são iguais.');
    if (await auth.checkCredentials(daGobox(), auth.PADRAO, s)) throw erro('Escolha uma senha diferente da do painel da GoBox.');
    fs.writeFileSync(`${arq}.novo`, JSON.stringify({ hash: await bcrypt.hash(s, 12), em: new Date().toISOString() }), { mode: 0o600 }); fs.renameSync(`${arq}.novo`, arq); db.exec('DELETE FROM sessoes');
  }
  const atributos = (req, seg) => ['Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${seg}`, ...(req.secure ? ['Secure'] : [])].join('; ');
  function abrir(req, res) {
    const t = crypto.randomBytes(32).toString('base64url'); const agora = new Date(); db.prepare('DELETE FROM sessoes WHERE ate < ?').run(agora.toISOString());
    db.prepare('INSERT INTO sessoes (hash, criada, ate) VALUES (?, ?, ?)').run(sha(t), agora.toISOString(), new Date(agora.getTime() + DIAS * 86400_000).toISOString()); res.append('Set-Cookie', `${COOKIE}=${t}; ${atributos(req, DIAS * 86400)}`);
  }
  function fechar(req, res) { const t = lerCookie(req, COOKIE); if (t) db.prepare('DELETE FROM sessoes WHERE hash = ?').run(sha(t)); res.append('Set-Cookie', `${COOKIE}=; ${atributos(req, 0)}`); }
  function sessao(req) { const t = lerCookie(req, COOKIE); if (!t) return null; const h = sha(t); const r = db.prepare('SELECT ate FROM sessoes WHERE hash = ?').get(h); return r && Date.parse(r.ate) > Date.now() ? h : null; }
  return { confere, confereSenha, trocar, abrir, fechar, sessao, propria: () => Boolean(guardada()), fecharTodas: () => db.exec('DELETE FROM sessoes') };
}

function criarSite({ config, db, porta = config.PORT, acoes = require('./servidor-acoes'), situacaoLocal = () => require('./servidor').situacao(), casa, tecnicoPronto = null, avisarFn, camerasPasta }) {
  lados.iniciar(config.DATA_DIR);
  const acesso = criarAcesso({ config, db }); const escudo = require('./escudo').criar({ db, config, onde: 'SERVIDOR_GEYSSON', ...(avisarFn ? { avisarFn } : {}) });
  db.exec('CREATE TABLE IF NOT EXISTS opcoes (chave TEXT PRIMARY KEY, json TEXT NOT NULL)');
  const opcao = { ler: (k) => { const r = db.prepare('SELECT json FROM opcoes WHERE chave = ?').get(k); return r ? JSON.parse(r.json) : null; }, gravar: (k, v) => db.prepare('INSERT INTO opcoes (chave, json) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET json = excluded.json').run(k, JSON.stringify(v)) };
  const teclas = require('./teclas').criar({ ler: () => opcao.ler('teclas'), gravar: (v) => opcao.gravar('teclas', v) });
  const widgets = require('./widgets-app').criar({ dataDir: config.DATA_DIR, ...(casa ? { casa } : {}) });

  const cameras = require('./cameras').criar({ ...(camerasPasta ? { pasta: camerasPasta } : {}), servicos: async () => (await situacaoLocal()).servicos || [] });

  const app = express(); app.disable('x-powered-by'); app.set('trust proxy', 'loopback');
  app.use((req, res, next) => (req.headers['cf-connecting-ip'] && !req.secure && /^(GET|HEAD)$/.test(req.method) ? res.redirect(301, `https://${req.headers.host}${/^\/(?![/\\])/.test(req.originalUrl) ? req.originalUrl : '/'}`) : next()));
  app.use(escudo.filtro);
  const jellyfin = require('./proxy-jellyfin'); app.use('/filmes', jellyfin.http);
  app.use(compression());
  app.use(helmet({ contentSecurityPolicy: { useDefaults: true, directives: {
    'default-src': ["'self'"], 'img-src': ["'self'", 'data:', 'https://*.susercontent.com', 'https://*.mlstatic.com', 'https://*.media-amazon.com', 'https://*.ltwebstatic.com', 'https://*.alicdn.com'], 'script-src': ["'self'"], 'style-src': ["'self'"],
    'form-action': ["'self'"], 'frame-ancestors': ["'self'"], 'frame-src': ["'self'"], 'connect-src': ["'self'", (req) => `${req.secure ? 'wss' : 'ws'}://${String(req.headers.host || '').replace(/[^\w.:-]/g, '')}`], 'media-src': ["'self'", 'blob:'], 'object-src': ["'none'"], 'base-uri': ["'self'"], 'upgrade-insecure-requests': null
  } }, strictTransportSecurity: undefined }));

  // ---------- pedidos ao site da GoBox ----------
  const cabecalhos = (sessao, extra = {}) => ({ host: `127.0.0.1:${porta}`, 'x-servidor-chave': lados.minhaChave(), 'x-servidor-sessao': sessao || '', ...extra });
  function pedir(metodo, caminho, { corpo, sessao, ms = 20_000 } = {}) {
    return new Promise((ok, falha) => {
      const b = corpo === undefined ? null : Buffer.from(JSON.stringify(corpo));
      const p = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: `/admin/api${caminho}`, timeout: ms, headers: cabecalhos(sessao, { accept: 'application/json', ...(b ? { 'content-type': 'application/json', 'content-length': b.length } : {}) }) }, (r) => {
        const partes = []; r.on('data', (x) => partes.push(x)); r.on('error', falha); r.on('end', () => { let d = {}; try { d = JSON.parse(Buffer.concat(partes).toString() || '{}'); } catch { /* não era JSON */ } ok({ status: r.statusCode, d }); });
      });
      p.on('timeout', () => p.destroy(new Error('demorou'))); p.on('error', falha); p.end(b || undefined);
    });
  }
  const VOLTA = ['content-type', 'content-length', 'content-disposition', 'cache-control', 'location', 'accept-ranges', 'content-range', 'etag', 'last-modified'];
  function repassar(req, res) {
    const vai = {}; for (const k of ['accept', 'content-type', 'content-length', 'range', 'user-agent', 'x-volume', 'if-none-match']) if (req.headers[k]) vai[k] = req.headers[k];
    const p = http.request({ host: '127.0.0.1', port: porta, method: req.method, path: `/admin/api${req.url}`, timeout: 170_000, headers: cabecalhos(req.sessao, vai) }, (r) => {
      const h = {}; for (const k of VOLTA) if (r.headers[k]) h[k] = r.headers[k]; res.writeHead(r.statusCode, h); r.pipe(res);
    });
    p.on('timeout', () => p.destroy()); p.on('error', () => { if (res.headersSent) res.end(); else res.status(502).json({ erro: 'O site da GoBox não respondeu. Em Servidor, toque em “Religar o site”.' }); });
    res.on('close', () => p.destroy()); req.pipe(p);
  }

  // ---------- área logada ----------
  const api = express.Router(); const json = express.json({ limit: '16kb' });
  api.use(auth.sameOrigin); api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); req.sessao = acesso.sessao(req); next(); });
  const limite = (n, min, m, soErros = false) => rateLimit({ windowMs: min * 60_000, limit: n, skipSuccessfulRequests: soErros, standardHeaders: 'draft-7', legacyHeaders: false, handler: (req, res) => res.status(429).json({ erro: m }) });
  const devagar = limite(10, 15, 'Muitas tentativas de senha. Aguarde 15 minutos.', true);
  const rota = (fn) => async (req, res) => { try { const x = await fn(req, res); if (!res.headersSent) res.json(x === undefined ? { ok: true } : x); } catch (e) { if (!e.status) console.error('[servidor-site]', e.message); if (!res.headersSent) res.status(e.status || 500).json({ erro: e.status ? e.message : 'Não deu certo agora.' }); } };
  api.post('/login', devagar, json, rota(async (req, res) => {
    const { usuario, senha } = req.body || {}; if (!escudo.podeTentar(req)) throw erro('O site está recebendo muitas tentativas de senha. Entre por um aparelho que você já usou, ou espere 15 minutos.', 429);
    if (!await acesso.confere(usuario, senha)) { escudo.errou(req); throw erro('Usuário ou senha incorretos.', 401); }
    acesso.abrir(req, res); escudo.entrou(req, res); return { ok: true, senhaPropria: acesso.propria() };
  }));
  api.post('/logout', rota((req, res) => { acesso.fechar(req, res); }));
  api.get('/me', rota((req) => (req.sessao ? { autenticado: true, senhaPropria: acesso.propria(), gobox: lados.gobox() } : { autenticado: false })));
  api.use((req, res, next) => (req.sessao ? next() : res.status(401).json({ erro: 'Sessão expirada. Entre novamente.' })));

  const comSenha = async (req) => { if (!await acesso.confereSenha((req.body || {}).senha)) { escudo.errou(req); throw erro('A senha está errada.', 403); } };
  api.post('/minha-senha', devagar, json, rota(async (req, res) => { try { await acesso.trocar(req.body || {}); } catch (e) { if (e.status === 403) escudo.errou(req); throw e; } console.log('[segurança] senha do site do servidor trocada'); acesso.abrir(req, res); return { ok: true, senhaPropria: true }; }));

  // Situação: a do site da GoBox (com portais e negócio) e, se ele estiver fora, a que este programa lê sozinho.
  async function situacao(sessao) {
    let s = null; try { const r = await pedir('GET', '/servidor', { sessao }); if (r.status === 200) s = r.d; } catch { /* site da GoBox fora do ar */ }
    if (!s) { s = { fontes: [], motivos: {}, avisos: [], ...await situacaoLocal(), acoes: acoes.lista(), siteFora: true }; }
    return { ...s, teclas: teclas.paraWidget() };
  }
  api.get('/servidor', rota((req) => situacao(req.sessao)));
  api.post('/servidor/acao', json, rota((req) => acoes.executar(String((req.body || {}).acao || ''))));
  api.get('/servidor/registros/:nome', rota((req) => acoes.registros(String(req.params.nome))));

  // Navegador ao vivo: a confirmação usa a senha daqui.
  api.post('/navegador/liberar', devagar, json, rota(async (req) => { await comSenha(req); const r = await pedir('POST', '/navegador/liberar', { sessao: req.sessao, corpo: {} }); if (r.status !== 200) throw erro(r.d.erro || 'O navegador não respondeu.', 502); }));

  // Segurança: junta os aparelhos dos dois sites, e sair de todos vale para os dois.
  api.get('/seguranca', rota(async (req) => { const meus = escudo.situacao(); let d = { copias: [], liberado: false, aparelhos: [], errosSenha: 0, bloqueios: 0, bloqueados: 0 }; try { const r = await pedir('GET', '/seguranca', { sessao: req.sessao }); if (r.status === 200) d = r.d; } catch { /* fora do ar */ }
    return { ...d, errosSenha: d.errosSenha + meus.errosSenha, bloqueios: d.bloqueios + meus.bloqueios, aparelhos: [...meus.aparelhos.map((a) => ({ ...a, nome: `${a.nome}, SERVIDOR_GEYSSON` })), ...d.aparelhos.map((a) => ({ ...a, nome: `${a.nome}, painel da GoBox` }))].sort((a, b) => String(b.ultimo).localeCompare(String(a.ultimo))), senhaPropria: acesso.propria() }; }));
  api.post('/seguranca/sair-de-todos', rota(async (req) => { let gobox = true; try { gobox = (await pedir('POST', '/seguranca/sair-de-todos', { sessao: req.sessao })).status === 200; } catch { gobox = false; } escudo.sairDeTodos(); acesso.fecharTodas(); console.log('[segurança] saiu de todos os aparelhos, pelo site do servidor'); return { ok: true, gobox }; }));

  // Técnico: a IA que cuida do servidor. Ligar, publicar e desfazer pedem a senha de novo.
  // A chave do Gemini pode ter sido trocada em Contas conectadas: relê antes de cada pedido.
  const geminiInicial = process.env.GEMINI_API_KEY || ''; const relerChaves = () => { process.env.GEMINI_API_KEY = geminiInicial; require('./contas').criar({ config: { DATA_DIR: config.DATA_DIR } }); };
  let tec = tecnicoPronto; const tecnico = () => { tec = tec || require('./tecnico').criar({ db, dataDir: config.DATA_DIR, registros: acoes.registros, acoes: acoes.lista, acao: acoes.executar, cameras, situacao: async () => { const s = await situacao(''); const { teclas: _t, enderecoPublico: _e, acoes: _a, ...resto } = s; return resto; } }); return tec; };
  api.get('/tecnico', rota(() => tecnico().painel()));
  // Texto para colar em qualquer outra IA: guia, situação de agora e últimos erros, sem senhas.
  api.get('/tecnico/outra-ia', rota(async (req) => ({ texto: await require('./outra-ia').texto({ situacao: () => situacao(req.sessao), registros: acoes.registros, servicos: acoes.SERVICOS || [] }) })));
  api.post('/tecnico/ligar', json, (req, res, next) => ((req.body || {}).ligar ? devagar(req, res, next) : next()), rota(async (req) => { const sim = Boolean((req.body || {}).ligar); if (sim) await comSenha(req); console.log(`[segurança] Técnico ${sim ? 'ligado' : 'desligado'}`); return tecnico().ligar(sim); }));
  api.post('/tecnico/pedir', limite(40, 60, 'Muitos pedidos seguidos. Espere um pouco.'), json, rota(async (req) => { relerChaves(); return { id: (await tecnico().pedir(req.body || {})).id }; }));
  api.post('/tecnico/parar', rota(() => tecnico().parar()));
  api.post('/tecnico/:id/descartar', rota((req) => tecnico().descartar(req.params.id)));
  api.post('/tecnico/:id/publicar', devagar, json, rota(async (req) => { await comSenha(req); return tecnico().publicar(req.params.id); }));
  api.post('/tecnico/:id/desfazer', devagar, json, rota(async (req) => { await comSenha(req); return tecnico().desfazer(req.params.id); }));

  // Widgets do celular: arrumação das teclas e o aplicativo para baixar.
  api.get('/teclas', rota(() => teclas.painel())); api.put('/teclas', json, rota((req) => teclas.salvar(req.body || {})));
  api.get('/aplicativos', rota(async (req) => { const v = widgets.versao(); const base = lados.endereco() || `${req.protocol}://${req.get('host')}`; const link = `${base}/#aplicativos`;
    return [{ id: 'widgets', nome: 'GoBox Widgets', icone: '/assets/apps/widgets-1.webp', texto: 'Três widgets para a tela inicial do Android: agentes, celular e teclas.', onde: 'O seu celular', versao: v, ...(v ? { baixar: '/admin/api/aplicativos/widgets.apk' } : {}), link, qr: await require('qrcode').toString(link, { type: 'svg', margin: 1 }),
      nota: v ? 'No celular novo: aponte a câmera para o QR, entre, baixe e instale. Depois segure o dedo na tela inicial, toque em Widgets e escolha GoBox.' : 'O arquivo ainda não está no S23. Ele chega na próxima atualização.' }]; }));
  api.get('/aplicativos/widgets.apk', (req, res) => { const a = widgets.arquivo(); if (!a) return res.status(404).json({ erro: 'O aplicativo ainda não está no S23.' }); res.type('application/vnd.android.package-archive'); return res.download(a, `GoBox-Widgets-${widgets.versao() || 'atual'}.apk`); });

  // Câmeras: o que o vigia viu e a troca do Telegram dos avisos (pede a senha: muda quem recebe as fotos).
  api.get('/cameras', rota(() => cameras.situacao()));
  api.get('/cameras/foto/:nome', (req, res) => { try { res.set('Cache-Control', 'private, max-age=3600').type('jpeg').sendFile(cameras.foto(req.params.nome), { dotfiles: 'allow' }); } catch (e) { res.status(e.status || 500).json({ erro: e.message }); } });
  api.post('/cameras/ordem', json, rota((req) => { cameras.ordem(String((req.body || {}).ordem || '')); }));
  api.post('/cameras/telegram', devagar, json, rota(async (req) => { await comSenha(req); console.log(`[câmeras] ${(req.body || {}).somar === true ? 'mais uma pessoa no Telegram, pedida' : 'troca do Telegram pedida'} pelo site`); return cameras.trocar(req.body || {}); }));
  api.put('/cameras/entregas', json, rota((req) => ({ texto: cameras.programar(req.body || {}) })));
  api.delete('/cameras/pedidos/:id', rota((req) => { cameras.apagarPedido(String(req.params.id)); }));
  api.get('/cameras/relatorio', rota((req) => cameras.relatorio({ id: String(req.query.id || ''), dia1: String(req.query.dia || ''), dia2: String(req.query.ate || req.query.dia || '') })));
  api.delete('/cameras/telegram/quem/:id', rota((req) => ({ nome: cameras.tirar(String(req.params.id)) })));
  api.delete('/cameras/telegram', rota(() => { cameras.cancelar(); }));

  // O resto mora no site da GoBox. Nada fora destas duas listas passa.
  api.use((req, res) => (lados.API_SERVIDOR.test(req.path) || lados.API_DOS_DOIS.test(req.path) ? repassar(req, res) : res.status(404).json({ erro: 'Isso fica no painel da GoBox.' })));
  app.use('/admin/api', api);

  // ---------- telas ----------
  const pub = path.join(config.ROOT, 'public'); const TELA = /^\/admin\/(servidor|tecnico|cameras|achadinhos|lojas|avisos|assistente|contas|ao-vivo|problemas|aplicativos|senhas|central|admin|manual|no-painel|voltar|ouvido|pedir)\.(html|css|js)$/;
  const arquivos = express.static(pub, { index: false, setHeaders: (res, a) => res.setHeader('Cache-Control', /[\\/](assets|fonts)[\\/]/.test(a) ? 'public, max-age=2592000' : res.req.query.v ? 'public, max-age=600' : 'no-cache') });
  app.get('/saude', (req, res) => res.set('Cache-Control', 'no-store').json({ ok: true, site: 'servidor' }));
  app.get('/robots.txt', (req, res) => res.type('text').send('User-agent: *\nDisallow: /\n'));
  app.get('/', (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(pub, 'servidor', 'index.html')));
  app.get(['/admin', '/admin/', '/servidor', '/servidor/', '/admin/deck.html'], (req, res) => res.redirect(302, '/'));
  app.get('/admin/manual', (req, res) => (acesso.sessao(req) ? res.set('Cache-Control', 'no-store').sendFile(path.join(__dirname, 'manual-dono.html')) : res.redirect('/#manual')));
  // As telas são as mesmas dos dois lados; esta linha avisa a elas em qual site estão.
  const topo = `window.GOBOX_SERVIDOR = true;\n${fs.readFileSync(path.join(pub, 'admin', 'topo.js'), 'utf8')}`; app.get('/admin/topo.js', (req, res) => res.set('Cache-Control', 'no-cache').type('js').send(topo));
  // Telas da empresa: abre no site da GoBox.
  app.get(['/admin/whatsapp.html', '/admin/celulares.html'], (req, res) => res.redirect(302, `${lados.gobox()}${req.path}`));
  app.use((req, res, next) => (/^(GET|HEAD)$/.test(req.method) && (TELA.test(req.path) || /^\/(assets|fonts|servidor)\//.test(req.path) || req.path === '/base.css') ? arquivos(req, res, next) : next()));
  app.use((req, res) => { if (/text\/html/.test(String(req.headers.accept || ''))) return res.status(404).type('text').send('Página não encontrada.'); return res.status(404).json({ erro: 'Não encontrado.' }); });
  app.use((e, req, res, next) => { if (res.headersSent) return next(e); if (!e.status || e.status >= 500) console.error('[servidor-site]', e.message); return res.status(e.status || 500).json({ erro: e.status === 413 ? 'Texto grande demais.' : 'Não deu certo agora.' }); }); // eslint-disable-line no-unused-vars

  // Navegador ao vivo: passa o WebSocket para o site da GoBox depois de conferir o login daqui.
  function upgrade(req, socket, head) {
    const negar = (c) => { socket.write(`HTTP/1.1 ${c}\r\nConnection: close\r\n\r\n`); socket.destroy(); };
    if (String(req.url || '').startsWith('/filmes')) return jellyfin.upgrade(req, socket, head);
    if (String(req.url || '').split('?')[0] !== '/admin/ao-vivo') return negar('404 Not Found');
    let origem = null; try { origem = new URL(String(req.headers.origin || '')).host; } catch { /* sem origem */ } if (!origem || origem !== req.headers.host) return negar('403 Forbidden');
    const s = acesso.sessao(req); if (!s) return negar('401 Unauthorized');
    const alvo = net.connect(porta, '127.0.0.1', () => {
      const h = { ...cabecalhos(s), origin: `http://127.0.0.1:${porta}`, connection: 'Upgrade', upgrade: 'websocket' }; for (const k of Object.keys(req.headers)) if (k.startsWith('sec-websocket-')) h[k] = req.headers[k];
      alvo.write(`GET /admin/ao-vivo HTTP/1.1\r\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`); if (head && head.length) alvo.write(head); socket.pipe(alvo).pipe(socket);
    });
    alvo.on('error', () => socket.destroy()); socket.on('error', () => alvo.destroy()); return undefined;
  }
  return { app, upgrade, acesso, widgets, teclas };
}

function ligar() {
  const config = require('./config'); const { DatabaseSync } = require('node:sqlite'); fs.mkdirSync(config.DATA_DIR, { recursive: true });
  const db = new DatabaseSync(path.join(config.DATA_DIR, 'servidor.sqlite')); db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  const site = criarSite({ config, db }); const porta = Number(process.env.SERVIDOR_PORTA || 3010);
  const s = site.app.listen(porta, '127.0.0.1', () => console.log(`Site do servidor em http://127.0.0.1:${porta}`)); s.on('upgrade', site.upgrade);
  const guardar = () => { try { site.widgets.guardar(); } catch (e) { console.warn('[widgets] não guardei a cópia:', e.message); } }; guardar(); setInterval(guardar, 6 * 3600_000).unref();
  for (const x of ['SIGINT', 'SIGTERM']) process.on(x, () => { s.close(); try { db.close(); } catch { /* já fechado */ } process.exit(0); });
}
if (require.main === module) ligar();
module.exports = { criarSite, COOKIE };
