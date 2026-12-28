'use strict';
// Celulares da agência (app GoBox Celular): cada aparelho avisa o painel de minuto em minuto e recebe as
// regras: quais aplicativos aparecem, o que fica desligado, se está travado e ordens (bloquear, tocar…).
// O app não manda localização, tela, som nem conteúdo de outros aplicativos.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const erro = (m, status = 400) => Object.assign(new Error(m), { status });
const txt = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const PACOTE = /^[a-zA-Z][\w]*(\.[a-zA-Z_][\w]*)+$/;
const ORDENS = ['bloquear', 'reiniciar', 'tocar', 'soltar', 'travar', 'recado', 'devolver', 'tirar-google'];

// Sites que viram aplicativo: só abrem dentro destes endereços.
const SITES = [
  { id: 'equipe', nome: 'GoBox Equipe', url: 'https://goboxtobias.com.br/equipe/', hosts: ['goboxtobias.com.br'] },
  // chrome: abre no Chrome preso a estes endereços, porque o login do ML usa a conta Google e o Google não aceita login dentro de aplicativo.
  { id: 'ml', nome: 'Mercado Livre', chrome: true, cor: '#FFE600', url: 'https://places.mercadolivre.com.br/', hosts: ['mercadolivre.com.br', 'mercadolibre.com', 'mercadolivre.com', 'mlstatic.com', 'goboxtobias.com.br/app'] },
  { id: 'correios', nome: 'Correios', url: 'https://correiosatende.correios.com.br/', hosts: ['correios.com.br'] }
];
// Sugestão para um celular novo; o dono muda no painel.
// Os aplicativos que o dono criou para a agência: instalam e atualizam sozinhos. (O dos widgets é do servidor: fica de fora.)
const NOSSOS = { 'com.gobox.entregador': 'GoBox Entregador', 'com.rotainteligente.app': 'Rota Inteligente' };
const APPS_PADRAO = ['com.gobox.entregador', 'com.rotainteligente.app', 'com.shopee.servicepoint', 'com.mercadoenvios.logistics', 'com.mercadoenvios.crowdsourcing', 'app.ponto', 'com.android.camera', 'com.google.android.dialer'];
const DESLIGAR_PADRAO = ['com.miui.android.fashiongallery', 'com.google.android.youtube', 'com.netflix.mediaclient', 'com.zhiliaoapp.musically', 'com.snaptube.premium', 'com.google.android.videos', 'com.google.android.music', 'com.miui.videoplayer', 'com.miui.player', 'com.miui.fm',
  'com.mi.globalbrowser', 'com.android.thememanager', 'com.mi.android.globalminusscreen', 'com.xiaomi.midrop', 'com.duokan.phone.remotecontroller', 'com.miui.weather2', 'com.miui.compass', 'com.google.android.apps.tachyon', 'com.miui.miservice',
  'com.ubercab.driver', 'com.app99.driver', 'br.com.ifood.driver.app', 'br.com.hubfintech.hub_conta', 'br.gov.serpro.cnhe',
  // conta Google do dono: e-mail, arquivos, fotos e busca
  'com.google.android.gm', 'com.google.android.apps.docs', 'com.google.android.apps.photos', 'com.google.android.googlequicksearchbox', 'com.google.ar.lens', 'com.waze', 'com.whatsapp'];
// Tudo que mostra dados da conta Google do dono: fica desligado em todo celular, sempre, mesmo sem estar na lista do painel.
// (Play Store, Chrome e os serviços do Google não podem ser desligados sem quebrar o celular; com a trava ligada, ninguém consegue abrir.)
const GOOGLE_PESSOAL = ['com.google.android.gm', 'com.google.android.gm.lite', 'com.google.android.apps.docs', 'com.google.android.apps.docs.editors.docs', 'com.google.android.apps.docs.editors.sheets', 'com.google.android.apps.docs.editors.slides',
  'com.google.android.apps.photos', 'com.google.android.apps.photosgo', 'com.google.android.googlequicksearchbox', 'com.google.android.apps.googleassistant', 'com.google.ar.lens', 'com.google.android.youtube', 'com.google.android.apps.youtube.music', 'com.google.android.youtube.music',
  'com.google.android.contacts', 'com.google.android.syncadapters.contacts', 'com.google.android.calendar', 'com.google.android.syncadapters.calendar', 'com.google.android.keep', 'com.google.android.apps.maps', 'com.google.android.apps.tachyon', 'com.google.android.apps.meetings',
  'com.google.android.apps.messaging', 'com.google.android.apps.walletnfcrel', 'com.google.android.apps.subscriptions.red', 'com.google.android.apps.nbu.files', 'com.google.android.videos', 'com.google.android.music', 'com.google.android.apps.chromecast.app', 'com.google.android.apps.adm', 'com.google.android.apps.magazines', 'com.google.android.apps.authenticator2'];
