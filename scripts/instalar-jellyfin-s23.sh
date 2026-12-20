#!/data/data/com.termux/files/usr/bin/bash
# 6.4 Servidor de músicas e filmes: Jellyfin num Debian (proot-distro) dentro do Termux do S23.
# Mídia em /sdcard/GoBox Midia/{Filmes,Series,Musicas} e, se houver, no HD externo (/storage/<id>).
# Roda em segundo plano; log em ~/jellyfin-instalar.log.
set -e
exec >>"$HOME/jellyfin-instalar.log" 2>&1
echo "== $(date '+%d/%m %H:%M') início"
A=$(cat ~/.adb-alvo 2>/dev/null || true)
if [ -n "$A" ]; then
  adb -s "$A" shell pm grant com.termux android.permission.READ_EXTERNAL_STORAGE || true
  adb -s "$A" shell pm grant com.termux android.permission.WRITE_EXTERNAL_STORAGE || true
  adb -s "$A" shell appops set com.termux MANAGE_EXTERNAL_STORAGE allow || true
  adb -s "$A" shell 'mkdir -p "/sdcard/GoBox Midia/Filmes" "/sdcard/GoBox Midia/Series" "/sdcard/GoBox Midia/Musicas"'
fi
pkg install -y proot-distro >/dev/null
[ -d "$PREFIX/var/lib/proot-distro/installed-rootfs/debian" ] || proot-distro install debian
proot-distro login debian --shared-tmp -- bash -c '
  set -e
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -y -q curl gnupg ca-certificates
  mkdir -p /etc/apt/keyrings
  curl -fsSL https://repo.jellyfin.org/jellyfin_team.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/jellyfin.gpg
  . /etc/os-release
  echo "deb [arch=arm64 signed-by=/etc/apt/keyrings/jellyfin.gpg] https://repo.jellyfin.org/debian $VERSION_CODENAME main" > /etc/apt/sources.list.d/jellyfin.list
  apt-get update -q
  apt-get install -y -q --no-install-recommends jellyfin-server jellyfin-web jellyfin-ffmpeg7 || apt-get install -y -q jellyfin
  mkdir -p /var/lib/jellyfin /var/cache/jellyfin /var/log/jellyfin
'
mkdir -p ~/bin
cat > ~/bin/jellyfin-s23.sh <<'EOS'
#!/data/data/com.termux/files/usr/bin/bash
# Pastas de mídia do celular e de qualquer HD/pendrive ligado (/storage/<id>) ficam visíveis dentro do Debian.
# O Android não deixa o .NET vigiar arquivos por inotify: usa leitura periódica no lugar.
exec proot-distro login debian --shared-tmp --bind /storage:/storage \
  --env DOTNET_USE_POLLING_FILE_WATCHER=1 --env DOTNET_hostBuilder__reloadConfigOnChange=false \
  --env DOTNET_GCHeapHardLimit=0x30000000 -- \
  /usr/bin/jellyfin --datadir /var/lib/jellyfin --cachedir /var/cache/jellyfin --logdir /var/log/jellyfin \
  --webdir /usr/share/jellyfin/web --ffmpeg /usr/lib/jellyfin-ffmpeg/ffmpeg
EOS
chmod +x ~/bin/jellyfin-s23.sh
pm2 delete jellyfin >/dev/null 2>&1 || true
pm2 start ~/bin/jellyfin-s23.sh --name jellyfin --interpreter bash
# Link pela internet: túnel próprio do Cloudflare para a porta 8096.
# (antigo) túnel próprio; com SITE_FIXO o Jellyfin fica em /filmes do site
cat > ~/bin/tunel-jellyfin.sh <<'EOS'
#!/data/data/com.termux/files/usr/bin/bash
exec cloudflared tunnel --no-autoupdate --url http://127.0.0.1:8096
EOS
chmod +x ~/bin/tunel-jellyfin.sh
pm2 delete tunel-midia >/dev/null 2>&1 || true
pm2 start ~/bin/tunel-jellyfin.sh --name tunel-midia --interpreter bash
pm2 save
echo "== $(date '+%d/%m %H:%M') fim OK"
