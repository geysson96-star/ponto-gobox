#!/data/data/com.termux/files/usr/bin/bash
# Liga o app da Shopee (Open Platform) no S23. As chaves chegam do PC pelo ADB, na pasta Download:
#   gobox-shopee-id.txt  (Partner ID)   gobox-shopee-key.txt (Partner Key)
#   gobox-shopee-host.txt (opcional: "teste" para as chaves de teste da Shopee)
# Grava no .env, apaga os arquivos e libera /shopee/ no ngrok. Os valores nunca são mostrados.
APP="$HOME/gobox-consulta"; ENV="$APP/.env"
grava() { local k="$1" v="$2"; [ -z "$v" ] && return; grep -v "^$k=" "$ENV" > "$ENV.tmp" || true; echo "$k=$v" >> "$ENV.tmp"; mv "$ENV.tmp" "$ENV"; chmod 600 "$ENV"; }
A=$(bash "$APP/scripts/adb-conectar-s23.sh"); [ -n "$A" ] || { echo "ADB do S23 desligado."; exit 1; }
ler() { adb -s "$A" shell cat "/sdcard/Download/$1" 2>/dev/null | tr -d '\r\n '; }
ID=$(ler gobox-shopee-id.txt); KEY=$(ler gobox-shopee-key.txt); HOSTT=$(ler gobox-shopee-host.txt)
for f in gobox-shopee-id.txt gobox-shopee-key.txt gobox-shopee-host.txt; do adb -s "$A" shell rm -f "/sdcard/Download/$f"; done
echo "Partner ID: ${#ID} caracteres · Partner Key: ${#KEY} caracteres · ambiente: ${HOSTT:-produção}"
[ -n "$ID" ] && [ -n "$KEY" ] || { echo "Não achei as chaves em Download. Rode o comando no PC de novo."; exit 1; }
grava SHOPEE_PARTNER_ID "$ID"; grava SHOPEE_PARTNER_KEY "$KEY"; unset KEY
if [ "$HOSTT" = "teste" ]; then grava SHOPEE_HOST "https://partner.test-stable.shopeemobile.com"; else grep -v '^SHOPEE_HOST=' "$ENV" > "$ENV.tmp"; mv "$ENV.tmp" "$ENV"; fi
P="$HOME/.config/ngrok/gobox-politica.yml"
[ -f "$P" ] && sed -i "s|\"!req.url.path.startsWith('/webhook')\"|\"!req.url.path.startsWith('/webhook') \&\& !req.url.path.startsWith('/shopee/')\"|" "$P"
pm2 restart ngrok >/dev/null 2>&1; pm2 restart gobox-site --update-env >/dev/null; pm2 save >/dev/null
sleep 12
echo "retorno da Shopee: $(curl -s -o /dev/null -w %{http_code} --max-time 20 'https://rice-outplayed-flanked.ngrok-free.dev/shopee/callback') (400 = no ar, esperando a autorização)"
