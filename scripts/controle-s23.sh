#!/data/data/com.termux/files/usr/bin/bash
# Canal de controle remoto do S23 (pedido e autorizado pelo dono).
# A cada 30 s busca o ramo "s23-controle" do repositório PRIVADO gobox-consulta.
# Cada arquivo novo em comandos/ (ex.: 0001-teste.sh) roda uma vez; a saída vai para
# resultados/<nome>.log, que é enviada de volta ao GitHub. Cada execução também avisa
# no celular (ntfy). Para pausar: crie o arquivo PAUSADO no ramo ou rode "pm2 stop controle".
DIR="$HOME/controle"
APP="$HOME/gobox-consulta"
TOPICO=$(cd "$APP" && node -pe "try{require('./data/monitor.json').topico}catch(e){''}" 2>/dev/null)
FEITOS="$HOME/.controle-feitos"   # lista local: um comando nunca roda duas vezes, mesmo se o envio ao GitHub falhar
touch "$FEITOS"
avisar() { [ -n "$TOPICO" ] && curl -s -m 10 -H "Title: Controle remoto" -d "$1" "ntfy.sh/$TOPICO" >/dev/null; }
while true; do
  cd "$DIR" || exit 1
  if git fetch -q origin s23-controle 2>/dev/null; then
    git reset -q --hard origin/s23-controle
    if [ ! -f PAUSADO ]; then
      mkdir -p resultados
      for f in $(ls comandos/*.sh 2>/dev/null | sort); do
        id=$(basename "$f" .sh)
        [ -f "resultados/$id.log" ] && continue
        grep -qx "$id" "$FEITOS" && continue
        echo "$id" >> "$FEITOS"
        echo "== início $(date '+%d/%m %H:%M:%S')" > "resultados/$id.log"
        ( cd "$APP" && timeout 900 bash "$DIR/$f" ) >> "resultados/$id.log" 2>&1
        echo "== fim (código $?) $(date '+%d/%m %H:%M:%S')" >> "resultados/$id.log"
        tail -c 60000 "resultados/$id.log" > "resultados/$id.tmp" && mv "resultados/$id.tmp" "resultados/$id.log"
        git add "resultados/$id.log" && git commit -qm "resultado $id"
        enviado=0
        for i in 1 2 3; do git push -q origin HEAD:s23-controle && { enviado=1; break; }; git pull -q --rebase origin s23-controle; done
        [ "$enviado" = 1 ] || { cp "resultados/$id.log" "$HOME/controle-$id.log"; echo "[controle] não consegui enviar o resultado de $id ao GitHub (cópia em ~/controle-$id.log)"; }
        avisar "Executei o comando $id"
      done
    fi
  fi
  sleep 30
done
