'use strict';
// Configuração lida SOMENTE de variáveis de ambiente do servidor.
// Nada aqui é enviado ao navegador.
const path = require('node:path');
const fs = require('node:fs');

// Carrega um arquivo .env local (opcional) sem dependências externas.
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

const ROOT = path.resolve(__dirname, '..');
loadDotEnv(path.join(ROOT, '.env'));

function int(name, def) {
  const v = parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(v) ? v : def;
}
function bool(name, def) {
  const v = process.env[name];
  if (v === undefined || v === '') return def;
  return ['1', 'true', 'sim', 'yes'].includes(String(v).toLowerCase());
}

const NODE_ENV = process.env.NODE_ENV || 'development';
const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || 'data');

module.exports = {
  ROOT,
  NODE_ENV,
  PORT: int('PORT', 3000),
  DATA_DIR,
  DB_FILE: path.join(DATA_DIR, 'gobox.sqlite'),
  ADMIN_USER: process.env.ADMIN_USER || '',
  ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH || '',
  // Acesso de administrador do Ponto GoBox (Firebase), para a aba Ponto entrar sozinha.
  PONTO_EMAIL: process.env.PONTO_EMAIL || '',
  PONTO_SENHA: process.env.PONTO_SENHA || '',
  // Chave de serviço do Firebase (JSON). Com ela o Ponto entra sozinho sem a senha ir ao navegador.
  FIREBASE_CONTA_SERVICO: process.env.FIREBASE_CONTA_SERVICO || '',
  // Firebase do Ponto GoBox, onde o site guarda uma cópia dos dados (identificadores públicos).
  FIREBASE_API_KEY: process.env.FIREBASE_API_KEY || 'AIzaSyB-mJhve5x2iSie_Sp2W5Y6gsBn7DUj0ko',
  FIREBASE_PROJETO: process.env.FIREBASE_PROJETO || 'ponto-gobox',
  // Pacotes que já saíram ficam guardados por este número de dias.
  RETENCAO_DIAS: int('RETENCAO_DIAS', 60),
  SESSION_HOURS: int('SESSION_HOURS', 12),
  COOKIE_SECURE: bool('COOKIE_SECURE', NODE_ENV === 'production'),
  TRUST_PROXY: bool('TRUST_PROXY', false),
  // Limite de consultas públicas por IP por minuto.
  PUBLIC_RATE_PER_MINUTE: int('PUBLIC_RATE_PER_MINUTE', 20),
  MAX_UPLOAD_MB: int('MAX_UPLOAD_MB', 20)
};
