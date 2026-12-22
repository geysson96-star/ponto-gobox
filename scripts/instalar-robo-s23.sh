#!/data/data/com.termux/files/usr/bin/bash
# Instala o robô do WhatsApp (pm2 "robo") e atualiza o atualizador automático
# para também cuidar do robô e do canal de controle.
set -e
APP="$HOME/gobox-consulta"
cd "$APP/robo-whatsapp" && npm ci --omit=dev --no-audit --no-fund
cat > "$HOME/atualizar.sh" << 'EOS'
#!/data/data/com.termux/files/usr/bin/bash
# O cron roda sem o ambiente do Termux (PATH e termux-exec): sem isso o pm2/npm não abrem e nada é
# reiniciado. O script se reabre uma vez com o ambiente certo.
if [ -z "$GOBOX_AMBIENTE" ]; then
  export GOBOX_AMBIENTE=1 PATH="/data/data/com.termux/files/usr/bin:$PATH" PREFIX=/data/data/com.termux/files/usr \
    LD_PRELOAD=/data/data/com.termux/files/usr/lib/libtermux-exec-ld-preload.so TMPDIR=/data/data/com.termux/files/usr/tmp PM2_HOME="$HOME/.pm2"
  exec /data/data/com.termux/files/usr/bin/bash "$0" "$@"
fi
cd "$HOME/gobox-consulta" || exit 1
git fetch -q origin consulta || exit 0
if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/consulta)" ]; then
  ANTES=$(git rev-parse HEAD)
  git reset -q --hard origin/consulta
  npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1
  if ! git diff --quiet "$ANTES" HEAD -- robo-whatsapp/package-lock.json; then (cd robo-whatsapp && npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1); fi
  pm2 restart gobox-site >/dev/null
  # O navegador só reinicia se mudou a extensão ou o script dele (reiniciar derruba logins e abas abertas).
  git diff --quiet "$ANTES" HEAD -- extensao-edge scripts/navegador-tela-s23.sh || pm2 restart navegador >/dev/null
  git diff --quiet "$ANTES" HEAD -- robo-whatsapp src/config.js || pm2 restart robo >/dev/null 2>&1
  git diff --quiet "$ANTES" HEAD -- scripts/controle-s23.sh || pm2 restart controle >/dev/null 2>&1
  git diff --quiet "$ANTES" HEAD -- scripts/monitor-s23.js src/servidor.js src/abas-portais.js || pm2 restart monitor >/dev/null 2>&1
  echo "$(date) atualizado para $(git rev-parse --short HEAD)" >> "$HOME/atualizacoes.log"
fi
EOS
chmod +x "$HOME/atualizar.sh"
pm2 delete robo >/dev/null 2>&1 || true
pm2 start "$APP/robo-whatsapp/robo.mjs" --name robo --cwd "$APP/robo-whatsapp"
pm2 save
echo "PRONTO: robô ligado. Para conectar o WhatsApp: pm2 logs robo  (e escaneie o QR)"
