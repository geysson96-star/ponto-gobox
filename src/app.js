'use strict';
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const multer = require('multer');
const { rateLimit } = require('express-rate-limit');

const { SOURCES, SOURCE_IDS, isSource } = require('./sources');
const { normalizeCode, isAcceptableQuery } = require('./normalize');
const { getSettings, saveSettings, allSourceStatus } = require('./db');
const {
  prepareImport, prepareFromCodes, recordFailure, applyImport, cancelImport, needsConfirmation, ImportError,
  filtrarInalterados
} = require('./importer');
const extensao = require('./extensao');
const auth = require('./auth');
const financeiro = require('./financeiro');
const custos = require('./custos');
const contabilidade = require('./contabilidade');
const sacas = require('./sacas');
const fretes = require('./fretes');
const entregadores = require('./entregadores');
const entregas = require('./entregas');
const assistente = require('./assistente');
const site = require('./site');
const equipe = require('./equipe');

function createApp({ config, db }) {
  const app = express();
  const lados = require('./lados'); lados.iniciar(config.DATA_DIR);
  app.disable('x-powered-by');
  if (config.TRUST_PROXY) app.set('trust proxy', 1);
  app.use(require('./dominio').endereco); // http:// e www vão para o endereço oficial
  // Barra robôs de ataque e excesso de pedidos antes de qualquer outra coisa.
  const escudo = require('./escudo').criar({ db, config });
  app.use(escudo.filtro);
  // Compacta páginas, estilos, scripts e respostas (chegam bem menores no celular).
  app.use(compression());
  // Diagnóstico: registra pedidos que demoraram mais de 1,5 s (só caminho, sem dados).
  app.use((req, res, next) => {
    const t0 = Date.now();
    res.on('finish', () => { const ms = Date.now() - t0; if (ms > 1500) console.warn(`[demorou] ${req.method} ${req.path} ${res.statusCode} ${ms} ms`); });
    next();
  });
  const pontoAcesso = require('./ponto-acesso').criar({ config });
  const portaisSenhas = require('./portais-senhas').criar({ config }); // senhas dos portais que os aparelhos da agência puxam quando o login cai
  const contas = require('./contas').criar({ config, pontoAcesso, portais: portaisSenhas, instagram: { situacao: () => app.locals.instagram.situacao() } }); // aplica as chaves trocadas pelo painel

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'img-src': ["'self'", 'data:', 'https://*.susercontent.com', 'https://*.mlstatic.com', 'https://*.media-amazon.com', 'https://*.ltwebstatic.com', 'https://*.alicdn.com'],
        'script-src': ["'self'", "'wasm-unsafe-eval'"], // leitor de código de barras (WebAssembly do próprio site)
        'style-src': ["'self'"],
        'form-action': ["'self'"],
        'frame-ancestors': ["'self'"],
        'frame-src': ["'self'"],
        'connect-src': ["'self'", (req) => `wss://${String(req.headers.host || '').replace(/[^\w.:-]/g, '')}`],
        'media-src': ["'self'", 'blob:'],
        'object-src': ["'none'"],
        'base-uri': ["'self'"],
        ...(config.COOKIE_SECURE ? {} : { 'upgrade-insecure-requests': null }) // sem https (teste na rede local), não força https nos arquivos
      }
    },
    strictTransportSecurity: config.COOKIE_SECURE ? undefined : false
  }));
  const jsonPequeno = express.json({ limit: '4kb' });
  const jsonContabilidade = express.json({ limit: '64kb' }); // modelos e documentos de emissão das notas
  app.use((req, res, next) => (req.path.startsWith('/api/extensao/') || req.path === '/celular/api/sinal' ? next()
    : /^\/admin\/api\/(contabilidade|entregadores|site|celulares|rastreio\/(teste|rotas))\b|^\/equipe\/api\/rastreio\/rotas\b/.test(req.path) ? jsonContabilidade(req, res, next) : jsonPequeno(req, res, next)));

  const publicDir = path.join(config.ROOT, 'public');
  // Leitor de QR para quem não tem um no navegador (iPhone). Vem do próprio site.
  const zx = path.join(__dirname, '..', 'node_modules', 'zxing-wasm');
  app.get('/vendor/zxing.js', (req, res) => res.set('Cache-Control', 'public, max-age=604800').sendFile(path.join(zx, 'dist/iife/reader/index.js')));
  app.get('/vendor/zxing.wasm', (req, res) => res.set('Cache-Control', 'public, max-age=604800').type('application/wasm').sendFile(path.join(zx, 'dist/reader/zxing_reader.wasm')));
  app.get('/vendor/jsqr.js', (req, res) => res.set('Cache-Control', 'public, max-age=604800').sendFile(require.resolve('jsqr/dist/jsQR.js')));

  // Painel do ponto (aba Ponto do admin) e aba Contabilidade: falam direto com o Firebase
  // do Ponto GoBox e abrem dentro do painel (iframe da mesma origem).
  app.use(['/admin/ponto', '/admin/contabilidade'], (req, res, next) => {
    // Só abrem para quem já entrou no painel.
    if (!auth.isAuthenticated(db, req)) {
      if (req.method === 'GET' && /\.html?$|\/$/.test(req.path)) return res.redirect(302, '/admin/');
      return res.status(401).type('text').send('Entre no painel primeiro.');
    }
    res.set('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      "script-src 'self' https://www.gstatic.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data:",
      "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://www.gstatic.com",
      "frame-src 'self' https://*.firebaseapp.com",
      "frame-ancestors 'self'",
      "form-action 'self'",
      "base-uri 'self'",
      "object-src 'none'"
    ].join('; '));
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  // Registra quando o app baixa a tela nova (para saber se a atualização chegou ao celular).
  app.get('/app/tela.html', (req, res, next) => { const ua = String(req.headers['user-agent'] || ''); if (/^GoBoxEntregador\/\d+$/.test(ua)) console.log(`[app] ${ua} baixou a tela ${String(req.query.v || '').replace(/\W/g, '').slice(0, 12)}`); const t = app.locals.rastreio.telaPorHash(String(req.query.v || '')); if (t) return res.set('Cache-Control', 'no-store').type('html').send(t); next(); });

  // Monitoramento: só com a sessão do painel; o mapa vem do OpenStreetMap (que exige saber de qual site veio o pedido).
  // A equipe usa a mesma tela em /equipe/entregadores/, com o login dela e só o dia de hoje.
  app.use(['/admin/monitoramento', '/equipe/entregadores'], (req, res, next) => {
    const daEquipe = req.baseUrl === '/equipe/entregadores';
    if (daEquipe) { if (!equipe.logado(db, req)) return req.method === 'GET' && /\.html?$|\/$/.test(req.path) ? res.redirect(302, '/equipe/') : res.status(401).type('text').send('Entre primeiro.'); }
    else if (!auth.isAuthenticated(db, req)) return req.method === 'GET' && /\.html?$|\/$/.test(req.path) ? res.redirect(302, '/admin/') : res.status(401).type('text').send('Entre no painel primeiro.');
    res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; connect-src 'self' wss://${String(req.headers.host || '').replace(/[^\w.:-]/g, '')}; frame-ancestors 'self'; form-action 'self'; base-uri 'self'; object-src 'none'`);
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    return next();
  });
  app.use('/equipe/entregadores', express.static(path.join(config.ROOT, 'public', 'admin', 'monitoramento'), { maxAge: 0 }));

  // ---------------- Extensão do Edge ----------------
  // A extensão roda no navegador do administrador, lê as listas dos portais
  // abertos (com a sessão dele) e envia SÓ os códigos para cá, com uma chave.
  const extensaoLimiter = rateLimit({
    windowMs: 60_000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ erro: 'Muitas sincronizações seguidas.' })
  });
  const exigirChaveExtensao = (req, res, next) => {
    const h = String(req.headers.authorization || '');
    const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
    if (!token || !extensao.verificarChave(db, token)) {
      return res.status(401).json({ erro: 'Chave da extensão inválida. Gere uma nova no painel (Configurações).' });
    }
    res.set('Cache-Control', 'no-store');
    return next();
  };

  app.get('/api/extensao/status', extensaoLimiter, exigirChaveExtensao, (req, res) => {
    res.json({ ok: true, fontes: allSourceStatus(db).map((f) => ({ id: f.id, nome: f.name, situacao: f.state, ultima: f.lastSuccessAt })) });
  });

  // Último envio de cada empresa (só a "assinatura" de cada pacote), para pular o que não mudou.
  const ultimoEnvio = new Map();

  // Registro simples dos envios da extensão (sem dados de clientes), para diagnóstico.
  app.use('/api/extensao/', (req, res, next) => {
    const t0 = Date.now();
    res.on('finish', () => {
      const tam = req.headers['content-length'] || 0;
      const extra = res.locals.diag ? ` ${res.locals.diag}` : '';
      const fonte = req.body && typeof req.body.fonte === 'string' ? ` ${req.body.fonte.slice(0, 12)}` : '';
      console.log(`[extensão] ${req.method} ${req.path}${fonte} -> ${res.statusCode} (${tam} bytes, ${Date.now() - t0} ms)${extra}`);
    });
    next();
  });

  app.post('/api/extensao/sincronizar', extensaoLimiter, exigirChaveExtensao,
    express.json({ limit: '8mb' }), (req, res) => {
      const b = req.body || {};
      const fonte = String(b.fonte || '');
      if (!isSource(fonte)) return res.status(400).json({ erro: 'Empresa desconhecida.' });
      if (b.erro) {
        // A extensão avisa quando não conseguiu ler (ex.: sessão expirada no portal).
        recordFailure(db, { sourceId: fonte, origin: 'extensao', label: 'extensão do Edge', message: String(b.erro).slice(0, 200) });
        res.locals.diag = `erro informado pela extensão: ${String(b.erro).slice(0, 120)}`;
        return res.json({ situacao: 'falhou' });
      }
      // Formato novo: `pacotes` [{codigo, situacao, rotulo, tipo, recebidoEm, saidaEm}] + `modo`.
      // Formato antigo: `codigos` [string] (só presença, modo estoque).
      const lista = Array.isArray(b.pacotes) ? b.pacotes : (Array.isArray(b.codigos) ? b.codigos : null);
      if (!lista || lista.length > 150_000) {
        return res.status(400).json({ erro: 'Lista de códigos inválida.' });
      }
      let codigos = new Map();
      for (const item of lista) {
        const bruto = item && typeof item === 'object' ? item.codigo : item;
        const n = normalizeCode(typeof bruto === 'string' || typeof bruto === 'number' ? bruto : '');
        if (!n || !isAcceptableQuery(n)) continue;
        if (item && typeof item === 'object') {
          codigos.set(n, {
            situacao: item.situacao, rotulo: item.rotulo, tipo: item.tipo,
            recebidoEm: item.recebidoEm, saidaEm: item.saidaEm,
            idFonte: typeof item.idFonte === 'string' && item.idFonte.length <= 64 ? item.idFonte : null,
            volume: item.volume
          });
        } else {
          codigos.set(n, null);
        }
      }
      // Mercado Livre: acumulado oficial da quinzena (tela "Recebimento estimado").
      if (fonte === 'ml' && b.financeiro) {
        try { financeiro.salvarOficialMl(db, b.financeiro); } catch { /* formato inesperado: ignora */ }
      }
      // Shopee: total expedido e retiradas do mês, direto do portal.
      if (fonte === 'shopee' && b.financeiro) {
        try { financeiro.salvarTotaisShopee(db, b.financeiro); } catch { /* formato inesperado: ignora */ }
      }
      // Confere com a lista completa do portal: fecha o que consta aqui e não existe mais lá.
      if (Array.isArray(b.conferencia)) {
        try { const c = require('./conferencia').conciliar(db, fonte, b.conferencia, Date.now(), new Set(codigos.keys())); if (c.fechados) console.log(`[conferência] ${fonte}: ${c.fechados} pacote(s) que já não estavam no portal foram fechados`); }
        catch (e) { console.warn('[conferência]', fonte, e.message); }
      }
      const modo = b.modo === 'eventos' ? 'eventos' : 'estoque';
      const recebidos = codigos.size;
      // Modo eventos: grava só o que mudou (evita travar o servidor com ~40 mil pacotes iguais).
      // 1º filtro: compara com o último envio guardado na memória (rápido, sem ler o banco).
      // 2º filtro (após reiniciar, sem memória): compara com o banco.
      let assinaturas = null;
      if (modo === 'eventos') {
        const anterior = ultimoEnvio.get(fonte);
        assinaturas = new Map();
        const mudou = new Map();
        for (const [code, v] of codigos) {
          const sig = v ? `${v.situacao}|${v.rotulo}|${v.tipo}|${v.volume}|${v.recebidoEm}|${v.saidaEm}|${v.idFonte}` : '';
          assinaturas.set(code, sig);
          if (!anterior || anterior.get(code) !== sig) mudou.set(code, v);
        }
        codigos = anterior ? mudou : filtrarInalterados(db, fonte, mudou);
      }
      res.locals.diag = `recebidos ${recebidos}, alterados ${codigos.size}`;
      const prep = prepareFromCodes(db, { sourceId: fonte, codes: codigos, origin: 'extensao', label: 'extensão do Edge', modo });
      if (needsConfirmation(prep)) {
        // Proteção contra lista incompleta: muitos pacotes sumindo de uma vez esperam confirmação.
        // Mas se a extensão mandou a MESMA lista menor 3 vezes seguidas (em até 90 min), ela é real:
        // aplica sozinho, para a empresa não ficar dias sem atualizar esperando um clique.
        const anteriores = db.prepare(`SELECT id, codes_valid FROM imports
          WHERE source = ? AND origin = 'extensao' AND status = 'aguardando_confirmacao' AND id <> ? AND started_at >= ?
          ORDER BY id DESC LIMIT 2`).all(fonte, prep.importId, new Date(Date.now() - 90 * 60_000).toISOString());
        const parecido = (n) => prep.codesValid > 0 && Math.abs(n - prep.codesValid) <= Math.max(3, prep.codesValid * 0.03);
        if (!(anteriores.length === 2 && anteriores.every((a) => parecido(a.codes_valid)))) {
          res.locals.diag = `${res.locals.diag || ''} · aguardando confirmação (${prep.toDeactivate} sairiam de ${prep.activeNow})`;
          return res.json({ situacao: 'aguardando_confirmacao', codigos: codigos.size, removidos: prep.toDeactivate });
        }
        console.log(`[extensão] ${fonte}: lista menor confirmada 3 vezes seguidas — aplicando sozinho (${prep.toDeactivate} saíram)`);
      }
      // Pendências antigas desta empresa ficam superadas por esta lista.
      db.prepare("UPDATE imports SET status = 'cancelada', finished_at = ? WHERE source = ? AND status = 'aguardando_confirmacao' AND id <> ?")
        .run(new Date().toISOString(), fonte, prep.importId);
      db.prepare("DELETE FROM import_rows WHERE import_id IN (SELECT id FROM imports WHERE source = ? AND status = 'cancelada')").run(fonte);
      applyImport(db, prep.importId);
      if (assinaturas) ultimoEnvio.set(fonte, assinaturas);
      return res.json({ situacao: 'sucesso', codigos: recebidos, alterados: codigos.size, novos: prep.toInsert, removidos: prep.toDeactivate });
    });

  // Sacas do Mercado Livre (tela "Entrada de unidades"): a extensão manda os envios do dia.
  app.post('/api/extensao/sacas', extensaoLimiter, exigirChaveExtensao, express.json({ limit: '256kb' }), (req, res) => {
    const lista = req.body && req.body.envios;
    if (!Array.isArray(lista)) return res.status(400).json({ erro: 'Lista de envios inválida.' });
    res.json(sacas.registrar(db, lista));
  });

  // Ponto: saída automática para quem esqueceu de bater a saída (roda a cada 30 min no S23).
  try { const ps = require('./ponto-saida').criar({ config, dataDir: config.DATA_DIR }); app.locals.pontoSaida = ps; if (process.env.PONTO_SAIDA_AUTO === '1') ps.ligar(); } catch (e) { console.error('[ponto] saída automática', e.message); }

  // Rotas dos motoristas (Monitoramento de entregas do ML), lidas pela extensão no S23.
  const rotasMl = require('./rotas-ml');
  // Pacotes para ter atenção (parados ou com problema), lidos dos portais pela extensão.
  app.post('/api/extensao/atencao', extensaoLimiter, exigirChaveExtensao, express.json({ limit: '1mb' }), (req, res) => {
    if (req.body && req.body.erro) { console.error(`[atencao] ${req.body.fonte}: erro na extensão: ${String(req.body.erro).slice(0, 200)}`); return res.json({ ok: false }); }
    try { const r = require('./atencao').registrar(db, req.body || {}); console.log(`[atencao] ${r.fonte}: ${r.itens} pacote(s)`); res.json(r); }
    catch (e) { res.status(e.status || 500).json({ erro: e.message }); }
  });
  // Loja que deixou cada pacote (Shopee e Correios), para o relatório por cliente do painel.
  app.post('/api/extensao/remetentes', extensaoLimiter, exigirChaveExtensao, express.json({ limit: '1mb' }), (req, res) => {
    try { const r = require('./clientes').registrar(db, req.body || {}); if (r.itens > 50) console.log(`[remetentes] ${r.fonte}: ${r.itens} pacote(s)`); res.json(r); }
    catch (e) { console.error('[remetentes] erro', e.message); res.status(e.status || 500).json({ erro: e.message }); }
  });
  app.post('/api/extensao/rotas', extensaoLimiter, exigirChaveExtensao, express.json({ limit: '512kb' }), (req, res) => {
    try { const r = rotasMl.registrar(db, req.body || {}); console.log(`[rotas-ml] ${r.rotas} rota(s), ${r.unidades} pacote(s)`); app.locals.rastreio.avisarTodos(); res.json(r); }
    catch (e) { console.error('[rotas-ml] erro', e.message); res.status(e.status || 500).json({ erro: e.message }); }
  });
  setInterval(() => {
    if (!require('./site').deliveriesLigados(db)) return;
    try { rotasMl.avisoDiario(db, config.DATA_DIR); rotasMl.relatorioSemanal(db, config.DATA_DIR); } catch (e) { console.error('[rotas-ml] aviso', e.message); }
  }, 5 * 60_000).unref();

  // Diagnóstico: formato (sem dados de clientes) das respostas do Monitoramento de entregas do ML.
  app.post('/api/extensao/diagnostico', extensaoLimiter, exigirChaveExtensao, express.json({ limit: '256kb' }), (req, res) => {
    const a = req.body && req.body.amostra;
    if (!a || typeof a.caminho !== 'string') return res.status(400).json({ erro: 'Amostra inválida.' });
    const fs = require('node:fs'); const arq = path.join(config.DATA_DIR, 'diagnostico-ml.json');
    let lista = []; try { lista = JSON.parse(fs.readFileSync(arq, 'utf8')); } catch { /* novo */ }
    lista = lista.filter((x) => x.caminho !== a.caminho).concat([{ caminho: a.caminho.slice(0, 300), em: a.em, corpo: a.corpo }]).slice(-30);
    fs.writeFileSync(arq, JSON.stringify(lista, null, 1));
    res.json({ ok: true });
  });

  // Entregas desligadas em Configurações: os links dos motoristas, a devolução pelo link, o cadastro e o app de rota param de aceitar.
  const DOS_ENTREGADORES = /^\/(rota|devolver|api\/rota|api\/devolver|api\/rastreio|api\/entregadores)(\/|$)/;
  app.use((req, res, next) => {
    if (!DOS_ENTREGADORES.test(req.path) || require('./site').deliveriesLigados(db)) return next();
    const aviso = 'As entregas da GoBox estão pausadas no momento.';
    res.set('Cache-Control', 'no-store').status(410);
    if (req.path.startsWith('/api/')) return res.json({ erro: aviso });
    return res.type('html').send(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GoBox</title><body style="font:18px/1.5 system-ui,sans-serif;color:#001866;display:grid;place-items:center;min-height:90vh;margin:0;padding:24px;text-align:center"><div><h1 style="font-size:26px">Entregas pausadas</h1><p>${aviso} Dúvidas? Fale com a agência.</p></div></body></html>`);
  });

  // Monitoramento dos entregadores (GPS do app GoBox Entregador).
  const rastreio = require('./rastreio').criar({ db, config }); app.locals.rastreio = rastreio;
  const parearLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, handler: (req, res) => res.status(429).json({ erro: 'Muitas tentativas. Aguarde 15 minutos.' }) });
  // Celulares da agência (app GoBox Celular, src/celulares.js).
  const aplicativosApp = require('./aplicativos');
  const celulares = require('./celulares').criar({ db, publicDir, ponto: { versao: () => aplicativosApp.versaoPonto(), get url() { return aplicativosApp.enderecoPonto(); } } });
  // Até ter o código da agência nos Correios, tenta ler do navegador do servidor (que já está logado lá).
  const buscarMcu = async () => { if (celulares.temMcu()) return; try { const v = await require('./mcu-correios').lerDoServidor(); if (v) { celulares.guardarMcu(v); console.log('[celulares] código dos Correios lido do servidor'); } } catch { /* navegador fechado: tenta depois */ } };
  if (process.env.NODE_ENV !== 'test') { setTimeout(buscarMcu, 15_000).unref(); setInterval(buscarMcu, 5 * 60_000).unref(); }
  const celRota = (fn) => async (req, res) => { res.set('Cache-Control', 'no-store'); try { const x = await fn(req); if (x && x.celulares) { x.igual = Boolean(x.marca) && x.marca === require('./notebook').marcaDe(config); delete x.marca; } res.json(x); } catch (e) { if (!e.status) console.error('[celulares]', e.message); res.status(e.status || 500).json({ erro: e.status ? e.message : 'Não deu certo agora. Tente de novo.' }); } };
  app.post('/celular/api/parear', parearLimiter, celRota((req) => celulares.parear(req.body || {})));
  app.post('/celular/api/ponto', rateLimit({ windowMs: 60_000, limit: 20, legacyHeaders: false }), celRota((req) => { const c = celulares.doToken((req.body || {}).token, true); return pontoAcesso.acessoCelular(c.id, c.nome); }));
  app.post('/celular/api/equipe', rateLimit({ windowMs: 60_000, limit: 60, legacyHeaders: false }), celRota((req) => equipe.sessaoDoCelular(db, config, celulares.doToken((req.body || {}).token), (req.body || {}).atual)));
  // Login de um portal caiu num aparelho da agência: ele pede a senha guardada, ou conta se entrou com ela.
  const pedirSenha = (quem, b) => { const id = String(b.id || ''); if (b.entrou || b.falhou) { portaisSenhas.contar(id, quem, b); return { ok: true }; } return portaisSenhas.entregar(id, quem); };
  const portalLimiter = rateLimit({ windowMs: 10 * 60_000, limit: 40, legacyHeaders: false });
  app.post('/celular/api/portal', portalLimiter, celRota((req) => { const b = req.body || {}; return pedirSenha(celulares.doPortal(b.token, b.id), b); }));
  app.post('/notebook/api/portal', portalLimiter, celRota((req) => { const b = req.body || {}; return pedirSenha(require('./notebook').doPasse(db, b.passe), b); }));
  app.post('/celular/api/sinal', rateLimit({ windowMs: 60_000, limit: 120, legacyHeaders: false }), express.json({ limit: '128kb' }), celRota((req) => celulares.sinal(req.body || {})));
  app.post('/api/rastreio/parear', parearLimiter, (req, res) => { res.set('Cache-Control', 'no-store'); try { res.json(rastreio.parear(req.body && req.body.codigo)); } catch (e) { res.status(e.status || 400).json({ erro: e.message }); } });

  // Robô do WhatsApp: pega o próximo aviso pronto para o grupo e depois confirma se saiu.
  // Usa a mesma chave da extensão.
  app.post('/api/sacas/proximo', extensaoLimiter, exigirChaveExtensao, (req, res) => {
    const aviso = sacas.reservarProximo(db);
    if (!aviso) return res.status(204).end();
    res.json(aviso);
  });
  app.post('/api/sacas/avisos/:id/resultado', extensaoLimiter, exigirChaveExtensao, (req, res) => {
    const b = req.body || {};
    const a = sacas.confirmar(db, String(req.params.id), { ok: b.ok === true, erro: b.erro });
    if (!a) return res.status(404).json({ erro: 'Aviso não encontrado.' });
    res.json({ situacao: a.situacao });
  });

  // Achadinhos do Dia: o robô pergunta se é hora de postar uma oferta no grupo e depois confirma.
  const roboNumeros = require('./robo-numeros'); const robos = require('./robos');
  const achadinhos = require('./achadinhos');
  const achRobo = process.env.NODE_ENV === 'test' ? null : achadinhos.iniciar({ db, dataDir: config.DATA_DIR });
  const avisoEquipe = require('./aviso-equipe');
  app.post('/api/aviso-equipe/proximo', extensaoLimiter, exigirChaveExtensao, (req, res) => {
    const o = avisoEquipe.proximo(db);
    if (!o) return res.status(204).end();
    res.json(o);
  });
  app.post('/api/aviso-equipe/resultado', extensaoLimiter, exigirChaveExtensao, express.json(), (req, res) => {
    const b = req.body || {};
    res.json(avisoEquipe.resultado(db, String(b.id || ''), { ok: b.ok === true, erro: b.erro }));
  });
  app.post('/api/achadinhos/proximo', extensaoLimiter, exigirChaveExtensao, (req, res) => {
    const o = achadinhos.proximo(db);
    if (!o) return res.status(204).end();
    res.json(o);
  });
  app.post('/api/achadinhos/resultado', extensaoLimiter, exigirChaveExtensao, express.json(), (req, res) => {
    const b = req.body || {};
    res.json(achadinhos.resultado(db, String(b.chave || ''), { ok: b.ok === true, erro: b.erro, ritmo: roboNumeros.ritmo(config.DATA_DIR) }));
  });
  // Robô do WhatsApp (roda no mesmo celular): resposta automática ao cliente, só com dados públicos.
  app.post('/api/robo/responder', extensaoLimiter, exigirChaveExtensao, async (req, res) => {
    const b = req.body || {}; const robo = b.robo ? robos.um(config.DATA_DIR, String(b.robo)) : null; if (b.robo && !robo) return res.status(404).json({ erro: 'Esse robô não existe mais.' });
    try { res.json(await require('./atendimento').responder(db, { ...b, robo }, { dataDir: config.DATA_DIR })); }
    catch (e) { console.error('[robô]', e && e.message); res.status(e.status || 502).json({ erro: e.message }); }
  });

  // Áudio de cliente vira texto (o áudio não fica guardado).
  app.post('/api/robo/ouvir', extensaoLimiter, exigirChaveExtensao, express.raw({ type: 'application/octet-stream', limit: '8mb' }), async (req, res) => {
    try { res.json(await require('./assistente').transcrever(req.body, { tipo: req.get('x-tipo-audio'), cliente: true })); }
    catch (e) { res.status(e.status || 502).json({ erro: e.message }); }
  });

  // O botão de WhatsApp do site acompanha o número que responde os clientes.
  app.post('/api/robo/numero-do-site', extensaoLimiter, exigirChaveExtensao, (req, res) => {
    const novo = roboNumeros.completo((req.body || {}).numero); if (!novo) return res.status(400).json({ erro: 'Número inválido.' });
    const antes = site.ajustes(db).whatsapp; if (roboNumeros.mesmoNumero(antes.numero, novo)) return res.json({ ok: true, mudou: false });
    site.salvar(db, { whatsapp: { ...antes, numero: novo } }); return res.json({ ok: true, mudou: true });
  });

  // Robô do Direct do Instagram (webhook da Meta, pelo ngrok do S23).
  const instagram = require('./instagram').criar({ db, dataDir: config.DATA_DIR });
  app.locals.instagram = instagram;
  app.get('/webhook/gobox-instagram', (req, res) => {
    const c = instagram.verificar(req.query || {});
    if (c === null) return res.status(403).send('erro');
    res.type('text').send(c);
  });
  app.post('/webhook/gobox-instagram', extensaoLimiter, express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
    if (!instagram.assinaturaOk(raw, req.get('x-hub-signature-256'))) return res.sendStatus(403);
    res.sendStatus(200); // a Meta quer resposta rápida; o atendimento roda depois
    let body = {};
    try { body = JSON.parse(raw.toString('utf8')); } catch { return; }
    instagram.receber(body).catch((e) => console.error('[instagram]', e.message));
  });
  setInterval(() => instagram.renovar().catch(() => {}), 3600_000).unref();
  setTimeout(() => instagram.renovar().catch(() => {}), 60_000).unref();

  // Lojas da Shopee (API oficial): retorno da autorização da loja. Passa pelo ngrok fixo (/shopee/...).
  const shopeeCentral = require('./shopee-central').criar({ pasta: config.DATA_DIR ? require('path').join(config.DATA_DIR, 'shopee-sessoes') : null });
  const lojasShopee = require('./lojas-shopee').criar({ dataDir: config.DATA_DIR, central: process.env.NODE_ENV === 'test' ? null : shopeeCentral });
  app.locals.lojasShopee = lojasShopee;
  app.get('/shopee/callback', async (req, res) => {
    try {
      if (!req.query.code || !req.query.shop_id) return res.status(400).send('Autorização incompleta.');
      const l = await lojasShopee.concluirConexao(String(req.query.code), String(req.query.shop_id));
      res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
      res.type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Loja conectada</title><body style="font-family:system-ui;padding:32px;text-align:center"><h1>✅ Loja conectada</h1><p>${String(l.nome).replace(/[<>&"]/g, '')} já aparece no SERVIDOR_GEYSSON, em Lojas Shopee.</p><p><a id="v" href="http://127.0.0.1:3010/#lojas" style="display:inline-block;padding:14px 22px;border-radius:14px;background:#001866;color:#fff;text-decoration:none;font-weight:600">Voltar para as lojas</a></p><p style="color:#667">No computador, pode fechar esta página.</p></body>`);
    } catch (e) {
      console.error('[lojas-shopee] conectar', e.message);
      res.status(502).type('text').send('Não deu para conectar a loja: ' + e.message);
    }
  });
  setInterval(() => lojasShopee.ciclo().catch(() => {}), 10 * 60_000).unref();
  setTimeout(() => lojasShopee.ciclo().catch(() => {}), 90_000).unref();
  // Vendas novas nas lojas → aviso no celular (ntfy), a cada 3 minutos.
  setInterval(() => lojasShopee.vendas().catch(() => {}), 3 * 60_000).unref();
  setTimeout(() => lojasShopee.vendas().catch(() => {}), 60_000).unref();

  // Verificação de funcionamento (usada pela hospedagem e pelo "manter acordado").
  // pontoSeguro: true quando o Ponto entra com token temporário (sem a senha ir ao navegador).
  // Endereço fixo do site (links de entregador, relatórios, robôs).
  app.get('/api/endereco', (req, res) => res.json({ fixo: String(process.env.SITE_FIXO || process.env.SITE_PUBLICO || '').replace(/\/$/, '') || null }));

  app.get('/saude', (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ ok: true, pontoSeguro: pontoAcesso.seguro }); });

  // Horário da última atualização bem-sucedida (qualquer empresa), para a página pública.
  const ultimaStmt = db.prepare("SELECT MAX(finished_at) AS em FROM imports WHERE status = 'sucesso'");
  app.get('/api/atualizacao', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ultimaAtualizacao: ultimaStmt.get().em || null });
  });

  // ---------------- Consulta pública ----------------
  const publicLimiter = rateLimit({
    windowMs: 60_000,
    limit: config.PUBLIC_RATE_PER_MINUTE,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ erro: 'Muitas consultas seguidas. Aguarde um minuto e tente de novo.' })
  });

  // O mesmo código pode aparecer em mais de uma lista; vale o registro mais recente.
  const findStmt = db.prepare(
    `SELECT situacao, rotulo, tipo, recebido_em, saida_em, first_seen_at, active
     FROM packages WHERE code = ? ORDER BY active DESC, last_updated_at DESC LIMIT 1`
  );

  // Contador de acessos (sem guardar IP, código consultado ou dados do visitante).
  const acessos = require('./acessos').criar(db);
  const quem = (req) => ({ ip: req.ip, navegador: req.get('user-agent') });
  const contar = (fn) => { try { fn(); } catch (e) { console.warn(`[acessos] não contei: ${e.message}`); } };
  app.post('/api/visita', publicLimiter, (req, res) => {
    res.set('Cache-Control', 'no-store');
    contar(() => acessos.visita(quem(req)));
    res.status(204).end();
  });

  app.post('/api/consulta', publicLimiter, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const raw = req.body && typeof req.body.codigo === 'string' ? req.body.codigo : '';
    const code = normalizeCode(raw);
    if (!code) return res.status(400).json({ erro: 'Digite um código para consultar.' });
    // Correspondência exata após a normalização. Só a situação do próprio pacote é
    // devolvida: nenhum nome, telefone, endereço, empresa ou outro código.
    const p = isAcceptableQuery(code) ? findStmt.get(code) : null;
    contar(() => acessos.consulta({ encontrado: Boolean(p), ...quem(req) }));
    if (!p) return res.json({ encontrado: false });
    const situacao = p.situacao || (p.active ? 'na_agencia' : 'saiu');
    return res.json({
      encontrado: true,
      situacao,
      status: p.rotulo || null,
      tipo: p.tipo === 'retirada' ? 'retirada' : (p.tipo ? 'envio' : null),
      recebidoEm: p.recebido_em || p.first_seen_at || null,
      saidaEm: situacao === 'na_agencia' ? null : (p.saida_em || null)
    });
  });

  // Situação pública das fontes (só nome, estado e hora da última atualização),
  // mostrada abaixo da busca na página de consulta.
  app.get('/api/status', publicLimiter, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
      fontes: allSourceStatus(db).map((f) => ({ id: f.id, nome: f.name, situacao: f.state, ultima: f.lastSuccessAt }))
    });
  });

  // ---------------- Rota dos entregadores (link pessoal) ----------------
  const rotaLimiter = rateLimit({
    windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ erro: 'Muitas tentativas seguidas. Aguarde um minuto.' })
  });
  const rotaJson = (fn) => (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(fn(req)); } catch (e) { res.status(e.status || 400).json({ erro: e.message }); }
  };
  app.get('/rota/:token', rotaLimiter, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('X-Robots-Tag', 'noindex');
    res.sendFile(path.join(publicDir, 'rota-app', 'index.html'));
  });
  app.get('/api/rota/:token', rotaLimiter, rotaJson((req) => {
    const d = entregas.painelEntregador(db, String(req.params.token));
    try { d.ml = require('./rotas-ml').paraMotorista(db, entregas.pessoaDoToken(db, String(req.params.token))); } catch { d.ml = null; }
    if (d.ml) { try { d.devolucao = require('./devolucoes').doMotorista(db, d.ml.motorista); } catch { d.devolucao = null; } }
    try { d.devolver = caminhoDevolver(); } catch { d.devolver = null; }
    return d;
  }));
  // O motorista informa só a quantidade de insucessos do dia (o resto vem do ML).
  app.post('/api/rota/:token/insucessos', rotaLimiter, auth.sameOrigin, rotaJson((req) => {
    const p = entregas.pessoaDoToken(db, String(req.params.token));
    const ml = require('./rotas-ml');
    const info = ml.paraMotorista(db, p);
    if (!info) throw Object.assign(new Error('Seu nome ainda não apareceu nas rotas do Mercado Livre de hoje.'), { status: 409 });
    ml.informarInsucessos(db, info.dia, info.motorista, (req.body || {}).quantidade);
    const d = entregas.painelEntregador(db, String(req.params.token)); d.ml = ml.paraMotorista(db, p); return d;
  }));
  // Devolver é na página nova (QR do Mercado Livre e depois os pacotes). Aqui fica só o caminho e o QR para abrir em outro celular.
  const caminhoDevolver = () => { const c = require('./autodevolucao').config(db); return c.ativo ? `/devolver/${c.token}` : null; };
  const qrDevolver = (confere) => async (req, res) => {
    try {
      const c = caminhoDevolver(); if (!c) return res.status(404).end(); confere(String(req.params.token));
      const site = String(process.env.SITE_FIXO || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
      res.set('Cache-Control', 'no-store').type('image/svg+xml').send(await require('qrcode').toString(site + c, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }));
    } catch (e) { res.status(e.status || 500).end(); }
  };
  app.get('/api/rota/:token/qr.svg', rotaLimiter, qrDevolver((t) => entregas.pessoaDoToken(db, t)));
  // Autoatendimento de devolução: um link para todos os entregadores (src/autodevolucao.js).
  const auto = require('./autodevolucao');
  require('./ponte-ml').limparSobras().catch(() => {});
  app.get('/devolver/:token', rotaLimiter, (req, res) => {
    res.set('Cache-Control', 'no-store'); res.set('Referrer-Policy', 'no-referrer'); res.set('X-Robots-Tag', 'noindex');
    res.sendFile(path.join(publicDir, 'equipe', 'devolucao.html'));
  });
  const autoRota = (fn) => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { auto.exigirToken(db, req.params.token); res.json(await fn(req, String(req.get('x-sessao') || ''))); }
    catch (e) { if (!e.status) console.error('[autoatendimento]', e.message); res.status(e.status || 500).json({ erro: e.status ? e.message : 'Não consegui registrar agora. Tente de novo.' }); }
  };
  app.get('/api/devolver/:token', rotaLimiter, autoRota(() => ({ quem: '' })));
  app.get('/api/devolver/:token/qr.svg', rotaLimiter, qrDevolver((t) => auto.exigirToken(db, t)));
  app.get('/api/devolver/:token/estado', rotaLimiter, autoRota((req, s) => auto.estado(db, s)));
  app.post('/api/devolver/:token/entregador', rotaLimiter, auth.sameOrigin, autoRota((req) => auto.entrar(db, (req.body || {}).texto)));
  app.post('/api/devolver/:token/pacote', rotaLimiter, auth.sameOrigin, autoRota((req, s) => auto.pacote(db, s, (req.body || {}).texto)));
  app.post('/api/devolver/:token/terminar', rotaLimiter, auth.sameOrigin, autoRota((req, s) => auto.terminar(db, s)));
  app.delete('/api/devolver/:token/:id', rotaLimiter, auth.sameOrigin, autoRota((req, s) => auto.desfazer(db, s, req.params.id)));
  app.post('/api/rota/:token/pegar', rotaLimiter, auth.sameOrigin, rotaJson((req) => entregas.pegar(db, String(req.params.token), req.body || {})));
  app.post('/api/rota/:token/marcar', rotaLimiter, auth.sameOrigin, rotaJson((req) => entregas.marcar(db, String(req.params.token), req.body || {})));
  app.delete('/api/rota/:token/pacote/:codigo', rotaLimiter, auth.sameOrigin, rotaJson((req) => entregas.remover(db, String(req.params.token), String(req.params.codigo))));

  // ---------------- Cotação de fretes (parceria Azul Cargo) ----------------
  // O cliente vê só o preço final; custo, margem e transporte ficam no servidor.
  const fretesLimiter = rateLimit({
    windowMs: 60_000, limit: 90, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ erro: 'Muitas cotações seguidas. Aguarde um minuto e tente de novo.' })
  });
  const fretesRota = (fn) => (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(fn(req.body || {})); } catch (e) { res.status(400).json({ erro: e.message }); }
  };
  app.post('/api/fretes/cotar', fretesLimiter, fretesRota((b) => fretes.cotar(db, b)));
  app.post('/api/fretes/contratar', fretesLimiter, fretesRota((b) => fretes.contratar(db, b)));

  // ---------------- Ajustes do site (aviso, horário, WhatsApp, abas) ----------------
  app.get('/api/site', publicLimiter, (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.json(site.publico(db));
  });

  // ---------------- Cadastro de entregadores ----------------
  const entregadoresLimiter = rateLimit({
    windowMs: 15 * 60_000, limit: 8, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ erro: 'Muitos envios seguidos. Aguarde alguns minutos.' })
  });
  app.get('/api/entregadores/config', publicLimiter, (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.json(entregadores.configPublica(db));
  });
  app.post('/api/entregadores', entregadoresLimiter, (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!site.publico(db).abas.entregador) return res.status(403).json({ erro: 'Cadastros pausados no momento.' });
    try { res.json(entregadores.cadastrar(db, req.body || {})); } catch (e) { res.status(400).json({ erro: e.message }); }
  });

  // ---------------- Área administrativa ----------------
  const admin = express.Router();
  admin.use(auth.sameOrigin);
  admin.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // O que é do servidor (S23, IA, Achadinhos, lojas, assistente) só atende o site do servidor. Ver src/lados.js.
  admin.use((req, res, next) => {
    if (!lados.separado() || !lados.API_SERVIDOR.test(req.path) || lados.doServidor(req)) return next();
    if (req.method === 'GET' && req.path === '/servidor') { req.soEmpresa = true; return next(); } // o Início mostra portais e WhatsApp
    return res.status(403).json({ erro: 'Isso agora fica no SERVIDOR_GEYSSON.', servidor: lados.endereco() });
  });
  // Diário do assistente: cada alteração que deu certo no painel vira uma linha.
  admin.use((req, res, next) => (auth.isAuthenticated(db, req) ? assistente.middlewareDiario(db)(req, res, next) : next()));

  const loginLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ erro: 'Muitas tentativas de login. Aguarde 15 minutos.' })
  });

  admin.post('/login', loginLimiter, async (req, res) => {
    const { usuario, senha } = req.body || {};
    if (!config.ADMIN_USER || !config.ADMIN_PASSWORD_HASH) {
      return res.status(503).json({ erro: 'Acesso administrativo não configurado no servidor.' });
    }
    if (!escudo.podeTentar(req)) return res.status(429).json({ erro: 'O painel está recebendo muitas tentativas de senha. Entre por um aparelho que você já usou, ou espere 15 minutos.' });
    const ok = await auth.checkCredentials(config, usuario, senha);
    if (!ok) { escudo.errou(req); return res.status(401).json({ erro: 'Usuário ou senha incorretos.' }); }
    auth.createSession(db, config, res, (req.body || {}).noApp === true);
    escudo.entrou(req, res);
    try { require('./notebook').igualar(db, config, senha); } catch (e) { console.error('[notebook]', e.message); } try { celulares.mesmaSenha(senha, require('./notebook').marcaDe(config)); } catch (e) { console.error('[celulares]', e.message); }
    return res.json({ ok: true });
  });

  admin.post('/logout', (req, res) => {
    auth.destroySession(db, config, req, res);
    res.json({ ok: true });
  });

  admin.get('/me', (req, res) => { const autenticado = auth.isAuthenticated(db, req); if (autenticado) auth.renovar(db, config, req, res); res.json({ autenticado }); });

  const requireAdmin = auth.requireAdmin(db);

  // Trocar a senha do administrador (Sistema › Acesso dos funcionários › Minha senha).
  // Pede a senha atual; os outros aparelhos do administrador saem, este continua.
  const senhaPainel = require('./senha-painel').criar({ config });
  admin.post('/minha-senha', requireAdmin, loginLimiter, async (req, res) => {
    const { atual, nova, repetida } = req.body || {};
    try {
      if (!await auth.checkCredentials(config, config.ADMIN_USER, atual)) { escudo.errou(req); return res.status(403).json({ erro: 'A senha atual está errada.' }); }
      await senhaPainel.trocar(nova, repetida);
      try { require('./notebook').igualar(db, config, nova); } catch (e) { console.error('[notebook]', e.message); } try { celulares.mesmaSenha(nova, require('./notebook').marcaDe(config)); } catch (e) { console.error('[celulares]', e.message); }
      db.exec('DELETE FROM sessions');
      auth.createSession(db, config, res);
      console.log('[segurança] senha do administrador trocada pelo painel');
      return res.json({ ok: true });
    } catch (e) { return res.status(e.status || 500).json({ erro: e.status ? e.message : 'Não consegui trocar a senha agora.' }); }
  });

  // Notebooks com GoBox OS: trocar de longe a senha do usuário "adm".
  const nbRota = (fn) => (req, res) => { res.set('Cache-Control', 'no-store'); try { res.json(fn(req)); } catch (e) { res.status(e.status || 500).json({ erro: e.status ? e.message : 'Erro no servidor.' }); } };
  const notebook = require('./notebook');
  admin.post('/notebook', requireAdmin, nbRota((req) => notebook.sinal(db, req.body || {}, 'Administrador')));
  app.post('/notebook/api/sinal', rateLimit({ windowMs: 60_000, limit: 30, legacyHeaders: false }), nbRota((req) => notebook.sinalAssinado(db, config, req.body || {})));
  admin.post('/notebooks/:id/autorizar', requireAdmin, nbRota((req) => { notebook.autorizar(db, req.params.id); return notebook.listar(db, config); }));
  admin.post('/notebooks/:id/imprimir', requireAdmin, nbRota((req) => { notebook.imprimir(db, req.params.id); return notebook.listar(db, config); }));
  admin.get('/notebooks', requireAdmin, nbRota(() => notebook.listar(db, config)));
  // Notebook com a mesma senha do painel: confirma a senha atual e iguala os que faltam.
  admin.post('/notebooks/igualar', requireAdmin, loginLimiter, async (req, res) => {
    const senha = (req.body || {}).senha; if (!await auth.checkCredentials(config, config.ADMIN_USER, senha)) { escudo.errou(req); return res.status(403).json({ erro: 'Essa não é a senha atual do painel.' }); }
    notebook.igualar(db, config, senha); return res.json(notebook.listar(db, config));
  });
  admin.delete('/notebooks/:id', requireAdmin, nbRota((req) => { notebook.excluir(db, req.params.id); return notebook.listar(db, config); }));

  // ---------- Ponto (aba do painel) ----------
  // Entrega o acesso do Ponto GoBox só para quem já entrou no painel, para a aba
  // Ponto fazer o login no Firebase sozinha. Configurado no servidor (PONTO_EMAIL e PONTO_SENHA).
  admin.get('/ponto/acesso', requireAdmin, async (req, res) => {
    if (!pontoAcesso.configurado) return res.status(404).json({ erro: 'Acesso do ponto não configurado no servidor.' });
    res.set('Cache-Control', 'no-store');
    try { res.json(await pontoAcesso.acesso()); } catch { res.status(502).json({ erro: 'Não consegui conectar ao Ponto agora.' }); }
  });

  // ---------- Visão geral ----------
  admin.get('/visao-geral', requireAdmin, (req, res) => {
    const fontes = allSourceStatus(db);
    const naAgencia = db.prepare("SELECT source, COUNT(*) AS n FROM packages WHERE active = 1 AND COALESCE(situacao, 'na_agencia') = 'na_agencia' GROUP BY source").all();
    const porFonte = Object.fromEntries(naAgencia.map((r) => [r.source, r.n]));
    const sac = sacas.resumo(db);
    const ent = entregadores.resumo(db);
    let fin = null; let notas = [];
    try { const f = financeiro.resumo(db); fin = { total: f.total, pacotes: f.pacotes, mes: f.mes }; } catch { fin = null; }
    try { notas = contabilidade.resumoNotas(db).empresas.filter((e) => e.pendentes.length).map((e) => e.nome); } catch { notas = []; }
    res.json({
      pacotes: { total: Object.values(porFonte).reduce((a, b) => a + b, 0), porFonte },
      fontes: fontes.map((f) => ({ id: f.id, nome: f.name, situacao: f.state, ultima: f.lastSuccessAt, pendentes: f.pendingConfirmations })),
      acessos: acessos.resumo({ dias: 1 }).hoje,
      sacas: (() => { const f = sac.avisos.filter((a) => a.situacao === 'falhou'); return { envios: sac.envios.length, envioLigado: Boolean(sac.config.ativo), falhas: f.length, ultimaFalha: f.length ? f[0].id : null }; })(),
      entregadores: ent.contagem,
      faturamento: fin,
      notasParaEmitir: notas,
      senhas: (() => { try { return { trocar: require('./senhas').listar(db, { dataDir: config.DATA_DIR, lado: lados.separado() ? 'empresa' : '' }).resumo.trocar }; } catch { return null; } })(),
      persistencia: req.app.locals.persistenciaAtiva === undefined ? null : req.app.locals.persistenciaAtiva
    });
  });

  // ---------- Servidor (celular S23): status para o painel do celular ----------
  admin.get('/servidor', requireAdmin, async (req, res) => {
    const s = req.soEmpresa ? { servicos: [] } : await require('./servidor').situacao();
    s.fontes = allSourceStatus(db).map((f) => ({
      id: f.id, nome: f.name, situacao: f.state, ultima: f.lastSuccessAt,
      erro: f.lastImport && f.lastImport.status === 'falhou' ? f.lastImport.error_message : null
    }));
    try { s.conferencia = require('./conferencia').situacao(db); } catch { s.conferencia = []; }
    const sac = sacas.resumo(db);
    s.sacas = { envios: sac.envios.length, falhas: sac.avisos.filter((a) => a.situacao === 'falhou').length };
    // Números do dia para a tela inicial do celular.
    const negocio = {};
    try {
      const d = financeiro.diaADia(db);
      const hoje = d.hoje ? d.dias[d.hoje - 1] : null;
      Object.assign(negocio, { ganhoHoje: hoje ? hoje.total : 0, entraramHoje: hoje ? hoje.entraram : 0, mediaDia: d.resumo.mediaDia });
    } catch { /* sem dia a dia */ }
    try { const f = financeiro.resumo(db); Object.assign(negocio, { mes: f.mes, totalMes: f.total, liquidoMes: f.liquido, pacotesMes: f.pacotes }); } catch { /* sem resumo */ }
    try { negocio.naAgencia = db.prepare("SELECT COUNT(*) n FROM packages WHERE active = 1 AND COALESCE(situacao, 'na_agencia') = 'na_agencia'").get().n; } catch { /* sem pacotes */ }
    // Rota de hoje pelo Monitoramento do Mercado Livre (o mesmo que paga os entregadores).
    try { const rs = require('./rotas-ml').conferencia(db, entregas.hoje()).rotas; const t = (k) => rs.reduce((x, r) => x + (r[k] || 0), 0); negocio.rota = { rotas: rs.length, entregues: t('entregues'), falhas: t('falhas'), pendentes: t('pendentes') }; } catch { /* sem rotas */ }
    s.negocio = negocio; try { s.dominio = require('./dominio').situacao(); } catch { s.dominio = null; }
    // Motivo de cada portal (login vencido, sem internet…) e últimos avisos, gravados pelo monitor.
    try { const m = JSON.parse(require('fs').readFileSync(require('path').join(config.DATA_DIR, 'monitor.json'), 'utf8')); s.motivos = m.portais || {}; s.avisos = (m.historico || []).slice(-15).reverse(); } catch { s.motivos = {}; s.avisos = []; }
    s.acoes = require('./servidor-acoes').lista();
    try { s.instagram = app.locals.instagram.situacao(); } catch { s.instagram = null; }
    try { s.lojasShopee = { configurado: app.locals.lojasShopee.configurado(), lojas: app.locals.lojasShopee.lojas() }; } catch { s.lojasShopee = null; }
    try { const r = require('./achadinhos').resumo(db); s.achadinhos = { ativo: r.config.ativo, hoje: r.postadosHoje, fila: Object.values(r.porLoja).reduce((t, l) => t + l.novas, 0), falhou: r.ultimos.length > 0 && !r.ultimos[0].ok }; } catch { s.achadinhos = null; }
    try { s.pedidosPendentes = require('./pedidos').listar(config.DATA_DIR).filter((p) => p.status === 'pendente' || p.status === 'fazendo').length; } catch { s.pedidosPendentes = 0; }
    s.whatsapp = roboNumeros.situacao(config.DATA_DIR);
    if (req.soEmpresa) return res.json({ servicos: [], fontes: s.fontes, motivos: s.motivos, sacas: s.sacas, whatsapp: s.whatsapp });
    return res.json(s);
  });

  admin.get('/conferencia', requireAdmin, (req, res) => res.json(require('./conferencia').situacao(db)));

  // Manual do dono (só logado) e QR para reconectar o WhatsApp do robô.
  app.get('/admin/manual', (req, res) => { res.set('Cache-Control', 'no-store'); if (lados.separado()) return res.redirect(302, `${lados.endereco()}/admin/manual`); if (!auth.isAuthenticated(db, req)) return res.redirect('/admin/#manual'); return res.sendFile(path.join(__dirname, 'manual-dono.html')); });
  // Telas do servidor abertas pelo endereço antigo (avisos, favoritos, widgets): vão para o site dele. O navegador leva junto o que vem depois do #.
  app.get(['/servidor', '/admin/deck.html', ...lados.TELAS_SERVIDOR.map((t) => `/admin/${t}.html`)], (req, res, next) => {
    if (!lados.separado()) return req.path === '/servidor' || req.path === '/admin/deck.html' ? res.redirect(302, '/admin/#inicio') : next();
    return res.set('Cache-Control', 'no-store').redirect(302, `${lados.endereco()}${/\.html$/.test(req.path) && req.path !== '/admin/deck.html' ? req.path : '/'}`);
  });
  // Aba Aplicativos: os apps da GoBox com versão, link e QR.
  admin.get('/aplicativos', requireAdmin, async (req, res) => {
    const base = (require('./servidor').enderecoPublico() || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    try { res.set('Cache-Control', 'no-store').json(await require('./aplicativos').lista({ base, publicDir })); } catch (e) { res.status(500).json({ erro: e.message }); }
  });
  // Números do WhatsApp do robô: o do servidor e o pessoal, QR de cada um e quem faz o quê.
  async function desenharQr(n) { const fs = require('node:fs'); try { const a = path.join(config.DATA_DIR, roboNumeros.arquivos(n).qr); return Date.now() - fs.statSync(a).mtimeMs < 90_000 ? await require('qrcode').toString(fs.readFileSync(a, 'utf8'), { type: 'svg', margin: 2 }) : undefined; } catch { return undefined; } }
  admin.get('/whatsapp', requireAdmin, async (req, res) => {
    res.set('Cache-Control', 'no-store'); const dir = config.DATA_DIR;
    const d = roboNumeros.painel(dir);
    if (req.query.qr) {
      if (d.numeroServidor && !d.servidor.conectado) roboNumeros.pedirQr(dir, 'servidor');
      if (d.empresa.usar && !d.empresa.conectado) roboNumeros.pedirQr(dir, 'empresa');
    }
    for (const n of roboNumeros.NUMEROS) {
      if (d[n].conectado || (n === 'pessoal' && !d.pessoal.ativo)) continue;
      d[n].svg = await desenharQr(n);
    }
    // O QR de um número extra só é gerado enquanto a tela dele está aberta (?robo=id).
    d.robos = roboNumeros.extras(dir); const aberto = d.robos.find((r) => r.id === req.query.robo && !r.conectado); if (aberto) { roboNumeros.pedirQr(dir, aberto.id); aberto.svg = await desenharQr(aberto.id); }
    res.json(d);
  });
  const pedirRobo = async (caminho, corpo) => {
    let r; try { r = await fetch(`http://127.0.0.1:${Number(process.env.ROBO_PORTA || 3901)}${caminho}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.EXTENSAO_CHAVE || ''}` }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(60_000) }); } catch { throw Object.assign(new Error('O robô não respondeu. Toque em Religar o robô e tente de novo.'), { status: 502 }); }
    const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(d.erro || 'O robô não conseguiu.'), { status: 409 });
    return d;
  };
  admin.post('/whatsapp', requireAdmin, async (req, res) => {
    const { acao, funcao, numero, para, valor } = req.body || {}; const dir = config.DATA_DIR;
    try {
      // A empresa pode ser escolhida antes de ler o QR: até lá, o número pessoal segura.
      if (acao === 'passar' && funcao === 'atendimento' && para === 'empresa' && !roboNumeros.painel(dir).empresa.conectado) roboNumeros.salvar(dir, { funcoes: { atendimento: 'empresa' } });
      else if (acao === 'passar') await pedirRobo('/numeros/passar', { funcao: String(funcao || ''), para: para === 'empresa' ? 'empresa' : 'servidor' });
      else if (acao === 'responder-salvos') roboNumeros.salvar(dir, { responderSalvos: valor === true });
      else if (acao === 'voltar') roboNumeros.salvar(dir, { funcoes: { [String(funcao || '')]: 'pessoal' } });
      else if (acao === 'sem-dividir') roboNumeros.salvar(dir, { aquecer: false });
      else if (acao === 'recarreguei') roboNumeros.salvar(dir, { recarga: true });
      else if (acao === 'numero') roboNumeros.salvar(dir, { numeroServidor: numero });
      else if (acao === 'tirar-pessoal') await pedirRobo('/numeros/tirar-pessoal', {});
      else if (acao === 'usar-pessoal') roboNumeros.salvar(dir, { pessoalAtivo: true });
      else if (acao === 'sair' && ['servidor', 'empresa', 'pessoal'].includes(numero)) await pedirRobo('/numeros/sair', { numero, trocar: valor === 'trocar' });
      else return res.status(400).json({ erro: 'Pedido desconhecido.' });
      return res.json(roboNumeros.painel(dir));
    } catch (e) { return res.status(e.status || 500).json({ erro: e.message }); }
  });

  // Robôs que o dono cria e treina (src/robos.js). "gobox" é o do número da empresa.
  const jsonRobo = express.json({ limit: '96kb' });
  const roboRota = (f) => async (req, res) => { res.set('Cache-Control', 'no-store'); try { res.json(await f(req.params.id, req.body || {})); } catch (e) { res.status(e.status || 500).json({ erro: e.message }); } };
  admin.get('/robos/:id', requireAdmin, roboRota((id) => { const r = robos.um(config.DATA_DIR, id); if (!r) throw Object.assign(new Error('Esse robô não existe mais.'), { status: 404 }); return { id: r.id, nome: r.nome, treino: r.treino }; }));
  admin.post('/robos', requireAdmin, jsonRobo, roboRota((_, b) => ({ id: robos.criar(config.DATA_DIR, b).id })));
  admin.put('/robos/:id', requireAdmin, jsonRobo, roboRota((id, b) => { const r = robos.salvar(config.DATA_DIR, id, { nome: b.nome, treino: b.treino, todos: b.todos, ativo: b.ativo }); return { ok: true, ativo: r.ativo, treino: r.treino }; }));
  admin.post('/robos/:id/sair', requireAdmin, jsonRobo, roboRota(async (id, b) => { if (!robos.um(config.DATA_DIR, id) || id === 'gobox') throw Object.assign(new Error('Esse robô não existe mais.'), { status: 404 }); await pedirRobo('/numeros/sair', { numero: id, trocar: b.trocar === true }); return { ok: true }; }));
  admin.delete('/robos/:id', requireAdmin, roboRota(async (id) => { if (!robos.idValido(id)) throw Object.assign(new Error('Robô desconhecido.'), { status: 404 }); await pedirRobo('/robos/apagar', { id }); return { ok: true }; }));
  // Conversa de teste: usa o treino que está na tela, mesmo sem salvar. Ninguém recebe mensagem.
  admin.post('/robos/:id/testar', requireAdmin, jsonRobo, roboRota(async (id, b) => {
    const r = robos.um(config.DATA_DIR, id); if (!r) throw Object.assign(new Error('Esse robô não existe mais.'), { status: 404 });
    const d = await require('./atendimento').responder(db, { mensagem: b.mensagem, historico: b.historico, robo: id === 'gobox' ? null : { nome: String(b.nome || r.nome).slice(0, 40), treino: robos.treinoLimpo(b.treino || r.treino) } }, { treino: b.treino || r.treino }).catch((e) => { throw /^Gemini/.test(e.message) ? Object.assign(new Error('O Gemini está ocupado agora. Tente de novo em um minuto.'), { status: 502 }) : e; });
    return { resposta: d.resposta, humano: d.humano };
  }));

  // Central do servidor: botões prontos, registros e navegador ao vivo.
  const servidorAcoes = require('./servidor-acoes'); const aoVivo = require('./navegador-ao-vivo');
  app.locals.navegadorAoVivo = aoVivo.criar({ db, portais: portaisSenhas });
  const respErro = (res, e) => res.status(e.status || 502).json({ erro: e.message || 'Não deu certo.' });
  admin.post('/servidor/acao', requireAdmin, async (req, res) => { try { res.json(await servidorAcoes.executar(String((req.body || {}).acao || ''))); } catch (e) { respErro(res, e); } });
  admin.get('/servidor/registros/:nome', requireAdmin, (req, res) => { try { res.set('Cache-Control', 'no-store'); res.json(servidorAcoes.registros(String(req.params.nome))); } catch (e) { respErro(res, e); } });
  admin.get('/navegador', requireAdmin, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!aoVivo.liberado(req)) return res.json({ liberado: false, lugares: aoVivo.LUGARES.map(({ id, nome }) => ({ id, nome })) });
    try { res.json({ liberado: true, abas: await aoVivo.abas(), lugares: aoVivo.LUGARES.map(({ id, nome }) => ({ id, nome })) }); } catch { res.status(502).json({ erro: 'O navegador do S23 não respondeu. Toque em “Religar o navegador”.' }); }
  });
  admin.post('/navegador/liberar', requireAdmin, loginLimiter, async (req, res) => {
    // Vindo do site do servidor, a senha já foi conferida lá.
    if (!lados.doServidor(req) && !await auth.checkCredentials(config, config.ADMIN_USER, (req.body || {}).senha)) { escudo.errou(req); return res.status(403).json({ erro: 'Senha incorreta.' }); }
    aoVivo.liberar(req); return res.json({ ok: true });
  });

  // Contas conectadas: tudo que tem login, com trocar, entrar e sair.
  // Cada site mostra as contas do seu lado.
  const listaContas = (req) => {
    const so = (f, p) => { try { return f(); } catch { return p; } };
    const marca = notebook.marcaDe(config); const nbs = so(() => notebook.listar(db, config).notebooks.filter((n) => n.autorizado && !n.igual && !n.pendente), []); const cel = so(() => celulares.listar(), { celulares: [] });
    const falta = [...(nbs.length ? ['notebook'] : []), ...(cel.marca !== marca ? ['celulares da agência'] : []), ...(contas.pontoAutomatico() || !config.PONTO_EMAIL ? [] : ['Ponto'])];
    const servidor = lados.doServidor(req); const area = !lados.separado() ? null : servidor ? 'Meu servidor' : 'Empresa';
    return { unificar: servidor ? [] : falta, grupos: contas.listar({ whatsapp: so(() => ({ ...roboNumeros.painel(config.DATA_DIR), robos: roboNumeros.extras(config.DATA_DIR) }), null), lojas: so(() => app.locals.lojasShopee.lojas(), []), equipe: so(() => equipe.situacao(db), null), openApi: so(() => require('./achadinhos').infoShopee(db), null) }).filter((g) => !area || g.area === area) };
  };
  const contaRota = (fn) => async (req, res) => { res.set('Cache-Control', 'no-store'); try { const x = await fn(req.body || {}); return res.json({ ...listaContas(req), ...(x || {}) }); } catch (e) { if (!e.status) console.error('[contas]', e.message); return res.status(e.status || 500).json({ erro: e.status ? e.message : 'Não deu certo agora. Nada mudou.' }); } };
  admin.get('/contas', requireAdmin, (req, res) => { res.set('Cache-Control', 'no-store'); res.json(listaContas(req)); });
  // Uma senha só: confirma a do painel e deixa notebook e celulares iguais; a do Ponto passa a ser só do servidor.
  admin.post('/contas/unificar', requireAdmin, loginLimiter, async (req, res) => {
    const { senha } = req.body || {}; res.set('Cache-Control', 'no-store');
    if (!await auth.checkCredentials(config, config.ADMIN_USER, senha)) { escudo.errou(req); return res.status(403).json({ erro: 'Essa não é a senha do painel.' }); }
    const avisos = []; notebook.igualar(db, config, senha);
    if (!celulares.mesmaSenha(senha, notebook.marcaDe(config))) avisos.push('Os celulares e o notebook só aceitam senha de 8 ou mais letras sem acento, números e símbolos comuns. Troque a do painel e tente de novo.');
    if (config.PONTO_EMAIL && !contas.pontoAutomatico()) try { await contas.pontoSozinho(); } catch (e) { avisos.push(e.status ? `Ponto: ${e.message}` : 'O Ponto não respondeu agora. Tente de novo depois.'); }
    return res.json({ ...listaContas(req), avisos });
  });
  admin.post('/contas/portal-sair', requireAdmin, contaRota(async (b) => { await aoVivo.sair(String(b.id || '')); portaisSenhas.trocar(String(b.id || '')); }));
  admin.post('/contas/portal-esquecer', requireAdmin, contaRota((b) => portaisSenhas.esquecer(String(b.id || ''))));
  admin.post('/contas/ponto-senha', requireAdmin, loginLimiter, contaRota((b) => contas.senhaPonto(b)));
  admin.post('/contas/ponto-conta', requireAdmin, loginLimiter, contaRota((b) => contas.contaPonto(b)));
  admin.post('/contas/gemini', requireAdmin, contaRota((b) => contas.chaveGemini(b)));
  admin.post('/contas/instagram', requireAdmin, contaRota((b) => app.locals.instagram.trocar(b.chave)));
  admin.post('/contas/instagram-sair', requireAdmin, contaRota(() => app.locals.instagram.sair()));
  admin.post('/contas/avisos-novo', requireAdmin, contaRota(() => { contas.canalNovo(); if (String(process.env.PREFIX || '').includes('com.termux')) require('node:child_process').execFile('pm2', ['restart', 'controle'], { timeout: 30_000 }, () => {}); }));

  // Domínio próprio (src/dominio.js): ligar pede a senha do painel, porque guarda o código do túnel.
  const dominio = require('./dominio');
  if (process.env.NODE_ENV !== 'test') setInterval(() => dominio.vigiar().catch(() => {}), 5 * 60_000).unref();
  const domRota = (fn, senha = true) => async (req, res) => { res.set('Cache-Control', 'no-store'); if (senha && !aoVivo.liberado(req)) return res.status(403).json({ erro: 'Confirme a sua senha.', senha: true }); try { return res.json(await fn(req)); } catch (e) { return respErro(res, e); } };
  admin.get('/dominio', requireAdmin, domRota(() => dominio.situacao(), false));
  admin.post('/dominio', requireAdmin, domRota((req) => dominio.ligar(req.body || {})));
  admin.post('/dominio/autorizar', requireAdmin, domRota(() => dominio.autorizar()));
  admin.post('/dominio/esquecer', requireAdmin, domRota(() => { dominio.esquecer(); return dominio.situacao(); }));
  admin.post('/dominio/conferir', requireAdmin, domRota(() => dominio.conferir(), false));
  admin.post('/dominio/voltar', requireAdmin, domRota(() => dominio.voltar()));

  // Segurança e cópias do banco (na central do servidor).
  const copias = require('./backup-diario');
  admin.get('/seguranca', requireAdmin, (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ ...escudo.situacao(), copias: copias.lista(config.DATA_DIR), liberado: aoVivo.liberado(req) }); });
  admin.post('/seguranca/sair-de-todos', requireAdmin, (req, res) => { console.log('[segurança] saiu de todos os aparelhos, pelo painel'); res.json(escudo.sairDeTodos()); });
  admin.post('/seguranca/copiar', requireAdmin, (req, res) => { try { res.json({ copia: copias.copiar(db, config.DATA_DIR), copias: copias.lista(config.DATA_DIR) }); } catch (e) { res.status(500).json({ erro: `Não consegui copiar: ${e.message}.` }); } });
  admin.get('/seguranca/copia/:nome', requireAdmin, (req, res) => {
    if (!aoVivo.liberado(req)) return res.status(403).json({ erro: 'Confirme a sua senha antes de baixar.' });
    const arq = copias.caminho(config.DATA_DIR, String(req.params.nome)); if (!arq) return res.status(404).json({ erro: 'Cópia não encontrada.' });
    return res.set('Cache-Control', 'no-store').download(arq);
  });

  // ---------- Entregadores ----------
  // ---------- Assistente (conversa por texto ou voz, memória da empresa) ----------
  const assistenteLimiter = rateLimit({
    windowMs: 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ erro: 'Muitas perguntas seguidas. Aguarde um minuto.' })
  });
  admin.post('/assistente/perguntar', requireAdmin, assistenteLimiter, async (req, res) => {
    try { res.json(await assistente.perguntar(db, req.body || {}, { fontes: () => allSourceStatus(db) })); }
    catch (e) {
      console.error('[assistente]', e && e.message);
      const rede = e && (e.name === 'TimeoutError' || /fetch failed|ENOTFOUND|ECONN/i.test(e.message || ''));
      res.status(e.status || 502).json({ erro: rede ? 'O servidor não conseguiu falar com o Gemini (internet do celular?). Tente de novo.' : e.message });
    }
  });
  // Lojas da Shopee (tela /admin/lojas.html)
  const lj = () => app.locals.lojasShopee;
  const retornoShopee = () => process.env.SHOPEE_RETORNO || `${String(process.env.SITE_PUBLICO_IG || 'https://rice-outplayed-flanked.ngrok-free.dev').replace(/\/$/, '')}/shopee/callback`;
  const erroJson = (res, e) => res.status(e.status || (e.codigo ? 502 : 500)).json({ erro: e.message });
  // Avisos no celular (ntfy): mostra o canal só para o dono logado e manda um aviso de teste.
  const canalAvisos = () => { try { return JSON.parse(require('fs').readFileSync(require('path').join(config.DATA_DIR, 'monitor.json'), 'utf8')).topico || ''; } catch { return ''; } };
  admin.get('/avisos', requireAdmin, (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ canal: canalAvisos(), servidor: 'ntfy.sh' }); });
  admin.post('/avisos/teste', requireAdmin, async (req, res) => {
    const canal = canalAvisos();
    if (!canal) return res.status(409).json({ erro: 'O canal de avisos ainda não foi configurado no S23.' });
    try {
      await fetch(`https://ntfy.sh/${encodeURIComponent(canal)}`, { method: 'POST', headers: { Title: '=?UTF-8?B?' + Buffer.from('Teste do S23 — GoBox').toString('base64') + '?=', Tags: 'white_check_mark' }, body: 'Se este aviso chegou, os alertas do servidor vão chegar aqui também.' });
      res.json({ ok: true });
    } catch { res.status(502).json({ erro: 'Não consegui mandar o teste agora.' }); }
  });
  admin.get('/lojas', requireAdmin, (req, res) => res.json({ configurado: lj().configurado(), app: lj().infoApp(), retorno: retornoShopee(), lojas: lj().lojas(), entrando: lj().entrando() }));
  // Central do Vendedor (navegador do S23): ver se há loja logada e abrir o login de uma loja na tela ao vivo.
  admin.post('/lojas/central/verificar', requireAdmin, async (req, res) => { try { res.json({ loja: await lj().verificarCentral(), lojas: lj().lojas() }); } catch (e) { erroJson(res, Object.assign(e, { status: e.status || 409 })); } });
  admin.post('/lojas/entrar', requireAdmin, jsonPequeno, async (req, res) => {
    try { res.json(await lj().entrarCentral(String((req.body || {}).id || '').replace(/[^\w-]/g, ''), (aba, nome) => aoVivo.avisarFim(aba, nome ? `Loja ${nome} conectada.` : ''))); } catch (e) { erroJson(res, Object.assign(e, { status: e.status || 409 })); }
  });
  admin.post('/lojas/app', requireAdmin, (req, res) => { try { res.json({ app: lj().configurarApp(req.body || {}) }); } catch (e) { erroJson(res, e); } });
  admin.get('/lojas/conectar', requireAdmin, (req, res) => {
    if (!lj().configurado()) return res.status(409).json({ erro: 'Falta configurar o app da Shopee (Partner ID e Partner Key) no S23.' });
    res.json({ url: lj().linkConectar(retornoShopee()) });
  });
  admin.get('/lojas/:id/anuncios', requireAdmin, async (req, res) => { try { res.json({ anuncios: await lj().anuncios(req.params.id) }); } catch (e) { erroJson(res, e); } });
  admin.post('/lojas/:id/fila', requireAdmin, jsonPequeno, (req, res) => { try { res.json({ loja: lj().salvarFila(req.params.id, req.body || {}) }); } catch (e) { erroJson(res, e); } });
  admin.post('/lojas/:id/impulsionar', requireAdmin, jsonPequeno, async (req, res) => { try { res.json({ impulsionados: await lj().impulsionarAgora(req.params.id, (req.body || {}).itens) }); } catch (e) { erroJson(res, e); } });
  admin.delete('/lojas/:id', requireAdmin, (req, res) => { lj().remover(req.params.id); res.json({ ok: true }); });

  // Filmes e músicas (Jellyfin no S23), no Wi-Fi da casa. O link público antigo muda quando o túnel reinicia, então lê o atual do log.
  function linkMidia() {
    const fs = require('node:fs');
    const pasta = path.join(process.env.HOME || '', '.pm2', 'logs');
    let url = '';
    try {
      for (const f of fs.readdirSync(pasta).filter((n) => n.startsWith('tunel-midia'))) {
        const m = fs.readFileSync(path.join(pasta, f), 'utf8').match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/g);
        if (m) url = m[m.length - 1];
      }
    } catch { /* sem túnel */ }
    return url;
  }
  admin.get('/midia', requireAdmin, (req, res) => res.json({ link: linkMidia() || null }));
  admin.get('/midia/ir', requireAdmin, async (req, res) => {
    // Endereço fixo: /filmes no próprio site. Sem ele, cai no túnel do Jellyfin (muda a cada reinício).
    const m = await require('./servidor').midia().catch(() => null);
    // No próprio S23, o app dos widgets só abre endereços do aparelho.
    if (m && m.endereco) return res.redirect(/^(127\.0\.0\.1|localhost)$/.test(req.hostname) ? m.endereco.replace(/^http:\/\/[^/:]+/, 'http://127.0.0.1') : m.endereco);
    const u = linkMidia(); if (!u) return res.status(503).send('Servidor de filmes fora do ar.'); res.redirect(u);
  });

  // Pedidos para o Claude (tecla do widget)
  const pedidos = require('./pedidos');
  admin.get('/pedidos', requireAdmin, (req, res) => res.json({ pedidos: pedidos.listar(config.DATA_DIR).slice().reverse() }));
  admin.post('/pedidos', requireAdmin, (req, res) => {
    try { res.json({ pedido: pedidos.criar(config.DATA_DIR, req.body && req.body.texto, req.body && req.body.origem) }); }
    catch (e) { res.status(e.status || 500).json({ erro: e.message }); }
  });
  admin.post('/pedidos/:id', requireAdmin, (req, res) => {
    try { res.json({ pedido: pedidos.atualizar(config.DATA_DIR, req.params.id, req.body || {}) }); }
    catch (e) { res.status(e.status || 500).json({ erro: e.message }); }
  });
  admin.post('/assistente/voz', requireAdmin, assistenteLimiter, async (req, res) => {
    try { res.json(await assistente.falar(req.body || {})); }
    catch (e) { console.error('[assistente] voz:', e && e.message); res.status(e.status || 502).json({ erro: e.message }); }
  });
  admin.post('/assistente/ouvir', requireAdmin, assistenteLimiter, express.raw({ type: 'audio/wav', limit: '2mb' }), async (req, res) => {
    const t0 = Date.now();
    try {
      const r = await assistente.transcrever(req.body); // no registro vai só a medida do som, nunca o que foi dito
      console.log(`[ouvir] ${((req.body.length - 44) / 32000).toFixed(1)} s, volume ${String(req.get('x-volume') || '?').replace(/[^\d.-]/g, '').slice(0, 6)} dB, ${r.texto ? 'entendi' : 'sem fala'} em ${Date.now() - t0} ms`);
      res.json(r);
    } catch (e) { res.status(e.status || 502).json({ erro: e.message }); }
  });
  admin.get('/assistente/audio/:id', requireAdmin, (req, res) => {
    const b = assistente.audio(req.params.id);
    if (!b) return res.status(404).end();
    res.set('Content-Type', 'audio/wav'); res.set('Cache-Control', 'no-store'); res.send(b);
  });
  admin.get('/assistente/memoria', requireAdmin, (req, res) => res.json({ memoria: assistente.memoria(db), diario: assistente.diario(db).slice(-100).reverse(), configurado: Boolean(process.env.GEMINI_API_KEY) }));
  admin.post('/assistente/memoria', requireAdmin, (req, res) => {
    try { res.json({ memoria: assistente.lembrar(db, (req.body || {}).texto) }); } catch (e) { res.status(e.status || 400).json({ erro: e.message }); }
  });
  admin.delete('/assistente/memoria/:id', requireAdmin, (req, res) => {
    try { res.json({ memoria: assistente.esquecer(db, String(req.params.id)) }); } catch (e) { res.status(e.status || 400).json({ erro: e.message }); }
  });

  // ---------- Entregas Delivery (rota, conferência e pagamento semanal) ----------
  const entregasRota = (fn) => (req, res) => {
    try { res.json(fn(req)); } catch (e) { res.status(e.status || 400).json({ erro: e.message }); }
  };
  admin.get('/entregas', requireAdmin, entregasRota((req) => entregas.resumo(db, req.query.semana ? String(req.query.semana) : null)));
  admin.get('/entregas/ml', requireAdmin, entregasRota((req) => require('./rotas-ml').resumo(db, req.query.semana ? String(req.query.semana) : null)));
  const autoAdm = () => { const p = require('./ponte-ml'); const c = require('./autodevolucao').config(db); return { ativo: c.ativo, caminho: `/devolver/${c.token}`, ...p.config(db), diario: p.diario() }; };
  admin.get('/entregas/devolucao', requireAdmin, entregasRota(() => autoAdm()));
  admin.put('/entregas/devolucao', requireAdmin, entregasRota((req) => { const b = req.body || {}; if (b.ativo !== undefined) require('./autodevolucao').ligar(db, b.ativo); if (b.modo !== undefined || b.botaoFinal !== undefined) require('./ponte-ml').configurar(db, b); return autoAdm(); }));
  admin.post('/entregas/devolucao/link', requireAdmin, entregasRota(() => { require('./autodevolucao').trocarLink(db); return autoAdm(); }));
  admin.put('/entregas/ml/config', requireAdmin, entregasRota((req) => require('./rotas-ml').salvarConfigMl(db, req.body || {})));
  admin.put('/entregas/ml/dia', requireAdmin, entregasRota((req) => require('./rotas-ml').editarDia(db, req.body || {})));
  admin.get('/entregas/ml/retorno', requireAdmin, entregasRota(() => require('./rotas-ml').retornoMotoristas(db)));
  admin.post('/entregas/ml/pagar', requireAdmin, entregasRota((req) => require('./rotas-ml').pagar(db, req.body || {})));
  admin.post('/entregas/ml/desfazer-pagamento', requireAdmin, entregasRota((req) => require('./rotas-ml').desfazerPagamento(db, String((req.body || {}).motorista || ''))));
  admin.put('/entregas/ml/ajuste', requireAdmin, entregasRota((req) => require('./rotas-ml').ajustar(db, req.body || {})));
  admin.get('/entregas/ml/conferencia', requireAdmin, entregasRota((req) => require('./rotas-ml').conferencia(db, String(req.query.dia || ''))));
  const rst = app.locals.rastreio;
  admin.get('/celulares', requireAdmin, celRota(() => celulares.listar()));
  admin.post('/celulares', requireAdmin, celRota((req) => celulares.adicionar(req.body || {})));
  admin.post('/celulares/senha', requireAdmin, celRota((req) => celulares.senha(req.body || {})));
  admin.post('/celulares/apagar-sobras', requireAdmin, celRota(() => celulares.apagarSobras()));
  admin.put('/celulares/:id', requireAdmin, celRota((req) => celulares.salvar(req.params.id, req.body || {})));
  admin.post('/celulares/:id/codigo', requireAdmin, celRota((req) => celulares.codigo(req.params.id)));
  admin.post('/celulares/:id/ordem', requireAdmin, celRota((req) => celulares.ordenar(req.params.id, req.body || {})));
  admin.delete('/celulares/:id', requireAdmin, celRota((req) => { const r = celulares.excluir(req.params.id); pontoAcesso.sairCelular(req.params.id).catch(() => {}); return r; }));
  admin.get('/rastreio', requireAdmin, entregasRota(() => rst.estadoPainel()));
  admin.get('/rastreio/trajeto', requireAdmin, entregasRota((req) => rst.trajeto(String(req.query.dia || ''), String(req.query.pessoa || ''))));
  // Rota de teste: endereços colados viram uma rota "TESTE AZUL" igual às do Mercado Livre.
  admin.post('/rastreio/teste', requireAdmin, async (req, res) => {
    const ml = require('./rotas-ml');
    try {
      const b = req.body || {};
      const r = await ml.criarRotaTeste(db, b);
      if (b.pessoa) { try { rst.definirRota(String(b.pessoa), ml.MOTORISTA_TESTE); r.ligadaA = String(b.pessoa); } catch (e) { r.avisoLigar = e.message; } }
      rst.avisarTodos(); res.json(r);
    } catch (e) { res.status(e.status || 400).json({ erro: e.message }); }
  });
  admin.delete('/rastreio/teste', requireAdmin, entregasRota(() => {
    const ml = require('./rotas-ml');
    for (const [id, m] of Object.entries(rst.cfg().rotaDe || {})) if (m === ml.MOTORISTA_TESTE) { try { rst.definirRota(id, ''); } catch { /* entregador já saiu */ } }
    const r = ml.apagarRotaTeste(db); rst.avisarTodos(); return r;
  }));
  admin.post('/rastreio/rotas', requireAdmin, async (req, res) => { try { res.json(await rst.lancarRota(req.body || {}, 'Administrador')); } catch (e) { res.status(e.status || 500).json({ erro: e.status ? e.message : 'Não deu certo agora. Tente de novo.' }); } });
  admin.delete('/rastreio/rotas/:id', requireAdmin, entregasRota((req) => rst.tirarParada(req.params.id)));
  admin.put('/rastreio/config', requireAdmin, entregasRota((req) => rst.salvarCfg(req.body || {})));
  admin.post('/rastreio/pessoas', requireAdmin, entregasRota((req) => rst.criarPessoa(req.body || {})));
  admin.put('/rastreio/pessoas/:id/rota', requireAdmin, entregasRota((req) => rst.definirRota(String(req.params.id), (req.body || {}).rota)));
  admin.post('/rastreio/aparelhos', requireAdmin, entregasRota((req) => rst.criarAparelho(req.body || {})));
  admin.post('/rastreio/aparelhos/:id/codigo', requireAdmin, entregasRota((req) => rst.outroCodigo(String(req.params.id))));
  admin.delete('/rastreio/aparelhos/:id', requireAdmin, entregasRota((req) => rst.excluirAparelho(String(req.params.id))));
  admin.get('/entregas/conferencia', requireAdmin, entregasRota((req) => entregas.conferencia(db, String(req.query.dia || entregas.hoje()))));
  admin.put('/entregas/config', requireAdmin, entregasRota((req) => entregas.salvarConfig(db, req.body || {})));
  admin.post('/entregas/pessoas', requireAdmin, entregasRota((req) => entregas.criarPessoa(db, req.body || {})));
  admin.put('/entregas/pessoas/:id', requireAdmin, entregasRota((req) => entregas.editarPessoa(db, String(req.params.id), req.body || {})));
  admin.post('/entregas/pessoas/:id/link', requireAdmin, entregasRota((req) => entregas.novoLink(db, String(req.params.id))));
  admin.delete('/entregas/pessoas/:id', requireAdmin, entregasRota((req) => entregas.excluirPessoa(db, String(req.params.id))));
  admin.put('/entregas/pago', requireAdmin, entregasRota((req) => entregas.marcarPago(db, String((req.body || {}).semana || ''), String((req.body || {}).id || ''), Boolean((req.body || {}).pago))));

  admin.get('/entregadores', requireAdmin, (req, res) => res.json(entregadores.resumo(db)));
  admin.put('/entregadores/config', requireAdmin, (req, res) => {
    try { res.json({ config: entregadores.salvarConfig(db, req.body || {}) }); } catch (e) { res.status(400).json({ erro: e.message }); }
  });
  admin.put('/entregadores/:id', requireAdmin, (req, res) => {
    const c = entregadores.atualizar(db, String(req.params.id), req.body || {});
    if (!c) return res.status(404).json({ erro: 'Cadastro não encontrado.' });
    res.json({ cadastro: c });
  });
  admin.delete('/entregadores/:id', requireAdmin, (req, res) => {
    if (!entregadores.apagar(db, String(req.params.id))) return res.status(404).json({ erro: 'Cadastro não encontrado.' });
    res.json({ ok: true });
  });

  // ---------- Ajustes do site ----------
  admin.get('/site', requireAdmin, (req, res) => res.json({ ajustes: site.paraPainel(db) }));
  admin.put('/site', requireAdmin, (req, res) => {
    try { site.salvar(db, req.body || {}); res.json({ ajustes: site.paraPainel(db) }); } catch (e) { res.status(e.status || 500).json({ erro: e.message }); }
  });

  // ---------- Acesso dos funcionários ----------
  const equipeRota = (fn) => async (req, res) => {
    try { equipe.preparar(db); res.json(await fn(req)); } catch (e) { res.status(e.status || 400).json({ erro: e.message }); }
  };
  // Checklist de senhas e acessos (só datas e anotações; nenhuma senha passa por aqui).
  const senhas = require('./senhas'); const ladoDe = (req) => (!lados.separado() ? '' : lados.doServidor(req) ? 'servidor' : 'empresa'); const listaSenhas = (req) => senhas.listar(db, { dataDir: config.DATA_DIR, lado: ladoDe(req) });
  const senhaRota = (f) => (req, res) => { try { res.set('Cache-Control', 'no-store'); f(req); res.json(listaSenhas(req)); } catch (e) { res.status(e.status || 500).json({ erro: e.message }); } };
  admin.get('/senhas', requireAdmin, senhaRota(() => {}));
  admin.post('/senhas', requireAdmin, senhaRota((req) => senhas.adicionar(db, req.body || {}, ladoDe(req))));
  admin.put('/senhas/:id', requireAdmin, senhaRota((req) => senhas.marcar(db, String(req.params.id), req.body || {})));
  admin.post('/senhas/:id/voltar', requireAdmin, senhaRota((req) => senhas.voltar(db, String(req.params.id))));
  admin.delete('/senhas/:id', requireAdmin, senhaRota((req) => senhas.remover(db, String(req.params.id))));
  admin.get('/equipe-acesso', requireAdmin, equipeRota(() => equipe.situacao(db)));
  admin.post('/equipe-acesso', requireAdmin, equipeRota((req) => equipe.criarConta(db, config, req.body || {})));
  admin.put('/equipe-acesso/:id', requireAdmin, equipeRota((req) => equipe.editarConta(db, config, String(req.params.id), req.body || {})));
  admin.delete('/equipe-acesso/:id', requireAdmin, equipeRota((req) => equipe.excluirConta(db, String(req.params.id))));

  // ---------- Financeiro ----------
  admin.get('/financeiro', requireAdmin, (req, res) => {
    try {
      const r = financeiro.resumo(db, req.query.mes ? String(req.query.mes) : undefined);
      try { financeiro.registrarFechamento(db, r); } catch { /* fechamento é só para o relatório */ }
      res.json(r);
    } catch (e) { res.status(400).json({ erro: e.message }); }
  });
  admin.get('/financeiro/dias', requireAdmin, (req, res) => {
    try { res.json(financeiro.diaADia(db, req.query.mes ? String(req.query.mes) : undefined)); }
    catch (e) { res.status(400).json({ erro: e.message }); }
  });
  admin.get('/financeiro/relatorio', requireAdmin, (req, res) => {
    try { res.json(financeiro.relatorioAno(db, req.query.ano || undefined)); }
    catch (e) { res.status(400).json({ erro: e.message }); }
  });
  admin.put('/financeiro/:mes/ajustes', requireAdmin, (req, res) => {
    try {
      financeiro.resumo(db, req.params.mes); // valida o mês
      financeiro.salvarAjustes(db, req.params.mes, req.body || {});
      res.json(financeiro.resumo(db, req.params.mes));
    } catch (e) { res.status(400).json({ erro: e.message }); }
  });
  admin.put('/financeiro/:mes/estimado', requireAdmin, (req, res) => {
    try {
      financeiro.resumo(db, req.params.mes);
      financeiro.salvarEstimado(db, String((req.body && req.body.fonte) || ''), Boolean(req.body && req.body.ligado));
      res.json(financeiro.resumo(db, req.params.mes));
    } catch (e) { res.status(400).json({ erro: e.message }); }
  });
  admin.put('/financeiro/:mes/descontar-entregas', requireAdmin, (req, res) => {
    try {
      financeiro.resumo(db, req.params.mes);
      financeiro.salvarDescontoEntregas(db, Boolean(req.body && req.body.ligado), req.body && req.body.tipo === 'ml' ? 'ml' : 'entregadores');
      res.json(financeiro.resumo(db, req.params.mes));
    } catch (e) { res.status(400).json({ erro: e.message }); }
  });
  admin.get('/financeiro/analise', requireAdmin, (req, res) => {
    try { res.json(financeiro.analise(db)); } catch (e) { res.status(400).json({ erro: e.message }); }
  });
  const rotaCustos = (fn) => (req, res) => {
    try {
      const mes = String(req.params.mes);
      if (fn) fn(mes, req);
      const r = financeiro.resumo(db, mes);
      res.json({ ...custos.doMes(db, mes, r.total), faturamento: r.total, emAndamento: mes === r.mesAtual });
    } catch (e) { res.status(400).json({ erro: e.message }); }
  };
  admin.get('/financeiro/custos-ano', requireAdmin, (req, res) => { try { res.json(custos.doAno(db, req.query.ano || undefined)); } catch (e) { res.status(400).json({ erro: e.message }); } });
  admin.get('/financeiro/:mes/custos', requireAdmin, rotaCustos());
  admin.post('/financeiro/:mes/custos', requireAdmin, rotaCustos((mes, req) => custos.criar(db, mes, req.body || {})));
  admin.put('/financeiro/:mes/custos/imposto', requireAdmin, rotaCustos((mes, req) => custos.salvarImposto(db, mes, (req.body || {}).pct)));
  admin.put('/financeiro/:mes/custos/:id', requireAdmin, rotaCustos((mes, req) => custos.editar(db, mes, String(req.params.id), req.body || {})));
  admin.delete('/financeiro/:mes/custos/:id', requireAdmin, rotaCustos((mes, req) => custos.tirar(db, mes, String(req.params.id), req.query.adiante === '1')));
  admin.put('/financeiro/:mes/medalha', requireAdmin, (req, res) => {
    try {
      financeiro.resumo(db, req.params.mes);
      financeiro.salvarMedalha(db, req.params.mes, req.body || {});
      res.json(financeiro.resumo(db, req.params.mes));
    } catch (e) { res.status(400).json({ erro: e.message }); }
  });

  // ---------- Contabilidade (contracheques e notas fiscais) ----------
  const contab = (fn) => (req, res) => {
    try { res.json(fn(req)); } catch (e) { res.status(400).json({ erro: e.message }); }
  };
  admin.get('/contabilidade', requireAdmin, contab((req) => {
    const ref = String(req.query.quinzena || '');
    return { ...contabilidade.resumoNotas(db), salarios: contabilidade.salarios(db), quinzena: ref, contracheques: ref ? contabilidade.contracheques(db, ref) : {} };
  }));
  admin.get('/contabilidade/totais', requireAdmin, contab((req) => contabilidade.totaisMes(db, String(req.query.mes || contabilidade.hoje().slice(0, 7)))));
  admin.put('/contabilidade/salarios/:fid', requireAdmin, contab((req) => ({ salario: contabilidade.salvarSalario(db, String(req.params.fid), req.body || {}) })));
  admin.put('/contabilidade/contracheques/:ref/:fid', requireAdmin, contab((req) => ({ contracheque: contabilidade.salvarContracheque(db, String(req.params.ref), String(req.params.fid), req.body || {}) })));
  admin.put('/contabilidade/modelos/:empresa', requireAdmin, contab((req) => ({ modelo: contabilidade.salvarModelo(db, String(req.params.empresa), req.body || {}) })));
  admin.post('/contabilidade/notas', requireAdmin, contab((req) => ({ nota: contabilidade.criarNota(db, req.body || {}) })));
  admin.put('/contabilidade/notas/:id', requireAdmin, contab((req) => ({ nota: contabilidade.editarNota(db, String(req.params.id), req.body || {}) })));
  admin.delete('/contabilidade/notas/:id', requireAdmin, contab((req) => { contabilidade.apagarNota(db, String(req.params.id)); return { ok: true }; }));

  // ---------- Sacas ----------
  // Aba Fretes: margem, transporte Tobias Barreto → Aracaju, cotações e tabela da Azul.
  const fretesAdmin = (fn) => (req, res) => {
    try { res.json(fn(req)); } catch (e) { res.status(400).json({ erro: e.message }); }
  };
  admin.get('/fretes', requireAdmin, fretesAdmin(() => fretes.resumo(db)));
  admin.put('/fretes/config', requireAdmin, fretesAdmin((req) => ({ config: fretes.salvarConfig(db, req.body || {}) })));
  admin.post('/fretes/simular', requireAdmin, fretesAdmin((req) => fretes.simular(db, req.body || {})));
  const uploadTarifa = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => cb(null, /\.xlsx$/i.test(file.originalname))
  });
  admin.post('/fretes/tarifas', requireAdmin, (req, res, next) => {
    uploadTarifa.single('arquivo')(req, res, (err) => {
      if (err) return res.status(400).json({ erro: err.code === 'LIMIT_FILE_SIZE' ? `Arquivo maior que ${config.MAX_UPLOAD_MB} MB.` : 'Não foi possível receber o arquivo.' });
      return next();
    });
  }, async (req, res) => {
    if (!req.file) return res.status(400).json({ erro: 'Envie a planilha .xlsx da Azul.' });
    try { res.json(await fretes.importarTarifa(db, req.file.buffer)); } catch (e) { res.status(422).json({ erro: e.message }); }
  });

  admin.get('/acessos', requireAdmin, (req, res) => res.json(acessos.resumo({ dias: 30 })));
  admin.get('/sacas', requireAdmin, (req, res) => res.json(sacas.resumo(db)));
  admin.put('/sacas/config', requireAdmin, (req, res) => res.json({ config: sacas.salvarConfig(db, req.body || {}) }));
  admin.post('/sacas/enviar', requireAdmin, (req, res) => {
    const b = req.body || {};
    try { res.json(sacas.enviarAgora(db, String(b.envio || ''), String(b.grupo || ''))); } catch (e) { res.status(409).json({ erro: e.message }); }
  });
  admin.post('/sacas/reenviar-hoje', requireAdmin, (req, res) => {
    try { res.json(sacas.reenviarHoje(db)); } catch (e) { res.status(409).json({ erro: e.message }); }
  });
  admin.post('/sacas/avisos/:id/reenviar', requireAdmin, (req, res) => {
    try {
      const a = sacas.reenviar(db, String(req.params.id));
      if (!a) return res.status(404).json({ erro: 'Aviso não encontrado.' });
      res.json(a);
    } catch (e) { res.status(409).json({ erro: e.message }); }
  });

  admin.get('/fontes', requireAdmin, (req, res) => {
    res.json({ fontes: allSourceStatus(db), agora: new Date().toISOString() });
  });

  // Painel dos Achadinhos.
  admin.get('/aviso-equipe', requireAdmin, (req, res) => res.json(require('./aviso-equipe').resumo(db)));
  admin.put('/aviso-equipe/config', requireAdmin, express.json(), (req, res) => res.json(require('./aviso-equipe').salvarConfig(db, req.body || {})));
  admin.post('/aviso-equipe/enviar-agora', requireAdmin, (req, res) => res.json(require('./aviso-equipe').enviarAgora(db)));
  admin.get('/achadinhos', requireAdmin, (req, res) => res.json(require('./achadinhos').resumo(db)));
  admin.put('/achadinhos/config', requireAdmin, express.json(), (req, res) => res.json(require('./achadinhos').salvarConfig(db, req.body || {})));
  admin.post('/achadinhos/importar', requireAdmin, express.text({ type: '*/*', limit: '4mb' }), (req, res) => {
    const ach = require('./achadinhos');
    const lista = ach.lerPlanilha(String(req.body || ''));
    if (!lista.length) return res.status(400).json({ erro: 'Não encontrei ofertas nessa planilha. Use o CSV do painel de afiliados ou uma lista de links (um por linha).' });
    res.json({ lidas: lista.length, ...ach.adicionar(db, lista, String(req.query.origem || 'planilha').slice(0, 40)) });
  });
  admin.delete('/achadinhos/oferta', requireAdmin, (req, res) => res.json(require('./achadinhos').remover(db, String(req.query.chave || ''))));
  admin.post('/achadinhos/shopee', requireAdmin, express.json(), (req, res) => {
    try { res.json(require('./achadinhos').configurarShopee((req.body || {}).appId, (req.body || {}).segredo)); }
    catch (e) { res.status(e.status || 500).json({ erro: e.message }); }
  });
  admin.post('/achadinhos/amazon/buscar', requireAdmin, async (req, res) => {
    try { res.json(await require('./achadinhos').buscarAmazonOfertas(db)); } catch (e) { res.status(502).json({ erro: e.message }); }
  });
  // Cupons: a busca leva uns minutos no S23, então responde na hora e segue por trás.
  admin.post('/achadinhos/cupons/buscar', requireAdmin, (req, res) => { require('./achadinhos').buscarCupons(db).catch(() => {}); res.status(202).json({ ok: true }); });
  admin.post('/achadinhos/cupons', requireAdmin, express.json(), (req, res) => {
    try { res.json(require('./achadinhos').adicionarCupom(db, req.body || {})); } catch (e) { res.status(e.status || 500).json({ erro: e.status ? e.message : 'Não deu certo agora.' }); }
  });
  admin.post('/achadinhos/ml/buscar', requireAdmin, async (req, res) => {
    try { res.json(await require('./achadinhos').buscarMercadoLivre(db)); } catch (e) { res.status(502).json({ erro: require('./achadinhos').claro(e) }); }
  });
  admin.post('/achadinhos/shopee/buscar', requireAdmin, async (req, res) => {
    try { res.json(await require('./achadinhos').buscarShopee(db)); } catch (e) { res.status(502).json({ erro: require('./achadinhos').claro(e) }); }
  });
  admin.post('/achadinhos/postar-agora', requireAdmin, (req, res) => {
    require('./achadinhos').salvarConfig(db, {});
    const ach = require('./achadinhos');
    db.prepare("INSERT OR REPLACE INTO ach_estado (k, v) VALUES ('proximoEm', '0')").run();
    res.json({ ok: true, config: ach.config(db) });
  });
  admin.get('/atencao', requireAdmin, (req, res) => res.json(require('./atencao').listar(db)));
  admin.post('/atencao/resolvido', requireAdmin, express.json(), (req, res) => {
    try { res.json(require('./atencao').resolver(db, req.body || {})); } catch (e) { res.status(e.status || 500).json({ erro: e.message }); }
  });
  // Pacotes de um cliente (loja) num período, ou pelos códigos, na tela e em PDF para mandar a ele.
  const clientes = require('./clientes');
  require('./guardados').rotas(admin, { db, exigir: requireAdmin, quem: () => 'Administrador' });
  admin.get('/clientes', requireAdmin, (req, res) => res.json({ lojas: clientes.lojas(db, String(req.query.q || '').slice(0, 80)) }));
  admin.post('/clientes/relatorio', requireAdmin, express.json({ limit: '64kb' }), async (req, res) => {
    try {
      const r = clientes.relatorio(db, req.body || {}); if (!(req.body || {}).pdf) return res.json({ ...r, itens: r.itens.slice(0, 20), arquivo: clientes.arquivo(r) });
      const b = await clientes.pdfEmOutraLinha(r); res.type('application/pdf').set('Content-Disposition', `attachment; filename="${clientes.arquivo(r)}"`).send(b);
    } catch (e) { if (!e.status) console.error('[clientes]', e.message); res.status(e.status || 500).json({ erro: e.status ? e.message : 'Não consegui montar o relatório.' }); }
  });
  admin.get('/relatorio/pacotes', requireAdmin, (req, res) => {
    const re = /^\d{4}-\d{2}-\d{2}$/;
    const de = String(req.query.de || ''); const ate = String(req.query.ate || '');
    if (!re.test(de) || !re.test(ate) || de > ate) return res.status(400).json({ erro: 'Período inválido.' });
    res.json(require('./atencao').relatorio(db, de, ate));
  });
  admin.post('/atencao/perdido', requireAdmin, express.json(), (req, res) => {
    try { res.json(require('./atencao').marcarPerdido(db, req.body || {})); } catch (e) { res.status(e.status || 500).json({ erro: e.message }); }
  });
  admin.get('/pacotes', requireAdmin, (req, res) => {
    const pageSize = 50;
    const page = Math.max(1, parseInt(req.query.pagina, 10) || 1);
    const where = [];
    const args = [];
    const fonte = String(req.query.fonte || '');
    if (fonte && isSource(fonte)) { where.push('source = ?'); args.push(fonte); }
    const situacao = String(req.query.situacao || 'ativos');
    if (situacao === 'ativos') where.push("COALESCE(situacao, CASE WHEN active = 1 THEN 'na_agencia' ELSE 'saiu' END) = 'na_agencia'");
    else if (situacao === 'inativos') where.push("COALESCE(situacao, CASE WHEN active = 1 THEN 'na_agencia' ELSE 'saiu' END) <> 'na_agencia'");
    const q = normalizeCode(String(req.query.busca || '')).slice(0, 64);
    if (q) {
      where.push("code LIKE ? ESCAPE '\\'");
      args.push(`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = db.prepare(`SELECT COUNT(*) AS n FROM packages ${w}`).get(...args).n;
    const items = db.prepare(
      `SELECT source, code, external_id, active, first_seen_at, last_updated_at,
              situacao, rotulo, tipo, recebido_em, saida_em FROM packages ${w}
       ORDER BY last_updated_at DESC, id DESC LIMIT ? OFFSET ?`
    ).all(...args, pageSize, (page - 1) * pageSize).map((r) => ({
      fonte: r.source,
      fonteNome: SOURCES[r.source] ? SOURCES[r.source].name : r.source,
      codigo: r.code,
      idFonte: r.external_id,
      ativo: Boolean(r.active),
      primeiraImportacao: r.first_seen_at,
      ultimaAtualizacao: r.last_updated_at,
      situacao: r.situacao || (r.active ? 'na_agencia' : 'saiu'),
      status: r.rotulo,
      tipo: r.tipo,
      recebidoEm: r.recebido_em,
      saidaEm: r.saida_em
    }));
    res.json({ itens: items, total, pagina: page, paginas: Math.max(1, Math.ceil(total / pageSize)) });
  });

  admin.get('/importacoes', requireAdmin, (req, res) => {
    const fonte = String(req.query.fonte || '');
    const rows = fonte && isSource(fonte)
      ? db.prepare('SELECT * FROM imports WHERE source = ? ORDER BY id DESC LIMIT 100').all(fonte)
      : db.prepare('SELECT * FROM imports ORDER BY id DESC LIMIT 100').all();
    res.json({ importacoes: rows.map(formatImport) });
  });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => cb(null, /\.(csv|tsv|txt|xlsx)$/i.test(file.originalname))
  });

  admin.post('/importacoes', requireAdmin, (req, res, next) => {
    upload.single('arquivo')(req, res, (err) => {
      if (err) {
        const msg = err.code === 'LIMIT_FILE_SIZE'
          ? `Arquivo maior que ${config.MAX_UPLOAD_MB} MB.`
          : 'Não foi possível receber o arquivo.';
        return res.status(400).json({ erro: msg });
      }
      return next();
    });
  }, async (req, res) => {
    const fonte = String((req.body && req.body.fonte) || '');
    if (!isSource(fonte)) return res.status(400).json({ erro: 'Escolha a empresa do relatório.' });
    if (!req.file) return res.status(400).json({ erro: 'Envie um arquivo .csv ou .xlsx.' });
    const prepared = await prepareImport(db, {
      sourceId: fonte, buffer: req.file.buffer, filename: req.file.originalname, origin: 'upload'
    });
    const imp = db.prepare('SELECT * FROM imports WHERE id = ?').get(prepared.importId);
    res.status(prepared.failed ? 422 : 200).json({ importacao: formatImport(imp), detalhe: prepared.detail || null });
  });

  admin.post('/importacoes/:id/confirmar', requireAdmin, (req, res) => {
    try {
      const imp = applyImport(db, Number(req.params.id));
      res.json({ importacao: formatImport(imp) });
    } catch (e) {
      if (e instanceof ImportError) return res.status(409).json({ erro: e.message });
      throw e;
    }
  });

  admin.post('/importacoes/:id/cancelar', requireAdmin, (req, res) => {
    try {
      cancelImport(db, Number(req.params.id));
      res.json({ ok: true });
    } catch (e) {
      if (e instanceof ImportError) return res.status(409).json({ erro: e.message });
      throw e;
    }
  });

  admin.get('/extensao', requireAdmin, (req, res) => {
    res.json(extensao.info(db));
  });

  admin.post('/extensao/chave', requireAdmin, (req, res) => {
    // A chave aparece uma única vez; no banco fica só o hash.
    res.json({ chave: extensao.gerarChave(db) });
  });

  admin.get('/configuracoes', requireAdmin, (req, res) => {
    res.json({
      fontes: SOURCE_IDS.map((s) => ({ id: s, nome: SOURCES[s].name, ...getSettings(db, s) }))
    });
  });

  admin.put('/configuracoes/:fonte', requireAdmin, (req, res) => {
    const fonte = req.params.fonte;
    if (!isSource(fonte)) return res.status(404).json({ erro: 'Empresa desconhecida.' });
    const b = req.body || {};
    const patch = {};
    if (typeof b.codeColumn === 'string') patch.codeColumn = b.codeColumn.trim().slice(0, 100);
    if (typeof b.idColumn === 'string') patch.idColumn = b.idColumn.trim().slice(0, 100);
    if (b.mode === 'snapshot' || b.mode === 'incremental') patch.mode = b.mode;
    const sh = Number(b.staleHours);
    if (Number.isFinite(sh) && sh >= 1 && sh <= 24 * 30) patch.staleHours = Math.round(sh);
    const mp = Number(b.maxDeactivatePercent);
    if (Number.isFinite(mp) && mp >= 0 && mp <= 100) patch.maxDeactivatePercent = Math.round(mp);
    res.json({ fonte: { id: fonte, nome: SOURCES[fonte].name, ...saveSettings(db, fonte, patch) } });
  });

  app.use('/admin/api', admin);
  // Painel dos funcionários (login próprio da agência, sem dados financeiros).
  app.use('/equipe/api', equipe.criarRotas({ db, config, rastreio: app.locals.rastreio }));

  // Arquivos estáticos (página pública e painel).
  // Modo manutenção: páginas públicas mostram um aviso (painel e APIs continuam).
  app.use((req, res, next) => {
    if (req.method !== 'GET' || !['/', '/index.html', '/frete', '/frete.html', '/entregador', '/entregador.html'].includes(req.path)) return next();
    const p = site.publico(db);
    if (p.manutencao) return res.sendFile(path.join(publicDir, 'manutencao.html'));
    if ((req.path.startsWith('/frete') && !p.abas.frete) || (req.path.startsWith('/entregador') && !p.abas.entregador)) return res.redirect(302, '/');
    // Página desligada no painel: o atalho dela some do topo já no servidor, para ninguém tocar num link que não abre.
    if (!p.abas.frete || !p.abas.entregador) {
      const arq = { '/': 'index.html', '/frete': 'frete.html', '/entregador': 'entregador.html' }[req.path] || req.path.slice(1);
      let h = require('node:fs').readFileSync(path.join(publicDir, arq), 'utf8');
      for (const x of ['frete', 'entregador']) if (!p.abas[x]) h = h.replace(new RegExp(`<a href="/${x}"[^>]*>[\\s\\S]*?</a>\\s*`, 'g'), '');
      return res.set('Cache-Control', 'no-cache').type('html').send(h);
    }
    return next();
  });
  // Cache: imagens por 30 dias; estilos e scripts revalidados (ETag) para atualizar na hora.
  app.use(express.static(publicDir, {
    index: 'index.html', extensions: ['html'],
    setHeaders: (res, arquivo) => {
      // Estilo/script com versão no endereço (?v=…): muda de endereço a cada versão, então pode ficar
      // guardado no navegador por 10 min (menos idas ao celular-servidor pelo túnel).
      if (/\.(css|js)$/i.test(arquivo) && res.req && res.req.query && res.req.query.v) res.setHeader('Cache-Control', 'public, max-age=600');
      else if (/[\\/]admin[\\/]/.test(arquivo)) res.setHeader('Cache-Control', 'no-cache');
      else if (/[\\/]assets[\\/]|\.(png|webp|svg|ico|jpg|woff2)$/i.test(arquivo)) res.setHeader('Cache-Control', 'public, max-age=2592000');
      else if (/\.(css|js)$/i.test(arquivo)) res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
      else res.setHeader('Cache-Control', 'no-cache');
    }
  }));

  app.use((req, res) => {
    if (req.method === 'GET' && !/\/api\//.test(req.path) && !path.extname(req.path) && /text\/html/.test(req.get('accept') || '')) return res.status(404).set('Cache-Control', 'no-store').sendFile(path.join(publicDir, 'nao-encontrada.html'));
    return res.status(404).type('text').send('Página não encontrada.');
  });

  // Erros: detalhe só no log do servidor, nunca na resposta.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error('[erro]', err && err.stack ? err.stack : err);
    if (res.headersSent) return;
    res.status(500).json({ erro: 'Erro interno. Tente novamente.' });
  });

  return app;
}

function formatImport(r) {
  if (!r) return null;
  return {
    id: r.id,
    fonte: r.source,
    fonteNome: SOURCES[r.source] ? SOURCES[r.source].name : r.source,
    origem: r.origin,
    arquivo: r.file_label,
    situacao: r.status,
    inicio: r.started_at,
    fim: r.finished_at,
    linhasLidas: r.rows_read,
    codigosValidos: r.codes_valid,
    novos: r.to_insert,
    atualizados: r.to_update,
    removidos: r.to_deactivate,
    colunaCodigo: r.code_column,
    erro: r.error_message
  };
}

module.exports = { createApp };
