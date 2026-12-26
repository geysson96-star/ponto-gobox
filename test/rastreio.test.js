'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const WebSocket = require('ws');
const { openDb } = require('../src/db');
const ml = require('../src/rotas-ml');
const entregas = require('../src/entregas');
const { criar } = require('../src/rastreio');

const T0 = Date.parse('2026-12-22T10:00:00-03:00'); const DIA = '2026-12-22'; const MIN = 60_000;
const A = [-11.180, -38.000]; const B = [-11.185, -38.000]; const C = [-11.190, -38.000];
function montar(opcoes = {}) {
  const db = openDb(':memory:'); const rel = { t: T0 }; const avisos = [];
  const st = (s) => (s ? 'delivered' : 'pending');
  const rota = (feitas = 0) => ml.registrar(db, { dia: DIA, rotas: [{ routeId: '10', driverId: '1', driverName: 'Ana Souza', status: 'active', unidades: [1, 2, 3].map((n) => ({ id: String(n), status: st(n <= feitas) })),
    paradas: [A, B, C].map(([lat, lng], i) => ({ id: `s${i}`, seq: i + 1, lat, lng, bairro: 'Centro', unidades: [String(i + 1)] })) }] }, T0);
  rota();
  const r = criar({ db, config: { ROOT: path.resolve(__dirname, '..') }, agora: () => rel.t, avisar: async (_, titulo, texto) => { avisos.push(`${titulo} | ${texto}`); } });
  const ana = entregas.pessoas(db).find((p) => p.ml === 'Ana Souza');
  const { id, codigo } = r.criarAparelho({ nome: 'Moto 1', modo: opcoes.modo || 'agencia', pessoa: ana.id });
  const { token } = r.parear(codigo); let i = 0;
  const manda = (...l) => r.receber(id, l.map((x) => ({ i: ++i, em: rel.t, ...x })));
  const anda = (lat, lng, min = 0.5) => { rel.t += min * MIN; return manda({ t: 'p', lat, lng, v: 5, a: 8 }); };
  const abertos = () => r.estadoPainel().alertas.filter((x) => !x.fim).map((x) => x.tipo);
  return { db, r, id, codigo, token, ana, manda, anda, rel, avisos, abertos, rota, fim: () => { r.parar(); db.close(); } };
}

test('rastreio: código vale uma vez e vence; sem aceite não grava posição', () => {
  const x = montar();
  assert.throws(() => x.r.parear(x.codigo), /inválido/);
  const n = x.r.outroCodigo(x.id); x.rel.t += 16 * MIN; assert.throws(() => x.r.parear(n.codigo), /vencido/);
  const pontos = () => x.db.prepare('SELECT COUNT(*) n FROM rastreio_pontos').get().n;
  x.anda(...A); assert.equal(pontos(), 0);
  x.manda({ t: 'quem', pessoa: x.ana.id }); x.anda(...A); assert.equal(pontos(), 0, 'escolheu mas não aceitou');
  x.manda({ t: 'aceite', termo: 2 }); x.anda(...A); assert.equal(pontos(), 1);
  const pg = x.r.estadoApp(x.id).paginas; assert.match(pg.devolver, /^\/devolver\/[A-Za-z0-9_-]{16,64}$/, 'a devolução abre dentro do app'); assert.ok('semana' in pg);
  assert.equal(x.r.estadoApp(x.id).ml.total, 3); assert.equal(x.r.estadoApp(x.id).ml.paradas.length, 0, 'sem iniciar não vê as entregas');
  x.manda({ t: 'iniciar' }); assert.equal(x.r.estadoApp(x.id).ml.paradas.length, 3);
  assert.ok(!JSON.stringify(x.r.estadoApp(x.id)).includes('address'));
  x.fim();
});

