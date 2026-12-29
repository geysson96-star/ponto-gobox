'use strict';
// Senhas dos portais (Correios, Shopee, Mercado Livre) para os aparelhos da agência. O dono entra uma vez no portal, pela tela do servidor (aprender-login.js);
// quem já está conectado continua. Só quando o login cai o aparelho pede a senha aqui, e só aparelho cadastrado recebe.
// Fica cifrada em data/portais-senhas.json (fora do banco: não vai para as cópias nem para o Firebase) e a chave fica em
// outra pasta. Nenhuma resposta do painel traz a senha de volta.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const erro = (m, status = 400) => Object.assign(new Error(m), { status });
const PORTAIS = {
  // Os Correios pedem dois logins, um depois do outro. O aparelho pergunta qual é de cada tela e lembra.
  correios: { nome: 'Correios · 1º login', curto: '1º login', de_quem: 'dos Correios', onde: 'O usuário e a senha da 1ª tela de login dos Correios' },
  correios2: { nome: 'Correios · 2º login', curto: '2º login', de_quem: 'dos Correios', onde: 'O usuário e a senha da 2ª tela de login dos Correios', de: 'correios' },
  shopee: { nome: 'Shopee SPX', de_quem: 'da Shopee', onde: 'O login do SPX. Só no notebook, por enquanto' },
  ml: { nome: 'Mercado Livre', de_quem: 'do Mercado Livre', onde: 'Só no notebook. Se você entra com o Google, deixe sem login' }
};
const curto = (v) => String(v || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 40);
const mascara = (u) => (/@/.test(u) ? u.replace(/^(.{2}).*(@.*)$/, '$1•••$2') : `${u.slice(0, 2)}•••${u.length > 5 ? u.slice(-2) : ''}`);

