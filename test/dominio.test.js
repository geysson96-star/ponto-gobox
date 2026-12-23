'use strict';
const test = require('node:test'); const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'dom-')); const env = path.join(casa, '.env'); const log = path.join(casa, 'pm2.log');
process.env.DOMINIO_CASA = casa; process.env.DOMINIO_ENV = env; process.env.DOMINIO_ESPERA = '1';
fs.writeFileSync(path.join(casa, 'pm2'), `#!/bin/sh\necho "$@" >> ${log}\n`, { mode: 0o755 }); process.env.PATH = `${casa}:${process.env.PATH}`;
const dominio = require('../src/dominio');
const TOKEN = Buffer.from(JSON.stringify({ a: 'conta0123456789', t: '11111111-2222-3333-4444-555555555555', s: 'c2VncmVkby1kZS10ZXN0ZQ==' })).toString('base64');
const NGROK = 'https://exemplo.ngrok-free.dev';
test('domínio: aceita só domínio de verdade e o código inteiro da Cloudflare', () => {
  assert.equal(dominio.normalizar(' https://GoBoxTobias.com.br/admin '), 'goboxtobias.com.br');
  for (const r of ['', 'gobox', 'a b.com', 'x.ngrok-free.dev', 'x.com;rm -rf', 'x.com\nPORT=1']) assert.throws(() => dominio.normalizar(r), undefined, r);
  assert.equal(dominio.acharToken(`cloudflared service install ${TOKEN}`), TOKEN); assert.throws(() => dominio.acharToken(TOKEN.slice(0, 70)), /cortado/); assert.throws(() => dominio.acharToken('oi'), /Não achei/);
});
test('domínio: só vira o endereço do site depois de responder, guarda o antigo e sabe voltar', async () => {
  fs.writeFileSync(env, `PORT=3000\nSITE_FIXO=${NGROK}\nCHAVE=abc$1&\n`, { mode: 0o600 }); const real = globalThis.fetch; let modo = 'dns';
  globalThis.fetch = async (u) => { assert.equal(u, 'https://goboxteste.com.br/saude'); if (modo === 'dns') throw Object.assign(new Error('x'), { cause: { code: 'ENOTFOUND' } }); if (modo === '404') return new Response('', { status: 404 }); return Response.json({ ok: true }); };
  try {
    await assert.rejects(dominio.ligar({ dominio: 'goboxteste.com.br' }), /Autorizar/);
    let r = await dominio.ligar({ dominio: 'goboxteste.com.br', codigo: `cloudflared tunnel run --token ${TOKEN}` }); assert.equal(r.ok, false); assert.match(r.motivo, /algumas horas/); assert.match(fs.readFileSync(env, 'utf8'), new RegExp(`SITE_FIXO=${NGROK}`), 'continua no endereço antigo');
    assert.equal(fs.statSync(path.join(casa, '.gobox-tunel-token')).mode & 0o777, 0o600); assert.ok(!fs.readFileSync(log, 'utf8').includes(TOKEN), 'o código não vai para a linha de comando'); assert.ok(!JSON.stringify(r).includes(TOKEN)); assert.match(fs.readFileSync(log, 'utf8'), /start cloudflared --name dominio -- tunnel --no-autoupdate run --token-file/);
    modo = '404'; assert.match((await dominio.conferir()).motivo, /rota até/);
    modo = 'ok'; r = await dominio.conferir(); assert.deepEqual([r.ok, r.emUso, r.atual], [true, true, 'https://goboxteste.com.br']);
    const t = fs.readFileSync(env, 'utf8'); assert.match(t, new RegExp(`SITE_RESERVA=${NGROK}`)); assert.ok(t.includes('CHAVE=abc$1&'), 'não estraga as outras linhas'); assert.equal(fs.statSync(env).mode & 0o777, 0o600);
    r = dominio.voltar(); assert.deepEqual([r.atual, r.dominio], [NGROK, null]);
  } finally { globalThis.fetch = real; }
});

