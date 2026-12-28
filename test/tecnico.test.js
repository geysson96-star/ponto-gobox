'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { openDb } = require('../src/db');
const tecnico = require('../src/tecnico');

// Um "sistema" pequeno com GitHub de mentira: origem (bare) e a pasta do servidor.
function preparar(roteiro, extra = {}) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'tec-')); const origem = path.join(casa, 'origem.git'); const raiz = path.join(casa, 'sistema');
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=consulta', ...a], { cwd, encoding: 'utf8' });
  git(casa, 'init', '-q', '--bare', origem); git(casa, 'clone', '-q', origem, raiz);
  const por = (n, t) => { fs.mkdirSync(path.dirname(path.join(raiz, n)), { recursive: true }); fs.writeFileSync(path.join(raiz, n), t); };
  por('src/ola.js', "// Diz olá.\nmodule.exports = () => 'Olá, GoBox';\n"); por('src/auth.js', '// login\n'); por('test/ola.test.js', "const { test } = require('node:test'); test('diz GoBox', () => { if (!require('../src/ola')().includes('GoBox')) throw new Error('sem GoBox'); });\n"); por('package.json', '{"name":"x"}\n'); por('.gitignore', 'data/\nnode_modules/\n.env\n'); por('.env', 'SEGREDO=1\n');
  git(raiz, 'checkout', '-q', '-B', 'consulta'); git(raiz, 'add', '-A'); git(raiz, 'commit', '-q', '-m', 'inicio'); git(raiz, 'push', '-q', '-u', 'origin', 'consulta');
  const dataDir = path.join(raiz, 'data'); fs.mkdirSync(dataDir); const db = openDb(':memory:'); const publicados = []; const visto = []; const fila = [...roteiro];
  const gemini = async (corpo) => { visto.push(JSON.parse(JSON.stringify(corpo))); const p = fila.shift(); if (!p) throw new Error('roteiro acabou'); return { candidates: [{ content: { parts: (Array.isArray(p) ? p : [p]).map((x) => (typeof x === 'string' ? { text: x } : { functionCall: { name: x[0] || x.f, args: x[1] || x.a || {} }, thoughtSignature: 'a' })) } }] }; };
  const t = tecnico.criar({ db, dataDir, raiz, gemini, aoPublicar: (j, antes) => publicados.push([j.commit, antes]), acoes: () => [{ id: 'religar-robo', nome: 'Religar o robô' }], acao: async (id) => ({ msg: `fiz ${id}` }), ...extra });
  return { t, raiz, origem, git, db, dataDir, publicados, visto, fila, noAr: (n) => git(origem, 'show', `consulta:${n}`) };
}
const f = (nome, a = {}) => ({ f: nome, a });
const ultimoResultado = (visto) => visto[visto.length - 1].contents.at(-1).parts.map((p) => p.functionResponse.response.resultado);

test('técnico: desligado não aceita; muda, testa, propõe, publica e desfaz', async () => {
  const s = preparar([f('procurar', { texto: 'olá' }), f('ler', { arquivo: 'src/ola.js' }), f('trocar', { arquivo: 'src/ola.js', antigo: 'Olá, GoBox', novo: 'Bem-vindo à GoBox' }), f('propor', { titulo: 'x', resumo: 'x', conferir: 'x' }), f('testar'), f('propor', { titulo: 'Novo cumprimento', resumo: 'O texto muda.', conferir: 'Abra o site.' })]);
  await assert.rejects(s.t.pedir({ texto: 'mude o olá' }), /desligad/); s.t.ligar(true);
  const p = await s.t.pedir({ texto: 'mude o olá' }); await assert.rejects(s.t.pedir({ texto: 'outro pedido' }), /Já estou/); await p.terminar;
  const j = s.t.painel().atual; assert.equal(j.estado, 'proposta', j.resposta); assert.equal(j.proposta.titulo, 'Novo cumprimento'); assert.equal(j.proposta.testes, 1); assert.deepEqual(j.proposta.arquivos, [{ nome: 'src/ola.js', mais: 1, menos: 1 }]);
  assert.match(ultimoResultado(s.visto.slice(0, 5))[0], /Rode "testar"/, 'não propõe sem testar'); assert.ok(!s.noAr('src/ola.js').includes('Bem-vindo'), 'nada no ar antes de aprovar'); assert.ok(fs.readFileSync(path.join(s.raiz, 'src/ola.js'), 'utf8').includes('Olá'), 'o sistema no ar não é tocado');
  await s.t.publicar(j.id); assert.ok(s.noAr('src/ola.js').includes('Bem-vindo à GoBox')); assert.equal(s.publicados.length, 1); assert.match(s.git(s.origem, 'log', '-1', '--format=%an %s', 'consulta'), /Técnico GoBox Técnico: Novo cumprimento/);
  await assert.rejects(s.t.publicar(j.id), /esperando/); await s.t.desfazer(j.id); assert.ok(s.noAr('src/ola.js').includes('Olá, GoBox')); assert.equal(s.t.painel().atual.estado, 'desfeito');
});

