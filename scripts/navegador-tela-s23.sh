#!/data/data/com.termux/files/usr/bin/bash
# Navegador do celular-servidor COM TELA (virtual), igual ao Edge do PC:
# um Chromium normal, com a extensão GoBox Sincronizador, sem automação.
# Você vê e usa essa tela pelo PC (VNC) para fazer login nos portais,
# inclusive "Entrar com o Google". A extensão envia os pacotes para o site
# que roda neste mesmo celular.
# Roda pelo pm2:  pm2 start scripts/navegador-tela-s23.sh --name navegador --interpreter bash
APP="$HOME/gobox-consulta"
EXT="$APP/extensao-edge"
PERFIL="$APP/data/navegador-perfil"
export DISPLAY=:1
cd "$APP" || exit 1

# A extensão se configura sozinha com este arquivo (servidor deste celular + chave).
node -e '
require("./src/config");
const fs = require("fs");
fs.writeFileSync("extensao-edge/config-local.json", JSON.stringify({
  servidor: "http://localhost:" + (process.env.PORT || 3000),
  chave: process.env.EXTENSAO_CHAVE || "",
  atualizadoEm: new Date().toISOString()
}, null, 2));'

# Espera a tela virtual (pm2: "tela") ficar pronta.
for i in $(seq 1 30); do [ -e /data/data/com.termux/files/usr/tmp/.X11-unix/X1 ] && break; sleep 1; done

mkdir -p "$PERFIL"
# O Chromium guarda uma cópia do background da extensão e às vezes não pega a versão nova.
# Limpa os service workers (só caches; logins e cookies ficam) para sempre carregar a extensão atual.
rm -rf "$PERFIL/Default/Service Worker"
# A primeira aba é a que fica na frente: a do Places é leve (a da Shopee gasta um núcleo só de ficar visível).
# FedCm desligado: a caixinha "Entrar com o Google" do próprio navegador não aparece na tela ao vivo; sem ela, os sites usam a janela normal.
exec chromium-browser \
  --no-sandbox \
  --user-data-dir="$PERFIL" \
  --load-extension="$EXT" \
  --no-first-run --no-default-browser-check \
  --disable-dev-shm-usage \
  --disable-features=FedCm \
  --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222 \
  --window-position=0,0 --window-size=1366,800 \
  --lang=pt-BR \
  https://places.mercadolivre.com.br/ \
  https://sp.spx.shopee.com.br/order-management/drop-off \
  https://envios.mercadolivre.com.br/logistics/dist-ops/reports/inbound \
  https://correiosatende.correios.com.br/app/