test('rastreio: parado longe alerta, voltar a andar fecha; perto de entrega tem prazo maior', () => {
  const x = montar(); x.manda({ t: 'quem', pessoa: x.ana.id }, { t: 'aceite', termo: 2 }, { t: 'iniciar' });
  for (let k = 0; k < 22; k += 1) x.anda(-11.1825, -38.0);
  assert.deepEqual(x.abertos(), ['parado']); assert.match(x.avisos[0], /Ana Souza: parado há muito tempo \| Parado há 10 min longe/); assert.equal(x.avisos.length, 1, 'não repete');
  x.anda(...B); assert.deepEqual(x.abertos(), []);
  for (let k = 0; k < 40; k += 1) x.anda(...B); assert.deepEqual(x.abertos(), [], '20 min numa entrega é normal');
  for (let k = 0; k < 22; k += 1) x.anda(...B); assert.deepEqual(x.abertos(), ['parado']);
  x.fim();
});

test('rastreio: desvio precisa durar; um salto do GPS não alerta', () => {
  const x = montar(); x.manda({ t: 'quem', pessoa: x.ana.id }, { t: 'aceite', termo: 2 }, { t: 'iniciar' });
  x.anda(...A); x.anda(-11.185, -37.98); x.anda(...B); assert.deepEqual(x.abertos(), []);
  for (let k = 0; k < 6; k += 1) x.anda(-11.185, -37.985 + k * 0.001);
  assert.deepEqual(x.abertos(), ['desvio']); assert.match(x.avisos.at(-1), /\d,\d km da rota/); assert.ok(!/-11\.|-38\./.test(x.avisos.join()), 'aviso sem coordenada');
  x.anda(...C); assert.deepEqual(x.abertos(), []);
  x.fim();
});

test('rastreio: sem sinal, GPS desligado e encerrar com pendências', () => {
  const x = montar(); x.manda({ t: 'quem', pessoa: x.ana.id }, { t: 'aceite', termo: 2 }, { t: 'iniciar' }); x.anda(...A);
  x.manda({ t: 'gps', ligado: false }); assert.deepEqual(x.abertos(), ['gps']); x.manda({ t: 'gps', ligado: true }); assert.deepEqual(x.abertos(), []);
  x.rel.t += 6 * MIN; x.r.vigiar(); assert.deepEqual(x.abertos(), ['sem_sinal']); x.anda(...A); assert.deepEqual(x.abertos(), []);
  x.rota(1); x.manda({ t: 'encerrar' });
  assert.match(x.avisos.at(-1), /encerrou com entregas pendentes \| Encerrou a rota com 2 pacote/); assert.equal(x.r.estadoApp(x.id).rota, null);
  x.fim();
});

test('rastreio: agência só no horário; no dia seguinte escolhe de novo quem usa', () => {
  const x = montar(); x.manda({ t: 'quem', pessoa: x.ana.id }, { t: 'aceite', termo: 2 }, { t: 'iniciar' });
  x.rel.t = Date.parse('2026-12-22T20:01:00-03:00'); x.r.vigiar(); assert.equal(x.r.estadoApp(x.id).rota, null, 'encerra no fim do expediente');
  x.anda(...A); assert.equal(x.db.prepare('SELECT COUNT(*) n FROM rastreio_pontos').get().n, 0);
  x.rel.t = Date.parse('2026-12-23T08:00:00-03:00'); assert.equal(x.r.estadoApp(x.id).quem, null);
  x.fim();
});

test('rastreio: celular pessoal desligado não grava nada', () => {
  const x = montar({ modo: 'pessoal' }); const n = () => x.db.prepare('SELECT COUNT(*) n FROM rastreio_pontos').get().n;
  x.manda({ t: 'aceite', termo: 2 }); x.anda(...A); assert.equal(n(), 0);
  x.manda({ t: 'iniciar' }); assert.equal(x.r.estadoApp(x.id).rota, null, 'fora de serviço não inicia');
  x.manda({ t: 'servico', ligado: true }); x.anda(...A); assert.equal(n(), 1);
  x.manda({ t: 'iniciar' }); x.manda({ t: 'servico', ligado: false }); assert.match(x.avisos.at(-1), /saiu de serviço/); x.anda(...B); assert.equal(n(), 1);
  x.fim();
});

