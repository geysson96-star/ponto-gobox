'use strict';
// Aviso no celular do dono (app ntfy), pelo mesmo canal do monitor do S23.
const fs = require('node:fs');
const path = require('node:path');
async function avisar(dataDir, titulo, texto, { prioridade = 'high', tags = 'warning', abrir = '', abrirSite = '', pagina = '/admin/servidor.html' } = {}) {
  let canal = process.env.NTFY_TOPICO || '';
  try { canal = canal || JSON.parse(fs.readFileSync(path.join(dataDir, 'monitor.json'), 'utf8')).topico || ''; } catch { /* sem monitor */ }
  if (!canal || process.env.NODE_ENV === 'test') return false;
  // As telas do servidor ficam no site dele; as da empresa, no da GoBox.
  const lados = require('./lados'); const site = lados.separado() && /^\/admin\/(servidor|tecnico|cameras|achadinhos|lojas|avisos)\.html$/.test(pagina) ? lados.endereco() : String(process.env.SITE_FIXO || '').replace(/\/$/, '');
  try {
    await fetch(`https://ntfy.sh/${encodeURIComponent(canal)}`, { method: 'POST', signal: AbortSignal.timeout(10_000), body: texto,
      headers: { Title: `=?UTF-8?B?${Buffer.from(titulo).toString('base64')}?=`, Priority: prioridade, Tags: tags, ...(abrirSite ? { Click: abrirSite } : site ? { Click: `${site}${pagina}${abrir}` } : {}) } });
    return true;
  } catch { return false; }
}
module.exports = { avisar };
