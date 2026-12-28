'use strict';
// Monitoramento das câmeras no SERVIDOR_GEYSSON. Quem olha as fotos e avisa no Telegram é outro programa do S23
// (vigia-van, na pasta ~/vigia-van). Os dois conversam por arquivos nessa pasta: aqui se lê o que ele viu e se deixam pedidos.
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const crypto = require('node:crypto');
const erro = (m, status = 400) => Object.assign(new Error(m), { status });
const ORDENS = ['vigiar hoje', 'vigiar amanha', 'nao vigiar hoje', 'vigiar todos', 'so domingo', 'testar'];
const dia = (ms) => new Date(ms - 3 * 3600_000).toISOString().slice(0, 10); // Bahia

function criar({ pasta = process.env.VIGIA_PASTA || path.join(os.homedir(), 'vigia-van'), servicos = async () => [], fetchFn = fetch, agora = () => Date.now() } = {}) {
  const em = (n) => path.join(pasta, n); const ler = (n) => { try { return JSON.parse(fs.readFileSync(em(n), 'utf8')); } catch { return null; } };
  const gravar = (n, d) => { fs.writeFileSync(em(`${n}.site`), JSON.stringify(d), { mode: 0o600 }); fs.renameSync(em(`${n}.site`), em(n)); };
  const existe = () => fs.existsSync(em('vigia_van.py')); const exigir = () => { if (!existe()) throw erro('O programa das câmeras não está neste servidor.', 409); };
  const espera = () => { const p = ler('parear.json'); return p && p.ate * 1000 > agora() ? { codigo: p.codigo, bot: p.bot || '', ate: new Date(p.ate * 1000).toISOString() } : null; };
  async function situacao() {
    if (!existe()) return { existe: false };
    const m = ler('estado.json') || {}; const hoje = dia(agora()); const amanha = dia(agora() + 86400_000); const extras = Array.isArray(m.extras) ? m.extras : []; const domingo = (d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 0;
    const s = (await servicos()).find((x) => x.nome === 'vigia-van'); const modo = m.modo === 'todos' ? 'todos' : 'domingo'; const vigia = (d) => modo === 'todos' || domingo(d) || extras.includes(d); const u = ler('ultima.json');
    return { existe: true, online: Boolean(s && s.online), modo, hoje: vigia(hoje), amanha: vigia(amanha), domingo: domingo(hoje), ultima: u && fs.existsSync(em('ultima.jpg')) ? u : null, eventos: (ler('historico.json') || []).slice(-60).reverse(),
      fotosHoje: m.dia_emails === hoje ? Number(m.emails) || 0 : 0, telegram: ler('telegram.json'), trocando: espera() };
  }
  function foto(nome) {
    const n = String(nome || ''); const a = n === 'ultima.jpg' ? em(n) : /^\d{8}-\d{6}-\d{3}\.jpg$/.test(n) ? path.join(pasta, 'fotos', n) : null; if (!a || !fs.existsSync(a)) throw erro('Foto não encontrada.', 404); return a;
  }
  function ordem(texto) { exigir(); if (!ORDENS.includes(texto)) throw erro('Pedido desconhecido.'); gravar('comando.json', { texto }); }
  // Troca do Telegram: com chave, usa um robô novo; sem chave, o mesmo robô passa a avisar outra pessoa.
  async function trocar({ chave } = {}) {
    exigir(); const c = String(chave || '').trim(); let bot = (ler('telegram.json') || {}).bot || '';
    if (c) {
      if (!/^\d{6,12}:[\w-]{30,60}$/.test(c)) throw erro('Essa chave não parece completa. Copie de novo do BotFather, inteira.');
      let r; try { r = await fetchFn(`https://api.telegram.org/bot${c}/getMe`, { signal: AbortSignal.timeout(20_000) }); } catch { throw erro('Não consegui falar com o Telegram agora. Tente de novo.', 502); } // sem repetir o endereço: ele leva a chave
      const d = await r.json().catch(() => ({})); if (!r.ok || !d.ok) throw erro('O Telegram não aceitou essa chave. Copie de novo do BotFather.', 409); bot = d.result.username || '';
    }
    gravar('parear.json', { codigo: String(crypto.randomInt(100000, 1000000)), bot, ate: Math.floor(agora() / 1000) + 15 * 60, ...(c ? { token: c } : {}) }); return espera();
  }
  const cancelar = () => { fs.rmSync(em('parear.json'), { force: true }); };
  return { situacao, foto, ordem, trocar, cancelar };
}
module.exports = { criar };
