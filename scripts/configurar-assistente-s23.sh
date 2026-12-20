#!/data/data/com.termux/files/usr/bin/bash
# Guarda a chave do Gemini no .env do site (o assistente usa no servidor; nunca vai para o navegador).
set -e
cd "$(dirname "$0")/.."
echo "Cole a chave da API do Gemini (aistudio.google.com/apikey) e aperte Enter."
echo "Ela não aparece na tela enquanto você cola."
read -rs CHAVE
echo
[ -n "$CHAVE" ] || { echo "Nenhuma chave colada. Nada mudou."; exit 1; }
touch .env && chmod 600 .env
grep -v '^GEMINI_API_KEY=' .env > .env.tmp || true
echo "GEMINI_API_KEY=$CHAVE" >> .env.tmp
mv .env.tmp .env && chmod 600 .env
unset CHAVE
pm2 restart gobox-site --update-env >/dev/null && echo "Pronto: assistente ligado. Abra /admin/assistente.html no navegador."
