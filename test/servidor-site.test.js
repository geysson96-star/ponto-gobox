'use strict';
const test = require('node:test'); const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const http = require('node:http'); const bcrypt = require('bcryptjs'); const { DatabaseSync } = require('node:sqlite'); const { WebSocket } = require('ws');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sv-')); process.env.DATA_DIR = dir; delete process.env.SERVIDOR_SITE;
const { openDb } = require('../src/db'); const { createApp } = require('../src/app'); const { criarSite } = require('../src/servidor-site'); const lados = require('../src/lados');
const ROOT = path.join(__dirname, '..'); const config = { ...require('../src/config'), ROOT, DATA_DIR: dir, NODE_ENV: 'test', ADMIN_USER: 'dono', ADMIN_PASSWORD_HASH: bcrypt.hashSync('senha-gobox', 4), SESSION_HOURS: 1, COOKIE_SECURE: false, TRUST_PROXY: false, EXTENSAO_CHAVE: 'x'.repeat(40) };
const ouvir = (app) => new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); }); const porta = (s) => s.address().port;
let gobox; let sv; let site; const pastaCasa = fs.mkdtempSync(path.join(os.tmpdir(), 'casa-')); const feitas = []; const pastaVigia = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-'));
const ir = async (s, c, o = {}) => { const r = await fetch(`http://127.0.0.1:${porta(s)}${c}`, { redirect: 'manual', ...o, headers: { ...(o.body ? { 'Content-Type': 'application/json' } : {}), ...(o.cookie ? { Cookie: o.cookie } : {}), ...(o.headers || {}) }, body: o.body ? JSON.stringify(o.body) : undefined }); const t = await r.text(); let d = null; try { d = JSON.parse(t); } catch { /* página */ } return { status: r.status, d, t, para: r.headers.get('location'), cookie: r.headers.getSetCookie().map((x) => x.split(';')[0]).join('; '), h: r.headers }; };
const entrar = async (s, senha, usuario = 'adm') => ir(s, '/admin/api/login', { method: 'POST', body: { usuario, senha } });
test.before(async () => {
  const app = createApp({ config, db: openDb(':memory:') }); gobox = await ouvir(app); gobox.on('upgrade', (q, so, h) => app.locals.navegadorAoVivo.upgrade(q, so, h));
  const db = new DatabaseSync(':memory:'); const acoes = { lista: () => [{ id: 'religar-site', nome: 'Religar o site', texto: '' }], executar: async (a) => { feitas.push(a); return { ok: true, msg: 'Pronto.' }; }, registros: (n) => ({ out: [n], error: [] }) };
  site = criarSite({ config, db, porta: porta(gobox), acoes, casa: pastaCasa, situacaoLocal: async () => ({ servicos: [{ nome: 'gobox-site', online: false }], bateria: { nivel: 80 } }), avisarFn: async () => true, camerasPasta: pastaVigia });
  sv = await ouvir(site.app); sv.on('upgrade', site.upgrade); process.env.SERVIDOR_SITE = 'https://servidor-geysson.exemplo.com.br';
});
test.after(() => { delete process.env.SERVIDOR_SITE; gobox.close(); sv.close(); gobox.closeAllConnections(); sv.closeAllConnections(); });

