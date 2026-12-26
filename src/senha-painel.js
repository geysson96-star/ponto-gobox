'use strict';
// Troca da senha do administrador pelo próprio painel. O hash novo fica em data/senha-painel.json
// (só neste servidor, nunca na cópia do Firebase). Se a senha do .env for trocada depois, à mão
// (scripts/trocar-senha-painel.sh, para quem esqueceu a senha), a do .env volta a valer.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const erro = (m, status = 400) => Object.assign(new Error(m), { status });

function criar({ config }) {
  const arquivo = config.DATA_DIR ? path.join(config.DATA_DIR, 'senha-painel.json') : null;
  const doEnv = sha(config.ADMIN_PASSWORD_HASH || '');
  if (arquivo && config.ADMIN_USER) {
    try {
      const g = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
      if (g.doEnv === doEnv && /^\$2[aby]\$/.test(g.hash)) config.ADMIN_PASSWORD_HASH = g.hash;
    } catch { /* nunca trocada pelo painel */ }
  }
  async function trocar(nova, repetida) {
    const s = String(nova || '');
    if (s.length < 8) throw erro('A senha nova precisa ter pelo menos 8 caracteres.');
    if (Buffer.byteLength(s) > 72) throw erro('A senha nova é longa demais (máximo 72 caracteres).');
    if (s !== String(repetida || '')) throw erro('As duas senhas novas não são iguais.');
    if (s !== s.trim()) throw erro('A senha não pode começar nem terminar com espaço.');
    if (await bcrypt.compare(s, config.ADMIN_PASSWORD_HASH)) throw erro('Essa já é a sua senha atual. Escolha outra.');
    const hash = await bcrypt.hash(s, 12);
    if (arquivo) {
      fs.mkdirSync(config.DATA_DIR, { recursive: true });
      fs.writeFileSync(`${arquivo}.novo`, JSON.stringify({ hash, doEnv, em: new Date().toISOString() }), { mode: 0o600 });
      fs.renameSync(`${arquivo}.novo`, arquivo);
    }
    config.ADMIN_PASSWORD_HASH = hash;
  }
  return { trocar };
}
module.exports = { criar };