test('domínio: com a permissão da Cloudflare, o servidor cria o túnel e aponta o domínio sozinho', async () => {
  const ID = '0a1b2c3d-1111-2222-3333-444455556666'; const cflog = path.join(casa, 'cf.log'); fs.rmSync(path.join(casa, '.gobox-tunel-token'), { force: true });
  fs.writeFileSync(path.join(casa, 'cloudflared'), `#!/bin/sh
echo "$@" >> ${cflog}
case "$2" in
login) echo "https://dash.cloudflare.com/argotunnel?aud=&callback=segredo" >&2; sleep 1; mkdir -p "$HOME/.cloudflared"; echo cert > "$HOME/.cloudflared/cert.pem";;
create) echo '{}' > "$HOME/.cloudflared/${ID}.json"; echo "Created tunnel $3 with id ${ID}";;
esac
`, { mode: 0o755 });
  fs.writeFileSync(env, `SITE_FIXO=${NGROK}\n`); const real = globalThis.fetch; globalThis.fetch = async () => Response.json({ ok: true });
  try {
    const r = await dominio.autorizar(); assert.match(r.link, /^https:\/\/dash\.cloudflare\.com\/argotunnel\?/); assert.equal((await dominio.autorizar()).link, r.link, 'não abre dois pedidos'); assert.equal(dominio.situacao().autorizado, false);
    for (let i = 0; i < 40 && !dominio.situacao().autorizado; i += 1) await new Promise((ok) => setTimeout(ok, 100)); assert.equal(dominio.situacao().autorizado, true);
    const l = await dominio.ligar({ dominio: 'goboxteste.com.br' }); assert.equal(l.emUso, true);
    const c = fs.readFileSync(cflog, 'utf8'); assert.match(c, new RegExp(`tunnel route dns --overwrite-dns ${ID} goboxteste.com.br\n`)); assert.match(c, new RegExp(`${ID} www.goboxteste.com.br`));
    const y = fs.readFileSync(path.join(casa, '.cloudflared/gobox.yml'), 'utf8'); assert.match(y, /hostname: goboxteste\.com\.br\n    service: http:\/\/localhost:3000/); assert.match(y, /http_status:404\n$/);
    await dominio.ligar({ dominio: 'goboxteste.com.br' }); assert.equal(fs.readFileSync(cflog, 'utf8').match(/tunnel create/g).length, 1, 'ligar de novo usa o mesmo túnel');
  } finally { globalThis.fetch = real; }
});

test('domínio: avisa antes de vencer, sem repetir, e avisa quando foi renovado', async () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'domd-')); process.env.DATA_DIR = dados; fs.writeFileSync(env, `SITE_FIXO=https://goboxteste.com.br\nDOMINIO_PROPRIO=goboxteste.com.br\nSITE_RESERVA=${NGROK}\n`);
  const real = globalThis.fetch; const avisoReal = dominio.aviso; const av = []; dominio.aviso = async (t, x, o) => { av.push([t, x, o]); }; let vence = '2027-12-23T02:01:20Z'; let rdap = 0;
  globalThis.fetch = async (u) => { if (String(u).startsWith('https://rdap.registro.br/domain/')) { rdap += 1; return Response.json({ events: [{ eventAction: 'registration', eventDate: '2026-12-23T02:01:20Z' }, { eventAction: 'expiration', eventDate: vence }] }); } return Response.json({ ok: true }); };
  const em = (d, h = '12:00') => Date.parse(`${d}T${h}:00-03:00`);
  try {
    await dominio.vigiar(em('2026-12-23')); assert.equal(av.length, 0, 'longe do vencimento não avisa'); let s = dominio.situacao(em('2026-12-23')); assert.deepEqual([s.vence, s.dias, s.emUso], ['22/12/2027', 364, true], 'data no horário daqui');
    await dominio.vigiar(em('2026-12-23', '12:05')); assert.equal(rdap, 1, 'consulta uma vez por dia');
    await dominio.vigiar(em('2027-10-23', '03:00')); assert.equal(av.length, 0, 'não acorda ninguém'); await dominio.vigiar(em('2027-10-23')); assert.match(av[0][1], /vence em 60 dias \(22\/12\/2027\)/);
    for (const d of ['2027-10-24', '2027-11-10', '2027-11-21']) await dominio.vigiar(em(d)); assert.equal(av.length, 1, 'não repete a mesma faixa');
    for (const d of ['2027-11-22', '2027-12-07', '2027-12-15', '2027-12-19', '2027-12-21', '2027-12-22']) await dominio.vigiar(em(d)); assert.equal(av.length, 7); assert.match(av[3][1], /7 dias.*volta sozinho/); assert.equal(av[3][2].prioridade, 'high'); assert.match(av[5][1], /vence amanhã/); assert.match(av[6][1], /vence hoje/); assert.match(av[6][2].abrirSite, /registro\.br/);
    vence = '2028-12-23T02:01:20Z'; await dominio.vigiar(em('2027-12-23')); assert.equal(av.length, 8); assert.equal(av[7][0], 'Domínio renovado'); s = dominio.situacao(em('2027-12-23')); assert.equal(s.vence, '22/12/2028');
  } finally { globalThis.fetch = real; dominio.aviso = avisoReal; delete process.env.DATA_DIR; }
});