test('o que é do servidor não abre mais pelo painel da GoBox, nem com a senha dele', async () => {
  const c = (await entrar(gobox, 'senha-gobox')).cookie; assert.match(c, /gobox_admin=/);
  for (const u of ['/achadinhos', '/lojas', '/pedidos', '/avisos', '/dominio', '/seguranca', '/navegador', '/assistente/memoria', '/servidor/registros/robo', '/conferencia', '/tecnico', '/cameras']) { const r = await ir(gobox, `/admin/api${u}`, { cookie: c }); assert.ok([403, 404].includes(r.status), `${u} ${r.status}`); }
  assert.equal((await ir(gobox, '/admin/api/servidor/acao', { method: 'POST', cookie: c, body: { acao: 'religar-tudo' } })).status, 403);
  const s = await ir(gobox, '/admin/api/servidor', { cookie: c }); assert.equal(s.status, 200); assert.ok(s.d.fontes.length && 'whatsapp' in s.d); assert.equal(s.d.acoes, undefined); assert.deepEqual(s.d.servicos, []); assert.equal(s.d.dominio, undefined, 'só portais e WhatsApp');
  const g = (await ir(gobox, '/admin/api/contas', { cookie: c })).d.grupos; assert.ok(g.length && g.every((x) => x.area === 'Empresa'));
  const n = (await ir(gobox, '/admin/api/senhas', { cookie: c })).d.itens.map((i) => i.id); assert.ok(n.includes('painel') && !n.includes('servidor') && !n.includes('github'));
  // endereços antigos levam para o site novo
  assert.equal((await ir(gobox, '/admin/servidor.html')).para, 'https://servidor-geysson.exemplo.com.br/admin/servidor.html'); assert.equal((await ir(gobox, '/servidor')).para, 'https://servidor-geysson.exemplo.com.br/'); assert.equal((await ir(gobox, '/admin/deck.html')).para, 'https://servidor-geysson.exemplo.com.br/'); assert.equal((await ir(gobox, '/admin/manual')).para, 'https://servidor-geysson.exemplo.com.br/admin/manual');
});
test('a chave interna abre por dentro; chave errada não', async () => {
  assert.equal((await ir(gobox, '/admin/api/achadinhos', { headers: { 'x-servidor-chave': 'errada' } })).status, 403); assert.equal((await ir(gobox, '/admin/api/pacotes', { headers: { 'x-servidor-chave': 'x'.repeat(43) } })).status, 401);
  assert.equal((await ir(gobox, '/admin/api/achadinhos', { headers: { 'x-servidor-chave': lados.minhaChave() } })).status, 200); assert.equal(fs.statSync(path.join(dir, 'servidor-chave')).mode & 0o777, 0o600);
});
test('login do servidor: vale a senha da GoBox até criar a própria, e depois só a própria', async () => {
  assert.equal((await ir(sv, '/admin/api/servidor')).status, 401); assert.equal((await entrar(sv, 'errada')).status, 401);
  const a = await entrar(sv, 'senha-gobox'); assert.equal(a.status, 200); assert.equal(a.d.senhaPropria, false); assert.match(a.cookie, /gobox_servidor=/); assert.equal((await ir(gobox, '/admin/api/me', { cookie: a.cookie })).d.autenticado, false, 'o login daqui não vale na GoBox');
  const nova = (b) => ir(sv, '/admin/api/minha-senha', { method: 'POST', cookie: a.cookie, body: b });
  assert.equal((await nova({ atual: 'errada', nova: 'so-do-servidor-1', repetida: 'so-do-servidor-1' })).status, 403); assert.match((await nova({ atual: 'senha-gobox', nova: 'curta', repetida: 'curta' })).d.erro, /10 caracteres/); assert.match((await nova({ atual: 'senha-gobox', nova: 'so-do-servidor-1', repetida: 'outra-coisa-22' })).d.erro, /não são iguais/);
  const ok = await nova({ atual: 'senha-gobox', nova: 'so-do-servidor-1', repetida: 'so-do-servidor-1' }); assert.equal(ok.status, 200); assert.equal((await ir(sv, '/admin/api/me', { cookie: a.cookie })).d.autenticado, false, 'as sessões antigas saem'); assert.equal((await ir(sv, '/admin/api/me', { cookie: ok.cookie })).d.senhaPropria, true);
  assert.equal((await entrar(sv, 'senha-gobox')).status, 401, 'a da GoBox não abre mais'); assert.ok(!fs.readFileSync(path.join(dir, 'servidor-acesso.json'), 'utf8').includes('so-do-servidor'));
});
let c; const logar = async () => { c = c || (await entrar(sv, 'so-do-servidor-1')).cookie; return c; };
test('repassa só o que é do servidor, e nada da empresa', async () => {
  const k = await logar(); assert.equal((await ir(sv, '/admin/api/achadinhos', { cookie: k })).status, 200); assert.equal((await ir(sv, '/admin/api/lojas', { cookie: k })).status, 200);
  for (const u of ['/pacotes', '/financeiro', '/contabilidade', '/entregas', '/equipe-acesso', '/celulares', '/visao-geral', '/../../api/rota', '/achadinhosx']) assert.equal((await ir(sv, `/admin/api${u}`, { cookie: k })).status, 404, u);
  const g = (await ir(sv, '/admin/api/contas', { cookie: k })).d.grupos; assert.ok(g.length && g.every((x) => x.area === 'Meu servidor')); const n = (await ir(sv, '/admin/api/senhas', { cookie: k })).d.itens; assert.ok(n.some((i) => i.id === 'servidor' && i.trocadaEm) && !n.some((i) => i.id === 'painel'));
  assert.equal((await ir(sv, '/admin/api/achadinhos/config', { method: 'PUT', cookie: k, body: { ativo: true }, headers: { Origin: 'https://outro.com' } })).status, 403, 'outro site não manda pedido'); assert.equal((await ir(sv, '/admin/api/pedidos', { method: 'POST', cookie: k, body: { texto: 'Um pedido de teste' } })).status, 200);
  for (const u of ['/admin/index.html', '/index.html', '/admin/ponto/', '/admin/financeiro.js', '/data/servidor-chave', '/.env', '/admin/../../package.json']) assert.ok((await ir(sv, u, { headers: { 'x-forwarded-for': '127.0.0.1' } })).status >= 400, u);
  assert.match((await ir(sv, '/admin/topo.js')).t, /^window\.GOBOX_SERVIDOR = true;/); for (const u of ['/', '/base.css', '/servidor/casca.js', '/admin/servidor.html', '/admin/admin.css', '/assets/apps/servidor-1.png']) assert.equal((await ir(sv, u)).status, 200, u);
});
test('teclas do widget: ordem, esconder e botão próprio vão junto da situação', async () => {
  const k = await logar(); const t = (await ir(sv, '/admin/api/teclas', { cookie: k })).d.teclas; assert.ok(t.length > 20 && t.every((x) => x.aparece)); assert.equal((await ir(sv, '/admin/api/servidor', { cookie: k })).d.teclas, null, 'antes de arrumar, o widget fica como está');
  const nova = [t[3], ...t.filter((_, i) => i !== 3)].map((x) => ({ id: x.id, aparece: x.id !== 'midia' })); const r = await ir(sv, '/admin/api/teclas', { method: 'PUT', cookie: k, body: { teclas: [...nova, { id: 'meu-1', aparece: true }], meus: [{ id: 'meu-1', nome: 'Banco', link: 'https://exemplo.com' }] } });
  assert.equal(r.status, 200); assert.equal(r.d.teclas[0].id, t[3].id); assert.equal((await ir(sv, '/admin/api/teclas', { method: 'PUT', cookie: k, body: { teclas: nova, meus: [{ nome: 'x', link: 'javascript:alert(1)' }] } })).status, 400);
  const w = (await ir(sv, '/admin/api/servidor', { cookie: k })).d.teclas; assert.equal(w.ordem[0], t[3].id); assert.deepEqual(w.ocultos, ['midia']); assert.equal(w.meus[0].nome, 'Banco');
});
test('outra IA: o texto leva o guia e a situação, sem senha, telefone nem e-mail', async () => {
  const k = await logar(); assert.equal((await ir(sv, '/admin/api/tecnico/outra-ia')).status, 401); const x = (await ir(sv, '/admin/api/tecnico/outra-ia', { cookie: k })).d.texto; assert.match(x, /Guia para qualquer IA/); assert.match(x, /Como o servidor está agora/); assert.match(x, /O que eu preciso/);
  const y = await require('../src/outra-ia').texto({ situacao: async () => ({ servicos: [{ nome: 'robo', online: false, situacao: 'stopped', reinicios: 3 }], bateria: { nivel: 50, carregando: true, temperatura: 34.2 } }), servicos: ['robo'], registros: () => ({ error: ['falhou para 5579999990000 dono@exemplo.com 123456789:AAAAAAAAAAAAAAAAAAAAAAAAA AIzaSyA1234567890123456789012345678901'] }) });
  assert.match(y, /robo: PARADO \(stopped\), reiniciou 3/); assert.match(y, /Bateria 50%, na tomada, 34 °C/); for (const p of ['5579999990000', 'dono@exemplo.com', '123456789:AAAA', 'AIzaSyA123']) assert.ok(!y.includes(p), p);
  // o guia só cita arquivos que existem, e não tem segredo
  const guia = fs.readFileSync(path.join(ROOT, 'docs', 'para-outra-ia.md'), 'utf8'); for (const [, f] of guia.matchAll(/`((?:src|public|scripts|docs|robo-whatsapp|extensao-edge)\/[\w./-]*)`/g)) if (!/exemplo|arquivo\.js/.test(f)) assert.ok(fs.existsSync(path.join(ROOT, f)), f); for (const [, f] of guia.matchAll(/~\/gobox-consulta\/(scripts\/[\w-]+\.sh)/g)) assert.ok(fs.existsSync(path.join(ROOT, f)), f); assert.ok(!/AIza|@gmail|\b\d{10,}\b/.test(guia));
});
test('aplicativo dos widgets: só logado, e vai para o backup', async () => {
  const k = await logar(); assert.equal((await ir(sv, '/admin/api/aplicativos/widgets.apk')).status, 401); assert.equal((await ir(sv, '/admin/api/aplicativos/widgets.apk', { cookie: k })).status, 404); assert.equal((await ir(sv, '/admin/api/aplicativos', { cookie: k })).d[0].baixar, undefined);
  fs.mkdirSync(path.join(pastaCasa, 'app')); fs.copyFileSync(path.join(ROOT, 'public', 'app', 'GoBox-Entregador.apk'), path.join(pastaCasa, 'app', 'GoBox.apk')); const a = (await ir(sv, '/admin/api/aplicativos', { cookie: k })).d[0]; assert.match(a.versao, /^\d+\.\d+/); assert.match(a.qr, /<svg/);
  const b = await ir(sv, a.baixar, { cookie: k }); assert.equal(b.status, 200); assert.match(b.h.get('content-disposition'), /GoBox-Widgets-/); const g = site.widgets.guardar(); assert.ok(g.includes(path.join('copias', 'aplicativo')) && fs.existsSync(g)); fs.rmSync(path.join(pastaCasa, 'app', 'GoBox.apk')); assert.equal(site.widgets.arquivo(), g, 'sem o original, vale a cópia');
});
test('monitoramento: situação, fotos, ordens e troca do Telegram com senha', async () => {
  const k = await logar(); const ver = async () => (await ir(sv, '/admin/api/cameras', { cookie: k })).d; assert.equal((await ver()).existe, false); assert.equal((await ir(sv, '/admin/api/cameras/ordem', { method: 'POST', cookie: k, body: { ordem: 'vigiar hoje' } })).status, 409);
  const g = (n, t) => fs.writeFileSync(path.join(pastaVigia, n), t); g('vigia_van.py', ''); g('config.env', 'TELEGRAM_TOKEN=segredo'); g('estado.json', JSON.stringify({ modo: 'todos', extras: [] })); fs.mkdirSync(path.join(pastaVigia, 'fotos')); g('fotos/20261227-081500-123.jpg', 'foto'); g('historico.json', JSON.stringify([{ em: '2026-12-27T08:15:00-03:00', titulo: 'Van', texto: 'van branca', foto: '20261227-081500-123.jpg' }]));
  const d = await ver(); assert.equal(d.hoje, true); assert.equal(d.modo, 'todos'); assert.equal(d.eventos.length, 1); assert.equal(d.online, false); assert.ok(!JSON.stringify(d).includes('segredo'));
  assert.equal((await ir(sv, '/admin/api/cameras/foto/20261227-081500-123.jpg', { cookie: k })).t, 'foto'); for (const n of ['config.env', '..%2Fconfig.env', 'ultima.jpg', '20261227-081500-999.jpg']) assert.equal((await ir(sv, `/admin/api/cameras/foto/${n}`, { cookie: k })).status, 404, n); assert.equal((await ir(sv, '/admin/api/cameras/foto/20261227-081500-123.jpg')).status, 401);
  assert.equal((await ir(sv, '/admin/api/cameras/ordem', { method: 'POST', cookie: k, body: { ordem: 'apagar tudo' } })).status, 400); assert.equal((await ir(sv, '/admin/api/cameras/ordem', { method: 'POST', cookie: k, body: { ordem: 'so domingo' } })).status, 200); assert.equal(JSON.parse(fs.readFileSync(path.join(pastaVigia, 'comando.json'))).texto, 'so domingo');
  const trocar = (b) => ir(sv, '/admin/api/cameras/telegram', { method: 'POST', cookie: k, body: b }); assert.equal((await trocar({ senha: 'senha-gobox' })).status, 403); assert.match((await trocar({ senha: 'so-do-servidor-1', chave: 'curta' })).d.erro, /não parece completa/);
  const t = await trocar({ senha: 'so-do-servidor-1' }); assert.match(t.d.codigo, /^\d{6}$/); assert.equal((await ver()).trocando.codigo, t.d.codigo); assert.equal(fs.statSync(path.join(pastaVigia, 'parear.json')).mode & 0o777, 0o600); await ir(sv, '/admin/api/cameras/telegram', { method: 'DELETE', cookie: k }); assert.equal((await ver()).trocando, null);
});
test('troca do Telegram com robô novo: confere a chave e nunca devolve ela', async () => {
  const dirV = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-')); fs.writeFileSync(path.join(dirV, 'vigia_van.py'), ''); const chave = `123456789:${'A'.repeat(35)}`; const fala = (r) => require('../src/cameras').criar({ pasta: dirV, fetchFn: async (u) => { assert.ok(u.includes(chave)); return r; } });
  await assert.rejects(fala({ ok: false, json: async () => ({ ok: false }) }).trocar({ chave }), /não aceitou/); const x = await fala({ ok: true, json: async () => ({ ok: true, result: { username: 'vigia_bot' } }) }).trocar({ chave }); assert.equal(x.bot, 'vigia_bot'); assert.ok(!JSON.stringify(x).includes(chave)); assert.equal(JSON.parse(fs.readFileSync(path.join(dirV, 'parear.json'))).token, chave);
});
test('navegador ao vivo: precisa do login e da senha daqui', async () => {
  const k = await logar(); const abrir = (cookie, origin) => new Promise((ok) => { const w = new WebSocket(`ws://127.0.0.1:${porta(sv)}/admin/ao-vivo`, { headers: { ...(cookie ? { Cookie: cookie } : {}), Origin: origin || `http://127.0.0.1:${porta(sv)}` } }); w.on('open', () => { w.close(); ok('abriu'); }); w.on('unexpected-response', (_, r) => ok(r.statusCode)); w.on('error', () => ok('erro')); });
  assert.equal(await abrir(''), 401); assert.equal(await abrir(k, 'https://outro.com'), 403); assert.equal(await abrir(k), 403, 'sem confirmar a senha');
  assert.equal((await ir(sv, '/admin/api/navegador/liberar', { method: 'POST', cookie: k, body: { senha: 'senha-gobox' } })).status, 403); assert.equal((await ir(sv, '/admin/api/navegador/liberar', { method: 'POST', cookie: k, body: { senha: 'so-do-servidor-1' } })).status, 200); assert.equal(await abrir(k), 'abriu');
});
test('site da GoBox fora do ar: o servidor continua abrindo e religa', async () => {
  const k = await logar(); await new Promise((ok) => { gobox.close(ok); gobox.closeAllConnections(); });
  const s = await ir(sv, '/admin/api/servidor', { cookie: k }); assert.equal(s.status, 200); assert.equal(s.d.siteFora, true); assert.equal(s.d.servicos[0].online, false); assert.equal(s.d.acoes[0].id, 'religar-site'); assert.equal((await ir(sv, '/admin/api/servidor/acao', { method: 'POST', cookie: k, body: { acao: 'religar-site' } })).d.msg, 'Pronto.'); assert.deepEqual(feitas, ['religar-site']);
  assert.equal((await ir(sv, '/admin/api/achadinhos', { cookie: k })).status, 502); assert.equal((await ir(sv, '/admin/api/seguranca', { cookie: k })).status, 200); assert.equal((await ir(sv, '/admin/api/seguranca/sair-de-todos', { method: 'POST', cookie: k })).d.gobox, false); assert.equal((await ir(sv, '/admin/api/me', { cookie: k })).d.autenticado, false);
});
