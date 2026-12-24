#!/data/data/com.termux/files/usr/bin/bash
# Instala TUDO no celular-servidor (Galaxy S23 + Termux da F-Droid):
# site da GoBox, túnel público, navegador (com tela, via VNC) com a extensão,
# atualização automática pelo GitHub e religamento quando o celular reinicia.
#
# Uso (no Termux):
#   pkg install -y gh git && gh auth login
#   gh repo clone geysson96-star/ponto-gobox ~/gobox-consulta -- -b consulta
#   cp ~/gobox.env ~/gobox-consulta/.env      # se tiver o .env salvo
#   bash ~/gobox-consulta/scripts/instalar-s23.sh
set -e
APP="$HOME/gobox-consulta"
RAMO=consulta
cd "$APP"
termux-wake-lock 2>/dev/null || true

echo "== 1/6 Instalando programas (demora na primeira vez) =="
pkg update -y && pkg upgrade -y
pkg install -y nodejs-lts git gh openssh cronie termux-services cloudflared tur-repo x11-repo
pkg install -y chromium
command -v pm2 >/dev/null || npm install -g pm2

echo "== 2/6 Instalando o site =="
npm ci --omit=dev

echo "== 3/6 Conferindo o .env =="
[ -f .env ] || bash scripts/configurar-env-s23.sh
chmod 600 .env
grep -q '^EXTENSAO_CHAVE=.' .env || echo "AVISO: EXTENSAO_CHAVE vazia: o navegador não vai conseguir enviar os pacotes."

echo "== 4/6 Ligando site, túnel e navegador =="
for n in gobox-site tunel navegador; do pm2 delete "$n" >/dev/null 2>&1 || true; done
pm2 start npm --name gobox-site -- start
# Endereço público: o fixo do ngrok (SITE_FIXO no .env). O túnel do cloudflared só entra se não houver o fixo.
grep -q '^SITE_FIXO=.' .env || pm2 start cloudflared --name tunel -- tunnel --no-autoupdate --url http://localhost:3000
pm2 start scripts/navegador-tela-s23.sh --name navegador --interpreter bash
pm2 save

echo "== 5/6 Atualização automática pelo GitHub (a cada 5 min) =="
cat > "$HOME/atualizar.sh" << EOS
#!/data/data/com.termux/files/usr/bin/bash
# O cron roda sem o ambiente do Termux (PATH e termux-exec): sem isso o pm2/npm não abrem e nada é
# reiniciado. O script se reabre uma vez com o ambiente certo.
if [ -z "\$GOBOX_AMBIENTE" ]; then
  export GOBOX_AMBIENTE=1 PATH="/data/data/com.termux/files/usr/bin:\$PATH" PREFIX=/data/data/com.termux/files/usr \
    LD_PRELOAD=/data/data/com.termux/files/usr/lib/libtermux-exec-ld-preload.so TMPDIR=/data/data/com.termux/files/usr/tmp PM2_HOME="\$HOME/.pm2"
  exec /data/data/com.termux/files/usr/bin/bash "\$0" "\$@"
fi
cd "\$HOME/gobox-consulta" || exit 1
git fetch -q origin $RAMO || exit 0
if [ "\$(git rev-parse HEAD)" != "\$(git rev-parse origin/$RAMO)" ]; then
  git reset -q --hard origin/$RAMO
  npm ci --omit=dev && pm2 restart gobox-site
  echo "\$(date) atualizado para \$(git rev-parse --short HEAD)" >> "\$HOME/atualizacoes.log"
fi
EOS
chmod +x "$HOME/atualizar.sh"
( crontab -l 2>/dev/null | grep -v atualizar.sh; echo "*/5 * * * * $HOME/atualizar.sh" ) | crontab -

echo "== 6/6 Ligar tudo sozinho quando o celular reiniciar =="
mkdir -p "$HOME/.termux/boot"
cat > "$HOME/.termux/boot/start.sh" << 'EOS'
#!/data/data/com.termux/files/usr/bin/bash
# O Termux:Boot abre este script sem o ambiente do Termux: sem o PATH e o termux-exec, o pm2 não é
# achado e nada liga. O script se reabre uma vez com o ambiente certo.
export HOME="${HOME:-/data/data/com.termux/files/home}"
if [ -z "$GOBOX_BOOT" ]; then
  export GOBOX_BOOT=1 PATH="/data/data/com.termux/files/usr/bin:$PATH" PREFIX=/data/data/com.termux/files/usr \
    LD_PRELOAD=/data/data/com.termux/files/usr/lib/libtermux-exec-ld-preload.so TMPDIR=/data/data/com.termux/files/usr/tmp PM2_HOME="$HOME/.pm2"
  exec /data/data/com.termux/files/usr/bin/bash "$0" "$@"
fi
L="$HOME/boot.log"
echo "$(date '+%d/%m %H:%M:%S') boot: início" >> "$L"
timeout 20 termux-wake-lock
pgrep -x sshd >/dev/null || sshd
pgrep -x crond >/dev/null || crond
noar() { pm2 jlist 2>/dev/null | grep -o '"status":"online"' | wc -l; }
for i in 1 2 3 4 5 6; do
  [ "$(noar)" -gt 3 ] && break
  pm2 resurrect >> "$L" 2>&1
  sleep 20
done
echo "$(date '+%d/%m %H:%M:%S') boot: fim, $(noar) serviços no ar" >> "$L"
EOS
chmod +x "$HOME/.termux/boot/start.sh"
sshd 2>/dev/null || true; crond 2>/dev/null || true

sleep 40
echo
pm2 status
pm2 logs navegador --lines 6 --nostream --out
echo
echo "PRONTO. Endereço público provisório do site:"
pm2 logs tunel --lines 60 --nostream 2>/dev/null | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | tail -1
