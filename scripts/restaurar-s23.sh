#!/data/data/com.termux/files/usr/bin/bash
# Restaura o servidor do S23 depois de apagar o celular (root).
# Antes: instalar Termux, Termux:API e Termux:Boot (F-Droid), rodar "termux-setup-storage" e
# colocar o backup em Download (no PC: adb push backup-s23-....tar /sdcard/Download/).
# Uso no Termux:  curl -fsSL https://raw.githubusercontent.com/geysson96-star/ponto-gobox/consulta/scripts/restaurar-s23.sh | bash
set -e
B=$(ls -t /sdcard/Download/backup-s23-*.tar 2>/dev/null | head -1)
[ -n "$B" ] || { echo "Não achei o backup em /sdcard/Download. Copie do PC primeiro."; exit 1; }
echo "Usando $B"
T="$HOME/restaurar-tmp"; rm -rf "$T"; mkdir -p "$T"; tar -xf "$B" -C "$T"
pkg update -y
xargs -a "$T/pacotes.txt" pkg install -y || true
pkg install -y nodejs-lts git openssh cronie termux-api android-tools proot proot-distro cloudflared || true
tar -xzf "$T/home.tgz" -C "$HOME"
npm i -g pm2
( cd "$HOME/gobox-consulta" && npm ci --omit=dev ) || ( cd "$HOME/gobox-consulta" && npm install --omit=dev )
[ -d "$HOME/gobox-consulta/robo-whatsapp" ] && ( cd "$HOME/gobox-consulta/robo-whatsapp" && npm install --omit=dev ) || true
[ -d "$HOME/controle" ] && [ -f "$HOME/controle/package.json" ] && ( cd "$HOME/controle" && npm install --omit=dev ) || true
crontab "$T/crontab.txt" 2>/dev/null || true
# Jellyfin: Debian de novo + dados guardados
if [ -s "$T/jellyfin-dados.tgz" ]; then
  bash "$HOME/gobox-consulta/scripts/instalar-jellyfin-s23.sh" || true
  pm2 stop jellyfin >/dev/null 2>&1 || true
  proot-distro login debian -- tar -xzf - -C / < "$T/jellyfin-dados.tgz" || true
fi
pm2 resurrect || true
pm2 restart all >/dev/null 2>&1 || true
pm2 save
rm -rf "$T"
echo "PRONTO. Falta: parear a Depuração por Wi-Fi de novo (ADB) e reinstalar o app GoBox."
pm2 ls
