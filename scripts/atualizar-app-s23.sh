#!/data/data/com.termux/files/usr/bin/bash
# Atualiza o app GoBox (APK) sozinho: o GitHub compila a cada mudança no ramo app-android
# (repositório privado gobox-consulta) e publica em Releases › app-latest. Este script roda
# junto do atualizador (cron, a cada 5 min): se saiu versão nova, baixa e instala pelo ADB.
LOG="$HOME/atualizacoes.log"
VISTO="$HOME/.app-versao"
TOKEN=$(printf 'protocol=https\nhost=github.com\n\n' | git credential fill 2>/dev/null | sed -n 's/^password=//p')
[ -n "$TOKEN" ] || exit 0
API=https://api.github.com/repos/geysson96-star/gobox-consulta
INFO=$(curl -s --max-time 20 -H "Authorization: Bearer $TOKEN" "$API/releases/tags/app-latest") || exit 0
read -r ID NOME <<< "$(printf '%s' "$INFO" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const r=JSON.parse(s);const a=(r.assets||[]).find(x=>x.name==="GoBox.apk");if(a)console.log(a.id,(r.name||"").replace(/\s+/g,"_"))}catch{}})')"
[ -n "$ID" ] || exit 0
[ "$(cat "$VISTO" 2>/dev/null)" = "$ID" ] && exit 0
# Conecta no ADB do próprio celular (acha a porta sozinho, se precisar).
A=$(bash "$HOME/gobox-consulta/scripts/adb-conectar-s23.sh")
if [ -z "$A" ] || ! adb -s "$A" get-state >/dev/null 2>&1; then
  P=$(adb mdns services 2>/dev/null | grep -i _adb-tls-connect | grep -oE ':[0-9]+' | head -1)
  [ -n "$P" ] && adb connect "127.0.0.1$P" >/dev/null 2>&1 && adb -s "127.0.0.1$P" tcpip 5555 >/dev/null 2>&1 && sleep 3 && adb connect 127.0.0.1:5555 >/dev/null 2>&1
  A=127.0.0.1:5555; echo "$A" > "$HOME/.adb-alvo"
fi
if ! adb -s "$A" get-state >/dev/null 2>&1; then
  echo "$(date) app GoBox: versão nova ($NOME), mas o ADB está desligado (ligue a Depuração por Wi-Fi)" >> "$LOG"; exit 0
fi
mkdir -p "$HOME/app"
curl -sL --max-time 120 -H "Authorization: Bearer $TOKEN" -H "Accept: application/octet-stream" -o "$HOME/app/GoBox.apk" "$API/releases/assets/$ID" || exit 0
if adb -s "$A" install -r "$HOME/app/GoBox.apk" | grep -q Success; then
  echo "$ID" > "$VISTO"
  adb -s "$A" shell pm grant com.gobox.app android.permission.RECORD_AUDIO >/dev/null 2>&1
  adb -s "$A" shell pm grant com.gobox.app android.permission.POST_NOTIFICATIONS >/dev/null 2>&1
  adb -s "$A" shell appops set com.gobox.app SYSTEM_ALERT_WINDOW allow >/dev/null 2>&1
  adb -s "$A" shell appops set com.gobox.app RECORD_AUDIO allow >/dev/null 2>&1
  adb -s "$A" shell pm grant com.gobox.app android.permission.WRITE_SECURE_SETTINGS >/dev/null 2>&1
  adb -s "$A" shell am start -n com.gobox.app/.MainActivity >/dev/null 2>&1
  echo "$(date) app GoBox atualizado ($NOME)" >> "$LOG"
fi

# Extensão GoBox: se os arquivos mudaram, recarrega no navegador do S23 (senão ele usa a versão em cache).
H=$(cat "$HOME/gobox-consulta/extensao-edge/"*.js "$HOME/gobox-consulta/extensao-edge/manifest.json" 2>/dev/null | sha256sum | cut -c1-16)
if [ "$H" != "$(cat "$HOME/.extensao-hash" 2>/dev/null)" ] && curl -s --max-time 3 http://127.0.0.1:9222/json/version >/dev/null; then
  ( cd "$HOME/gobox-consulta" && timeout 60 node scripts/recarregar-extensao.js ) && echo "$H" > "$HOME/.extensao-hash"
fi
