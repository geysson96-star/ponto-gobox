'use strict';
// "Contas conectadas" do painel: tudo o que o sistema usa com login, num lugar só, com trocar, entrar e sair.
// As chaves trocadas por aqui ficam em data/chaves.json (só neste servidor, modo 600, nunca no GitHub nem na cópia do Firebase)
// e valem no lugar das do .env. Se a do .env mudar depois, à mão, ela volta a valer. Nenhuma senha ou chave sai nas respostas.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const erro = (m, status = 400) => Object.assign(new Error(m), { status });
const sha = (s) => crypto.createHash('sha256').update(String(s || '')).digest('hex');
const NOMES = ['PONTO_EMAIL', 'PONTO_SENHA', 'GEMINI_API_KEY'];
// Portais que ficam logados no navegador do S23.
const PORTAIS = {
  shopee: { nome: 'Shopee SPX', para: 'Envios e retiradas da agência', aviso: 'As outras contas da Shopee nesse navegador também podem pedir login de novo.', monitor: 'shopee' },
  ml: { nome: 'Mercado Livre', para: 'Pacotes, sacas, rotas e o link de afiliado', aviso: 'Pacotes, sacas, rotas e ofertas do Mercado Livre usam essa mesma conta.', monitor: 'ml' },
  correios: { nome: 'Correios', para: 'Postagens da agência', aviso: '', monitor: 'correios' },
  'afiliado-shopee': { nome: 'Shopee Afiliados', para: 'Ofertas dos Achadinhos', aviso: 'O Shopee SPX nesse navegador também pode pedir login de novo.' },
  'afiliado-amazon': { nome: 'Amazon Associados', para: 'Ofertas dos Achadinhos', aviso: '' }
};

