#!/data/data/com.termux/files/usr/bin/bash
# Instala o canal de controle remoto. Precisa do login do GitHub no celular (uma vez só).
set -e
if ! gh auth status >/dev/null 2>&1; then
  echo "== Entrar no GitHub (uma vez só) =="
  echo "Escolha: GitHub.com > HTTPS > Yes > Login with a web browser."
  echo "Ele mostra um código: abra github.com/login/device no PC, digite o código e autorize."
  gh auth login -h github.com -p https -w
fi
gh auth setup-git
git config --global user.name "S23 GoBox"
git config --global user.email "s23@gobox.local"
rm -rf "$HOME/controle"
git clone -q -b s23-controle https://github.com/geysson96-star/gobox-consulta.git "$HOME/controle"
chmod +x "$HOME/gobox-consulta/scripts/controle-s23.sh"
pm2 delete controle >/dev/null 2>&1 || true
pm2 start "$HOME/gobox-consulta/scripts/controle-s23.sh" --name controle --interpreter bash
pm2 save
echo
echo "PRONTO: canal de controle ligado. Para desligar a qualquer hora: pm2 stop controle"
