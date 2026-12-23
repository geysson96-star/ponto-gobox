'use strict';
/* global goboxBuscarJson, goboxNormalizar, goboxAgendar, GoboxSessaoExpirada */
// Correios Atende: usa a mesma pesquisa da tela "Objetos Captados" (por período).
// Para cada objeto o portal informa:
//   "a coletar" -> captado no balcão e ainda na agência (com horário de captação);
//   "coletado"  -> já recolhido pelos Correios (horário de captação e de coleta).
// Só os códigos e os horários são enviados ao site.

(function () {
  // Tela do código da agência (MCU), que aparece quando a página volta ao início: preenche o
  // código guardado e entra. Se o login dos Correios ainda vale, o portal volta direto para /app/.
  // (Só o código da agência; usuário e senha nunca são preenchidos aqui.)
  if (!location.pathname.startsWith('/app/')) {
    let tentativas = 0;
    const t = setInterval(async () => {
      if (++tentativas > 20) { clearInterval(t); return; }
      const campo = [...document.querySelectorAll('input')].find((i) => /mcu/i.test(i.placeholder || ''));
      if (!campo) return;
      clearInterval(t);
      const { mcuCorreios } = await chrome.storage.local.get('mcuCorreios');
      if (!/^\d{8}$/.test(String(mcuCorreios || ''))) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(campo, mcuCorreios);
      campo.dispatchEvent(new Event('input', { bubbles: true }));
      campo.dispatchEvent(new Event('change', { bubbles: true }));
      setTimeout(() => {
        const botao = campo.parentElement && campo.parentElement.querySelector('button, [role="button"], svg, i, a');
        if (botao) botao.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        campo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
        const form = campo.closest('form'); if (form && form.requestSubmit) form.requestSubmit();
      }, 600);
    }, 1000);
    return;
  }

  // Período: do dia 1º do mês até hoje. O portal aceita no máximo 7 dias por
  // pesquisa, então o mês é dividido em blocos (1–7, 8–14, 15–21, 22–28, 29–hoje).
  const MAX_DIAS_POR_PESQUISA = 7;

  function ymd(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  // Do dia 1º do mês, ou de 21 dias atrás se for mais cedo: sem isso, o que foi captado no fim do
  // mês passado e coletado depois ficava para sempre como "na agência".
  function inicioLeitura(agora = new Date()) {
    const dia1 = new Date(agora.getFullYear(), agora.getMonth(), 1); const v21 = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() - 21);
    return v21 < dia1 ? v21 : dia1;
  }
  function blocosDoMes(agora = new Date()) {
    const blocos = []; const hoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
    for (let ini = inicioLeitura(agora); ini <= hoje; ini = new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + MAX_DIAS_POR_PESQUISA)) {
      const fim = new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + MAX_DIAS_POR_PESQUISA - 1);
      blocos.push([ymd(ini), ymd(fim < hoje ? fim : hoje)]);
    }
    return blocos;
  }

  // "03-11-2026T16:18:05" (formato do portal, horário de Brasília) -> ISO
  function dataCorreios(v) {
    if (!v) return null;
    const m = String(v).match(/^(\d{2})-(\d{2})-(\d{4})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
    if (m) return new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6] || '00'}-03:00`).toISOString();
    const d = new Date(String(v));
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  // Código da agência (MCU): procura no que a própria página guarda/mostra.
  async function descobrirMcu() {
    const salvo = (await chrome.storage.local.get('mcuCorreios')).mcuCorreios;
    for (const k of Object.keys(localStorage)) {
      const m = String(localStorage.getItem(k) || '').match(/"mcuGeo"\s*:\s*"?(\d{8})/);
      if (m) return m[1];
    }
    const naTela = (document.body && document.body.innerText.match(/\b(\d{8})\s*-\s*[A-ZÀ-Ú]/)) || null;
    if (naTela) return naTela[1];
    if (salvo) return salvo;
    throw new Error('Correios: não encontrei o código da agência (MCU). Informe em Configurar.');
  }

  // Logística reversa: o tipo postal ou o serviço dizem "reverso" (ou é um dos códigos de serviço reverso).
  const SERVICOS_REVERSOS = new Set(['04170', '04677', '03247', '03301', '04600', '04910', '04693', '03336', '03158']);
  function tipoDo(o) {
    const tp = o && o.tipoPostal ? `${o.tipoPostal.descricao || ''} ${o.tipoPostal.categoria || ''} ${o.tipoPostal.familia || ''}` : '';
    const sv = o && o.servico ? String(o.servico.codigo || '') : '';
    if (/revers/i.test(tp) || SERVICOS_REVERSOS.has(sv)) return 'reversa';
    // Logística reversa de loja (ex.: Shein/JET): o destino do objeto é um galpão de "Logística Reversa".
    // Só olha se a palavra aparece no destino; nenhum dado é enviado.
    for (const ev of (o && o.eventos) || []) {
      const d = ev && ev.destinatario; const e = (d && d.endereco) || ev.endereco || {};
      if (/revers/i.test(`${(d && d.nome) || ''} ${e.logradouro || ''} ${e.complemento || ''}`)) return 'reversa';
    }
    return 'envio';
  }

  function corpo(item) {
    if (!item) return null;
    if (typeof item.body === 'string') {
      try { return JSON.parse(item.body); } catch { return null; }
    }
    return item.body;
  }

  // Remetente de cada objeto, para o relatório por cliente do painel. Só o que é novo ou mudou.
  const lojaEnviada = new Map();
  async function enviarLojas(lista) {
    const novos = lista.filter((x) => x.n && lojaEnviada.get(x.c) !== x.t);
    for (let i = 0; i < novos.length; i += 2000) { const parte = novos.slice(i, i + 2000); const r = await chrome.runtime.sendMessage({ tipo: 'gobox-remetentes', fonte: 'correios', itens: parte }).catch(() => null); if (!r || !r.ok) return; for (const x of parte) lojaEnviada.set(x.c, x.t); }
  }

  async function ler() {
    const mcu = await descobrirMcu();
    await chrome.storage.local.set({ mcuCorreios: mcu });
    let r = [];
    for (const [ini, fim] of blocosDoMes()) {
      const url = '/app/atendimento/resumo/busca-objetos-coletados.php?statusAtual=PAGO,ESTORNADO&page=0' +
        `&data=${ini}&dataFim=${fim}&mcuAgencia=${mcu}&size=2000&sort=dataHora,desc`;
      const parte = await goboxBuscarJson(url);
      r = r.concat(Array.isArray(parte) ? parte : [parte]);
    }

    const pacotes = new Map(); const lojas = [];
    // Quem postou: só o nome do remetente (nunca documento, endereço ou destinatário).
    const quemPostou = (o) => { for (const ev of [...((o && o.eventos) || [])].reverse()) if (ev && ev.remetente && ev.remetente.nome) return String(ev.remetente.nome).trim().slice(0, 80); return ''; }; // o último da lista é a postagem; o primeiro, a coleta
    for (const parte of r) {
      if (parte && parte.erro) {
        const msg = String((parte.body && parte.body.msgs) || '');
        if (/nenhum|não encontrad|nao encontrad/i.test(msg)) continue; // período sem objetos
        if (/sess|login|token|autentic/i.test(msg)) throw new GoboxSessaoExpirada('Correios: sessão expirada. Faça login de novo.');
        throw new Error(`Correios: ${msg.slice(0, 120) || 'o portal respondeu com erro.'}`);
      }
      const b = corpo(parte);
      for (const it of (b && b.itens) || []) {
        if (it.coletado && !it.coletado.mensagem && it.coletado.codObjeto) {
          const ev = it.coletado.eventos || [];
          const c = goboxNormalizar(it.coletado.codObjeto);
          if (c) {
            pacotes.set(c, {
              codigo: c, situacao: 'enviado', rotulo: 'Coletado pelos Correios', tipo: tipoDo(it.coletado),
              recebidoEm: dataCorreios(ev.length ? ev[ev.length - 1].dtHrCriado : null),
              saidaEm: dataCorreios(ev.length ? ev[0].dtHrCriado : null)
            }); lojas.push([c, quemPostou(it.coletado)]);
          }
        } else if (it.acoletar && it.acoletar.codObjeto) {
          const ev = it.acoletar.eventos || [];
          const c = goboxNormalizar(it.acoletar.codObjeto);
          if (c && !pacotes.has(c)) {
            pacotes.set(c, {
              codigo: c, situacao: 'na_agencia', rotulo: 'Na agência, aguardando coleta dos Correios', tipo: tipoDo(it.acoletar),
              recebidoEm: dataCorreios(ev.length ? ev[0].dtHrCriado : null), saidaEm: null
            }); lojas.push([c, quemPostou(it.acoletar)]);
          }
        }
      }
    }
    enviarLojas(lojas.map(([c, n]) => { const p = pacotes.get(c); return { c, n, r: p.recebidoEm, s: p.saidaEm, t: p.situacao }; })).catch(() => {});
    const naAgencia = [...pacotes.values()].filter((p) => p.situacao === 'na_agencia').map((p) => p.codigo);
    return { pacotes: [...pacotes.values()], modo: 'eventos', conferencia: [{ tipos: ['envio', 'reversa'], presentes: naAgencia, total: naAgencia.length, desde: inicioLeitura().toISOString() }] };
  }

  // Lê a cada 3 minutos (sem recarregar a página).
  // Sessão vencida: recarrega a página uma vez (no máximo a cada 5 min). Se o login central dos
  // Correios ainda vale, o portal renova sozinho e o código da agência é preenchido acima.
  async function lerRenovando() {
    try { return await ler(); }
    catch (e) {
      if (e instanceof GoboxSessaoExpirada) {
        const { correiosRenovadoEm } = await chrome.storage.local.get('correiosRenovadoEm');
        if (!correiosRenovadoEm || Date.now() - correiosRenovadoEm > 5 * 60_000) {
          await chrome.storage.local.set({ correiosRenovadoEm: Date.now() });
          setTimeout(() => location.assign('/app/'), 2000);
        }
      }
      throw e;
    }
  }
  goboxAgendar('correios', lerRenovando, 3);
}());
