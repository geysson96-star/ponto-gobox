#!/data/data/com.termux/files/usr/bin/bash
# Mudar o sistema com segurança, à mão ou com a ajuda de uma IA (docs/para-outra-ia.md).
# Trabalha numa cópia (~/mudanca), testa antes de publicar e desfaz sozinho se o site não voltar.
# Uso: bash mudanca.sh abrir | ver | testar | publicar "o que mudou" | desfazer | largar
SIS="$HOME/gobox-consulta"; M="$HOME/mudanca"; QUEM=(-c user.name="Dono GoBox" -c user.email="dono@goboxtobias.com.br")
precisa() { [ -e "$M/.git" ] || { echo "Primeiro rode: bash $0 abrir"; exit 1; }; cd "$M" || exit 1; }
abrir() {
  cd "$SIS" || exit 1; git fetch -q origin consulta || { echo "Sem internet ou sem acesso ao GitHub."; exit 1; }
  if [ -e "$M/.git" ] && [ -n "$(git -C "$M" status --porcelain)" ]; then echo "Já há uma mudança aberta em ~/mudanca. Continue nela ou rode: bash $0 largar"; exit 1; fi
  git worktree prune; [ -e "$M/.git" ] || git worktree add -f --detach "$M" origin/consulta >/dev/null 2>&1 || { echo "Não consegui criar a pasta."; exit 1; }
  git -C "$M" reset -q --hard origin/consulta; for p in . robo-whatsapp; do [ -d "$SIS/$p/node_modules" ] && [ ! -e "$M/$p/node_modules" ] && ln -s "$SIS/$p/node_modules" "$M/$p/node_modules"; done
  E=$(git -C "$M" rev-parse --git-path info/exclude); grep -qx node_modules "$E" 2>/dev/null || echo node_modules >> "$E"
}
testar() {
  cd "$M" || exit 1; echo "Testando. Leva 1 a 3 minutos…"; R=$(NODE_ENV=test node --test --test-reporter=tap test/*.test.js 2>&1); S=$?
  echo "$R" | grep -E "^# (tests|pass|fail) "; [ $S -eq 0 ] && { echo "Passou em tudo."; return 0; }
  echo "Falhou:"; echo "$R" | grep -E "^not ok|^    not ok|error:" | head -20; return 1
}
subir() { # $1 = versão de antes
  NOVO=$(git rev-parse HEAD); git push -q origin HEAD:consulta || { echo "O GitHub não aceitou. Nada foi publicado."; exit 1; }
  echo "Enviado. Conferindo se tudo volta bem. Leva 1 a 5 minutos…"; mkdir -p "$SIS/data/tecnico"; node "$SIS/scripts/tecnico-vigia.js" "$SIS" "$SIS/data/tecnico" "manual-$(date +%s)" "$NOVO" "$1"
}
case "$1" in
  abrir) abrir; echo "Pronto: a cópia está em ~/mudanca, na versão $(git -C "$M" log --oneline -1)" ;;
  ver) precisa; git add -A; git diff --cached --stat; git diff --cached | head -200 ;;
  testar) precisa; testar ;;
  publicar)
    precisa; [ -n "$2" ] || { echo 'Diga o que mudou: bash mudanca.sh publicar "o que mudou"'; exit 1; }
    git add -A; git diff --cached --quiet && { echo "Nada mudou ainda."; exit 1; }
    if git diff --cached | grep -E '^\+' | grep -qE 'AIza[0-9A-Za-z_-]{30}|gh[pousr]_[0-9A-Za-z]{30}|github_pat_|-----BEGIN|[0-9]{8,12}:[0-9A-Za-z_-]{34}|\$2[aby]\$[0-9]{2}\$'; then echo "Parei: a mudança tem uma chave ou senha. O repositório é público."; exit 1; fi
    testar || { echo "Não publiquei."; exit 1; }
    git "${QUEM[@]}" commit -qm "$2"; git fetch -q origin consulta; git "${QUEM[@]}" rebase -q origin/consulta || { git rebase --abort; echo "Alguém mudou a mesma parte. Rode largar, abrir e refaça."; exit 1; }
    subir "$(git rev-parse origin/consulta)" ;;
  desfazer)
    abrir; cd "$M" || exit 1; echo "Vou desfazer: $(git log --oneline -1)"; printf 'Digite sim para continuar: '; read -r OK < /dev/tty; [ "$OK" = "sim" ] || { echo "Nada mudou."; exit 0; }
    ANTES=$(git rev-parse HEAD); git "${QUEM[@]}" revert --no-edit HEAD >/dev/null || { git revert --abort; echo "Não deu para desfazer sozinho."; exit 1; }; subir "$ANTES" ;;
  largar) precisa; git add -A; git reset -q --hard origin/consulta; echo "Mudança descartada." ;;
  *) sed -n 2,4p "$0" ;;
esac
