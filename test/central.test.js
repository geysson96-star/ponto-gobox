'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb } = require('../src/db');
const senhas = require('../src/senhas');
const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('senhas: revisar, trocar, vencer e pedir troca, sem nunca aceitar uma senha', () => {
  const db = openDb(':memory:'); const agora = Date.parse('2026-12-27T12:00:00Z'); const ver = (id, em = agora) => senhas.listar(db, { agora: em }).itens.find((i) => i.id === id);
  assert.equal(ver('github').situacao, 'falta');
  senhas.marcar(db, 'github', { acao: 'boa', duas: true, guarda: 'iphone', quem: 'só eu', senha: 'segredo123' }, agora);
  assert.deepEqual([ver('github').situacao, ver('github').duas, ver('github').guarda, ver('github').quem], ['ok', true, 'iphone', 'só eu']);
  assert.ok(!db.prepare("SELECT json FROM financeiro WHERE chave = 'senhas:checklist'").get().json.includes('segredo123'));
  assert.equal(ver('github', agora + 200 * 86400_000).situacao, 'vencida');
  senhas.pedirTroca(db, 'shopee-spx', 'Apareceu num print.'); assert.equal(ver('shopee-spx').situacao, 'trocar'); assert.equal(senhas.listar(db, { agora }).resumo.trocar, 1);
  senhas.marcar(db, 'shopee-spx', { acao: 'boa' }, agora); assert.equal(ver('shopee-spx').situacao, 'trocar', 'só sai da lista trocando');
  senhas.marcar(db, 'shopee-spx', { acao: 'troquei' }, agora); assert.equal(ver('shopee-spx').situacao, 'ok'); assert.equal(ver('shopee-spx').motivo, '');
  senhas.marcar(db, 'shopee-spx', { guarda: 'banana' }, agora); assert.equal(ver('shopee-spx').guarda, '');
  assert.throws(() => senhas.marcar(db, 'nao-existe', { acao: 'boa' }), /Não achei/); assert.throws(() => senhas.marcar(db, '__proto__', { acao: 'boa' }), /Não achei/);
});

