#!/data/data/com.termux/files/usr/bin/bash
# Instala o navegador invisível que roda a extensão GoBox no celular-servidor.
# Uso: bash ~/gobox-consulta/scripts/instalar-navegador-s23.sh
set -e
cd "$HOME/gobox-consulta"
echo "== Instalando o Chromium (pode demorar uns minutos) =="
pkg install -y tur-repo x11-repo
pkg install -y chromium
echo "== Ligando o navegador com a extensão =="
pm2 delete navegador >/dev/null 2>&1 || true
pm2 start scripts/navegador-s23.js --name navegador
pm2 save
sleep 20
pm2 logs navegador --lines 15 --nostream
echo
echo "PRONTO. Falta fazer login nos portais pelo PC (veja as instruções no chat)."
