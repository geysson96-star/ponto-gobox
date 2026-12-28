'use strict';
// Resumo diário para o grupo de WhatsApp dos colaboradores (padrão: "GoBox_Colaboradores").
// Uma vez por dia (padrão 9h, horário da Bahia) monta duas mensagens com o que está na aba Pendências:
//  - Mercado Livre: reportar, para distribuir, nova tentativa, para coleta, retirada vencida, perdidos;
//  - Shopee: retirada vencida, falha na coleta, perdidos.
// O robô do WhatsApp do S23 pega a mensagem em /api/aviso-equipe/proximo e manda no grupo.
const atencao = require('./atencao');

const CONFIG_PADRAO = { ativo: false, hora: 9, grupo: 'GoBox_Colaboradores' };
const FUSO_MS = 3 * 3600_000; // America/Bahia (UTC-3, sem horário de verão)
const MAX_CODIGOS = 40;

function garantir(db) { db.exec('CREATE TABLE IF NOT EXISTS aviso_equipe (k TEXT PRIMARY KEY, v TEXT)'); }
const ler = (db, k, padrao) => { garantir(db); const r = db.prepare('SELECT v FROM aviso_equipe WHERE k = ?').get(k); try { return r ? JSON.parse(r.v) : padrao; } catch { return padrao; } };
const gravar = (db, k, v) => { garantir(db); db.prepare('INSERT OR REPLACE INTO aviso_equipe (k, v) VALUES (?, ?)').run(k, JSON.stringify(v)); };

function config(db) { return { ...CONFIG_PADRAO, ...ler(db, 'config', {}) }; }
function salvarConfig(db, c = {}) {
  const atual = config(db);
  if (typeof c.ativo === 'boolean') atual.ativo = c.ativo;
  if (Number.isInteger(Number(c.hora)) && Number(c.hora) >= 5 && Number(c.hora) <= 21) atual.hora = Number(c.hora);
  if (typeof c.grupo === 'string' && c.grupo.trim()) atual.grupo = c.grupo.trim().slice(0, 80);
  gravar(db, 'config', atual);
  return atual;
}