test('rastreio: trajeto guardado sem internet chega na ordem, não duplica e some depois do prazo', () => {
  const x = montar(); x.manda({ t: 'quem', pessoa: x.ana.id }, { t: 'aceite', termo: 2 }, { t: 'iniciar' });
  const lote = Array.from({ length: 21 }, (_, k) => ({ i: 100 + k, t: 'p', em: T0 + k * 20_000, lat: A[0] - k * 0.0005, lng: -38, v: 3, a: 6 })); x.rel.t = T0 + 30 * MIN;
  assert.equal(x.r.receber(x.id, lote).ate, 120); x.r.receber(x.id, lote);
  const t = x.r.trajeto(DIA, x.ana.id); assert.equal(t.pontos.length, 21); assert.ok(Math.abs(t.resumo.km - 1.1) <= 0.1, String(t.resumo.km));
  x.rel.t += 32 * 86400_000; x.r.vigiar(); assert.equal(x.r.trajeto(DIA, x.ana.id).pontos.length, 0);
  x.fim();
});

test('rastreio: conexão do app exige o token; painel exige sessão', async () => {
  const x = montar(); x.rel.t = Date.now(); const s = http.createServer(); s.on('upgrade', (q, k, h) => { if (!x.r.upgrade(q, k, h)) k.destroy(); }); await new Promise((ok) => s.listen(0, ok));
  const u = `ws://127.0.0.1:${s.address().port}`; const cod = (url, o) => new Promise((ok) => { const w = new WebSocket(url, o); w.on('unexpected-response', (_, r) => { ok(r.statusCode); w.terminate(); }); w.on('open', () => { ok('aberto'); w.close(); }); w.on('error', () => {}); });
  assert.equal(await cod(`${u}/api/rastreio/ws`), 401); assert.equal(await cod(`${u}/admin/rastreio-ws`), 403); assert.equal(await cod(`${u}/admin/rastreio-ws`, { origin: u.replace('ws', 'http') }), 401);
  const w = new WebSocket(`${u}/api/rastreio/ws`, { headers: { Authorization: `Bearer ${x.token}` } }); const msgs = []; w.on('message', (d) => msgs.push(JSON.parse(d)));
  await new Promise((ok) => w.on('open', ok)); w.send(JSON.stringify({ t: 'lote', l: [{ i: 7, t: 'quem', pessoa: x.ana.id }] }));
  for (let k = 0; k < 50 && msgs.length < 3; k += 1) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(msgs.map((m) => m.t), ['estado', 'ok', 'estado']); assert.equal(msgs[1].ate, 7); assert.equal(msgs[2].quem.nome, 'Ana Souza');
  w.terminate(); x.fim(); s.close();
});

test('rastreio: quem tem rota aparece sem app; pessoa nova pode fazer a rota de outra conta sem mexer no pagamento', () => {
  const x = montar(); ml.registrar(x.db, { dia: DIA, rotas: [{ routeId: '20', driverId: '2', driverName: 'Bruno Lima', status: 'active', unidades: [{ id: '9', status: 'pending' }], paradas: [{ id: 'b', seq: 1, lat: -11.2, lng: -38.01, bairro: 'Centro', unidades: ['9'] }] }] }, T0);
  assert.deepEqual(x.r.estadoPainel().semApp.map((s) => s.quem.nome), ['Ana Souza', 'Bruno Lima']);
  x.manda({ t: 'quem', pessoa: x.ana.id }); assert.deepEqual(x.r.estadoPainel().semApp.map((s) => s.quem.nome), ['Bruno Lima'], 'Ana já está no celular');
  assert.throws(() => x.r.criarPessoa({ nome: 'Caio', rota: 'Conta Que Não Existe' }), /não apareceu/); assert.ok(!entregas.pessoas(x.db).some((p) => p.nome === 'Caio'), 'não cria pela metade');
  const caio = x.r.criarPessoa({ nome: 'Caio Dias', rota: 'Bruno Lima' }); assert.throws(() => x.r.criarPessoa({ nome: 'caio dias' }), /Já existe/);
  const s = x.r.estadoPainel().semApp; assert.deepEqual(s.map((q) => q.quem.nome), ['Caio Dias']); assert.equal(s[0].ml.paradas.length, 1);
  assert.equal(entregas.pessoas(x.db).find((p) => p.id === caio.id).ml, null); assert.ok(ml.resumo(x.db, DIA, T0).motoristas.some((m) => m.motorista === 'Bruno Lima'));
  x.r.definirRota(caio.id, null); assert.deepEqual(x.r.estadoPainel().semApp.map((q) => q.quem.nome), ['Bruno Lima']); x.fim();
});

