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
  # timeout: uma conexão presa não pode travar o canal para sempre (ficou parado de 21/12 23:17 a 22/12 14:15).
  if timeout 60 git fetch -q origin s23-controle 2>/dev/null; then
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
        for i in 1 2 3; do timeout 60 git push -q origin HEAD:s23-controle && { enviado=1; break; }; timeout 60 git pull -q --rebase origin s23-controle; done
        [ "$enviado" = 1 ] || { cp "resultados/$id.log" "$HOME/controle-$id.log"; echo "[controle] não consegui enviar o resultado de $id ao GitHub (cópia em ~/controle-$id.log)"; }
        avisar "Executei o comando $id"
      done
    fi
  fi
  # Pedidos para o Claude (feitos no SERVIDOR_GEYSSON): copia a fila para o repositório privado
  # sempre que muda, e avisa no celular quando chega pedido novo.
  D=$(grep '^DATA_DIR=' "$APP/.env" 2>/dev/null | cut -d= -f2-); D=${D:-data}; case "$D" in /*) ;; *) D="$APP/$D";; esac
  if [ -f "$D/pedidos-claude.json" ] && ! cmp -s "$D/pedidos-claude.json" "$DIR/pedidos.json"; then
    antes=$(grep -c '"pendente"' "$DIR/pedidos.json" 2>/dev/null || echo 0)
    cp "$D/pedidos-claude.json" "$DIR/pedidos.json"
    git add pedidos.json && git commit -qm "pedidos para o Claude" && { timeout 60 git push -q origin HEAD:s23-controle || { timeout 60 git pull -q --rebase origin s23-controle && timeout 60 git push -q origin HEAD:s23-controle; }; }
    agora=$(grep -c '"pendente"' "$DIR/pedidos.json")
    [ "$agora" -gt "$antes" ] && avisar "Pedido novo para o Claude no SERVIDOR_GEYSSON"
  fi
  sleep 30
done