function criar({ config, pontoAcesso = null, instagram = null, portais = null, fetchFn = fetch, env = process.env }) {
  const arq = config.DATA_DIR ? path.join(config.DATA_DIR, 'chaves.json') : null;
  const original = Object.fromEntries(NOMES.map((n) => [n, sha(env[n] || '')]));
  const ler = () => { try { return JSON.parse(fs.readFileSync(arq, 'utf8')) || {}; } catch { return {}; } };
  const usar = (n, v) => { env[n] = v; if (n in config) config[n] = v; };
  { const g = arq ? ler() : {}; for (const n of NOMES) if (g[n] && g[n].doEnv === original[n] && g[n].v) usar(n, g[n].v); }
  function guardar(novas) {
    const g = ler(); for (const [n, v] of Object.entries(novas)) { g[n] = { v, doEnv: original[n], em: new Date().toISOString() }; }
    if (arq) { fs.mkdirSync(config.DATA_DIR, { recursive: true }); fs.writeFileSync(`${arq}.novo`, JSON.stringify(g), { mode: 0o600 }); fs.renameSync(`${arq}.novo`, arq); }
    for (const [n, v] of Object.entries(novas)) usar(n, v);
  }
  const semRede = () => erro('Não consegui falar com o serviço agora. Nada mudou. Tente de novo.', 502);
  async function pedir(url, op = {}) { let r; try { r = await fetchFn(url, { ...op, signal: AbortSignal.timeout(20_000) }); } catch { throw semRede(); } return { ok: r.ok, status: r.status, d: await r.json().catch(() => ({})) }; }
  const fb = (acao, corpo) => pedir(`https://identitytoolkit.googleapis.com/v1/accounts:${acao}?key=${config.FIREBASE_API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });

  // ---- Ponto ----
  async function entrarPonto(email, senha) {
    const { ok, status, d } = await fb('signInWithPassword', { email, password: senha, returnSecureToken: true });
    if (ok && d.idToken) return d; if (status >= 500 || status === 429) throw semRede(); throw erro('O Ponto recusou esse e-mail ou essa senha. Nada mudou.', 403);
  }
  // Troca a senha da conta que o sistema já usa: muda no Ponto e no servidor de uma vez.
  async function senhaPonto({ nova, repetida } = {}) {
    const s = String(nova || ''); if (!config.PONTO_EMAIL || !config.PONTO_SENHA) throw erro('Entre primeiro com a conta do Ponto.', 409);
    if (s.length < 8) throw erro('A senha nova precisa ter pelo menos 8 caracteres.'); if (s !== s.trim()) throw erro('A senha não pode começar nem terminar com espaço.'); if (s !== String(repetida || '')) throw erro('As duas senhas novas não são iguais.');
    const { idToken } = await entrarPonto(config.PONTO_EMAIL, config.PONTO_SENHA).catch((e) => { throw e.status === 403 ? erro('A senha do Ponto guardada no servidor não vale mais. Use “Entrar com outra conta”.', 409) : e; });
    const r = await fb('update', { idToken, password: s, returnSecureToken: false }); if (!r.ok) throw erro('O Ponto não aceitou essa senha. Nada mudou.', 409);
    guardar({ PONTO_SENHA: s });
  }
  // A senha do Ponto passa a ser sorteada e fica só no servidor: ninguém digita, ninguém precisa lembrar.
  const pontoAutomatico = () => { const g = ler().PONTO_SENHA; return Boolean(g && g.sozinha && g.v === config.PONTO_SENHA); };
  async function pontoSozinho() { const s = crypto.randomBytes(24).toString('base64url'); await senhaPonto({ nova: s, repetida: s }); const g = ler(); g.PONTO_SENHA.sozinha = true; fs.writeFileSync(`${arq}.novo`, JSON.stringify(g), { mode: 0o600 }); fs.renameSync(`${arq}.novo`, arq); }
  async function contaPonto({ email, senha } = {}) {
    const e = String(email || '').trim(); const s = String(senha || ''); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || !s) throw erro('Digite o e-mail e a senha.');
    const d = await entrarPonto(e, s); const p = config.FIREBASE_PROJETO || 'ponto-gobox';
    const r = await pedir(`https://firestore.googleapis.com/v1/projects/${p}/databases/(default)/documents/usuarios/${d.localId}`, { headers: { Authorization: `Bearer ${d.idToken}` } });
    if (r.status >= 500) throw semRede(); if (!r.ok || (((r.d.fields || {}).role || {}).stringValue) !== 'admin') throw erro('Essa conta entra no Ponto, mas não é de administrador. Nada mudou.', 409);
    guardar({ PONTO_EMAIL: e, PONTO_SENHA: s }); if (pontoAcesso && pontoAcesso.esquecer) pontoAcesso.esquecer();
  }
  // ---- Gemini ----
  async function chaveGemini({ chave } = {}) {
    const c = String(chave || '').trim(); if (!/^[\w.-]{20,200}$/.test(c)) throw erro('Essa chave não parece completa. Copie de novo no Google AI Studio.');
    const r = await pedir('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': c } }); if (r.status >= 500) throw semRede(); if (!r.ok) throw erro('O Google recusou essa chave. Nada mudou.', 409);
    guardar({ GEMINI_API_KEY: c });
  }
  // ---- Canal dos avisos ----
  function canalNovo() {
    const f = path.join(config.DATA_DIR, 'monitor.json'); let m = {}; try { m = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* primeiro uso */ }
    if (env.NTFY_TOPICO) throw erro('O canal está fixo na configuração do S23. Peça ao Claude para trocar.', 409);
    m.topico = `gobox-${crypto.randomBytes(9).toString('hex')}`; fs.writeFileSync(`${f}.novo`, JSON.stringify(m, null, 2)); fs.renameSync(`${f}.novo`, f); return m.topico;
  }
  const mascara = (e) => String(e || '').replace(/^(.{2}).*(@.*)$/, '$1•••$2');

  function listar({ whatsapp = null, lojas = [], equipe = null, openApi = null } = {}) {
    let mon = {}; try { mon = (JSON.parse(fs.readFileSync(path.join(config.DATA_DIR, 'monitor.json'), 'utf8')).portais) || {}; } catch { /* sem monitor */ }
    const z = whatsapp; const fone = (n, c, usar = true) => (!usar ? ['', 'Não usado'] : c ? ['ok', 'Conectado'] : ['falta', 'Desconectado']);
    const linha = (id, nome, para, [estado, texto], conta, botoes, extra = {}) => ({ id, nome, para, estado, texto, conta: conta || '', botoes, ...extra });
    const portal = (id) => { const p = PORTAIS[id]; const s = p.monitor && mon[p.monitor]; const st = { ok: ['ok', 'Aberto'], login: ['falta', 'Pede login'], sem_internet: ['falta', 'Sem internet'], sem_resposta: ['', 'Sem resposta'], fechada: ['', 'Fechado'] }[s] || ['', 'Abra para conferir'];
      return linha(id, p.nome, p.para, st, '', [{ t: 'Entrar ou ver', ver: id }, { t: 'Trocar de conta', portal: id, aviso: p.aviso }, { t: 'Sair', portal: id, so: 'sair', aviso: p.aviso }]); };
    const ig = instagram ? instagram.situacao() : { configurado: false };
    return [
      ['Empresa', 'WhatsApp', z ? [
        linha('zap-empresa', 'Número da empresa', 'Responde os clientes', fone('empresa', z.empresa.conectado, z.empresa.usar), z.empresa.numero, [{ t: z.empresa.conectado ? 'Trocar ou sair' : 'Conectar', ir: '#whatsapp/empresa' }]),
        linha('zap-servidor', 'Número do servidor', 'Avisos das sacas e resumo dos colaboradores', fone('servidor', z.servidor.conectado), z.numeroServidor, [{ t: z.servidor.conectado ? 'Trocar ou sair' : 'Conectar', ir: '#whatsapp/servidor' }]),
        ...(z.robos || []).map((r) => linha(`zap-${r.id}`, r.nome, 'Robô treinado por você', r.conectado ? (r.ativo ? ['ok', 'Respondendo'] : ['', 'Pausado']) : ['falta', 'Desconectado'], r.numero, [{ t: r.conectado ? 'Trocar ou sair' : 'Conectar', ir: `#whatsapp/${r.id}` }])),
        linha('zap-funcoes', 'Funções de cada número', 'Qual número manda cada mensagem', ['', ''], '', [{ t: 'Escolher', ir: '#whatsapp/funcoes' }]),
        linha('zap-site', 'Botão de WhatsApp do site', 'O número que o cliente chama', ['', ''], '', [{ t: 'Trocar o número', ir: '#site' }])
      ] : []],
      ['Empresa', 'Portais da agência', ['shopee', 'ml', 'correios'].map(portal)],
      ['Empresa', 'Login automático dos aparelhos', portais ? portais.listar().map((p) => linha(`senha-${p.id}`, p.nome, p.para, p.estado, p.conta, [
        { t: p.tem ? 'Trocar o login' : 'Guardar o login', form: 'portal-senha', id: p.id },
        ...(p.tem ? [{ t: 'Apagar', acao: 'portal-esquecer', id: p.id, aviso: 'Quem já está conectado continua. Quando o login cair, será preciso digitar a senha no aparelho.' }] : [])])) : [], 'Guarde o usuário e a senha de cada portal, uma vez só. Quando um celular ou o notebook da agência pedir login, ele pergunta qual usar e preenche; depois lembra sozinho.'],
      ['Empresa', 'Logins da GoBox', [
        linha('painel', 'Painel, notebook e celulares', 'O seu acesso de administrador, com uma senha só', ['ok', ''], 'adm', [{ t: 'Trocar a senha', ir: '#acesso-equipe/ms-form' }]),
        linha('equipe', 'Equipe', 'Notebook e GoBox Equipe', equipe && equipe.total ? ['ok', `${equipe.ativos} ${equipe.ativos === 1 ? 'ligado' : 'ligados'}`] : ['falta', 'Nenhum login'], equipe ? equipe.contas.map((c) => c.usuario).join(', ') : '', [{ t: 'Trocar, criar ou apagar', ir: '#acesso-equipe' }]),
        linha('ponto', 'Administrador do Ponto', 'Horas, escala e folha', config.PONTO_EMAIL ? ['ok', pontoAutomatico() ? 'Automático' : 'Ligado'] : ['falta', 'Falta entrar'], mascara(config.PONTO_EMAIL), [...(config.PONTO_EMAIL ? [{ t: 'Trocar a senha', form: 'ponto-senha' }] : []), { t: 'Entrar com outra conta', form: 'ponto-conta' }]),
        linha('entregadores', 'Celulares dos entregadores', 'Código do aplicativo', ['', ''], '', [{ t: 'Trocar ou tirar', ir: '#monitoramento' }])
      ]],
      ['Empresa', 'Instagram', [
        linha('instagram', 'Instagram', 'Responde o Direct', ig.configurado ? (ig.erro ? ['falta', 'Com erro'] : ['ok', 'Ligado']) : ['', 'Desligado'], ig.usuario ? `@${ig.usuario}` : '', [{ t: ig.configurado ? 'Trocar de conta' : 'Ligar', form: 'instagram' }, ...(ig.configurado ? [{ t: 'Sair', acao: 'instagram-sair', aviso: 'O robô para de responder o Direct.' }] : [])])
      ]],
      ['Meu servidor', 'Vendas e afiliados', [
        ...lojas.map((l) => linha(`loja-${l.id}`, l.nome, 'Loja Shopee', l.erro ? ['falta', 'Pede login'] : ['ok', 'Conectada'], '', [{ t: 'Trocar ou tirar', ir: '#lojas' }])),
        linha('loja-nova', lojas.length ? 'Outra loja Shopee' : 'Loja Shopee', 'Impulsiona os anúncios sozinha', ['', lojas.length ? '' : 'Nenhuma ainda'], '', [{ t: 'Adicionar', ir: '#lojas' }]),
        ...['afiliado-shopee', 'afiliado-amazon'].map(portal),
        ...(openApi ? [linha('shopee-api', 'Chave da Shopee Afiliados (Open API)', 'Busca de ofertas sem abrir o portal', openApi.configurada ? ['ok', 'Ligada'] : ['', 'Não usada'], '', [{ t: openApi.configurada ? 'Trocar' : 'Colocar', ir: '#achadinhos/ach-shopee-form' }])] : []),
        ...(z ? [linha('achadinhos-numero', 'Número que posta os Achadinhos', 'Grupo de ofertas', ['', ''], '', [{ t: 'Trocar', ir: '#achadinhos/numero' }])] : [])
      ]],
      ['Meu servidor', 'Servidor', [
        linha('gemini', 'Chave do Gemini', 'Assistente e respostas do robô', env.GEMINI_API_KEY ? ['ok', 'Ligada'] : ['falta', 'Falta a chave'], '', [{ t: env.GEMINI_API_KEY ? 'Trocar a chave' : 'Colocar a chave', form: 'gemini' }]),
        linha('avisos', 'Canal de avisos do celular', 'Os alertas do servidor', ['', ''], '', [{ t: 'Ver o canal', ir: '#avisos' }, { t: 'Gerar um novo', acao: 'avisos-novo', aviso: 'O canal de agora para de receber. Você assina o novo no aplicativo ntfy logo em seguida.' }])
      ]]
    ].filter(([, , l]) => l.length).map(([area, nome, itens, nota]) => ({ area, nome, itens, ...(nota ? { nota } : {}) }));
  }
  return { pontoAutomatico, pontoSozinho, listar, senhaPonto, contaPonto, chaveGemini, canalNovo };
}
module.exports = { criar, PORTAIS };