test('domínio: venceu e parou, o site volta para o endereço anterior; renovou, retorna sozinho', async () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'domd-')); process.env.DATA_DIR = dados; fs.writeFileSync(env, `SITE_FIXO=https://goboxteste.com.br\nDOMINIO_PROPRIO=goboxteste.com.br\nSITE_RESERVA=${NGROK}\n`); fs.writeFileSync(log, '');
  const real = globalThis.fetch; const avisoReal = dominio.aviso; const av = []; dominio.aviso = async (t, x) => { av.push([t, x]); }; let noAr = true; let internet = true;
  globalThis.fetch = async (u) => { u = String(u); if (!internet) throw new Error('sem rede'); if (u.includes('rdap')) return Response.json({ events: [{ eventAction: 'expiration', eventDate: '2027-12-23T02:01:20Z' }] }); if (u === `${NGROK}/saude`) return Response.json({ ok: true }); assert.equal(u, 'https://goboxteste.com.br/saude'); if (!noAr) throw Object.assign(new Error('x'), { cause: { code: 'ENOTFOUND' } }); return Response.json({ ok: true }); };
  let t = Date.parse('2027-12-26T12:00:00-03:00'); const passa = async (min) => { let r; for (let i = 0; i < min; i += 5) { t += 5 * 60_000; r = await dominio.vigiar(t); } return r; }; const atual = () => dominio.situacao(t).atual;
  try {
    await passa(5); assert.equal(atual(), 'https://goboxteste.com.br', 'vencido mas ainda abrindo: não mexe');
    noAr = false; await passa(10); assert.equal(atual(), 'https://goboxteste.com.br', 'espera confirmar'); await passa(5); assert.equal(atual(), NGROK); const s = dominio.situacao(t); assert.deepEqual([s.dominio, s.emUso, s.voltou], ['goboxteste.com.br', false, 'vencido']);
    assert.ok(av.some((x) => x[0] === 'Site voltou ao endereço anterior' && /venceu/.test(x[1]))); assert.ok(!fs.readFileSync(log, 'utf8').includes('delete dominio'), 'o túnel fica pronto para a volta'); assert.equal(process.env.SITE_FIXO, NGROK);
    noAr = true; await passa(5); assert.equal(atual(), NGROK, 'espera firmar'); await passa(10); assert.equal(atual(), 'https://goboxteste.com.br'); assert.equal(av.at(-1)[0], 'Domínio de volta'); assert.equal(dominio.situacao(t).voltou, null);
    internet = false; await passa(120); assert.equal(atual(), 'https://goboxteste.com.br', 'sem internet no S23 nada muda'); internet = true; await passa(5);
    // Queda sem vencer: só depois de 15 minutos
    fs.writeFileSync(path.join(dados, 'dominio.json'), JSON.stringify({ dominio: 'goboxteste.com.br', vence: '2029-12-23T02:01:20Z', lido: t + 9e9 })); noAr = false; await passa(15); assert.equal(atual(), 'https://goboxteste.com.br'); await passa(5); assert.equal(atual(), NGROK); assert.equal(dominio.situacao(t).voltou, 'parado');
  } finally { globalThis.fetch = real; dominio.aviso = avisoReal; delete process.env.DATA_DIR; }
});

