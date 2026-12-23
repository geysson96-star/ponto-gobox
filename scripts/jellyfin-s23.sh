#!/data/data/com.termux/files/usr/bin/bash
# Servidor de filmes e músicas (Jellyfin) no S23. Quem liga é o pm2 (nome: jellyfin).
#
# Dentro do Jellyfin aparecem duas pastas:
#   /midia/HD       → o HD ou pendrive ligado no hub (se houver)
#   /midia/Celular  → "GoBox Midia", na memória do próprio celular
# Em cada uma: Filmes, Series e Musicas. As pastas do HD são criadas sozinhas na primeira vez.
#
# O Termux não consegue listar /storage, então o nome do HD vem do Android (adb local).
# Plugou ou tirou o HD? O monitor percebe em uns 3 minutos e religa este programa.
A=$(cat "$HOME/.adb-alvo" 2>/dev/null)
hd() { [ -n "$A" ] && timeout 15 adb -s "$A" shell 'sm list-volumes public' 2>/dev/null | tr -d '\r' | awk '$2=="mounted" && $3!="null" {print $3; exit}'; }
if [ "$1" = "hd" ]; then hd; exit 0; fi
CEL="/sdcard/GoBox Midia"; mkdir -p "$CEL/Filmes" "$CEL/Series" "$CEL/Musicas" 2>/dev/null
LIGA=(--bind "$CEL:/midia/Celular" --bind /storage:/storage)
U=$(hd)
if [ -n "$U" ] && [ -d "/storage/$U" ]; then
  mkdir -p "/storage/$U/Filmes" "/storage/$U/Series" "/storage/$U/Musicas" 2>/dev/null
  LIGA+=(--bind "/storage/$U:/midia/HD"); echo "[jellyfin] HD $U ligado em /midia/HD"
else echo "[jellyfin] sem HD: só a memória do celular"; fi
printf '%s' "$U" > "$HOME/.hd-atual"
[ "$1" = "teste" ] && exec proot-distro login debian --shared-tmp "${LIGA[@]}" -- sh -c 'ls /midia /midia/HD /midia/Celular'
# O Android não deixa o .NET vigiar arquivos por inotify: usa leitura periódica no lugar.
exec proot-distro login debian --shared-tmp "${LIGA[@]}" \
  --env DOTNET_USE_POLLING_FILE_WATCHER=1 --env DOTNET_hostBuilder__reloadConfigOnChange=false \
  --env DOTNET_GCHeapHardLimit=0x30000000 -- \
  /usr/bin/jellyfin --datadir /var/lib/jellyfin --cachedir /var/cache/jellyfin --logdir /var/log/jellyfin \
  --webdir /usr/share/jellyfin/web --ffmpeg /usr/lib/jellyfin-ffmpeg/ffmpeg