test('rastreio: o nome de quem recebe chega ao app também para a tela antiga (campo bairro)', () => {
  const x = montar(); ml.registrar(x.db, { dia: DIA, rotas: [{ routeId: '10', driverId: '1', driverName: 'Ana Souza', status: 'active', unidades: [{ id: '1', status: 'pending' }], paradas: [{ id: 's0', seq: 1, lat: A[0], lng: A[1], bairro: 'Centro', nome: 'Maria', unidades: ['1'] }, { id: 's1', seq: 2, lat: B[0], lng: B[1], bairro: 'Bela Vista', unidades: ['1'] }] }] }, T0);
  x.manda({ t: 'quem', pessoa: x.ana.id }, { t: 'aceite', termo: 2 }, { t: 'iniciar' });
  assert.deepEqual(x.r.estadoApp(x.id).ml.paradas.map((p) => [p.bairro, p.nome, p.local]), [['Maria · Centro', 'Maria', 'Centro'], ['Bela Vista', '', '']]); x.fim();
});

test('rastreio: ordem sempre da mais perto para a próxima mais perto, a partir de onde ele iniciou', () => {
  const x = montar(); const lista = [['longe', -11.2000], ['perto', -11.1815], ['meio', -11.1850], ['atras', -11.1700]];
  ml.registrar(x.db, { dia: DIA, rotas: [{ routeId: '10', driverId: '1', driverName: 'Ana Souza', status: 'active', unidades: lista.map((_, i) => ({ id: String(50 + i), status: 'pending' })), paradas: lista.map(([n, lat], i) => ({ id: String(70 + i), seq: i + 1, lat, lng: -38, bairro: 'Centro', nome: n, unidades: [String(50 + i)] })) }] }, T0);
  const ordem = () => x.r.estadoApp(x.id).ml.paradas.map((p) => p.nome); const painel = () => x.r.estadoPainel().aparelhos[0].ml.paradas.map((p) => p.nome);
  x.manda({ t: 'quem', pessoa: x.ana.id }, { t: 'aceite', termo: 2 }); x.anda(-11.1800, -38.0); x.manda({ t: 'iniciar' });
  assert.deepEqual(ordem(), ['perto', 'meio', 'longe', 'atras']); assert.deepEqual(painel(), ordem());
  assert.deepEqual(x.r.estadoApp(x.id).ml.paradas.map((p) => p.seq), [1, 2, 3, 4]); assert.match(x.r.estadoApp(x.id).ml.paradas[0].local, /Centro · nº 2 no Mercado Livre/);
  const cod = (n) => x.r.estadoApp(x.id).ml.paradas.find((p) => p.nome === n).cod; const baixa = (n, s) => x.manda({ t: 'aceite', termo: 1_000_000_000 + cod(n) * 10 + s });
  // Só passar perto não muda a ordem; a baixa muda: o resto sai de onde ele entregou.
  x.anda(-11.1850, -38); x.anda(-11.1850, -38); x.anda(-11.1850, -38); assert.deepEqual(ordem(), ['perto', 'meio', 'longe', 'atras']); assert.match(x.r.estadoApp(x.id).ml.paradas[1].local, /passou às 10:0/);
  baixa('meio', 1); assert.deepEqual(ordem(), ['meio', 'perto', 'atras', 'longe']); let e = x.r.estadoApp(x.id).ml; assert.deepEqual([e.entregues, e.pendentes, e.falhas], [1, 3, 0]); assert.equal(e.paradas[0].status, 'entregue');
  baixa('meio', 1); x.rel.t += 1000; baixa('perto', 2); assert.deepEqual(ordem(), ['meio', 'perto', 'atras', 'longe']); e = x.r.estadoApp(x.id).ml; assert.deepEqual([e.entregues, e.pendentes, e.falhas], [1, 2, 1]);
  assert.equal(ml.resumo(x.db, DIA, T0).motoristas[0].entregues, 0, 'pagamento do ML não muda pela baixa do app');
  baixa('perto', 0); assert.equal(x.r.estadoApp(x.id).ml.pendentes, 3); x.manda({ t: 'aceite', termo: 1_999_999_991 }); assert.equal(x.r.estadoApp(x.id).ml.pendentes, 3, 'código desconhecido não faz nada');
  // Servidor reiniciado: refaz a mesma ordem pelo que está gravado.
  const r2 = criar({ db: x.db, config: { ROOT: path.resolve(__dirname, '..') }, agora: () => x.rel.t, avisar: async () => {} }); assert.deepEqual(r2.estadoApp(x.id).ml.paradas.map((p) => p.nome), ordem()); r2.parar();
  assert.deepEqual(x.r.trajeto(DIA, x.ana.id).ml.paradas.map((p) => p.nome), ordem());
  x.fim();
});

