#!/data/data/com.termux/files/usr/bin/bash
# Chamado por ~/atualizar.sh depois de trocar os arquivos: $1 = versão de antes.
# Reinicia o SERVIDOR_GEYSSON só quando mudou algo que ele usa (as telas ele lê do disco na hora).
cd "$HOME/gobox-consulta" || exit 0
# O robô do WhatsApp lê estas regras do site; quando a pasta dele muda, o atualizador já o reinicia.
git diff --quiet "$1" HEAD -- src/robos.js src/robo-numeros.js src/robo-mensagens.js || { git diff --quiet "$1" HEAD -- robo-whatsapp src/config.js && pm2 restart robo >/dev/null; }
pm2 describe servidor-site >/dev/null 2>&1 || exit 0
git diff --quiet "$1" HEAD -- package-lock.json public/admin/topo.js \
  src/servidor-site.js src/lados.js src/teclas.js src/widgets-app.js src/cameras.js src/outra-ia.js src/aplicativos.js src/tecnico.js src/servidor.js src/servidor-acoes.js src/abas-portais.js \
  src/escudo.js src/auth.js src/senha-painel.js src/contas.js src/proxy-jellyfin.js src/avisar.js src/dominio.js src/config.js || pm2 restart servidor-site >/dev/null
