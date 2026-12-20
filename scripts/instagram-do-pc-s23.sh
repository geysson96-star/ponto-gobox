#!/data/data/com.termux/files/usr/bin/bash
# Pega os segredos do Instagram que o PC mandou pelo ADB para a pasta Download do S23
# (gobox-ig-token.txt, gobox-ig-verify.txt, gobox-ngrok.txt), configura o robô e APAGA os arquivos.
# Os valores nunca são mostrados.
A=$(bash "$HOME/gobox-consulta/scripts/adb-conectar-s23.sh")
[ -n "$A" ] || { echo "ADB do S23 desligado."; exit 1; }
ler() { adb -s "$A" shell cat "/sdcard/Download/$1" 2>/dev/null | tr -d '\r\n '; }
export IGT=$(ler gobox-ig-token.txt) VT=$(ler gobox-ig-verify.txt) NGT=$(ler gobox-ngrok.txt) SEM_PERGUNTAS=1
echo "token do Instagram: ${#IGT} caracteres · verify: ${#VT} · ngrok: ${#NGT}"
for f in gobox-ig-token.txt gobox-ig-verify.txt gobox-ngrok.txt; do adb -s "$A" shell rm -f "/sdcard/Download/$f"; done
[ -n "$IGT" ] || { echo "Não achei o token em Download. Rode o comando no PC de novo."; exit 1; }
bash "$HOME/gobox-consulta/scripts/configurar-instagram-s23.sh"