test('rastreio: a tela nova vai de novo, com outro número, até o celular avisar que abriu', () => {
  const x = montar(); const crypto = require('node:crypto'); const tela = () => x.r.estadoApp(x.id).versoes.tela;
  const num = () => Number(/TELA = (\d+)/.exec(x.r.telaPorHash(tela()))[1]); const abriu = (n) => x.manda({ t: 'aceite', termo: 900_000_000 + n });
  const t1 = tela(); const corpo = x.r.telaPorHash(t1); assert.ok(crypto.createHash('sha256').update(corpo).digest('hex').startsWith(t1), 'o app confere o arquivo pelo código');
  assert.equal(tela(), t1); x.rel.t += 2 * MIN; x.r.repetirTelas([x.id]); assert.equal(tela(), t1, 'ainda no prazo');
  const velho = num(); x.rel.t += 2 * MIN; x.r.repetirTelas([x.id]); const t2 = tela(); assert.notEqual(t2, t1); assert.ok(x.r.telaPorHash(t2));
  abriu(velho); x.rel.t += 4 * MIN; x.r.repetirTelas([x.id]); const t3 = tela(); assert.notEqual(t3, t2, 'aviso de tela antiga não vale');
  abriu(num()); x.rel.t += 60 * MIN; x.r.repetirTelas([x.id]); assert.equal(tela(), t3, 'abriu: não manda mais'); assert.equal(x.r.telaPorHash('nada'), null);
  x.fim();
});

test('rastreio: app que já vem com a tela atual não baixa outra', () => {
  const x = montar(); const fs = require('node:fs'); const crypto = require('node:crypto'); const v = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../public/app/versao.json')));
  const sha = (f, n) => crypto.createHash('sha256').update(fs.readFileSync(path.resolve(__dirname, '../public/app', f))).digest('hex').slice(0, n);
  assert.equal(v.sha256, sha('GoBox-Entregador.apk', 64)); const e = () => x.r.estadoApp(x.id).versoes; assert.equal(e().apk.v, v.v); assert.notEqual(e().tela, sha('tela.html', 12));
  if (v.tela === sha('tela.html', 12)) { x.db.prepare('UPDATE rastreio_aparelhos SET versao = ? WHERE id = ?').run(v.v, x.id); assert.equal(e().tela, v.tela); x.rel.t += 60 * MIN; x.r.repetirTelas([x.id]); assert.equal(e().tela, v.tela); }
  x.fim();
});

