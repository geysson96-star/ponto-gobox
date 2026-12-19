#!/data/data/com.termux/files/usr/bin/bash
# Cria o .env do celular-servidor perguntando cada valor (copie do Render > Environment).
set -e
cd "$HOME/gobox-consulta"
echo "== Configurando o .env (os valores estão no Render > gobox-consulta > Environment) =="
read -p "Usuário do painel /admin: " U
while :; do
  read -rs -p "Senha do painel /admin (mín. 10 caracteres): " P; echo
  [ ${#P} -ge 10 ] && break; echo "Muito curta, tente de novo."
done
HASH=$(SENHA="$P" node -e "console.log(require('bcryptjs').hashSync(process.env.SENHA,12))"); unset P
read -p "PONTO_EMAIL: " E
read -rs -p "PONTO_SENHA: " S; echo; echo "  (senha com ${#S} caracteres)"
read -rs -p "EXTENSAO_CHAVE: " K; echo; echo "  (chave com ${#K} caracteres)"
echo "FIREBASE_CONTA_SERVICO: cole o texto inteiro, aperte Enter e depois Ctrl+D"
J=$(node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{console.log(JSON.stringify(JSON.parse(d)))}catch{console.log("")}})')
[ -n "$J" ] && echo "  (chave do Firebase OK)" || echo "  AVISO: chave do Firebase vazia ou inválida (pode configurar depois)"
{
  echo "NODE_ENV=production"
  echo "PORT=3000"
  echo "ADMIN_USER=$U"
  echo "ADMIN_PASSWORD_HASH='$HASH'"
  echo "COOKIE_SECURE=true"
  echo "TRUST_PROXY=true"
  echo "DATA_DIR=data"
  echo "INBOX_INTERVAL_MINUTES=0"
  echo "ROBO_ATIVO=false"
  echo "PONTO_EMAIL=$E"
  printf "PONTO_SENHA='%s'\n" "$S"
  printf "EXTENSAO_CHAVE=%s\n" "$K"
  [ -n "$J" ] && printf "FIREBASE_CONTA_SERVICO='%s'\n" "$J"
} > .env
chmod 600 .env
unset S K J
echo ".env criado."
