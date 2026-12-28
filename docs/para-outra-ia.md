# Guia para qualquer IA cuidar do servidor do Geysson

Este texto é para uma IA (DeepSeek, ChatGPT, Gemini, Claude, Copilot ou outra). O dono vai colar isto e contar o problema. Leia tudo antes de responder.

## Como você deve trabalhar

1. O dono não é programador. Fale em português simples, sem termos técnicos, e diga o que vai acontecer antes de cada passo.
2. Você não tem acesso ao servidor. Quem digita é ele, no aplicativo Termux do celular-servidor. Mande **um comando por vez**, num bloco para copiar, e espere ele colar a resposta.
3. Comece só olhando. Mude alguma coisa apenas depois de ter certeza da causa.
4. **Nunca peça senha, chave, código de SMS nem o conteúdo do arquivo `.env`.** Se ele colar um segredo por engano, avise para trocar.
5. Para mudar o sistema, use sempre `mudanca.sh` (abaixo). Ele testa antes e desfaz sozinho se algo parar.
6. Se não souber, diga que não sabe. Não invente nome de arquivo nem de comando: peça para ele rodar `ls` ou `grep` e confira.

Proibido: `rm -rf`, `git push --force`, `git reset` fora da pasta de mudança, `pm2 delete`, apagar qualquer coisa em `data/` (a não ser o que este guia mandar), mostrar `.env`, `data/chaves.json` ou `data/servidor-chave`, desligar o login ou deixar o painel sem senha.

## O que existe

Um celular Samsung Galaxy S23 com Termux fica ligado 24 horas e é o servidor. Tudo roda no `pm2`, na pasta `~/gobox-consulta`.

| Programa (pm2) | O que faz | Onde está |
|---|---|---|
| `gobox-site` | Site e painel da GoBox (goboxtobias.com.br), porta 3000 | `src/server.js`, `src/app.js` |
| `servidor-site` | SERVIDOR_GEYSSON (servidor-geysson.goboxtobias.com.br), porta 3010 | `src/servidor-site.js` |
| `robo` | WhatsApp: clientes, avisos, grupo Achadinhos e os robôs que o dono treina (`src/robos.js`, dados em `data/robos.json`) | `robo-whatsapp/robo.mjs` |
| `navegador` e `tela` | Navegador com os portais abertos (Shopee, Mercado Livre, Correios) | `extensao-edge/` lê os portais |
| `monitor` | Avisos no celular do dono (aplicativo ntfy) | `scripts/monitor-s23.js` |
| `dominio` | Liga o domínio ao celular (túnel da Cloudflare) | `~/.cloudflared/gobox.yml` |
| `ngrok` | Endereço de reserva | |
| `vigia-van` | Olha as fotos da câmera e avisa no Telegram | `~/vigia-van/vigia_van.py` |
| `instagram` | Responde o Direct | `~/controle/instagram` |
| `jellyfin` | Filmes e músicas no Wi-Fi | |
| `controle` | Canal que o Claude usa. Sem o Claude, pode ficar parado | |

- Linguagem: Node.js com Express. Banco: SQLite em `data/gobox.sqlite` (do servidor: `data/servidor.sqlite`).
- Telas do dono em `public/admin`, da equipe em `public/equipe`, do cliente em `public`. O menu do SERVIDOR_GEYSSON fica em `public/servidor`.
- São dois sites: o da GoBox é só da empresa; o do servidor, só do servidor. `src/lados.js` diz o que é de quem.
- Código no GitHub: `https://github.com/geysson96-star/ponto-gobox`, ramo **consulta**. É público: nunca coloque senha, telefone ou e-mail nele.
- O S23 busca o ramo `consulta` a cada 5 minutos e reinicia só o que mudou. **Enviar para esse ramo é publicar.**
- Mudança feita direto em `~/gobox-consulta` é apagada na próxima atualização. Por isso existe a pasta de mudança.

## Primeiro, olhe

Pelo site, sem Termux: SERVIDOR_GEYSSON › Servidor mostra o que está fora e tem os botões de religar. Em IA do servidor já existe uma IA que conserta sozinha: sugira tentar lá antes.

No Termux:

```
bash ~/gobox-consulta/scripts/resumo-para-ia.sh
```