const comGoogle = (g) => ({ ...g, desligar: [...new Set([...(g.desligar || []), ...GOOGLE_PESSOAL.filter((p) => !g.apps.includes(p) && !(g.apagar || []).includes(p))])] });
const NOME_APP = { ...NOSSOS, 'com.shopee.servicepoint': 'SPX Agência', 'com.mercadoenvios.logistics': 'Envios Logistics', 'com.mercadoenvios.crowdsourcing': 'Envios Extra', 'com.android.camera': 'Câmera', 'com.google.android.dialer': 'Telefone', 'com.whatsapp': 'WhatsApp', 'com.instagram.android': 'Instagram' };

function criar({ db, publicDir, ponto = {}, site = 'https://goboxtobias.com.br', agora = () => Date.now() }) {
  db.exec(`CREATE TABLE IF NOT EXISTS celulares (id TEXT PRIMARY KEY, nome TEXT NOT NULL, token_hash TEXT, codigo_hash TEXT, codigo_ate INTEGER, criado TEXT NOT NULL, regras TEXT NOT NULL, estado TEXT, visto TEXT, ordem TEXT);
    CREATE TABLE IF NOT EXISTS celulares_cfg (chave TEXT PRIMARY KEY, valor TEXT NOT NULL)`);
  const cfg = (k) => { const r = db.prepare('SELECT valor FROM celulares_cfg WHERE chave = ?').get(k); return r ? r.valor : ''; };
  const gravarCfg = (k, v) => db.prepare('INSERT INTO celulares_cfg (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor').run(k, String(v));
  const PONTO = ponto.pacote || 'br.com.gobox.ponto';
  const linha = (id) => { const r = db.prepare('SELECT * FROM celulares WHERE id = ?').get(String(id || '')); if (!r) throw erro('Celular não encontrado.', 404); return r; };
  const ler = (t, p) => { try { return JSON.parse(t) || p; } catch { return p; } };

  function apk() { // versão publicada do próprio GoBox Celular
    try { return JSON.parse(fs.readFileSync(path.join(publicDir, 'app', 'celular.json'), 'utf8')); } catch { return null; }
  }
  const lerPub = (...c) => { try { return JSON.parse(fs.readFileSync(path.join(publicDir, ...c), 'utf8')); } catch { return null; } };
  function nossos(apps) {
    const l = []; const e = lerPub('app', 'versao.json'); const t = lerPub('rota-inteligente', 'versao.json');
    if (e && e.v && apps.includes('com.gobox.entregador')) l.push({ pacote: 'com.gobox.entregador', versao: String(e.v), codigo: e.v, url: `${site}/app/GoBox-Entregador.apk?v=${e.v}`, sha256: e.sha256 });
    if (t && t.versao && /^https:\/\//.test(t.apk || '') && apps.includes('com.rotainteligente.app')) l.push({ pacote: 'com.rotainteligente.app', versao: String(t.nome || t.versao), codigo: t.versao, url: t.apk, sha256: t.sha256 });
    return l;
  }
  function limparRegras(r = {}) {
    const lista = (v, n) => [...new Set((Array.isArray(v) ? v : []).map((x) => txt(x, 120)).filter((x) => PACOTE.test(x)))].slice(0, n);
    const apps = lista(r.apps, 40);
    const apagar = lista(r.apagar, 200).filter((p) => !apps.includes(p));
    return { apagar, apps, sites: (Array.isArray(r.sites) ? r.sites : []).filter((x) => SITES.some((s) => s.id === x)), desligar: lista(r.desligar, 200).filter((p) => !apps.includes(p) && !apagar.includes(p)), travado: r.travado === true, enxuto: r.enxuto !== false };
  }
  const padrao = () => ({ apps: APPS_PADRAO.map((p) => (p === 'app.ponto' ? PONTO : p)), sites: SITES.map((s) => s.id), desligar: DESLIGAR_PADRAO, travado: false });
  function novoCodigo(id, minutos = 30) {
    const codigo = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    db.prepare('UPDATE celulares SET codigo_hash = ?, codigo_ate = ? WHERE id = ?').run(sha(codigo), agora() + minutos * 60_000, id);
    return codigo;
  }

  // 26/12/2026: o WhatsApp saiu de todos; o dono liga no painel só no celular que usa.
  if (!cfg('sem-whatsapp')) {
    for (const r of db.prepare('SELECT id, regras FROM celulares').all()) { const g = ler(r.regras, padrao()); db.prepare('UPDATE celulares SET regras = ? WHERE id = ?').run(JSON.stringify(limparRegras({ ...g, apps: g.apps.filter((p) => p !== 'com.whatsapp'), desligar: [...g.desligar, 'com.whatsapp'] })), r.id); }
    gravarCfg('sem-whatsapp', '1');
  }

  // Pedidos do dono feitos por mensagem ("instala tal aplicativo"): cada um é aplicado uma vez só.
  let pedidos = []; try { pedidos = JSON.parse(fs.readFileSync(path.join(__dirname, 'celulares-pedidos.json'), 'utf8')); } catch { /* sem pedidos */ }
  function atender(lista) {
    for (const p of lista) {
      if (!p || !p.id || p.mostrar || cfg(`pedido:${p.id}`)) continue; const por = (v) => (Array.isArray(v) ? v : []).filter((x) => PACOTE.test(x.pacote || x)); const mais = por(p.instalar); const menos = por(p.tirar);
      for (const x of mais) if (x.nome) gravarCfg(`nome:${x.pacote}`, txt(x.nome, 40));
      const todos = db.prepare('SELECT id, nome, regras FROM celulares').all(); const igual = (r, n) => r.nome.trim().toLowerCase() === String(n).trim().toLowerCase();
      const alvo = [].concat(p.celular || []).find((n) => todos.some((r) => igual(r, n))); // lista = ordem de preferência
      for (const r of todos) {
        if (p.celular && (!alvo || !igual(r, alvo))) continue;
        const g = ler(r.regras, padrao()); const novos = mais.map((x) => x.pacote); const sair = new Set(menos); const fica = (l) => (l || []).filter((x) => !novos.includes(x));
        db.prepare('UPDATE celulares SET regras = ? WHERE id = ?').run(JSON.stringify(limparRegras({ ...g, apps: [...fica(g.apps).filter((x) => !sair.has(x)), ...novos], desligar: fica(g.desligar), apagar: [...fica(g.apagar), ...menos] })), r.id);
      }
      gravarCfg(`pedido:${p.id}`, new Date(agora()).toISOString());
    }
  }
  atender(pedidos);
  // "mostrar": aplicativo que já está no celular e o dono conhece só pelo nome. Entra quando o celular manda a lista do que tem.
  function mostrarPeloNome(r, instalados, lista = pedidos) {
    const igual = (n, x) => String(n).trim().toLowerCase() === String(x).trim().toLowerCase(); let regras = r.regras;
    for (const p of lista) {
      if (!p || !p.id || !p.mostrar || cfg(`mostrar:${p.id}`)) continue;
      const todos = db.prepare('SELECT nome FROM celulares').all(); const alvo = [].concat(p.celular || []).find((n) => todos.some((t) => igual(n, t.nome))); if (p.celular && (!alvo || !igual(alvo, r.nome))) continue;
      const q = new RegExp(p.mostrar, 'i'); const achados = instalados.filter((x) => q.test(x.nome) || q.test(x.pacote)); if (!achados.length) continue;
      const g = ler(regras, padrao()); const n = achados.map((x) => x.pacote); const fica = (l) => (l || []).filter((x) => !n.includes(x));
      regras = JSON.stringify(limparRegras({ ...g, apps: [...fica(g.apps), ...n], desligar: fica(g.desligar), apagar: fica(g.apagar) })); db.prepare('UPDATE celulares SET regras = ? WHERE id = ?').run(regras, r.id); gravarCfg(`mostrar:${p.id}`, n.join(' '));
    }
    return regras;
  }

  // ---------- painel ----------
  function listar() {
    const pub = apk();
    return {
      temSenha: Boolean(cfg('pin') || cfg('forte')), marca: cfg('marca'), sites: SITES.map(({ id, nome }) => ({ id, nome })), ponto: PONTO, nossos: NOSSOS, versaoApp: pub ? pub.versao : null,
      celulares: db.prepare('SELECT * FROM celulares ORDER BY criado').all().map((r) => {
        const e = ler(r.estado, null); const o = ler(r.ordem, null);
        return { id: r.id, nome: r.nome, ligado: Boolean(r.token_hash), visto: r.visto, emDia: Boolean(r.visto && agora() - Date.parse(r.visto) < 4 * 60_000), regras: comGoogle(ler(r.regras, padrao())), estado: e, ordem: o && (!e || e.feito !== o.id) ? o.tipo : null };
      })
    };
  }
  function adicionar({ nome } = {}) {
    const n = txt(nome, 40); if (!n) throw erro('Dê um nome ao celular, como "Balcão 1".');
    if (db.prepare('SELECT COUNT(*) AS n FROM celulares').get().n >= 30) throw erro('Limite de 30 celulares.');
    const id = crypto.randomBytes(5).toString('hex'); const copia = db.prepare('SELECT regras FROM celulares ORDER BY criado DESC LIMIT 1').get();
    const regras = copia ? { ...ler(copia.regras, padrao()), travado: false } : padrao();
    db.prepare('INSERT INTO celulares (id, nome, criado, regras) VALUES (?, ?, ?, ?)').run(id, n, new Date(agora()).toISOString(), JSON.stringify(limparRegras(regras)));
    return { id, codigo: novoCodigo(id) };
  }
  function salvar(id, b = {}) {
    const r = linha(id);
    if (b.nome !== undefined) { const n = txt(b.nome, 40); if (!n) throw erro('O celular precisa de um nome.'); db.prepare('UPDATE celulares SET nome = ? WHERE id = ?').run(n, id); }
    if (b.regras) {
      const novas = limparRegras({ ...ler(r.regras, {}), ...b.regras });
      const sai = cfg('pin') || (cfg('forte') && parseFloat((ler(r.estado, null) || {}).app) >= 2.7); // o aplicativo antigo não conhece a senha do painel
      if (novas.travado && !sai) throw erro('Espere o celular se atualizar e unifique a senha em Contas conectadas: sem ela você não consegue destravar pelo próprio celular.');
      if (novas.travado && !novas.apps.length && !novas.sites.length) throw erro('Libere pelo menos um aplicativo antes de travar.');
      db.prepare('UPDATE celulares SET regras = ? WHERE id = ?').run(JSON.stringify(novas), id);
    }
    return listar();
  }
  function senha({ pin } = {}) {
    const p = String(pin || ''); if (!/^\d{6,10}$/.test(p)) throw erro('A senha precisa ter de 6 a 10 números.');
    if (/^(\d)\1+$/.test(p) || '01234567890'.includes(p) || '09876543210'.includes(p)) throw erro('Essa senha é fácil demais. Escolha outra.');
    const sal = crypto.randomBytes(12).toString('hex'); gravarCfg('sal', sal); gravarCfg('pin', sha(sal + p)); return listar();
  }
  // A senha que abre as configurações do celular é a mesma do painel. Vai só a prova dela (PBKDF2), nunca a senha.
  // Os aplicativos anteriores à 2.7 continuam com a senha de números até se atualizarem.
  function mesmaSenha(s, marca) {
    if (cfg('forte') && cfg('marca') === marca) return true; if (!/^[\x20-\x7e]{8,72}$/.test(String(s || ''))) return false;
    const sal = crypto.randomBytes(16).toString('hex'); gravarCfg('forte', `120000:${sal}:${crypto.pbkdf2Sync(String(s), sal, 120000, 32, 'sha256').toString('hex')}`); gravarCfg('marca', marca); return true;
  }
  function ordenar(id, { tipo, texto } = {}) {
    const r = linha(id); if (!ORDENS.includes(tipo)) throw erro('Ordem desconhecida.'); if (!r.token_hash) throw erro('Esse celular ainda não foi ligado ao painel.', 409);
    const o = { id: crypto.randomBytes(6).toString('hex'), tipo }; if (tipo === 'recado') { o.texto = txt(texto, 200); if (!o.texto) throw erro('Escreva o recado.'); }
    db.prepare('UPDATE celulares SET ordem = ? WHERE id = ?').run(JSON.stringify(o), id); return listar();
  }
  // O que estava "desligado" passa a ser apagado, em todos os celulares.
  function apagarSobras() {
    for (const r of db.prepare('SELECT id, regras FROM celulares').all()) { const g = ler(r.regras, padrao()); db.prepare('UPDATE celulares SET regras = ? WHERE id = ?').run(JSON.stringify(limparRegras({ ...g, apagar: [...(g.apagar || []), ...g.desligar], desligar: [] })), r.id); }
    return listar();
  }
  function codigo(id) { linha(id); return { id, codigo: novoCodigo(id) }; }
  function doToken(token, tudo) { const r = token ? db.prepare('SELECT id, nome FROM celulares WHERE token_hash = ?').get(sha(token)) : null; if (!r) throw erro('Celular não reconhecido.', 410); return tudo ? r : r.id; }
  function excluir(id) { linha(id); require('./equipe').sairCelular(db, id); db.prepare('DELETE FROM celulares WHERE id = ?').run(id); return listar(); }

  // ---------- celular ----------
  function parear({ codigo: c, modelo } = {}) {
    if (!/^\d{6}$/.test(String(c || ''))) throw erro('O código tem 6 números.');
    const r = db.prepare('SELECT * FROM celulares WHERE codigo_hash = ? AND codigo_ate > ?').get(sha(c), agora());
    if (!r) throw erro('Código errado ou vencido. Gere outro no painel.', 403);
    const token = crypto.randomBytes(32).toString('base64url');
    db.prepare('UPDATE celulares SET token_hash = ?, codigo_hash = NULL, codigo_ate = NULL, ordem = NULL, estado = ? WHERE id = ?').run(sha(token), JSON.stringify({ modelo: txt(modelo, 40) }), r.id);
    return { token };
  }
  async function sinal(b = {}) {
    const r = b.token ? db.prepare('SELECT * FROM celulares WHERE token_hash = ?').get(sha(b.token)) : null;
    if (!r) throw erro('Este celular saiu do painel.', 410);
    const num = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);
    const estado = {
      modelo: txt(b.modelo, 40), android: txt(b.android, 12), app: txt(b.app, 12), bateria: num(b.bateria), carregando: b.carregando === true, dono: b.dono === true, guarda: b.guarda === true, travado: b.travado === true, livreMb: num(b.livreMb), nota: txt(b.nota, 200), feito: txt(b.feito, 20),
      instalados: (Array.isArray(b.instalados) ? b.instalados : []).slice(0, 300).filter((x) => x && PACOTE.test(x.pacote)).map((x) => ({ pacote: x.pacote, nome: txt(x.nome, 60) || x.pacote, versao: txt(x.versao, 30) || null, desligado: x.desligado === true }))
    };
    db.prepare('UPDATE celulares SET estado = ?, visto = ? WHERE id = ?').run(JSON.stringify(estado), new Date(agora()).toISOString(), r.id);
    if (/^\d{8}$/.test(String(b.mcu || ''))) gravarCfg('mcu', b.mcu); // código da agência nos Correios: um aprende, todos usam
    const o = ler(r.ordem, null); if (o && o.id === estado.feito) { db.prepare('UPDATE celulares SET ordem = NULL WHERE id = ?').run(r.id); }
    // O dono escolheu no próprio celular (com a senha) o que aparece. Nada da conta Google dele entra por aqui.
    let escolhida; if (b.escolha && /^[a-z0-9]{4,20}$/.test(String(b.escolha.id || '')) && Array.isArray(b.escolha.apps) && Array.isArray(b.escolha.sites)) {
      escolhida = b.escolha.id;
      if (cfg(`escolha:${r.id}`) !== escolhida) {
        const n = limparRegras({ ...ler(r.regras, padrao()), apps: b.escolha.apps.filter((p) => !GOOGLE_PESSOAL.includes(p)), sites: b.escolha.sites });
        if (n.apps.length || n.sites.length) { r.regras = JSON.stringify(n); db.prepare('UPDATE celulares SET regras = ? WHERE id = ?').run(r.regras, r.id); }
        gravarCfg(`escolha:${r.id}`, escolhida);
      }
    }
    const g = comGoogle(ler(mostrarPeloNome(r, estado.instalados), padrao())); const nomes = new Map(estado.instalados.map((x) => [x.pacote, x.nome]));
    const instalar = []; const pub = apk();
    // O app só tenta cada versão uma vez por hora. Enquanto estiver atrasado, o número muda a cada 10 min e ele tenta de novo.
    const vez = pub && estado.app && estado.app !== pub.versao ? `${pub.versao}+${Math.floor(agora() / 600_000)}` : pub && pub.versao;
    if (pub) instalar.push({ pacote: 'com.gobox.celular', versao: vez, url: `${site}/app/GoBox-Celular.apk?v=${pub.versao}`, sha256: pub.sha256 });
    if (g.apps.includes(PONTO) && ponto.versao) { let v = null; try { v = await ponto.versao(); } catch { v = null; } if (v) instalar.push({ pacote: PONTO, versao: v, url: ponto.url }); }
    if (parseFloat(estado.app) >= 1.6) instalar.push(...nossos(g.apps)); // antes da 1.6 o app não sabia comparar o código e baixaria de hora em hora
    return {
      regras: {
        nome: r.nome, travado: g.travado, enxuto: g.enxuto !== false, ...(parseFloat(estado.app) >= 2.7 && cfg('forte') ? { forte: cfg('forte') } : { pin: cfg('pin'), sal: cfg('sal') }), desligar: g.desligar, sites: SITES.map(({ id, nome }) => ({ id, nome })), pessoais: GOOGLE_PESSOAL, apagar: g.apagar || [], mcu: cfg('mcu'), instalar,
        apps: [...g.sites.map((s) => SITES.find((x) => x.id === s)).filter(Boolean), ...g.apps.map((p) => ({ pacote: p, nome: NOME_APP[p] || nomes.get(p) || cfg(`nome:${p}`) || (p === PONTO ? 'Ponto GoBox' : p), ...(p !== PONTO && !NOSSOS[p] && !/^com\.(android\.camera|google\.android\.dialer)$/.test(p) ? { loja: true } : {}) }))]
      },
      ordem: o && o.id !== estado.feito ? o : null, ...(escolhida ? { escolhida } : {})
    };
  }
  const guardarMcu = (v) => { if (/^\d{8}$/.test(String(v || ''))) gravarCfg('mcu', v); }; const temMcu = () => Boolean(cfg('mcu'));
  /** Só o celular que tem esse site liberado pode pedir a senha dele. */
  function doPortal(token, id) { const c = doToken(token, true); const g = ler(linha(c.id).regras, padrao()); if (!(g.sites || []).includes(String(id))) throw erro('Este celular não usa esse portal.', 403); return c.nome; }
  return { doPortal, mesmaSenha, guardarMcu, temMcu, atender, mostrarPeloNome, apagarSobras, listar, adicionar, salvar, senha, ordenar, codigo, excluir, parear, sinal, doToken };
}
module.exports = { criar, SITES };
