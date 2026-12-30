#!/data/data/com.termux/files/usr/bin/bash
# Liga de novo o que caiu no S23. Quem chama: o vigia e o ícone "Religar servidor" do app GoBox, e o
# próprio Termux ao ser aberto. Pode rodar quantas vezes for: se está tudo no ar, não mexe em nada.
export HOME=/data/data/com.termux/files/home PATH="/data/data/com.termux/files/usr/bin:$PATH" PREFIX=/data/data/com.termux/files/usr \
  LD_PRELOAD=/data/data/com.termux/files/usr/lib/libtermux-exec-ld-preload.so TMPDIR=/data/data/com.termux/files/usr/tmp PM2_HOME="$HOME/.pm2"
L="$HOME/boot.log"; T="$HOME/.religando"
diz() { echo "$(date '+%d/%m %H:%M:%S') $*" >> "$L"; }
site() { curl -s -m 15 -o /dev/null http://127.0.0.1:3000/; }
# um de cada vez; uma trava esquecida vale só 5 minutos
[ -d "$T" ] && [ -n "$(find "$T" -maxdepth 0 -mmin +5)" ] && rmdir "$T"
mkdir "$T" 2>/dev/null || exit 0
trap 'rmdir "$T" 2>/dev/null' EXIT
pgrep -x crond >/dev/null || crond
site && exit 0
diz "religar: o site não responde"
timeout 20 termux-wake-lock
if [ "$(timeout 40 pm2 jlist 2>/dev/null | grep -o '"status":"online"' | wc -l)" -gt 3 ]; then
  timeout 60 pm2 restart gobox-site dominio >/dev/null 2>&1
else
  GOBOX_BOOT=1 bash "$HOME/.termux/boot/start.sh"
fi
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do site && break; sleep 5; done
site && diz "religar: site no ar" || diz "religar: o site ainda não respondeu"
