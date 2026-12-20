#!/data/data/com.termux/files/usr/bin/bash
# Troca a senha do painel (/admin). A senha só é digitada aqui e vira hash no .env.
cd "$(dirname "$0")/.."
read -rsp "Nova senha do painel: " S1; echo
read -rsp "Repita a nova senha: " S2; echo
if [ -z "$S1" ] || [ "$S1" != "$S2" ]; then echo "As senhas não conferem. Nada mudou."; unset S1 S2; exit 1; fi
NOVA="$S1" node -e '
const fs = require("fs"); const b = require("bcryptjs");
const h = b.hashSync(process.env.NOVA, 10);
const linhas = fs.readFileSync(".env", "utf8").split("\n").filter((l) => l && l.indexOf("ADMIN_PASSWORD_HASH=") !== 0);
linhas.push("ADMIN_PASSWORD_HASH=" + h);
fs.writeFileSync(".env", linhas.join("\n") + "\n", { mode: 0o600 });
console.log("Senha trocada.");'
unset S1 S2
pm2 restart gobox-site --update-env >/dev/null && echo "Pronto. Entre com o usuário $(grep '^ADMIN_USER=' .env | cut -d= -f2-) e a senha nova."
