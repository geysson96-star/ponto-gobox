'use strict';
// Pedidos para o Claude, feitos pela tecla "Pedir ao Claude" do GoBox Deck.
// Ficam em DATA_DIR/pedidos-claude.json; o canal de controle do S23 copia a lista para o
// repositório privado, e o Claude lê, faz a mudança e marca como feito com uma resposta.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function arquivo(dataDir) { return path.join(dataDir, 'pedidos-claude.json'); }

function listar(dataDir) {
  try {
    const l = JSON.parse(fs.readFileSync(arquivo(dataDir), 'utf8'));
    return Array.isArray(l) ? l : [];
  } catch { return []; }
}

function gravar(dataDir, lista) {
  const tmp = arquivo(dataDir) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(lista.slice(-200), null, 2));
  fs.renameSync(tmp, arquivo(dataDir));
}

function criar(dataDir, texto, origem) {
  const t = String(texto || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  if (t.length < 3) throw Object.assign(new Error('Escreva ou fale o pedido.'), { status: 400 });
  const lista = listar(dataDir);
  const p = { id: crypto.randomBytes(4).toString('hex'), texto: t, origem: origem === 'voz' ? 'voz' : 'texto', criado: new Date().toISOString(), status: 'pendente', resposta: '' };
  lista.push(p);
  gravar(dataDir, lista);
  return p;
}

function atualizar(dataDir, id, mudanca) {
  const lista = listar(dataDir);
  const p = lista.find((x) => x.id === id);
  if (!p) throw Object.assign(new Error('Pedido não encontrado.'), { status: 404 });
  if (['pendente', 'fazendo', 'feito', 'cancelado'].includes(mudanca.status)) p.status = mudanca.status;
  if (typeof mudanca.resposta === 'string') p.resposta = mudanca.resposta.slice(0, 4000);
  p.atualizado = new Date().toISOString();
  gravar(dataDir, lista);
  return p;
}

module.exports = { listar, criar, atualizar };
