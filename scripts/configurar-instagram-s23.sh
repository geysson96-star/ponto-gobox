#!/data/data/com.termux/files/usr/bin/bash
# Liga o robô do Direct do Instagram no S23 (antes rodava no n8n do PC).
# Pede os segredos AQUI no terminal (nada vai para o chat nem para o GitHub) e grava no .env.
# Usa o mesmo endereço fixo do ngrok que já está cadastrado na Meta, então lá não muda nada.
# ANTES: no PC, rode "Parar GoBox Atendimento.bat" (o ngrok grátis só funciona em um lugar por vez).
set -e
APP="$HOME/gobox-consulta"; ENV="$APP/.env"
DOMINIO_PADRAO="rice-outplayed-flanked.ngrok-free.dev"
pede() { local var="$1" texto="$2" segredo="$3" v; if [ -n "$segredo" ]; then read -r -s -p "$texto: " v; echo; else read -r -p "$texto: " v; fi; printf -v "$var" '%s' "$v"; }
grava() { local k="$1" v="$2"; [ -z "$v" ] && return; touch "$ENV"; grep -v "^$k=" "$ENV" > "$ENV.tmp" || true; echo "$k=$v" >> "$ENV.tmp"; mv "$ENV.tmp" "$ENV"; chmod 600 "$ENV"; }

echo; echo "=== Robô do Instagram da GoBox no S23 ==="; echo
# Sem perguntas quando os valores já vêm de fora (ex.: arquivos enviados do PC pelo ADB).
if [ -z "$SEM_PERGUNTAS" ]; then
  pede IGT "Cole o token de acesso do Instagram (painel da Meta) e Enter" s
  pede VT "Verify token do webhook (o do arquivo instagram-verify-token.txt do PC; Enter para pular)"
  pede SEG "App Secret do app da Meta (opcional, deixa mais seguro; Enter para pular)" s
  pede NGT "Authtoken do ngrok (dashboard.ngrok.com › Your Authtoken; Enter se já configurou antes)" s
  pede DOM "Domínio do ngrok (Enter = $DOMINIO_PADRAO)"
fi
DOM=${DOM:-$DOMINIO_PADRAO}
[ -n "$IGT" ] || { echo "Token vazio. Nada mudou."; exit 1; }

grava IG_TOKEN "$IGT"; grava IG_VERIFY_TOKEN "$VT"; grava IG_APP_SECRET "$SEG"; grava SITE_PUBLICO_IG "https://$DOM"
unset IGT SEG

# ngrok para Android (arm64) + proot (o ngrok precisa do /etc/resolv.conf)
command -v proot >/dev/null || pkg install -y proot >/dev/null
mkdir -p "$HOME/bin"
if [ ! -x "$HOME/bin/ngrok" ]; then
  echo "Baixando o ngrok..."
  curl -sL -o "$HOME/ngrok.tgz" https://bin.equinox.io/c/bNyj1mQVY4c/ngrok-v3-stable-linux-arm64.tgz
  tar -xzf "$HOME/ngrok.tgz" -C "$HOME/bin" && rm -f "$HOME/ngrok.tgz" && chmod +x "$HOME/bin/ngrok"
fi
mkdir -p "$HOME/.config/ngrok"
[ -n "$NGT" ] && "$HOME/bin/ngrok" config add-authtoken "$NGT" --config "$HOME/.config/ngrok/ngrok.yml" >/dev/null && unset NGT
# Pela internet só passa o endereço do webhook; o resto do site fica fora deste túnel.
cat > "$HOME/.config/ngrok/gobox-politica.yml" <<'P'
# Endereço fixo do site inteiro (painel com login, consulta, webhooks do Instagram e da Shopee).
on_http_response:
  - actions:
      - type: add-headers
        config:
          headers:
            x-gobox: s23
P
cat > "$HOME/bin/ngrok-instagram.sh" <<S
#!/data/data/com.termux/files/usr/bin/bash
exec proot -b \$PREFIX/etc/resolv.conf:/etc/resolv.conf "\$HOME/bin/ngrok" http --config "\$HOME/.config/ngrok/ngrok.yml" --url=$DOM --traffic-policy-file="\$HOME/.config/ngrok/gobox-politica.yml" --log=stdout 3000
S
chmod +x "$HOME/bin/ngrok-instagram.sh"
pm2 delete ngrok >/dev/null 2>&1 || true
pm2 start "$HOME/bin/ngrok-instagram.sh" --name ngrok >/dev/null
pm2 restart gobox-site --update-env >/dev/null
pm2 save >/dev/null
echo "Esperando o túnel subir..."; sleep 15
R=$(curl -s --max-time 20 "https://$DOM/webhook/gobox-instagram?hub.mode=subscribe&hub.verify_token=$(grep '^IG_VERIFY_TOKEN=' "$ENV" | cut -d= -f2-)&hub.challenge=GOBOXOK")
if [ "$R" = "GOBOXOK" ]; then echo "Pronto! O Instagram agora fala com o S23 (https://$DOM/webhook/gobox-instagram)."
else echo "Atenção: o teste respondeu '$R' (esperado GOBOXOK). Veja 'pm2 logs ngrok' e mande um print para o Claude."; fi
