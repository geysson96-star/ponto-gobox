#!/data/data/com.termux/files/usr/bin/bash
# Olha se a Samsung já liberou o "Desbloqueio de OEM" (necessário para o root) e avisa no celular (ntfy).
# Roda pelo cron 2x por dia. Avisa uma vez só; registra em ~/oem.log.
F="$HOME/.oem-liberado"; [ -f "$F" ] && exit 0
A=$(cat ~/.adb-alvo 2>/dev/null); adb -s "$A" get-state >/dev/null 2>&1 || A=$(bash "$HOME/gobox-consulta/scripts/adb-conectar-s23.sh")
[ -n "$A" ] || { echo "$(date '+%d/%m %H:%M') sem ADB" >> ~/oem.log; exit 0; }
S="adb -s $A shell"
achou=""
[ "$($S settings get global oem_unlock_allowed | tr -d '\r')" = "1" ] && achou="ligado"
if [ -z "$achou" ]; then
  $S am start -a android.settings.APPLICATION_DEVELOPMENT_SETTINGS >/dev/null 2>&1; sleep 4
  $S uiautomator dump /sdcard/oem.xml >/dev/null 2>&1
  adb -s "$A" exec-out cat /sdcard/oem.xml | grep -q 'OEM' && achou="apareceu"
  $S rm -f /sdcard/oem.xml; $S input keyevent KEYCODE_HOME
fi
echo "$(date '+%d/%m %H:%M') ${achou:-escondido}" >> ~/oem.log
if [ -n "$achou" ]; then
  T=$(node -e 'try{console.log(require(process.argv[1]).topico||"")}catch{}' "$HOME/gobox-consulta/data/monitor.json")
  [ -n "$T" ] && curl -s -H "Title: =?UTF-8?B?$(printf 'Root liberado no S23' | base64)?=" -H "Tags: unlock" -H "Priority: high" \
    -d "O Desbloqueio de OEM apareceu nas Opções do desenvolvedor. Avise o Claude para fazer o root (o backup está pronto)." "https://ntfy.sh/$T" >/dev/null
  touch "$F"
fi