test('domínio: http e www passam para o endereço oficial com cadeado; os outros endereços não mudam', () => {
  const antes = process.env.DOMINIO_PROPRIO; process.env.DOMINIO_PROPRIO = 'goboxteste.com.br';
  const ir = (host, proto, url = '/rota/abc?x=1', method = 'GET') => { let r = 'segue'; dominio.endereco({ method, originalUrl: url, headers: { host, ...(proto ? { 'x-forwarded-proto': proto } : {}) } }, { redirect: (c, u) => { r = `${c} ${u}`; } }, () => {}); return r; };
  try {
    assert.equal(ir('goboxteste.com.br', 'https'), 'segue'); assert.equal(ir('goboxteste.com.br', 'http'), '301 https://goboxteste.com.br/rota/abc?x=1'); assert.equal(ir('www.goboxteste.com.br', 'https'), '301 https://goboxteste.com.br/rota/abc?x=1'); assert.equal(ir('goboxteste.com.br', 'http', '/api/x', 'POST'), '308 https://goboxteste.com.br/api/x');
    assert.equal(ir('goboxteste.com.br', 'http', '//mau.com'), '301 https://goboxteste.com.br/', 'não leva para outro site'); for (const h of ['exemplo.ngrok-free.dev', '127.0.0.1:3000', '192.168.0.105:3000']) assert.equal(ir(h, 'http'), 'segue', h);
  } finally { if (antes === undefined) delete process.env.DOMINIO_PROPRIO; else process.env.DOMINIO_PROPRIO = antes; }
});

test('domínio: o endereço de reserva manda as páginas para o domínio, e volta a atender na hora em que ele cai', async () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'domd-')); const guarda = {}; const poe = { DATA_DIR: dados, DOMINIO_PROPRIO: 'goboxteste.com.br', SITE_FIXO: 'https://goboxteste.com.br', SITE_RESERVA: NGROK }; for (const k of Object.keys(poe)) { guarda[k] = process.env[k]; process.env[k] = poe[k]; }
  fs.writeFileSync(env, `SITE_FIXO=https://goboxteste.com.br\nDOMINIO_PROPRIO=goboxteste.com.br\nSITE_RESERVA=${NGROK}\n`);
  const ir = (url, h = {}, method = 'GET') => { let r = 'segue'; dominio.endereco({ method, originalUrl: url, headers: { host: new URL(NGROK).host, 'x-forwarded-proto': 'https', ...h } }, { set() {}, redirect: (c, u) => { r = `${c} ${u}`; } }, () => {}); return r; };
  const pagina = { accept: 'text/html,application/xhtml+xml', 'sec-fetch-mode': 'navigate' }; const real = globalThis.fetch; let noAr = true; globalThis.fetch = async (u) => { if (String(u).includes('rdap')) return Response.json({ events: [] }); if (String(u).startsWith(NGROK) || noAr) return Response.json({ ok: true }); throw new Error('caiu'); };
  try {
    await dominio.vigiar(1e12); assert.equal(ir('/rota/abc?x=1', pagina), '302 https://goboxteste.com.br/rota/abc?x=1'); assert.equal(ir('/admin/', pagina), '302 https://goboxteste.com.br/admin/');
    for (const u of ['/webhook/gobox-instagram?hub.mode=subscribe', '/shopee/callback?code=1', '/app/tela.html', '/api/endereco', '/saude']) assert.equal(ir(u, pagina), 'segue', u);
    assert.equal(ir('/admin/api/servidor', { accept: '*/*' }), 'segue', 'chamada de dados'); assert.equal(ir('/admin/', { ...pagina }, 'POST'), 'segue'); assert.equal(ir('/admin/', { ...pagina, host: '127.0.0.1:3000' }), 'segue', 'Deck do S23');
    noAr = false; await dominio.vigiar(1e12 + 3e5); assert.equal(ir('/rota/abc', pagina), 'segue', 'domínio caiu: a reserva atende'); noAr = true; await dominio.vigiar(1e12 + 6e5); assert.match(ir('/rota/abc', pagina), /^302/);
  } finally { globalThis.fetch = real; for (const k of Object.keys(guarda)) if (guarda[k] === undefined) delete process.env[k]; else process.env[k] = guarda[k]; }
});
