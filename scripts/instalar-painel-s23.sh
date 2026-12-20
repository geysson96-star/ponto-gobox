#!/data/data/com.termux/files/usr/bin/bash
# Liga o monitor de alertas (app ntfy) e o painel do servidor.
# Uso: bash ~/gobox-consulta/scripts/instalar-painel-s23.sh
set -e
cd "$HOME/gobox-consulta"
pkg install -y termux-api >/dev/null 2>&1 || true
pm2 restart gobox-site
pm2 delete monitor >/dev/null 2>&1 || true
pm2 start scripts/monitor-s23.js --name monitor
pm2 save
sleep 5
TOPICO=$(node -e 'console.log(JSON.parse(require("fs").readFileSync("data/monitor.json","utf8")).topico)')
END=$(node -e 'console.log(require("./src/servidor").enderecoPublico()||"")')
echo
echo "PRONTO."
echo "1) No seu celular, instale o app ntfy e assine o tópico:  $TOPICO"
echo "2) Painel do servidor:  $END/admin/servidor.html"
