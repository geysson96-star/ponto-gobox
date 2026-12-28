'use strict';
// O aplicativo dos widgets (GoBox.apk): o S23 baixa a versão nova em ~/app; daqui sai o download e a cópia no backup.
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { versaoDoApk } = require('./aplicativos');
function criar({ dataDir, casa = os.homedir() }) {
  const pasta = path.join(dataDir, 'copias', 'aplicativo'); const original = path.join(casa, 'app', 'GoBox.apk');
  const copias = () => { try { return fs.readdirSync(pasta).filter((f) => /^GoBox-Widgets-[\d.]+\.apk$/.test(f)).map((f) => path.join(pasta, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs); } catch { return []; } };
  // O arquivo do celular ou, se ele sumir, a cópia do backup.
  const arquivo = () => (fs.existsSync(original) ? original : copias()[0] || null);
  const versao = () => { const a = arquivo(); try { return a ? versaoDoApk(fs.readFileSync(a)) : null; } catch { return null; } };
  // Guarda a versão atual junto das cópias do banco (as 3 últimas).
  function guardar() {
    if (!fs.existsSync(original)) return null; const v = versao(); if (!v) return null;
    const alvo = path.join(pasta, `GoBox-Widgets-${v}.apk`);
    if (!fs.existsSync(alvo) || fs.statSync(alvo).size !== fs.statSync(original).size) { fs.mkdirSync(pasta, { recursive: true, mode: 0o700 }); fs.copyFileSync(original, `${alvo}.parte`); fs.renameSync(`${alvo}.parte`, alvo); }
    for (const velha of copias().slice(3)) fs.rmSync(velha, { force: true });
    return alvo;
  }
  return { arquivo, versao, guardar, copias };
}
module.exports = { criar };
