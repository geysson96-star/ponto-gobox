#!/data/data/com.termux/files/usr/bin/bash
# Mostra (e copia) o texto para colar em qualquer IA: o guia, a situação de agora e os últimos erros. Sem senhas.
cd "$HOME/gobox-consulta" || exit 1
T=$(node -e 'const a=require("./src/servidor-acoes");require("./src/outra-ia").texto({situacao:()=>require("./src/servidor").situacao(),registros:a.registros,servicos:a.SERVICOS}).then((t)=>{process.stdout.write(t);process.exit(0)})' 2>/dev/null)
[ -n "$T" ] || { cat docs/para-outra-ia.md; exit 0; }
echo "$T"; printf '%s' "$T" | timeout 5 termux-clipboard-set 2>/dev/null && echo "[copiado: agora é só colar na IA]"