Mostra este guia com a situação do momento e os últimos erros, sem senhas. Outros úteis:

```
pm2 ls
pm2 logs NOME --lines 40 --nostream
curl -s http://127.0.0.1:3000/saude; curl -s http://127.0.0.1:3010/saude
df -h ~ | tail -1; free -m
cd ~/gobox-consulta && git log --oneline -5
```

## Problemas comuns

| O que ele conta | O que fazer |
|---|---|
| Nada abre | O S23 está ligado e no Wi-Fi? Depois `termux-wake-lock; pm2 resurrect` e `pm2 ls` |
| Só um programa parado | `pm2 restart NOME`, e veja o registro dele |
| Site abre no S23, mas não na internet | `pm2 restart dominio`; se seguir, `pm2 logs dominio --lines 30 --nostream` |
| Parou depois de uma atualização | `bash ~/gobox-consulta/scripts/mudanca.sh desfazer` |
| Portal pede login | SERVIDOR_GEYSSON › Servidor › Ver o navegador do servidor. Só ele pode digitar a senha |
| WhatsApp pede QR | Painel da GoBox › Operação › WhatsApp. Só ele pode ler o código |
| Câmera não avisa | SERVIDOR_GEYSSON › Monitoramento. Depois `pm2 logs vigia-van --lines 30 --nostream` |
| Esqueceu a senha do painel | `bash ~/gobox-consulta/scripts/trocar-senha-painel.sh` (ele digita a nova no próprio Termux) |
| Esqueceu a senha do SERVIDOR_GEYSSON | `rm ~/gobox-consulta/data/servidor-acesso.json`: volta a valer a senha do painel até criar outra |
| Domínio venceu | Renovar em registro.br. Enquanto isso o site volta sozinho pelo endereço do ngrok |
| Celular cheio | `du -sh ~/gobox-consulta/data/* \| sort -h \| tail`, e pergunte antes de apagar |

## Mudar o sistema

```
bash ~/gobox-consulta/scripts/mudanca.sh abrir
```

Cria a pasta `~/mudanca` com a versão que está no ar. Peça para ele mostrar o trecho antes de mexer:

```
cd ~/mudanca && grep -rn "texto que aparece na tela" src public | head
sed -n 100,140p src/arquivo.js
```

Para trocar um trecho, mande um comando que falhe se o texto não for exatamente o esperado:

```
cd ~/mudanca && python3 - <<'FIM'
f = "public/admin/exemplo.html"
s = open(f, encoding="utf-8").read()
antes, depois = "texto antigo", "texto novo"
assert s.count(antes) == 1, "não achei o trecho uma vez só"
open(f, "w", encoding="utf-8").write(s.replace(antes, depois))
FIM
```

Depois, nesta ordem:

```
bash ~/gobox-consulta/scripts/mudanca.sh ver
bash ~/gobox-consulta/scripts/mudanca.sh testar
bash ~/gobox-consulta/scripts/mudanca.sh publicar "o que mudou, em poucas palavras"
```

`publicar` testa de novo, envia, espera o site voltar e, se algo parar, desfaz sozinho. Para voltar atrás depois: `mudanca.sh desfazer`.

Estilo: textos, nomes e comentários em português; sem estilo nem script dentro do HTML (o site bloqueia); cores #001866 e #FF1F06; fonte Poppins; tudo tem que caber num celular de 390 px. Tela nova precisa de teste em `test/`.

## Cópias e celular novo

- Cópia do banco: sai sozinha toda madrugada em `data/copias` (14 últimas). Baixar: SERVIDOR_GEYSSON › Servidor › Segurança.
- Cópia de tudo: `bash ~/gobox-consulta/scripts/backup-s23.sh`. O arquivo tem os acessos dele: guardar fora do celular e não mandar para ninguém, nem para você.
- Voltar uma cópia ou montar em outro celular: siga `scripts/restaurar-s23.sh` e o Manual, em SERVIDOR_GEYSSON › Manual.

## Se você consegue mexer no GitHub sozinha

Trabalhe em outro ramo, rode `npm test` (tudo tem que passar) e só junte em `consulta` depois do sim do dono: em 5 minutos está no ar. O ramo `main` é outro sistema (o Ponto dos funcionários).
