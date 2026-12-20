#!/data/data/com.termux/files/usr/bin/bash
# Conecta o ADB no próprio S23. Tenta a porta fixa 5555; se não der (o celular reiniciou ou a
# depuração foi religada), procura a porta da Depuração por Wi-Fi (30000-49999) e abre a 5555 de novo.
# Imprime o alvo conectado (ex.: 127.0.0.1:5555) ou nada.
ok() { adb -s "$1" get-state >/dev/null 2>&1; }
adb connect 127.0.0.1:5555 >/dev/null 2>&1
if ok 127.0.0.1:5555; then echo 127.0.0.1:5555 > "$HOME/.adb-alvo"; echo 127.0.0.1:5555; exit 0; fi
busca() { for p in $(seq "$1" "$2"); do (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null && echo "$p"; done; }
PORTAS=$( { busca 30000 34999 & busca 35000 39999 & busca 40000 44999 & busca 45000 49999 & wait; } | sort -n )
for p in $PORTAS; do
  if adb connect "127.0.0.1:$p" 2>&1 | grep -q "connected to" && ok "127.0.0.1:$p"; then
    adb -s "127.0.0.1:$p" tcpip 5555 >/dev/null 2>&1; sleep 4; adb connect 127.0.0.1:5555 >/dev/null 2>&1
    ok 127.0.0.1:5555 && { echo 127.0.0.1:5555 > "$HOME/.adb-alvo"; echo 127.0.0.1:5555; exit 0; }
    echo "127.0.0.1:$p" > "$HOME/.adb-alvo"; echo "127.0.0.1:$p"; exit 0
  fi
done
exit 1