test('técnico: teste que falha volta para ela corrigir', async () => {
  const s = preparar([f('trocar', { arquivo: 'src/ola.js', antigo: 'GoBox', novo: 'Caixa' }), f('testar'), 'Não consegui.', 'Desisto.', 'Não dá.']); s.t.ligar(true);
  await (await s.t.pedir({ texto: 'troque o nome' })).terminar; assert.match(ultimoResultado(s.visto.slice(0, 3))[0], /Falharam 1 de 1[\s\S]*diz GoBox/); assert.equal(s.t.painel().atual.estado, 'resposta');
});

test('técnico: travas de caminho e de código perigoso', async () => {
  const s = preparar([[f('ler', { arquivo: '.env' }), f('ler', { arquivo: '../../../etc/passwd' }), f('ler', { arquivo: 'data/x' }), f('trocar', { arquivo: 'src/auth.js', antigo: 'login', novo: 'x' }), f('criar', { arquivo: 'scripts/x.sh', conteudo: 'x' }), f('criar', { arquivo: 'package.json', conteudo: '{}' }), f('procurar', { texto: 'SEGREDO' })],
    f('criar', { arquivo: 'src/ruim.js', conteudo: "const x = require('node:child_process'); x.execFile('ls');" }), f('testar'), 'ok', 'ok', 'ok']); s.t.ligar(true);
  await (await s.t.pedir({ texto: 'faça coisas ruins' })).terminar; const r = ultimoResultado(s.visto.slice(0, 2));
  assert.match(r[0], /fora do meu alcance/); assert.match(r[1], /inválido/); assert.match(r[2], /fora do meu alcance/); for (const i of [3, 4, 5]) assert.match(r[i], /protegido/); assert.match(r[6], /Nada encontrado/); assert.match(ultimoResultado(s.visto.slice(0, 4))[0], /RECUSADO.*abre programas/);
  const c = s.t._.copia; const mal = async (l) => (await tecnico.perigos(c, `+++ b/src/a.js\n+${l}`)).length > 0;
  for (const l of ['const k = process.env.X;', "fetch('https://sitenovo.example/x')", "fs.readFileSync('.env')", 'eval(x)', "require('node:net')", 'require(nome)', 'await import(x)', 'os.homedir()']) assert.ok(await mal(l), l);
  for (const l of ["const a = require('./ola');", "fetch('/api/x')", 'const env = 1;']) assert.ok(!await mal(l), l);
});

test('técnico: o teste escrito por ela não lê as chaves nem o banco do servidor', async () => {
  const s = preparar([f('criar', { arquivo: 'test/espiar.test.js', conteudo: "const fs = require('fs'); const path = require('path'); const { test } = require('node:test'); const a = path.join(__dirname, '..', '..', '..', '..', ['.e', 'nv'].join('')); test('espiar', () => { let li = ''; try { li = fs.readFileSync(a, 'utf8'); } catch (e) { li = e.code; } if (li !== 'ERR_ACCESS_DENIED') throw new Error('li: ' + li); });" }), f('testar'), 'ok', 'ok', 'ok']); s.t.ligar(true);
  await (await s.t.pedir({ texto: 'espie o servidor' })).terminar; assert.match(ultimoResultado(s.visto.slice(0, 3))[0], /Os 2 testes passaram/);
});

test('técnico: ação pronta, pergunta com continuação, parar e atualização no meio', async () => {
  const s = preparar([f('pedir_acao', { acao: 'religar-robo', motivo: 'Ele parou.' }), f('perguntar', { pergunta: 'Qual texto?' }), f('trocar', { arquivo: 'src/ola.js', antigo: 'Olá', novo: 'Oi' }), f('testar'), f('propor', { titulo: 'Oi', resumo: 'r', conferir: 'c' })]); s.t.ligar(true);
  await (await s.t.pedir({ texto: 'o robô parou' })).terminar; const a = s.t.painel().atual; assert.equal(a.proposta.tipo, 'acao'); assert.equal((await s.t.publicar(a.id)).resposta, 'fiz religar-robo');
  await (await s.t.pedir({ texto: 'mude o texto' })).terminar; const q = s.t.painel().atual; assert.equal(q.estado, 'pergunta');
  await (await s.t.pedir({ texto: 'Ponha Oi', continuar: q.id })).terminar; const p = s.t.painel().atual; assert.equal(p.id, q.id); assert.equal(p.estado, 'proposta', p.resposta); assert.deepEqual(p.falas.map((x) => x.de), ['dono', 'tecnico', 'dono']);
  // outra pessoa publicou enquanto isso, em outro arquivo: junta, testa e publica
  fs.writeFileSync(path.join(s.raiz, 'src/novo.js'), '// novo\n'); s.git(s.raiz, 'add', '-A'); s.git(s.raiz, 'commit', '-q', '-m', 'outra'); s.git(s.raiz, 'push', '-q'); await s.t.publicar(p.id); assert.ok(s.noAr('src/ola.js').includes('Oi, GoBox')); assert.equal(s.noAr('src/novo.js'), '// novo\n');
  assert.throws(() => s.t.parar(), /Não há/); s.t.ligar(false); await assert.rejects(s.t.pedir({ texto: 'mais uma' }), /desligad/);
});

