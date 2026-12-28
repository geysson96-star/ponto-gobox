#!/data/data/com.termux/files/usr/bin/bash
# Liga o SERVIDOR_GEYSSON (src/servidor-site.js) no S23 e publica o endereço dele pelo túnel que já existe.
# Pode rodar de novo: só faz o que faltar. Uso: bash scripts/instalar-servidor-site-s23.sh
set -e
cd "$HOME/gobox-consulta"; ENV=.env; CONF="$HOME/.cloudflared/gobox.yml"
D=$(sed -n 's/^DOMINIO_PROPRIO=//p' "$ENV" | tail -1); [ -n "$D" ] || { echo "Sem domínio próprio ligado."; exit 1; }
H="servidor-geysson.$D"; SITE="https://$H"
pm2 describe servidor-site >/dev/null 2>&1 && pm2 restart servidor-site >/dev/null || pm2 start src/servidor-site.js --name servidor-site --cwd "$PWD" >/dev/null
for i in $(seq 1 20); do curl -fs -m 5 http://127.0.0.1:3010/saude >/dev/null && break; sleep 2; done
curl -fs -m 5 http://127.0.0.1:3010/saude >/dev/null || { echo "O site do servidor não abriu."; pm2 logs servidor-site --lines 15 --nostream; exit 1; }
echo "1) programa no ar"
if ! grep -q "hostname: $H" "$CONF"; then
  ID=$(sed -n 's/^tunnel: //p' "$CONF"); cloudflared tunnel route dns --overwrite-dns "$ID" "$H" >/dev/null 2>&1 || { echo "A Cloudflare não deixou criar $H."; exit 1; }
  cp "$CONF" "$CONF.antes"
  node -e 'const fs=require("fs");const [f,h]=process.argv.slice(1);const t=fs.readFileSync(f,"utf8");const i=t.indexOf("  - service: http_status:404");if(i<0)process.exit(1);fs.writeFileSync(f,t.slice(0,i)+`  - hostname: ${h}\n    service: http://localhost:3010\n`+t.slice(i),{mode:0o600})' "$CONF" "$H"
  cloudflared tunnel --config "$CONF" ingress validate >/dev/null 2>&1 || { cp "$CONF.antes" "$CONF"; echo "A configuração do túnel não passou na conferência."; exit 1; }
  pm2 restart dominio >/dev/null
fi
echo "2) endereço apontado"
ok=""; for i in $(seq 1 20); do curl -fs -m 10 "$SITE/saude" 2>/dev/null | grep -q '"site":"servidor"' && { ok=1; break; }; sleep 6; done
[ -n "$ok" ] || { echo "O endereço $SITE ainda não respondeu. Rode este arquivo de novo em alguns minutos."; exit 2; }
echo "3) $SITE respondendo"
# Só agora o painel da GoBox deixa de atender o que é do servidor.
if ! grep -q "^SERVIDOR_SITE=" "$ENV"; then [ -n "$(tail -c1 "$ENV")" ] && echo >> "$ENV"; echo "SERVIDOR_SITE=$SITE" >> "$ENV"; chmod 600 "$ENV"; pm2 restart gobox-site servidor-site monitor >/dev/null; fi
A="$HOME/atualizar.sh"; grep -q depois-de-atualizar "$A" || sed -i 's|^  pm2 restart gobox-site >/dev/null$|&\n  bash scripts/depois-de-atualizar.sh "$ANTES" >/dev/null 2>\&1|' "$A"; grep -c depois-de-atualizar "$A" | sed 's/^/4) atualização automática: /'
pm2 save >/dev/null; echo "PRONTO: $SITE"