test('senhas: adicionar e tirar só as próprias; troca da senha do painel conta sozinha', () => {
  const db = openDb(':memory:'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-'));
  assert.throws(() => senhas.adicionar(db, { nome: ' ' }), /Escreva o nome/); assert.throws(() => senhas.adicionar(db, { nome: 'x', link: 'javascript:alert(1)' }), /https/);
  senhas.adicionar(db, { nome: 'Wi-Fi do galpão' }); const m = senhas.listar(db).itens.find((i) => i.minha); assert.equal(m.nome, 'Wi-Fi do galpão');
  senhas.remover(db, m.id); assert.ok(!senhas.listar(db).itens.some((i) => i.minha)); senhas.marcar(db, 'tiktok', { acao: 'boa' }); const n = senhas.listar(db).resumo.total; senhas.remover(db, 'tiktok'); let l = senhas.listar(db); assert.equal(l.resumo.total, n - 1); assert.deepEqual(l.retiradas.map((x) => x.id), ['tiktok']); senhas.voltar(db, 'tiktok'); l = senhas.listar(db); assert.equal(l.resumo.total, n); assert.equal(l.itens.find((x) => x.id === 'tiktok').situacao, 'falta'); assert.throws(() => senhas.remover(db, 'nao-existe'), /Não achei/);
  fs.writeFileSync(path.join(dir, 'senha-painel.json'), JSON.stringify({ hash: 'x', em: '2026-12-26T10:00:00.000Z' }));
  const p = senhas.listar(db, { dataDir: dir, agora: Date.parse('2026-12-27T12:00:00Z') }).itens.find((i) => i.id === 'painel'); assert.equal(p.situacao, 'ok'); assert.equal(p.trocadaEm, '2026-12-26T10:00:00.000Z');
});

// Os dois sites: cada um só mostra o que é seu, e todo destino existe em algum deles (src/lados.js).
test('menu: toda aba do menu e todo destino das Configurações existem', () => {
  const html = pub('admin/index.html'); const js = pub('admin/admin.js'); const central = pub('admin/central.js'); const casca = pub('servidor/index.html'); const cjs = pub('servidor/casca.js'); const lados = require('../src/lados');
  const telas = (t) => [...t.match(/const QUADROS = \{([\s\S]*?)\};/)[1].matchAll(/([a-z]+): \['(\/admin\/[^']+)'/g)].map((q) => q[1]); const secoes = (h) => [...h.matchAll(/id="aba-([a-z-]+)"/g)].map((m) => m[1]); const menu = (h) => [...new Set([...h.matchAll(/class="item-menu" data-aba="([a-z-]+)"/g)].map((m) => m[1]))];
  const daGobox = new Set([...secoes(html), ...telas(js), 'folha', 'notas']); const doServidor = new Set([...secoes(casca), ...telas(cjs), 'senha']);
  assert.ok(menu(html).length > 15 && menu(casca).length > 8); for (const a of menu(html)) assert.ok(daGobox.has(a), `menu: ${a}`); for (const a of menu(casca)) assert.ok(doServidor.has(a), `menu do servidor: ${a}`);
  assert.deepEqual([...js.match(/const DO_SERVIDOR = \[([^\]]*)\]/)[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]).sort(), [...lados.TELAS_SERVIDOR].sort()); for (const a of lados.TELAS_SERVIDOR) { assert.ok(doServidor.has(a), a); assert.ok(!daGobox.has(a), `${a} é só do servidor`); }
  const site = fs.readFileSync(path.join(__dirname, '..', 'src', 'site.js'), 'utf8').match(/const ABAS_MENU = \[([^\]]*)\]/)[1];
  assert.deepEqual([...site.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]).sort(), menu(html).filter((a) => a !== 'ajustes').sort(), 'o que dá para esconder do menu é o que existe nele');
  const destinos = [...central.matchAll(/', '(#[^']+)', '/g)].map((m) => [m[1], 'empresa']); assert.ok(destinos.length > 18); destinos.push(...senhas.GRUPOS.flatMap(([, l, lado]) => { assert.ok(['empresa', 'servidor'].includes(lado)); return l.map((i) => [i.link || '#', lado]); }));
  const pagina = { servidor: 'admin/servidor.html', whatsapp: 'admin/whatsapp.html', celulares: 'admin/celulares.html' }; const contas = fs.readFileSync(path.join(__dirname, '..', 'src', 'contas.js'), 'utf8');
  for (const [d, lado] of destinos) {
    if (d === '#') continue; if (!d.startsWith('#')) { assert.match(d, /^https:\/\//); continue; } const [a, parte] = d.slice(1).split('/');
    assert.ok(daGobox.has(a) || doServidor.has(a), `${d} (${lado})`); if (!parte || parte.startsWith('ver=')) continue; // cada parte citada (#aba/parte) existe na página certa
    if (a === 'contas') { assert.ok(contas.includes(`linha('${parte}'`), d); continue; } assert.ok((pagina[a] ? pub(pagina[a]) : html).includes(`id="${parte}"`), d);
  }
});

test('páginas do painel: todas têm caminho de volta', () => {
  for (const f of ['servidor', 'whatsapp', 'achadinhos', 'lojas', 'celulares', 'avisos']) assert.ok(pub(`admin/${f}.html`).includes('/admin/topo.js'), f);
  for (const f of ['admin/assistente.html', 'admin/relatorio.html', 'admin/relatorio-pacotes.html', 'app/index.html', 'rota-inteligente/index.html']) assert.ok(/data-voltar/.test(pub(f)) && pub(f).includes('/admin/voltar.js'), f);
  assert.ok(fs.readFileSync(path.join(__dirname, '..', 'src', 'manual-dono.html'), 'utf8').includes('/admin/topo.js'));
});

test('whatsapp: desconectar mantém o número; trocar esquece qual era', () => {
  const n = require('../src/robo-numeros'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zap-'));
  n.salvar(dir, { numeroServidor: '79990001111', numeroEmpresa: '79999990000' });
  n.esquecer(dir, 'servidor'); assert.equal(n.ler(dir).numeroServidor, '5579990001111');
  n.esquecer(dir, 'servidor', true); assert.equal(n.ler(dir).numeroServidor, ''); assert.equal(n.ler(dir).numeroEmpresa, '5579999990000');
  n.esquecer(dir, 'empresa', true); assert.equal(n.ler(dir).numeroEmpresa, '');
});
