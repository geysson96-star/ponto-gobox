#!/data/data/com.termux/files/usr/bin/bash
# Troca o navegador invisível pelo navegador COM TELA (vista pelo PC via VNC).
# Uso: bash ~/gobox-consulta/scripts/instalar-tela-s23.sh
set -e
cd "$HOME/gobox-consulta"
echo "== Instalando a tela virtual (VNC) =="
pkg install -y x11-repo
pkg install -y tigervnc
echo "== Trocando o navegador =="
pm2 delete navegador >/dev/null 2>&1 || true
pm2 delete tela >/dev/null 2>&1 || true
rm -f "$PREFIX/tmp/.X1-lock" "$PREFIX/tmp/.X11-unix/X1" 2>/dev/null || true
# Tela virtual só acessível de dentro do celular (o PC entra pelo túnel SSH).
pm2 start Xvnc --name tela -- :1 -geometry 1366x800 -depth 24 -localhost -SecurityTypes None -AlwaysShared
pm2 start scripts/navegador-tela-s23.sh --name navegador --interpreter bash
pm2 save
sleep 20
pm2 status
echo
echo "PRONTO. No PC: ssh -p 8022 -L 5901:127.0.0.1:5901 USUARIO@IP  e abra o VNC Viewer em localhost:5901"