test('rota da agência: endereços viram paradas no app, somam com as do ML e não entram no pagamento; a equipe vê sem ajustes', async () => {
  const x = montar(); const fetchFn = async (u) => ({ ok: true, json: async () => (/Nada/.test(String(u)) ? [] : [{ lat: '-11.195', lon: '-38.0' }]) });
  const r = await x.r.lancarRota({ pessoa: x.ana.id, texto: 'Maria Silva; Rua da Frente, 120 - Centro\nRua Nada, 1\n-11.2, -38.0 Povoado' }, 'Iago', { fetchFn, pausaMs: 0 });
  assert.deepEqual([r.paradas, r.naoAchados], [2, ['Rua Nada, 1']]); await assert.rejects(x.r.lancarRota({ pessoa: 'zzz', texto: 'a' }), /entregador/);
  x.manda({ t: 'quem', pessoa: x.ana.id }, { t: 'aceite', termo: 2 }, { t: 'iniciar' }); let e = x.r.estadoApp(x.id); assert.equal(e.ml.total, 5); assert.equal(e.ml.pendentes, 5);
  const p = e.ml.paradas.find((q) => q.nome === 'Maria Silva'); assert.match(p.bairro, /Rua da Frente, 120/); x.manda({ t: 'aceite', termo: 1_000_000_000 + p.cod * 10 + 1 });
  e = x.r.estadoApp(x.id); assert.deepEqual([e.ml.entregues, e.ml.pendentes], [1, 4]); assert.ok(!JSON.stringify(ml.resumo(x.db, null, T0)).includes('Maria')); assert.equal(ml.paradas(x.db, DIA, 'Ana Souza').paradas.length, 3);
  const q = x.r.estadoEquipe(); assert.deepEqual(Object.keys(q.config), ['base']); assert.equal(q.apk, null); const a = q.aparelhos[0].ml.paradas.find((z) => z.avulsa && z.status === 'pendente');
  x.r.tirarParada(a.avulsa); assert.equal(x.r.estadoApp(x.id).ml.total, 4); assert.throws(() => x.r.tirarParada(a.avulsa), /não está/); assert.equal(x.r.resumoEquipe().emRota, 1); x.fim();
});
test('mapa da equipe: só com login da equipe, e o login da equipe não abre o painel do dono', async () => {
  const bcrypt = require('bcryptjs'); const { createApp } = require('../src/app'); const db = openDb(':memory:');
  const config = { ROOT: path.resolve(__dirname, '..'), ADMIN_USER: 'adm', ADMIN_PASSWORD_HASH: bcrypt.hashSync('senha-teste-123', 4), SESSION_HOURS: 1, COOKIE_SECURE: false, TRUST_PROXY: false, PUBLIC_RATE_PER_MINUTE: 1000, MAX_UPLOAD_MB: 5 };
  const app = createApp({ config, db }); const s = http.createServer(app); s.on('upgrade', (q, k, h) => { if (!app.locals.rastreio.upgrade(q, k, h)) k.destroy(); }); s.listen(0); await new Promise((r) => s.once('listening', r)); const b = `http://127.0.0.1:${s.address().port}`;
  const ir = (m, c, ck = '', corpo) => fetch(b + c, { method: m, redirect: 'manual', headers: { Origin: b, Cookie: ck, 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined }); const ck = (r) => r.headers.get('set-cookie').split(';')[0];
  const dono = ck(await ir('POST', '/admin/api/login', '', { usuario: 'adm', senha: 'senha-teste-123' })); assert.equal((await ir('POST', '/admin/api/equipe-acesso', dono, { nome: 'Iago', usuario: 'iagoteste', senha: 'teste456a' })).status, 200);
  const eq = ck(await ir('POST', '/equipe/api/login', '', { usuario: 'iagoteste', senha: 'teste456a' }));
  for (const c of ['/equipe/api/rastreio/resumo', '/equipe/entregadores/monitoramento.js']) { assert.equal((await ir('GET', c)).status, 401); assert.equal((await ir('GET', c, eq)).status, 200); }
  assert.equal((await ir('GET', '/equipe/entregadores/')).status, 302); assert.equal((await ir('GET', '/admin/api/rastreio', eq)).status, 401); assert.equal((await ir('PUT', '/admin/api/rastreio/config', eq, { paradoMin: 5 })).status, 401); assert.equal((await ir('POST', '/equipe/api/rastreio/rotas', '', { pessoa: 'x', texto: 'y' })).status, 401);
  const abre = (c, cookie) => new Promise((ok) => { const w = new WebSocket(b.replace('http', 'ws') + c, { headers: { Origin: b, Cookie: cookie } }); w.on('error', () => ok(null)); w.on('message', (m) => ok([w, JSON.parse(m)])); });
  assert.equal(await abre('/admin/rastreio-ws', eq), null); assert.equal(await abre('/equipe/rastreio-ws', ''), null); const [w, e] = await abre('/equipe/rastreio-ws', eq); assert.equal(e.equipe, true);
  const fechou = new Promise((r) => w.once('close', r)); await ir('POST', '/equipe/api/logout', eq); app.locals.rastreio.avisarTodos(); await fechou; app.locals.rastreio.parar(); s.close(); db.close();
});