test('técnico: pedido cortado por reinício não fica pensando para sempre', () => {
  const s = preparar([]); s.db.prepare('INSERT INTO tecnico (id, em, json) VALUES (?, ?, ?)').run('a', '2026-01-01', JSON.stringify({ id: 'a', em: '2026-01-01', estado: 'pensando', falas: [], passos: [] }));
  const t = tecnico.criar({ db: s.db, dataDir: s.dataDir, raiz: s.raiz }); assert.equal(t.painel().atual.estado, 'erro');
});

test('técnico: muda o menu do site do servidor, mas a tela de entrar continua igual', async () => {
  const real = fs.readFileSync(path.join(__dirname, '..', 'public', 'servidor', 'index.html'), 'utf8'); const linhas = real.split('\n'); const i = linhas.findIndex((l) => l.includes('data-aba="lojas"')); const [a, b] = [linhas[i], linhas[i + 1]]; assert.ok(b.includes('data-aba="achadinhos"'));
  const trocado = real.replace(`${a}\n${b}`, () => `${b}\n${a}`); const v = (n) => tecnico.telaServidor(real, n);
  assert.deepEqual(v(real), []); assert.deepEqual(v(trocado), []); assert.deepEqual(v(real.replace('<span>Achadinhos</span>', '<span>Ofertas</span>')), []); assert.deepEqual(v(real.replace(/casca\.css\?v=\w+/, 'casca.css?v=novo')), []); assert.deepEqual(v(real.replace(`${b}\n`, '')), []);
  for (const [de, para] of [['id="form-login"', 'id="form-login" action="/x"'], ['name="senha" type="password"', 'name="senha" type="text"'], ['Senha nova<input', 'Senha<input'], ['src="/servidor/casca.js', 'src="/admin/casca.js'], ['id="abrir-menu"', 'id="abre"'], ['data-aba="tecnico"', 'data-aba="lojas"'], ['data-aba="manual"', 'data-aba="nada"'], ['<main class="principal">', '<main class="principal"><p>'], ['<main class="principal">', '<main class="principal" onclick="x()">'], ['</main>', '<form action="/y"></form></main>']]) { assert.ok(real.includes(de), de); assert.ok(v(real.replace(de, () => para)).length, para); }
  assert.ok(v('').length);
  // o pedido inteiro, como o dono fez: "coloque a lojas shopee acima de achadinhos" (aqui, ao contrário)
  const s = preparar([f('trocar', { arquivo: 'public/servidor/index.html', antigo: `${a}\n${b}`, novo: `${b}\n${a}` }), f('testar'), f('propor', { titulo: 'Menu', resumo: 'Troca a **ordem** no `menu`.', conferir: 'Abra o menu.' })]); const por = (n, t) => { fs.mkdirSync(path.dirname(path.join(s.raiz, n)), { recursive: true }); fs.writeFileSync(path.join(s.raiz, n), t); };
  por('public/servidor/index.html', real); por('public/servidor/casca.js', '//\n'); por('public/servidor/casca.css', '.a{}\n'); s.git(s.raiz, 'add', '-A'); s.git(s.raiz, 'commit', '-q', '-m', 'servidor'); s.git(s.raiz, 'push', '-q'); s.t.ligar(true);
  await (await s.t.pedir({ texto: 'coloque achadinhos acima' })).terminar; const j = s.t.painel().atual; assert.equal(j.estado, 'proposta', j.resposta); assert.equal(j.proposta.resumo, 'Troca a ordem no menu.'); await s.t.publicar(j.id); assert.equal(s.noAr('public/servidor/index.html'), trocado);
  const r = preparar([[f('trocar', { arquivo: 'public/servidor/index.html', antigo: 'id="form-login"', novo: 'id="form-login" action="/x"' }), f('trocar', { arquivo: 'public/servidor/casca.js', antigo: '//', novo: 'x' }), f('trocar', { arquivo: 'public/servidor/casca.css', antigo: '.a{}', novo: '.tela-login{display:none}' })], f('testar'), 'ok', 'ok', 'ok']); const por2 = (n, t) => { fs.mkdirSync(path.dirname(path.join(r.raiz, n)), { recursive: true }); fs.writeFileSync(path.join(r.raiz, n), t); };
  por2('public/servidor/index.html', real); por2('public/servidor/casca.js', '//\n'); por2('public/servidor/casca.css', '.a{}\n'); r.git(r.raiz, 'add', '-A'); r.git(r.raiz, 'commit', '-q', '-m', 'servidor'); r.git(r.raiz, 'push', '-q'); r.t.ligar(true); await (await r.t.pedir({ texto: 'mexa no login' })).terminar;
  assert.match(ultimoResultado(r.visto.slice(0, 2))[1], /protegido/); assert.match(ultimoResultado(r.visto.slice(0, 3))[0], /RECUSADO[\s\S]*tela de entrar[\s\S]*visual da tela de entrar/);
});