function criar({ config = {}, agora = () => Date.now() } = {}) {
  const arq = config.DATA_DIR ? path.join(config.DATA_DIR, 'portais-senhas.json') : null;
  const arqChave = config.CHAVE_PORTAIS || path.join(os.homedir(), '.gobox', 'portais.chave');
  const ler = () => { try { return JSON.parse(fs.readFileSync(arq, 'utf8')) || {}; } catch { return {}; } };
  function gravar(d) { fs.mkdirSync(path.dirname(arq), { recursive: true }); fs.writeFileSync(`${arq}.novo`, JSON.stringify(d), { mode: 0o600 }); fs.renameSync(`${arq}.novo`, arq); }
  function chave(criarSeFaltar) {
    try { const k = Buffer.from(fs.readFileSync(arqChave, 'utf8').trim(), 'hex'); if (k.length === 32) return k; } catch { /* ainda não existe */ }
    if (!criarSeFaltar) return null;
    const k = crypto.randomBytes(32); fs.mkdirSync(path.dirname(arqChave), { recursive: true, mode: 0o700 }); fs.writeFileSync(arqChave, k.toString('hex'), { mode: 0o600 }); return k;
  }
  function fechar(id, dado) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', chave(true), iv); c.setAAD(Buffer.from(id)); const x = Buffer.concat([c.update(JSON.stringify(dado), 'utf8'), c.final()]); return [iv, c.getAuthTag(), x].map((b) => b.toString('base64')).join('.'); }
  function abrir(id, caixa) { try { const [iv, tag, x] = String(caixa).split('.').map((b) => Buffer.from(b, 'base64')); const d = crypto.createDecipheriv('aes-256-gcm', chave(false), iv, { authTagLength: 16 }); d.setAAD(Buffer.from(id)); d.setAuthTag(tag); return JSON.parse(Buffer.concat([d.update(x), d.final()]).toString('utf8')); } catch { return null; } }
  const conhecido = (id) => { if (!Object.hasOwn(PORTAIS, String(id))) throw erro('Portal desconhecido.', 404); return String(id); };

  // O login do painel da GoBox não abre portal nenhum e não pode ir parar nos aparelhos da equipe.
  const daGobox = (u) => { const a = String(config.ADMIN_USER || '').trim().toLowerCase(); return Boolean(a) && String(u).trim().toLowerCase() === a; };
  function guardar(id, { usuario, senha } = {}) {
    conhecido(id); const u = String(usuario || '').trim(); const s = String(senha || '');
    if (!u || !s) throw erro('Digite o usuário e a senha.'); if (u.length > 190 || s.length > 190 || /[\u0000-\u001f\u007f]/.test(u + s)) throw erro('Confira o usuário e a senha: há algum caractere estranho.');
    if (daGobox(u)) throw erro(`Esse é o login do painel da GoBox. Aqui vai o login ${PORTAIS[id].de_quem}.`);
    const d = ler(); d[id] = { caixa: fechar(id, { u, s }), conta: mascara(u), em: Math.max(agora(), ((d[id] || {}).em || 0) + 1) }; gravar(d);
  }
  function apagar(id) { conhecido(id); const d = ler(); delete d[id]; gravar(d); }
  /** Esquece todos os logins do portal. */
  function esquecer(id) { conhecido(id); const d = ler(); for (const k of doPortal(id)) delete d[k]; gravar(d); }
  /** Os logins de um portal: ele mesmo e os que vêm depois dele. */
  const doPortal = (id) => Object.keys(PORTAIS).filter((x) => x === id || PORTAIS[x].de === id);
  /** O dono saiu do portal para entrar com outra conta: o próximo login que ele fizer toma o lugar deste. */
  function trocar(id) { if (!Object.hasOwn(PORTAIS, String(id))) return; const d = ler(); let m = false; for (const k of doPortal(id)) if (d[k]) { d[k].troca = true; m = true; } if (m) gravar(d); }
  /** Logins que o portal acabou de aceitar na tela do servidor, na ordem em que foram usados. */
  function aprender(id, logins) {
    conhecido(id); const lugares = doPortal(id); let n = 0;
    logins.forEach(({ usuario, senha }, i) => {
      const u = String(usuario || '').trim(); if (!u || !senha || daGobox(u)) return; const d = ler(); const dono = (k) => { const x = d[k] && abrir(k, d[k].caixa); return x && !daGobox(x.u) ? x.u.toLowerCase() : null; };
      const k = lugares.find((x) => dono(x) === u.toLowerCase()) || lugares.find((x) => !dono(x) || d[x].troca) || lugares[Math.min(i, lugares.length - 1)];
      try { guardar(k, { usuario: u, senha }); n += 1; } catch { /* usuário ou senha fora do comum: fica como estava */ }
    });
    if (n) console.log(`[portais] ${id}: ${n} login(s) guardado(s) pela tela do servidor`); return n;
  }
  /** Uma linha para o painel: o que os aparelhos têm deste portal. */
  function resumo(id) {
    const l = listar().filter((x) => doPortal(id).includes(x.id)); const bom = l.filter((x) => x.tem && !['Login errado', 'Digite de novo'].includes(x.estado[1]));
    if (!bom.length) return { tem: false, texto: 'Aparelhos: login ainda não salvo' };
    const ruim = bom.find((x) => x.estado[1] === 'Confira a senha'); const uso = (ruim || bom.find((x) => x.uso) || {}).uso;
    return { tem: true, texto: ['Aparelhos: ' + (ruim ? 'senha recusada' : bom.length > 1 ? '1º e 2º login salvos' : 'login salvo'), uso].filter(Boolean).join(' · ') };
  }
  /** Para um aparelho já reconhecido. `nada` = não há senha guardada (o aparelho esquece a que recebeu antes). */
  function entregar(id, quem) {
    conhecido(id); const d = ler(); const logins = [];
    for (const k of doPortal(id)) { const p = d[k]; const x = p && abrir(k, p.caixa); if (!x || daGobox(x.u)) continue; p.pediu = { quem: curto(quem), em: agora() }; logins.push({ k, nome: PORTAIS[k].curto || PORTAIS[k].nome, u: x.u, s: x.s, em: p.em }); }
    if (!logins.length) return { nada: true }; gravar(d); console.log(`[portais] ${id}: login entregue a ${curto(quem)}`); return { logins };
  }
  /** O aparelho conta se entrou. Vale só para a senha de agora, não para uma antiga. */
  function contar(id, quem, { k, entrou, falhou } = {}) {
    conhecido(id); if (k && doPortal(id).includes(String(k))) id = String(k); const d = ler(); const p = d[id]; const em = Number(entrou || falhou); if (!p || p.em !== em) return;
    if (entrou) { p.entrou = { quem: curto(quem), em: agora() }; delete p.falhou; } else p.falhou = { quem: curto(quem), em: agora() }; gravar(d);
  }
  const hora = (t) => new Date(t).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ' às');
  function listar() {
    const d = ler();
    return Object.entries(PORTAIS).map(([id, p]) => {
      const g = d[id]; const x = g && abrir(id, g.caixa); const abre = Boolean(x); const errado = abre && daGobox(x.u);
      const estado = !g ? ['', 'Sem login'] : !abre ? ['falta', 'Digite de novo'] : errado ? ['falta', 'Login errado'] : g.falhou ? ['falta', 'Confira a senha'] : ['ok', 'Guardada'];
      const uso = !abre ? '' : errado ? `este é o login do painel da GoBox; coloque o login ${p.de_quem}` : g.falhou ? `não entrou em ${g.falhou.quem}, ${hora(g.falhou.em)}` : g.entrou ? `entrou em ${g.entrou.quem}, ${hora(g.entrou.em)}` : '';
      return { id, nome: p.nome, para: p.onde, estado, conta: abre ? [g.conta, uso].filter(Boolean).join(' · ') : '', tem: Boolean(g), uso };
    });
  }
  return { guardar, apagar, esquecer, trocar, aprender, resumo, entregar, contar, listar };
}
module.exports = { criar, PORTAIS };
