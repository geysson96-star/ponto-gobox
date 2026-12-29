#!/data/data/com.termux/files/usr/bin/bash
# Backup completo do servidor do S23 antes de apagar o celular (root).
# Guarda: pasta do site com dados, .env e login do robô do WhatsApp, perfil do navegador dos portais,
# canal de controle, pm2, cron, ngrok/cloudflared, ADB, chaves SSH, lista de pacotes e dados do Jellyfin.
# Fica em /sdcard/Download/backup-s23-AAAAMMDD-HHMM.tar.gz para puxar pelo PC (adb pull).
set -e
D=$(date +%Y%m%d-%H%M); T="$HOME/backup-tmp"; rm -rf "$T"; mkdir -p "$T"
pkg list-installed 2>/dev/null | cut -d/ -f1 > "$T/pacotes.txt"
crontab -l > "$T/crontab.txt" 2>/dev/null || true
pm2 save >/dev/null 2>&1 || true
proot-distro login debian -- tar -czf - -C / var/lib/jellyfin 2>/dev/null > "$T/jellyfin-dados.tgz" || true
cd "$HOME"
# navegador e robô parados por ~2 min para o perfil dos portais e o login do WhatsApp saírem inteiros
# das cópias diárias do banco vai só a mais nova: as outras são quase iguais e deixavam os dois parados por mais tempo
VELHAS=(); for f in $(ls gobox-consulta/data/copias 2>/dev/null | sort | head -n -1); do VELHAS+=("--exclude=./gobox-consulta/data/copias/$f"); done
trap 'pm2 start navegador robo >/dev/null 2>&1 || true' EXIT # aconteça o que acontecer, os dois voltam
pm2 stop navegador robo >/dev/null 2>&1 || true; sleep 3
set +e
tar -czf "$T/home.tgz" --warning=no-file-changed --exclude='*.sock' --exclude='*/node_modules' --exclude='.npm' --exclude='.cache' --exclude='backup-tmp' "${VELHAS[@]}" \
  --exclude='gobox-consulta/.git/objects/pack/*.tmp' .
st=$?; pm2 start navegador robo >/dev/null 2>&1; set -e
[ $st -le 1 ] || { echo "ERRO no tar ($st)"; exit 1; }
OUT="/sdcard/Download/backup-s23-$D.tar"
A=$(cat ~/.adb-alvo)
tar -cf "$HOME/backup-s23-$D.tar" -C "$T" .
# o Termux não grava em /sdcard: o ADB copia o arquivo para lá
adb -s "$A" push "$HOME/backup-s23-$D.tar" "$OUT" >/dev/null
rm -rf "$T" "$HOME/backup-s23-$D.tar"
adb -s "$A" shell ls -l "$OUT"
sha256sum <(adb -s "$A" exec-out cat "$OUT") | cut -c1-16
echo "PRONTO: $OUT"
