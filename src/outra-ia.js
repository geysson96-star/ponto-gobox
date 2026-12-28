'use strict';
// Texto pronto para colar em qualquer IA de conversa: o guia (docs/para-outra-ia.md), como o servidor está agora e os
// últimos erros. Sem senhas, chaves, telefones nem e-mails.
const fs = require('node:fs'); const path = require('node:path');
const limpar = (t) => require('./servidor-acoes').limpar(String(t)).replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '•••@•••').replace(/\d{6,}:[\w-]{20,}/g, '•••');
async function texto({ situacao, registros, servicos = [] }) {
  const guia = fs.readFileSync(path.join(__dirname, '..', 'docs', 'para-outra-ia.md'), 'utf8').trim(); const l = []; let s = {}; try { s = await situacao(); } catch (e) { l.push(`- Não consegui ler a situação: ${e.message}`); }
  if (s.siteFora) l.push('- O site da GoBox (gobox-site) NÃO está respondendo.');
  for (const x of s.servicos || []) l.push(`- ${x.nome}: ${x.online ? 'no ar' : `PARADO (${x.situacao})`}, reiniciou ${x.reinicios} vez(es)${x.memoriaMb ? `, ${x.memoriaMb} MB` : ''}`);
  for (const f of s.fontes || []) l.push(`- Portal ${f.nome}: ${f.situacao}${(s.motivos || {})[f.id] && s.motivos[f.id] !== 'ok' ? ` (${s.motivos[f.id]})` : ''}`);
  if (s.whatsapp) l.push(`- WhatsApp do robô: ${s.whatsapp.conectado ? 'conectado' : 'desconectado'}`);
  if (s.bateria) l.push(`- Bateria ${s.bateria.nivel}%, ${s.bateria.carregando ? 'na tomada' : 'fora da tomada'}${s.bateria.temperatura != null ? `, ${Math.round(s.bateria.temperatura)} °C` : ''}`);
  if (s.disco) l.push(`- Espaço livre: ${Math.round(s.disco.livreGb)} GB`);
  const erros = []; for (const n of servicos) { try { const e = registros(n).error.slice(-6); if (e.length) erros.push(`${n}:\n${e.join('\n')}`); } catch { /* sem registro */ } }
  return limpar(`${guia}\n\n---\n\n# Como o servidor está agora\n\n${l.join('\n')}\n\n# Últimas linhas de erro de cada programa (podem ser antigas)\n\n${erros.join('\n\n').slice(0, 6000) || 'Nenhuma.'}\n\n---\n\n# O que eu preciso\n\n`);
}
module.exports = { texto };