const local = (agora) => new Date(agora - FUSO_MS);
const diaLocal = (agora) => local(agora).toISOString().slice(0, 10);
const dm = (iso) => { if (!iso) return ''; const d = local(Date.parse(iso)); return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const hm = (iso) => { const d = local(Date.parse(iso)); return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };

function bloco(titulo, instrucao, itens, linha) {
  if (!itens.length) return null;
  const mostrar = itens.slice(0, MAX_CODIGOS).map((i) => `• ${linha(i)}`);
  if (itens.length > MAX_CODIGOS) mostrar.push(`• … e mais ${itens.length - MAX_CODIGOS}`);
  return [`*${titulo} (${itens.length})*`, instrucao ? `_${instrucao}_` : null, ...mostrar].filter(Boolean).join('\n');
}
const TIPO_ML = { delivery: 'Delivery', nex: 'Next', retirada: 'Retirada', devolucao: 'Devolução' };
const comDias = (i) => (i.dias !== null && i.dias !== undefined ? ` · ${i.dias === 0 ? 'chegou hoje' : `${i.dias} dia${i.dias === 1 ? '' : 's'}`}` : '');

// Monta as mensagens do dia com o que está na Atenção agora.
function montar(db, agora = Date.now()) {
  const l = atencao.listar(db, agora);
  const de = (f, cat) => (l[f] || []).filter((i) => i.categoria === cat);
  const hoje = dm(new Date(agora).toISOString());
  const velho = (f) => l.atualizado[f] && agora - Date.parse(l.atualizado[f]) > 2 * 3600_000 ? `\n_Dados do portal de ${dm(l.atualizado[f])} às ${hm(l.atualizado[f])}._` : '';

  const ml = [
    bloco('Reportar (vencidos)', 'Escanear na tela "Pacotes para reportar" do Places', de('ml', 'reportar'), (i) => `${i.codigo} (${TIPO_ML[i.tipo] || i.tipo || 'ML'})`),
    bloco('Para distribuir', 'Chegaram e ainda não entraram em rota: separar e colocar em rota', de('ml', 'distribuir'), (i) => `${i.codigo}${i.recebidoEm ? ` · chegou ${dm(i.recebidoEm)}` : ''}`),
    bloco('Nova tentativa', 'Voltaram da rota: o motorista bipa de novo e sai em rota', de('ml', 'nova'), (i) => `${i.codigo}${comDias(i)}`),
    // Para coleta: insucesso, prazo vencido e Delivery que o ML não quer mais em rota; devoluções comuns já ficam separadas.
    bloco('Para coleta do ML', 'Procurar e separar para o motorista da coleta', de('ml', 'coleta').filter((i) => i.problema || i.tipo === 'delivery'), (i) => `${i.codigo} (${TIPO_ML[i.tipo] || i.tipo || 'ML'})`),
    bloco('Retirada vencida', 'O comprador não retirou no prazo', de('ml', 'retirada'), (i) => `${i.codigo}${comDias(i)}`),
    bloco('Perdidos', 'Procurar na agência', de('ml', 'perdido'), (i) => i.codigo)
  ].filter(Boolean);
  const sp = [
    bloco('Retirada vencida', 'O comprador não retirou: separar para devolver', de('shopee', 'retirada'), (i) => `${i.codigo}${i.status ? ` · ${i.status}` : ''}`),
    bloco('Falha na coleta', 'O motorista da Shopee não levou: separar para a próxima coleta', de('shopee', 'falha'), (i) => `${i.codigo}${comDias(i)}`),
    bloco('Perdidos', 'Procurar na agência', de('shopee', 'perdido'), (i) => i.codigo)
  ].filter(Boolean);

  // Retorno da rota de ontem: cada motorista com insucesso tem que ter devolvido os pacotes.
  let retorno = null;
  try {
    const ontem = new Date(agora - FUSO_MS - 86400_000).toISOString().slice(0, 10);
    const d = require('./rotas-ml').retornoMotoristas(db, agora, 3).find((x) => x.dia === ontem);
    const comFalha = d ? d.motoristas.filter((m) => m.falhas || m.informados) : [];
    if (comFalha.length) {
      retorno = [`*Retorno da rota de ontem (${dm(new Date(Date.parse(`${ontem}T12:00:00Z`)).toISOString())})*`, '_Conferir se cada motorista devolveu os pacotes que não entregou_',
        ...comFalha.map((m) => `• ${m.motorista}: ${m.falhas} insucesso${m.falhas === 1 ? '' : 's'} no ML${m.informados === null ? ' (não informou no link)' : ` (informou ${m.informados})`}${m.voltaram === null ? '' : ` · voltaram ${m.voltaram}`}${m.entreguesDepois ? ` · ${m.entreguesDepois} entregue(s) depois` : ''}${m.faltam ? ` · *falta devolver ${m.faltam}*` : m.voltaram === null ? '' : ' · ok'}`),
        d.semDono && d.faltamDia ? `• No total faltam ${d.faltamDia} pacote(s) voltar` : null].filter(Boolean).join('\n');
    }
  } catch { /* sem rotas */ }
  if (retorno) ml.push(retorno);

  return [
    `*Mercado Livre — tarefas de ${hoje}*\n\n${ml.length ? ml.join('\n\n') : 'Nada pendente hoje.'}${velho('ml')}`,
    `*Shopee — tarefas de ${hoje}*\n\n${sp.length ? sp.join('\n\n') : 'Nada pendente hoje.'}${velho('shopee')}`
  ];
}

// O robô pergunta a cada minuto. Responde com as mensagens só na hora certa e uma vez por dia
// (ou quando o dono toca em "Enviar agora").
function proximo(db, agora = Date.now()) {
  const c = config(db);
  const e = ler(db, 'estado', {});
  const dia = diaLocal(agora);
  const forcar = Boolean(e.forcar);
  if (!forcar) {
    if (!c.ativo || e.ultimoDia === dia) return null;
    const h = local(agora).getUTCHours();
    // Só na janela da hora marcada (até 3 h depois): ligar à tarde não manda na hora; fica para o dia seguinte.
    if (h < c.hora || h >= Math.min(c.hora + 3, 23)) return null;
    if (e.falhouEm && agora - Date.parse(e.falhouEm) < 15 * 60_000) return null;
  }
  if (e.enviandoEm && agora - Date.parse(e.enviandoEm) < 10 * 60_000) return null;
  gravar(db, 'estado', { ...e, enviandoEm: new Date(agora).toISOString() });
  let mensagens = montar(db, agora);
  if (forcar) {
    if (e.forcar.so === 'ml') mensagens = mensagens.slice(0, 1); else if (e.forcar.so === 'shopee') mensagens = mensagens.slice(1);
    // Segundo envio no mesmo dia: avisa que substitui o anterior, para ninguém seguir a lista velha.
    if (e.ultimoDia === dia) mensagens = mensagens.map((m) => `*LISTA ATUALIZADA às ${hm(new Date(agora).toISOString())}*\nVale esta no lugar da que foi enviada mais cedo.\n\n${m}`);
  }
  return { id: forcar ? `manual-${agora}` : dia, grupo: c.grupo, mensagens };
}

function resultado(db, id, { ok, erro } = {}, agora = Date.now()) {
  const e = ler(db, 'estado', {});
  const novo = { ...e, enviandoEm: null, forcar: false, ultimo: { em: new Date(agora).toISOString(), ok: Boolean(ok), erro: ok ? null : String(erro || 'falhou').slice(0, 200) } };
  if (ok) { if (/^\d{4}-\d{2}-\d{2}$/.test(String(id))) novo.ultimoDia = id; novo.falhouEm = null; }
  else novo.falhouEm = new Date(agora).toISOString();
  gravar(db, 'estado', novo);
  return { ok: true };
}

// so: 'ml' ou 'shopee' manda só uma das listas.
function enviarAgora(db, { so } = {}) { const e = ler(db, 'estado', {}); gravar(db, 'estado', { ...e, forcar: { so: ['ml', 'shopee'].includes(so) ? so : null }, enviandoEm: null }); return { ok: true }; }

function resumo(db, agora = Date.now()) {
  const e = ler(db, 'estado', {});
  return { config: config(db), ultimo: e.ultimo || null, enviadoHoje: e.ultimoDia === diaLocal(agora), naFila: Boolean(e.forcar), previa: montar(db, agora) };
}

module.exports = { config, salvarConfig, montar, proximo, resultado, enviarAgora, resumo };
