'use strict';
// Monitoramento das câmeras no SERVIDOR_GEYSSON. Quem olha as fotos e avisa no Telegram é outro programa do S23
// (vigia-van, na pasta ~/vigia-van). Os dois conversam por arquivos nessa pasta: aqui se lê o que ele viu e se deixam pedidos.
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const crypto = require('node:crypto');
const erro = (m, status = 400) => Object.assign(new Error(m), { status });
const ORDENS = ['vigiar hoje', 'vigiar amanha', 'nao vigiar hoje', 'vigiar todos', 'so domingo', 'testar'];
const DIAS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];
const dia = (ms) => new Date(ms - 3 * 3600_000).toISOString().slice(0, 10); // Bahia

function criar({ pasta = process.env.VIGIA_PASTA || path.join(os.homedir(), 'vigia-van'), servicos = async () => [], fetchFn = fetch, agora = () => Date.now() } = {}) {
  const em = (n) => path.join(pasta, n); const ler = (n) => { try { return JSON.parse(fs.readFileSync(em(n), 'utf8')); } catch { return null; } };
  const gravar = (n, d) => { fs.writeFileSync(em(`${n}.site`), JSON.stringify(d), { mode: 0o600 }); fs.renameSync(em(`${n}.site`), em(n)); };
  const existe = () => fs.existsSync(em('vigia_van.py')); const exigir = () => { if (!existe()) throw erro('O programa das câmeras não está neste servidor.', 409); };
  const espera = () => { const p = ler('parear.json'); return p && p.ate * 1000 > agora() ? { codigo: p.codigo, bot: p.bot || '', somar: p.somar === true, ate: new Date(p.ate * 1000).toISOString() } : null; };
  // Outras pessoas que também recebem. O número da conversa no Telegram não sai daqui: a tela só vê o nome.
  const quemMais = () => (Array.isArray(ler('quem-mais.json')) ? ler('quem-mais.json') : []).filter((q) => q && q.id && q.chat);
  const telegram = () => { const t = ler('telegram.json'); return t ? { ...t, mais: quemMais().map(({ id, nome, usuario }) => ({ id, nome, usuario })) } : null; };
  function tirar(id) { const l = quemMais(); const x = l.find((q) => q.id === id); if (!x) throw erro('Essa pessoa já não recebe.', 404); gravar('quem-mais.json', l.filter((q) => q.id !== id)); return x.nome; }
  async function situacao() {
    if (!existe()) return { existe: false };
    const m = ler('estado.json') || {}; const hoje = dia(agora()); const amanha = dia(agora() + 86400_000); const extras = Array.isArray(m.extras) ? m.extras : [];
    const s = (await servicos()).find((x) => x.nome === 'vigia-van'); const e = m.entregas && Array.isArray(m.entregas.dias) ? m.entregas : { dias: m.modo === 'todos' ? [...DIAS] : ['dom'], de: '00:00', ate: '23:59' };
    const vigia = (d) => e.dias.includes(DIAS[(new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7]) || extras.includes(d); const u = ler('ultima.json');
    return { existe: true, online: Boolean(s && s.online), entregas: { ...e, datas: extras.filter((d) => d >= hoje), texto: quando({ ...e, datas: extras.filter((d) => d >= hoje) }) }, pedidos: pedidos().map((r) => ({ ...r, texto: textoDe(r) })), hoje: vigia(hoje), amanha: vigia(amanha), fixo: e.dias.includes(DIAS[(new Date(`${hoje}T12:00:00Z`).getUTCDay() + 6) % 7]), ultima: u && fs.existsSync(em('ultima.jpg')) ? u : null, eventos: (ler('historico.json') || []).slice(-60).reverse(),
      fotosHoje: m.dia_emails === hoje ? Number(m.emails) || 0 : 0, telegram: telegram(), trocando: espera() };
  }
  function foto(nome) {
    const n = String(nome || ''); const a = n === 'ultima.jpg' ? em(n) : /^\d{8}-\d{6}-\d{3}\.jpg$/.test(n) ? path.join(pasta, 'fotos', n) : null; if (!a || !fs.existsSync(a)) throw erro('Foto não encontrada.', 404); return a;
  }
  function ordem(texto) { exigir(); if (!ORDENS.includes(texto)) throw erro('Pedido desconhecido.'); gravar('comando.json', { texto }); }
  // Troca do Telegram: com chave, usa um robô novo; sem chave, o mesmo robô passa a avisar outra pessoa.
  // Com `somar`, ninguém sai: mais uma pessoa passa a receber, pelo mesmo robô.
  async function trocar({ chave, somar } = {}) {
    exigir(); const mais = somar === true; if (mais && quemMais().length >= 5) throw erro('Já são 6 pessoas recebendo. Tire uma antes.', 409); const c = mais ? '' : String(chave || '').trim(); let bot = (ler('telegram.json') || {}).bot || '';
    if (c) {
      if (!/^\d{6,12}:[\w-]{30,60}$/.test(c)) throw erro('Essa chave não parece completa. Copie de novo do BotFather, inteira.');
      let r; try { r = await fetchFn(`https://api.telegram.org/bot${c}/getMe`, { signal: AbortSignal.timeout(20_000) }); } catch { throw erro('Não consegui falar com o Telegram agora. Tente de novo.', 502); } // sem repetir o endereço: ele leva a chave
      const d = await r.json().catch(() => ({})); if (!r.ok || !d.ok) throw erro('O Telegram não aceitou essa chave. Copie de novo do BotFather.', 409); bot = d.result.username || '';
    }
    gravar('parear.json', { codigo: String(crypto.randomInt(100000, 1000000)), bot, ate: Math.floor(agora() / 1000) + 15 * 60, ...(c ? { token: c } : {}), ...(mais ? { somar: true } : {}) }); return espera();
  }

  // ---------- dias, horários e outros pedidos ----------
  const HORA = /^([01]\d|2[0-3]):[0-5]\d$/; const DATA = /^\d{4}-\d{2}-\d{2}$/;
  const lista = (v) => (Array.isArray(v) ? v : String(v || '').split(/[\s,;]+/)).map((x) => String(x).trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')).filter(Boolean);
  function dias(v) { const l = lista(v); if (l.some((x) => /^tod/.test(x))) return [...DIAS]; const r = [...new Set(l.map((x) => x.slice(0, 3)))]; const ruim = r.find((x) => !DIAS.includes(x)); if (ruim) throw erro(`Não entendi o dia “${ruim}”. Use seg, ter, qua, qui, sex, sab, dom ou todos.`); return DIAS.filter((d) => r.includes(d)); }
  const datas = (v) => { const l = lista(v); if (l.some((x) => !DATA.test(x))) throw erro('As datas precisam vir como 2026-12-31.'); return l.slice(0, 20); };
  const hora = (v, padrao) => { const h = String(v || '').trim(); if (!h) return padrao; const x = /^\d:/.test(h) ? `0${h}` : h; if (!HORA.test(x)) throw erro('A hora precisa vir como 08:00.'); return x; };
  const quando = (r) => { const d = r.dias || []; const n = { seg: 'segunda', ter: 'terça', qua: 'quarta', qui: 'quinta', sex: 'sexta', sab: 'sábado', dom: 'domingo' }; const q = d.length === 7 || (!d.length && !(r.datas || []).length) ? 'todos os dias' : [...d.map((x) => n[x]), ...(r.datas || []).map((x) => x.split('-').reverse().slice(0, 2).join('/'))].join(', '); const inteiro = (r.de || '00:00') === '00:00' && (r.ate || '23:59') === '23:59'; return `${q}, ${inteiro ? 'o dia todo' : `das ${r.de} às ${r.ate}`}`; };
  // Avisos de entrega (o que o vigia já sabe fazer): em que dias e horas.
  function programar(p = {}) {
    exigir(); const e = { dias: dias(p.dias), de: hora(p.de, '00:00'), ate: hora(p.ate, '23:59') }; const x = datas(p.datas); if (!e.dias.length && !x.length) throw erro('Escolha pelo menos um dia.');
    gravar('comando.json', { texto: 'programar', entregas: e, datas: x }); return `Avisos de entrega: ${quando({ ...e, datas: x })}.`;
  }
  const pedidos = () => (Array.isArray(ler('regras.json')) ? ler('regras.json') : []);
  const textoDe = (r) => `${r.tipo === 'pessoas' ? 'Conta as pessoas' : `Procura: ${r.o_que}`}, ${quando(r)}${r.ate_dia ? `, até ${r.ate_dia.split('-').reverse().join('/')}` : ''}.${r.avisar ? ' Avisa no Telegram.' : ''}${r.relatorio ? ` Manda o relatório às ${r.relatorio}.` : ''}`;
  function criarPedido(p = {}) {
    exigir(); const l = pedidos(); if (l.length >= 8) throw erro('Já são 8 pedidos. Apague um antes.'); const tipo = p.tipo === 'pessoas' ? 'pessoas' : 'procurar'; const oQue = String(p.o_que || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (tipo === 'procurar' && oQue.length < 3) throw erro('Diga o que procurar na foto.'); const ate = String(p.ate_dia || '').trim(); if (ate && !DATA.test(ate)) throw erro('A data final precisa vir como 2026-12-31.');
    const r = { id: `p${crypto.randomBytes(4).toString('hex')}`, nome: String(p.nome || '').replace(/\s+/g, ' ').trim().slice(0, 60) || (tipo === 'pessoas' ? 'Pessoas na frente da loja' : oQue.slice(0, 60)), tipo, ...(tipo === 'procurar' ? { o_que: oQue } : {}), dias: dias(p.dias), datas: datas(p.datas), de: hora(p.de, '00:00'), ate: hora(p.ate, '23:59'), avisar: p.avisar === true || p.avisar === 'sim', relatorio: hora(p.relatorio, null), ate_dia: ate || null };
    gravar('regras.json', [...l, r]); return { ...r, texto: textoDe(r) };
  }
  function apagarPedido(id) { const l = pedidos(); const x = l.find((r) => r.id === id); if (!x) throw erro('Não achei esse pedido.', 404); gravar('regras.json', l.filter((r) => r.id !== id)); return x.nome; }
  // Relatório: soma, por hora, o que o vigia anotou. A conta é por foto (a câmera manda foto quando há movimento), não por pessoa única.
  function relatorio({ id, dia1, dia2 = dia1, de, ate } = {}) {
    if (!DATA.test(dia1 || '') || !DATA.test(dia2 || '')) throw erro('Escolha o dia.'); const h1 = hora(de, '00:00'); const h2 = hora(ate, '23:59'); let l = [];
    try { l = fs.readFileSync(em('observacoes.jsonl'), 'utf8').split('\n').filter(Boolean).map((x) => { try { return JSON.parse(x); } catch { return null; } }).filter((x) => x && x.regra === id && x.em.slice(0, 10) >= dia1 && x.em.slice(0, 10) <= dia2 && x.em.slice(11, 16) >= h1 && x.em.slice(11, 16) <= h2); } catch { /* nada anotado ainda */ }
    const unicas = [...new Map(l.map((x) => [x.em, x])).values()].sort((a, b) => a.em.localeCompare(b.em)); const horas = {};
    for (const x of unicas) { const h = horas[x.em.slice(11, 13)] = horas[x.em.slice(11, 13)] || { fotos: 0, com: 0, maximo: 0, soma: 0 }; h.fotos += 1; h.com += x.n > 0 ? 1 : 0; h.maximo = Math.max(h.maximo, x.n); h.soma += x.n; }
    return { fotos: unicas.length, com: unicas.filter((x) => x.n > 0).length, horas: Object.entries(horas).sort(([a], [b]) => a.localeCompare(b)).map(([h, x]) => ({ hora: `${h}h`, fotos: x.fotos, com: x.com, maximo: x.maximo, media: Math.round(10 * x.soma / x.fotos) / 10 })), exemplos: unicas.filter((x) => x.n > 0).slice(-8).map((x) => ({ em: x.em, n: x.n, texto: x.texto })) };
  }
  // Dia que já passou: o vigia busca as fotos na lixeira do Gmail do robô (30 dias) e anota como se fosse um pedido.
  async function passado({ tipo, o_que: oQue, dia: d, de, ate, andamento = () => {}, esperaMs = 7 * 60_000, passoMs = 3000 } = {}) {
    exigir(); if (!DATA.test(d || '')) throw erro('Escolha o dia.'); if (d > dia(agora()) || d < dia(agora() - 30 * 86400_000)) throw erro('As fotos ficam guardadas só por 30 dias.');
    const p = tipo === 'pessoas' ? { tipo } : { tipo: 'procurar', o_que: String(oQue || '').trim().slice(0, 300) }; if (p.tipo === 'procurar' && p.o_que.length < 3) throw erro('Diga o que procurar na foto.');
    p.id = `v${crypto.createHash('sha256').update(`${p.tipo}|${(p.o_que || '').toLowerCase()}`).digest('hex').slice(0, 8)}`; const id = crypto.randomBytes(5).toString('hex'); gravar('passado.json', { id, regra: p, dia: d, de: hora(de, '00:00'), ate: hora(ate, '23:59') });
    const fim = Date.now() + esperaMs; let s = null;
    while (Date.now() < fim) { await new Promise((ok) => { setTimeout(ok, passoMs); }); s = ler('passado-situacao.json'); if (s && s.id === id) { andamento(s); if (s.estado === 'pronto') break; if (s.estado === 'erro') throw erro('Não consegui abrir as fotos antigas agora. Tente de novo mais tarde.', 502); } }
    if (!s || s.id !== id) throw erro('O vigia não respondeu. Veja se ele está no ar em Monitoramento.', 502);
    return { completo: s.estado === 'pronto', fotosNoPeriodo: s.fotos_no_periodo || 0, analisadas: s.feitas || 0, ...relatorio({ id: p.id, dia1: d, de, ate }) };
  }
  const cancelar = () => { fs.rmSync(em('parear.json'), { force: true }); };
  return { situacao, foto, ordem, trocar, tirar, cancelar, programar, pedidos, criarPedido, apagarPedido, relatorio, passado };
}
module.exports = { criar };
